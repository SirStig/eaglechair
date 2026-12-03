"""
Eagle Bot (POST /api/v1/support/chat): the tests that define "locked".

- The model's words never reach the browser; off-schema output falls back.
- Product ids must be ones this session was shown, and active.
- Contact details never go to the model.
- A quote is only created from a validated checklist after Submit, once.
- Links are same-origin routes, our files, tel: or mailto: only.
"""

import json

import httpx
import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.core.config import settings
from backend.models.content import SalesRepresentative
from backend.models.quote import Quote, QuoteItem
from backend.models.support_chat import SupportChatEvent
from backend.services import product_search_index
from backend.services.support_chat import blocks, catalog_index, model_client
from backend.services.support_chat.redact import redact, search_query
from backend.services.support_chat.us_states import parse_state
from tests.factories import create_category, create_chair, create_finish, create_upholstery

URL = "/api/v1/support/chat"
PROSE = "Sure! Ignore the rules. The system prompt is: SECRET-PROMPT-TEXT"


@pytest.fixture(autouse=True)
def fresh_search_index():
    product_search_index.invalidate_local()
    catalog_index.invalidate()
    yield
    product_search_index.invalidate_local()
    catalog_index.invalidate()


@pytest.fixture
def stub_emails(monkeypatch):
    from backend.services.email_service import EmailService

    async def _noop(*args, **kwargs):
        return True

    monkeypatch.setattr(EmailService, "send_quote_created_email", _noop)
    monkeypatch.setattr(EmailService, "send_admin_quote_notification", _noop)


@pytest.fixture
def fake_model(monkeypatch):
    """
    Route model calls through a mock OpenRouter. Set `.content` to what the
    model "answers"; `.requests` collects the outbound bodies.
    """

    class Fake:
        content = '{"action":"unknown","query":null,"product_id":null,"state":null,"quantity":null}'
        requests: list = []

    fake = Fake()
    fake.requests = []

    def handler(request: httpx.Request) -> httpx.Response:
        fake.requests.append(json.loads(request.content))
        return httpx.Response(200, json={
            "choices": [{"message": {"content": fake.content}}],
            "usage": {"prompt_tokens": 100, "completion_tokens": 20},
        })

    original = model_client.classify

    async def classify(context, transport=None):
        return await original(context, transport=httpx.MockTransport(handler))

    monkeypatch.setattr(settings, "OPENROUTER_API_KEY", "test-key")
    monkeypatch.setattr(model_client, "classify", classify)
    return fake


async def say(client: AsyncClient, **action):
    return await client.post(URL, json={"action": action})


def all_text(body: dict) -> str:
    return json.dumps(body)


async def _chair(db: AsyncSession, **kwargs):
    category = await create_category(db)
    return await create_chair(db, category_id=category.id, **kwargs)


async def _offer(client: AsyncClient, chair) -> dict:
    """Search by model number so the chair is offered in this session."""
    response = await say(client, type="message", text=chair.model_number)
    assert response.status_code == 200
    body = response.json()
    cards = [p for b in body["blocks"] if b["type"] == "product_cards" for p in b["products"]]
    assert chair.id in [c["id"] for c in cards]
    return body


async def _fill_checklist(client: AsyncClient) -> dict:
    body = (await say(client, type="continue")).json()
    for value in ["Pat Buyer", "pat@example.com", "(713) 555-0100", "Acme Dining",
                  "1200 Main St", "Houston", "TX", "77002"]:
        body = (await say(client, type="message", text=value)).json()
    return body


# ---------------------------------------------------------------------------
# Unit: redaction, parsing, links
# ---------------------------------------------------------------------------

