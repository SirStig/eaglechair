"""
Test barstool base customization

Barstool tops are catalog products linked to shared bases. A chosen base
must be active and linked to that top; its price add-on lands in
customization_cost, and a different base is a different cart line.
"""

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.models.chair import BarstoolBase, BarstoolTop, BarstoolTopBase
from backend.models.quote import QuoteItem
from backend.services.barstool_service import BarstoolService
from backend.services.quote_service import QuoteService
from tests.factories import create_category, create_chair


async def _base(db: AsyncSession, name: str, price: int = 0, **kwargs) -> BarstoolBase:
    base = BarstoolBase(
        name=name, slug=name.lower().replace(" ", "-"), price_adjustment=price, **kwargs
    )
    db.add(base)
    await db.flush()
    return base


async def _top(db: AsyncSession, product, bases, **kwargs) -> BarstoolTop:
    top = BarstoolTop(product_id=product.id, **kwargs)
    db.add(top)
    await db.flush()
    for order, base in enumerate(bases):
        db.add(BarstoolTopBase(top_id=top.id, base_id=base.id, display_order=order))
    await db.commit()
    return top


@pytest.fixture
def stub_emails(monkeypatch):
    from backend.services.email_service import EmailService

    async def _noop(*args, **kwargs):
        return True

    monkeypatch.setattr(EmailService, "send_quote_created_email", _noop)
    monkeypatch.setattr(EmailService, "send_admin_quote_notification", _noop)


def _guest_payload(product_id: int, base_id=None) -> dict:
    item = {"product_id": product_id, "quantity": 2}
    if base_id is not None:
        item["selected_barstool_base_id"] = base_id
    return {
        "contact_email": "guest@example.com",
        "contact_name": "Guest",
        "contact_phone": "5555555555",
        "billing_address": {"line1": "1 Main St", "city": "Town", "state": "TS", "zip": "12345"},
        "shipping_destinations": [
            {"line1": "1 Main St", "city": "Town", "state": "TS", "zip": "12345", "country": "USA"}
        ],
        "items": [item],
    }