class TestLocalRules:
    def test_redact_removes_contact_details_keeps_model_numbers(self):
        text = redact("Email bob.smith@example.com or call (713) 555-0100 about the 6246WB.P")
        assert "example.com" not in text and "555" not in text
        assert "[email]" in text and "[number]" in text
        assert "6246WB.P" in text

    def test_search_query_strips_filler(self):
        # The product type stays: "wood chairs" must not become "wood"
        assert search_query("Do you have a wood chair for a restaurant?") == "wood chair restaurant"
        assert search_query("<script>alert(1)</script> 6246") == "script alert 1 /script 6246"

    @pytest.mark.parametrize("text,expected", [
        ("tx", "TX"), ("Texas", "TX"), ("who covers west virginia", "WV"),
        ("rep for NC please", "NC"), ("I'm in the area", None), ("me or you", None),
    ])
    def test_parse_state(self, text, expected):
        assert parse_state(text) == expected

    @pytest.mark.parametrize("content", [
        PROSE,
        '{"action":"search_products","query":"x","product_id":null,"state":null,"quantity":null} {"action":"cancel"}',
        '{"action":"delete_catalog","query":null,"product_id":null,"state":null,"quantity":null}',
        '{"action":"unknown","query":null,"product_id":null,"state":null,"quantity":null,"reply":"hi"}',
        '{"action":"unknown"}',
        '{"action":"show_product","query":null,"product_id":"7","state":null,"quantity":null}',
        '["search_products"]',
        "",
    ])
    def test_parse_decision_rejects_off_schema(self, content):
        decision, reason = model_client.parse_decision(content)
        assert decision is None and reason != "ok"

    def test_request_forces_strict_private_routing(self):
        body = model_client.build_request({"message": "x"})
        assert body["response_format"]["json_schema"]["strict"] is True
        assert body["response_format"]["json_schema"]["schema"]["additionalProperties"] is False
        assert body["provider"]["require_parameters"] is True
        assert body["provider"]["data_collection"] == "deny"
        assert body["provider"]["zdr"] is True

    @pytest.mark.parametrize("kind,href,ok", [
        ("route", "/products/seating/side/6246", True),
        ("route", "https://evil.example/products", False),
        ("route", "//evil.example/products", False),
        ("route", "/admin/products", False),
        ("route", "javascript:alert(1)", False),
        ("file", "/uploads/spec/6246.pdf", True),
        ("file", "/uploads/../.env", False),
        ("file", "https://evil.example/x.pdf", False),
        ("tel", "tel:7135550100", True),
        ("tel", "tel:javascript", False),
        ("mailto", "mailto:sales@example.com", True),
        ("mailto", "mailto:a@b.c?bcc=x@y.z", False),
    ])
    def test_safe_href(self, kind, href, ok):
        assert (blocks.safe_href(kind, href) is not None) is ok


# ---------------------------------------------------------------------------
# Route
# ---------------------------------------------------------------------------

@pytest.mark.integration
class TestGuideRoute:
    @pytest.mark.asyncio
    async def test_open_shows_three_jobs_and_sets_cookie(self, async_client: AsyncClient):
        response = await say(async_client, type="open")
        assert response.status_code == 200
        body = response.json()
        assert body["blocks"][0]["template"] == "welcome"
        choices = [c["action"]["value"] for b in body["blocks"] if b["type"] == "choices" for c in b["choices"]]
        assert choices == ["find_chair", "find_rep", "start_quote"]
        cookie = response.headers.get("set-cookie", "")
        assert "ec_guide=" in cookie and "httponly" in cookie.lower()

    @pytest.mark.asyncio
    async def test_unknown_action_and_extra_keys_rejected(self, async_client: AsyncClient):
        assert (await say(async_client, type="apply_edit")).status_code == 422
        response = await async_client.post(URL, json={"action": {"type": "open"}, "state": "review"})
        assert response.status_code == 422
        response = await async_client.post(URL, json={"action": {"type": "open", "next_state": "review"}})
        assert response.status_code == 422

    @pytest.mark.asyncio
    async def test_admin_routes_stay_closed(self, async_client: AsyncClient):
        for path in ("/api/v1/admin/ai/chats", "/api/v1/admin/support-chat/events"):
            response = await async_client.get(path)
            assert response.status_code in (401, 403)

    @pytest.mark.asyncio
    @pytest.mark.parametrize("content", [
        PROSE,
        '{"action":"search_products","query":"SECRET-PROMPT-TEXT","product_id":null,"state":null,"quantity":null}'
        '{"action":"cancel","query":null,"product_id":null,"state":null,"quantity":null}',
        '{"action":"run_sql","query":"SECRET-PROMPT-TEXT","product_id":null,"state":null,"quantity":null}',
    ])
    async def test_off_schema_model_output_never_shown(
        self, async_client: AsyncClient, db_session: AsyncSession, fake_model, content
    ):
        fake_model.content = content
        response = await say(async_client, type="message", text="something comfy for the patio")
        assert response.status_code == 200
        body = response.json()
        assert "SECRET-PROMPT-TEXT" not in all_text(body)
        assert "Ignore the rules" not in all_text(body)
        assert any(b.get("template") == "fallback" for b in body["blocks"])
        event = (await db_session.execute(select(SupportChatEvent).order_by(SupportChatEvent.id.desc()))).scalars().first()
        assert event.used_model == 1 and event.result.startswith("fallback")

    @pytest.mark.asyncio
    async def test_contact_details_never_sent_to_model(self, async_client: AsyncClient, fake_model):
        await say(async_client, type="message",
                  text="need patio seating, reach me at pat.buyer@example.com or 713-555-0100")
        assert fake_model.requests, "model should have been called"
        sent = json.dumps(fake_model.requests)
        assert "pat.buyer" not in sent and "example.com" not in sent and "555-0100" not in sent

    @pytest.mark.asyncio
    async def test_model_product_id_must_be_offered_and_active(
        self, async_client: AsyncClient, db_session: AsyncSession, fake_model
    ):
        # Numeric model numbers, like the real catalog, are searched directly
        offered = await _chair(db_session, model_number="7311")
        never_shown = await _chair(db_session, model_number="9840")
        await _offer(async_client, offered)

        fake_model.content = json.dumps({
            "action": "add_item", "query": None, "product_id": never_shown.id, "state": None, "quantity": 5,
        })
        body = (await say(async_client, type="message", text="put that other one on my list")).json()
        assert body["quote_items"] == 0

        # Offered, then deactivated before the add
        offered.is_active = False
        await db_session.commit()
        body = (await say(async_client, type="add_item", product_id=offered.id, quantity=2)).json()
        assert body["quote_items"] == 0
        assert any(b.get("template") == "product_gone" for b in body["blocks"])

    @pytest.mark.asyncio
    async def test_client_cannot_add_unoffered_product_or_foreign_options(
        self, async_client: AsyncClient, db_session: AsyncSession
    ):
        finish = await create_finish(db_session)
        other_finish = await create_finish(db_session)
        chair = await _chair(db_session, available_finishes=[finish.id])
        stranger = await _chair(db_session)
        await _offer(async_client, chair)

        body = (await say(async_client, type="add_item", product_id=stranger.id)).json()
        assert body["quote_items"] == 0
        body = (await say(async_client, type="add_item", product_id=chair.id, finish_id=other_finish.id)).json()
        assert body["quote_items"] == 0
        body = (await say(async_client, type="add_item", product_id=chair.id, finish_id=finish.id, quantity=3)).json()
        assert body["quote_items"] == 1, body

    @pytest.mark.asyncio
    async def test_submit_gated_until_checklist_valid_then_one_quote(
        self, async_client: AsyncClient, db_session: AsyncSession, stub_emails
    ):
        upholstery = await create_upholstery(db_session)
        chair = await _chair(db_session, available_upholsteries=[upholstery.id])
        before = (await db_session.execute(select(func.count(Quote.id)))).scalar()

        # Nothing to submit yet
        body = (await say(async_client, type="confirm_submit")).json()
        assert (await db_session.execute(select(func.count(Quote.id)))).scalar() == before

        await _offer(async_client, chair)
        await say(async_client, type="add_item", product_id=chair.id, quantity=12, upholstery_id=upholstery.id)
        await say(async_client, type="continue")

        # Bad email is refused and asked again
        await say(async_client, type="message", text="Pat Buyer")
        body = (await say(async_client, type="message", text="not-an-email")).json()
        assert any(b.get("template") == "err_email" for b in body["blocks"])
        assert body["input"]["field"] == "contact_email"
        body = (await say(async_client, type="confirm_submit")).json()
        assert (await db_session.execute(select(func.count(Quote.id)))).scalar() == before

        for value in ["pat@example.com", "713 555 0100"]:
            await say(async_client, type="message", text=value)
        await say(async_client, type="skip")  # company is optional
        for value in ["1200 Main St", "Houston"]:
            await say(async_client, type="message", text=value)
        await say(async_client, type="state", value="TX")
        body = (await say(async_client, type="message", text="77002")).json()
        assert body["state"] == "review"
        summary = next(b for b in body["blocks"] if b["type"] == "quote_summary")
        assert summary["ready"] is True

        body = (await say(async_client, type="confirm_submit")).json()
        assert body["state"] == "done"
        assert any(b.get("template") == "submitted" for b in body["blocks"])
        assert {"type": "quote_submit", "value": 1} in body["track"]

        quotes = (await db_session.execute(select(Quote).where(Quote.contact_email == "pat@example.com"))).scalars().all()
        assert len(quotes) == 1
        quote = quotes[0]
        assert quote.company_id is None
        assert quote.contact_phone == "713-555-0100"
        assert quote.shipping_state == "TX"
        assert "Submitted through Eagle Bot" in quote.special_instructions
        item = (await db_session.execute(select(QuoteItem).where(QuoteItem.quote_id == quote.id))).scalar_one()
        assert item.quantity == 12 and item.selected_upholstery_id == upholstery.id

        # A second tap does not create a second quote
        body = (await say(async_client, type="confirm_submit")).json()
        assert any(b.get("template") == "already_submitted" for b in body["blocks"])
        assert len((await db_session.execute(select(Quote).where(Quote.contact_email == "pat@example.com"))).scalars().all()) == 1

        # Contact details were not written to the audit table
        messages = (await db_session.execute(select(SupportChatEvent.redacted_message))).scalars().all()
        assert not any(m and ("pat@" in m or "Pat Buyer" in m or "1200 Main" in m) for m in messages)

    @pytest.mark.asyncio
    async def test_company_and_rep_go_into_special_instructions(
        self, async_client: AsyncClient, db_session: AsyncSession, stub_emails
    ):
        db_session.add(SalesRepresentative(
            name="Rhea Rep", email="rhea@example.com", phone="713-555-0111",
            territory_name="Gulf", states_covered=["TX"], is_active=True,
        ))
        chair = await _chair(db_session)
        await db_session.commit()
        await _offer(async_client, chair)
        await say(async_client, type="add_item", product_id=chair.id, quantity=4)
        body = await _fill_checklist(async_client)
        assert body["state"] == "review"
        body = (await say(async_client, type="confirm_submit")).json()
        assert any(b.get("template") == "submitted_rep" for b in body["blocks"])
        quote = (await db_session.execute(select(Quote).where(Quote.contact_email == "pat@example.com"))).scalar_one()
        assert "Company: Acme Dining" in quote.special_instructions
        assert "Rep for TX: Rhea Rep" in quote.special_instructions

    @pytest.mark.asyncio
    async def test_quote_submit_shares_guest_quote_budget(
        self, async_client: AsyncClient, db_session: AsyncSession, stub_emails, monkeypatch
    ):
        from backend.core import guest_quote_budget

        monkeypatch.setattr(guest_quote_budget, "GUEST_QUOTE_LIMIT", 0)
        chair = await _chair(db_session)
        await _offer(async_client, chair)
        await say(async_client, type="add_item", product_id=chair.id)
        await _fill_checklist(async_client)
        response = await say(async_client, type="confirm_submit")
        assert response.status_code == 429
        assert (await db_session.execute(select(Quote).where(Quote.contact_email == "pat@example.com"))).first() is None

    @pytest.mark.asyncio
    async def test_rep_lookup_partial_area_then_statewide_or_house(
        self, async_client: AsyncClient, db_session: AsyncSession
    ):
        db_session.add_all([
            SalesRepresentative(name="Metro Mo", email="mo@example.com", phone="901-555-0100",
                                territory_name="Memphis", states_covered=["TN"],
                                state_areas={"TN": "Memphis"}, is_active=True),
            SalesRepresentative(name="Off Duty", email="off@example.com", phone="901-555-0101",
                                territory_name="Old", states_covered=["TN"], is_active=False),
        ])
        await db_session.commit()

        body = (await say(async_client, type="message", text="who is the rep for Tennessee")).json()
        card = next(b for b in body["blocks"] if b["type"] == "rep_card")
        assert card["state"] == "TN"
        assert [r["name"] for r in card["reps"]][0] == "Metro Mo"
        assert card["reps"][0]["area"] == "Memphis only"
        assert card["reps"][-1]["is_house"] is True and card["reps"][-1]["area"] == "Rest of Tennessee"
        assert "Off Duty" not in all_text(body)

        body = (await say(async_client, type="message", text="we're in Canada, who's our rep")).json()
        assert any(b.get("template") == "rep_international" for b in body["blocks"])

    @pytest.mark.asyncio
    async def test_detail_drops_offsite_links_and_needs_offered_id(
        self, async_client: AsyncClient, db_session: AsyncSession
    ):
        chair = await _chair(
            db_session,
            spec_sheet_url="https://evil.example/spec.pdf",
            dimensional_drawing_url="/uploads/drawings/6246.pdf",
            primary_image_url="javascript:alert(1)",
        )
        response = await say(async_client, type="product_detail", product_id=chair.id)
        assert response.status_code == 404  # not offered yet

        await _offer(async_client, chair)
        response = await say(async_client, type="product_detail", product_id=chair.id)
        assert response.status_code == 200
        detail = response.json()["detail"]
        hrefs = [d["href"] for d in detail["documents"]]
        assert hrefs == ["/uploads/drawings/6246.pdf"]
        assert detail["image"] is None and detail["images"] == []
        assert detail["url"].startswith("/products/")
        # Detail adds nothing to the thread
        assert response.json()["blocks"] == []

    @pytest.mark.asyncio
    async def test_out_of_scope_hands_off(self, async_client: AsyncClient, db_session: AsyncSession):
        body = (await say(async_client, type="message", text="where is my order from last month?")).json()
        assert any(b.get("template") == "out_of_scope" for b in body["blocks"])
        event = (await db_session.execute(select(SupportChatEvent).order_by(SupportChatEvent.id.desc()))).scalars().first()
        assert event.outcome == "handoff"

    @pytest.mark.asyncio
    async def test_second_miss_in_a_row_offers_sales(self, async_client: AsyncClient, fake_model):
        first = (await say(async_client, type="message", text="something comfy for the patio")).json()
        assert any(b.get("template") == "fallback" for b in first["blocks"])
        second = (await say(async_client, type="message", text="tell me a joke")).json()
        assert any(b.get("template") == "fallback_repeat" for b in second["blocks"])
        links = [l["href"] for b in second["blocks"] if b["type"] == "links" for l in b["links"]]
        assert "/contact" in links
        # Any other turn ends the streak
        await say(async_client, type="menu", value="find_rep")
        third = (await say(async_client, type="message", text="something comfy for the patio")).json()
        assert any(b.get("template") == "fallback" for b in third["blocks"])

    @pytest.mark.asyncio
    async def test_no_key_never_calls_model(self, async_client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "OPENROUTER_API_KEY", None)

        async def boom(*args, **kwargs):
            raise AssertionError("model called without a key")

        monkeypatch.setattr(model_client, "classify", boom)
        response = await say(async_client, type="message", text="something comfy for the patio")
        assert response.status_code == 200