@pytest.mark.integration
@pytest.mark.products
class TestBarstoolCart:
    @pytest.mark.asyncio
    async def test_cart_line_carries_base_cost_and_name(
        self, async_client: AsyncClient, db_session: AsyncSession, company_token
    ):
        category = await create_category(db_session)
        stool = await create_chair(db_session, category_id=category.id, base_price=20000)
        pedestal = await _base(db_session, "Pedestal", price=4500)
        await _top(db_session, stool, [pedestal])

        response = await async_client.post(
            "/api/v1/quotes/cart/items",
            json={"product_id": stool.id, "quantity": 3, "selected_barstool_base_id": pedestal.id},
            headers={"Authorization": f"Bearer {company_token}"},
        )

        assert response.status_code == 201
        data = response.json()
        assert data["customization_cost"] == 4500
        assert data["unit_price"] == 20000
        assert data["line_total"] == 3 * (20000 + 4500)
        assert data["barstool_base_name"] == "Pedestal"
        assert data["selected_barstool_base_id"] == pedestal.id

    @pytest.mark.asyncio
    async def test_different_bases_are_separate_lines(
        self, db_session: AsyncSession, test_company
    ):
        category = await create_category(db_session)
        stool = await create_chair(db_session, category_id=category.id)
        pedestal = await _base(db_session, "Pedestal")
        four_leg = await _base(db_session, "Four Leg")
        await _top(db_session, stool, [pedestal, four_leg])

        first = await QuoteService.add_to_cart(
            db_session, test_company.id, stool.id, 1, selected_barstool_base_id=pedestal.id
        )
        again = await QuoteService.add_to_cart(
            db_session, test_company.id, stool.id, 2, selected_barstool_base_id=pedestal.id
        )
        other = await QuoteService.add_to_cart(
            db_session, test_company.id, stool.id, 1, selected_barstool_base_id=four_leg.id
        )

        assert again.id == first.id
        assert again.quantity == 3
        assert other.id != first.id

    @pytest.mark.asyncio
    @pytest.mark.parametrize("case", ["inactive", "unlinked", "inactive_top"])
    async def test_rejects_unavailable_pairs(
        self, async_client: AsyncClient, db_session: AsyncSession, company_token, case
    ):
        category = await create_category(db_session)
        stool = await create_chair(db_session, category_id=category.id)
        linked = await _base(db_session, "Linked", is_active=case != "inactive")
        loose = await _base(db_session, "Loose")
        await _top(db_session, stool, [linked], is_active=case != "inactive_top")
        base_id = loose.id if case == "unlinked" else linked.id

        response = await async_client.post(
            "/api/v1/quotes/cart/items",
            json={"product_id": stool.id, "quantity": 1, "selected_barstool_base_id": base_id},
            headers={"Authorization": f"Bearer {company_token}"},
        )

        assert response.status_code in (400, 422)

    @pytest.mark.asyncio
    async def test_guest_quote_snapshots_base(
        self, async_client: AsyncClient, db_session: AsyncSession, stub_emails
    ):
        category = await create_category(db_session)
        stool = await create_chair(db_session, category_id=category.id, base_price=10000)
        pedestal = await _base(db_session, "Pedestal", price=2500)
        await _top(db_session, stool, [pedestal])

        response = await async_client.post(
            "/api/v1/quotes/request-guest", json=_guest_payload(stool.id, pedestal.id)
        )

        assert response.status_code == 201
        item = (await db_session.execute(
            select(QuoteItem).where(QuoteItem.product_id == stool.id)
        )).scalar_one()
        assert item.customization_cost == 2500
        assert item.line_total == 2 * (10000 + 2500)
        assert item.barstool_base_name == "Pedestal"

    @pytest.mark.asyncio
    async def test_guest_quote_rejects_unlinked_base(
        self, async_client: AsyncClient, db_session: AsyncSession, stub_emails
    ):
        category = await create_category(db_session)
        stool = await create_chair(db_session, category_id=category.id)
        await _top(db_session, stool, [await _base(db_session, "Linked")])
        loose = await _base(db_session, "Loose")
        await db_session.commit()

        response = await async_client.post(
            "/api/v1/quotes/request-guest", json=_guest_payload(stool.id, loose.id)
        )

        assert response.status_code in (400, 422)


@pytest.mark.integration
@pytest.mark.products
class TestBarstoolStorefront:
    @pytest.mark.asyncio
    async def test_products_flag_only_active_tops(
        self, async_client: AsyncClient, db_session: AsyncSession
    ):
        category = await create_category(db_session)
        top = await create_chair(db_session, category_id=category.id, name="Swap Stool")
        fixed = await create_chair(db_session, category_id=category.id, name="Fixed Stool")
        paused = await create_chair(db_session, category_id=category.id, name="Paused Stool")
        base = await _base(db_session, "Pedestal")
        await _top(db_session, top, [base])
        await _top(db_session, paused, [base], is_active=False)

        response = await async_client.get("/api/v1/products", params={"per_page": 50})

        assert response.status_code == 200
        flags = {p["id"]: p["can_customize_base"] for p in response.json()["items"]}
        assert flags == {top.id: True, fixed.id: False, paused.id: False}

        detail = await async_client.get(f"/api/v1/products/{top.id}")
        assert detail.json()["can_customize_base"] is True

    @pytest.mark.asyncio
    async def test_public_top_lists_only_active_linked_bases(
        self, async_client: AsyncClient, db_session: AsyncSession
    ):
        category = await create_category(db_session)
        stool = await create_chair(db_session, category_id=category.id, slug="swap-stool")
        second = await _base(db_session, "Four Leg")
        first = await _base(db_session, "Pedestal")
        retired = await _base(db_session, "Retired", is_active=False)
        await _base(db_session, "Unlinked")
        await _top(db_session, stool, [first, second, retired], default_base_id=retired.id)

        response = await async_client.get("/api/v1/barstools/tops/swap-stool")

        assert response.status_code == 200
        data = response.json()
        assert [b["name"] for b in data["bases"]] == ["Pedestal", "Four Leg"]
        # An inactive default falls back to the first available base
        assert data["default_base_id"] == first.id
        assert data["product"]["slug"] == "swap-stool"

        listing = await async_client.get("/api/v1/barstools/tops")
        assert [t["product"]["slug"] for t in listing.json()] == ["swap-stool"]

    @pytest.mark.asyncio
    async def test_unknown_top_is_404(self, async_client: AsyncClient):
        response = await async_client.get("/api/v1/barstools/tops/nope")
        assert response.status_code == 404