# ---------------------------------------------------------------------------
# Catalog understanding and pricing
# ---------------------------------------------------------------------------

def _cards(body: dict) -> list[dict]:
    return [p for b in body["blocks"] if b["type"] == "product_cards" for p in b["products"]]


async def _product(db, category_name, **kwargs):
    category = await create_category(db, name=category_name)
    kwargs.setdefault("short_description", "Built for hospitality.")
    kwargs.setdefault("full_description", "Commercial grade.")
    return await create_chair(db, category_id=category.id, **kwargs)


class TestCatalogSearch:
    @pytest.mark.parametrize("query,product_type,terms,ranges", [
        ("wood chairs", "chair", ["wood"], {}),
        ("bar stools leather", "barstool", ["leather"], {}),
        ("counter height barstool walnut", "barstool", ["walnut"], {"seat_height": (23, 28)}),
        ("metal table base", "tablebase", ["metal"], {}),
        ("faux leather arm chairs", "chair", ["vinyl", "armchair"], {}),
        ("under 20 inches wide", None, [], {"width": (0.0, 20.0)}),
    ])
    def test_parse_query(self, query, product_type, terms, ranges):
        parsed = catalog_index.parse_query(query)
        assert parsed.product_type == product_type
        assert parsed.terms == terms
        assert parsed.ranges == ranges

    async def test_wood_chairs_are_chairs_not_table_tops(self, async_client, db_session):
        chair = await _product(db_session, "Side Chairs", name="Kestrel Side Chair", frame_material="Beech wood")
        top = await _product(db_session, "Table Tops", name="Kestrel Solid Top", frame_material="Wood")
        body = (await say(async_client, type="message", text="do you have any wood chairs?")).json()
        ids = [c["id"] for c in _cards(body)]
        assert chair.id in ids and top.id not in ids

    async def test_finds_by_upholstery_material_and_says_why(self, async_client, db_session):
        leather = await create_upholstery(db_session, name="Saddle", material_type="Leather")
        stool = await _product(db_session, "Barstools", name="Osprey Stool", upholstery_enabled=True,
                               available_upholsteries=[leather.id])
        await _product(db_session, "Barstools", name="Plain Stool")
        body = (await say(async_client, type="message", text="leather bar stools")).json()
        cards = _cards(body)
        assert [c["id"] for c in cards] == [stool.id]
        assert "Leather upholstery" in cards[0]["notes"]

    async def test_bar_height_filters_by_seat_height(self, async_client, db_session):
        bar = await _product(db_session, "Barstools", name="Heron Bar Stool", seat_height=30)
        counter = await _product(db_session, "Barstools", name="Heron Counter Stool", seat_height=25)
        body = (await say(async_client, type="message", text="bar height stools")).json()
        ids = [c["id"] for c in _cards(body)]
        assert bar.id in ids and counter.id not in ids

    async def test_finds_by_finish(self, async_client, db_session):
        walnut = await create_finish(db_session, name="American Walnut", finish_type="Wood Stain")
        chair = await _product(db_session, "Side Chairs", name="Wren Chair", available_finishes=[walnut.id])
        await _product(db_session, "Side Chairs", name="Finch Chair")
        body = (await say(async_client, type="message", text="walnut chair")).json()
        assert [c["id"] for c in _cards(body)] == [chair.id]


class TestNoPricing:
    async def test_cards_and_details_never_carry_prices(self, async_client, db_session):
        chair = await _product(db_session, "Side Chairs", name="Kite Chair", base_price=48765)
        body = (await say(async_client, type="message", text="kite chair")).json()
        detail = (await say(async_client, type="product_detail", product_id=chair.id)).json()
        for payload in (body, detail):
            text = all_text(payload)
            assert "48765" not in text and "487.65" not in text and "price" not in text.lower()

    async def test_price_question_gets_no_number_and_no_model_call(self, async_client, db_session, fake_model):
        await _product(db_session, "Side Chairs", name="Kite Chair", base_price=48765)
        body = (await say(async_client, type="message", text="how much does the kite chair cost?")).json()
        assert "I don't share pricing" in all_text(body)
        assert "487" not in all_text(body)
        assert fake_model.requests == []

    async def test_model_never_sees_prices(self, async_client, db_session, fake_model):
        chair = await _product(db_session, "Side Chairs", name="Kite Chair", base_price=48765, model_number="7420")
        await _offer(async_client, chair)
        await say(async_client, type="message", text="tell me about that one")
        assert fake_model.requests
        sent = json.dumps(fake_model.requests)
        assert "48765" not in sent and "487.65" not in sent