@pytest.mark.integration
@pytest.mark.admin
class TestBarstoolAdmin:
    @pytest.mark.asyncio
    async def test_admin_builds_top_with_bases(
        self, async_client: AsyncClient, db_session: AsyncSession, admin_headers
    ):
        category = await create_category(db_session)
        stool = await create_chair(db_session, category_id=category.id)

        created = []
        for name, price in (("Pedestal", 1500), ("Four Leg", 0)):
            response = await async_client.post(
                "/api/v1/admin/barstools/bases",
                json={"name": name, "price_adjustment": price, "nudge_y": 3},
                headers=admin_headers,
            )
            assert response.status_code == 201
            created.append(response.json())
        assert created[0]["slug"] == "pedestal"

        response = await async_client.post(
            "/api/v1/admin/barstools/tops",
            json={
                "product_id": stool.id,
                "base_ids": [created[1]["id"], created[0]["id"]],
                "default_base_id": created[0]["id"],
            },
            headers=admin_headers,
        )
        assert response.status_code == 201
        top = response.json()
        assert top["base_ids"] == [created[1]["id"], created[0]["id"]]
        assert top["default_base_id"] == created[0]["id"]

        # Dropping the default base from the list moves the default to the first one left
        response = await async_client.put(
            f"/api/v1/admin/barstools/tops/{top['id']}",
            json={"base_ids": [created[1]["id"]]},
            headers=admin_headers,
        )
        assert response.status_code == 200
        assert response.json()["default_base_id"] == created[1]["id"]

        response = await async_client.post(
            "/api/v1/admin/barstools/tops",
            json={"product_id": stool.id},
            headers=admin_headers,
        )
        assert response.status_code in (400, 409)

        by_product = await async_client.get(
            f"/api/v1/admin/barstools/tops/by-product/{stool.id}", headers=admin_headers
        )
        assert by_product.json()["id"] == top["id"]

    @pytest.mark.asyncio
    async def test_deleting_base_unlinks_it(
        self, async_client: AsyncClient, db_session: AsyncSession, admin_headers
    ):
        category = await create_category(db_session)
        stool = await create_chair(db_session, category_id=category.id)
        base = await _base(db_session, "Pedestal")
        top = await _top(db_session, stool, [base], default_base_id=base.id)

        response = await async_client.delete(
            f"/api/v1/admin/barstools/bases/{base.id}", headers=admin_headers
        )

        assert response.status_code == 200
        assert await BarstoolService.customizable_product_ids(db_session, [stool.id]) == set()
        response = await async_client.get(
            f"/api/v1/admin/barstools/tops/{top.id}", headers=admin_headers
        )
        assert response.json()["base_ids"] == []
        assert response.json()["default_base_id"] is None

    @pytest.mark.asyncio
    async def test_rejects_unknown_base_ids(
        self, async_client: AsyncClient, db_session: AsyncSession, admin_headers
    ):
        category = await create_category(db_session)
        stool = await create_chair(db_session, category_id=category.id)

        response = await async_client.post(
            "/api/v1/admin/barstools/tops",
            json={"product_id": stool.id, "base_ids": [999999]},
            headers=admin_headers,
        )

        assert response.status_code in (400, 422)
