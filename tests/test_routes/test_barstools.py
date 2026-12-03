"""
Test barstool base customization

Products in a category (or subcategory) with base_customizer on can swap
their base for any active base; per-product settings turn that on or off for
one product or narrow its bases. A chosen base must be one the product
offers; its price add-on lands in customization_cost, and a different base
is a different cart line.
"""

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.models.chair import BarstoolBase, BarstoolTop, BarstoolTopBase
from backend.models.quote import QuoteItem
from backend.services.barstool_service import BarstoolService
from backend.services.quote_service import QuoteService
from tests.factories import create_category, create_chair, create_product_subcategory


async def _base(db: AsyncSession, name: str, price: int = 0, **kwargs) -> BarstoolBase:
    base = BarstoolBase(
        name=name, slug=name.lower().replace(" ", "-"), price_adjustment=price, **kwargs
    )
    db.add(base)
    await db.flush()
    return base


async def _settings(db: AsyncSession, product, bases=(), **kwargs) -> BarstoolTop:
    top = BarstoolTop(product_id=product.id, nudge_y=0, **kwargs)
    db.add(top)
    await db.flush()
    for order, base in enumerate(bases):
        db.add(BarstoolTopBase(top_id=top.id, base_id=base.id, display_order=order))
    await db.commit()
    return top


async def _stool_category(db: AsyncSession, on=True):
    return await create_category(db, base_customizer=on)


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
class TestBarstoolScope:
    @pytest.mark.asyncio
    async def test_category_switch_and_overrides(self, db_session: AsyncSession):
        stools = await _stool_category(db_session)
        nested = await create_category(db_session, parent_id=stools.id)
        swivel = await create_product_subcategory(db_session, category_id=stools.id)
        fixed_sub = await create_product_subcategory(
            db_session, category_id=stools.id, base_customizer=False
        )
        chairs = await _stool_category(db_session, on=None)
        await _base(db_session, "Pedestal")

        in_category = await create_chair(db_session, category_id=stools.id)
        in_nested = await create_chair(db_session, category_id=nested.id)
        in_subcategory = await create_chair(db_session, category_id=stools.id, subcategory_id=swivel.id)
        in_off_subcategory = await create_chair(db_session, category_id=stools.id, subcategory_id=fixed_sub.id)
        opted_out = await create_chair(db_session, category_id=stools.id)
        elsewhere = await create_chair(db_session, category_id=chairs.id)
        opted_in = await create_chair(db_session, category_id=chairs.id)
        await _settings(db_session, opted_out, enabled=False)
        await _settings(db_session, opted_in, enabled=True)

        ids = [p.id for p in (
            in_category, in_nested, in_subcategory, in_off_subcategory, opted_out, elsewhere, opted_in
        )]
        assert await BarstoolService.customizable_product_ids(db_session, ids) == {
            in_category.id, in_nested.id, in_subcategory.id, opted_in.id
        }

    @pytest.mark.asyncio
    async def test_needs_an_active_base(self, db_session: AsyncSession):
        stools = await _stool_category(db_session)
        stool = await create_chair(db_session, category_id=stools.id)
        await _base(db_session, "Retired", is_active=False)

        assert await BarstoolService.customizable_product_ids(db_session, [stool.id]) == set()


@pytest.mark.integration
@pytest.mark.products
class TestBarstoolCart:
    @pytest.mark.asyncio
    async def test_cart_line_carries_base_cost_and_name(
        self, async_client: AsyncClient, db_session: AsyncSession, company_token
    ):
        category = await _stool_category(db_session)
        stool = await create_chair(db_session, category_id=category.id, base_price=20000)
        pedestal = await _base(db_session, "Pedestal", price=4500)
        await db_session.commit()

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
        category = await _stool_category(db_session)
        stool = await create_chair(db_session, category_id=category.id)
        pedestal = await _base(db_session, "Pedestal")
        four_leg = await _base(db_session, "Four Leg")
        await db_session.commit()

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
    @pytest.mark.parametrize("case", ["inactive", "not_in_list", "turned_off", "not_in_category"])
    async def test_rejects_unavailable_pairs(
        self, async_client: AsyncClient, db_session: AsyncSession, company_token, case
    ):
        category = await _stool_category(db_session, on=case != "not_in_category")
        stool = await create_chair(db_session, category_id=category.id)
        listed = await _base(db_session, "Listed", is_active=case != "inactive")
        loose = await _base(db_session, "Loose")
        if case == "not_in_list":
            await _settings(db_session, stool, [listed])
        if case == "turned_off":
            await _settings(db_session, stool, enabled=False)
        await db_session.commit()
        base_id = loose.id if case == "not_in_list" else listed.id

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
        category = await _stool_category(db_session)
        stool = await create_chair(db_session, category_id=category.id, base_price=10000)
        pedestal = await _base(db_session, "Pedestal", price=2500)
        await db_session.commit()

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
    async def test_guest_quote_rejects_base_outside_product_list(
        self, async_client: AsyncClient, db_session: AsyncSession, stub_emails
    ):
        category = await _stool_category(db_session)
        stool = await create_chair(db_session, category_id=category.id)
        await _settings(db_session, stool, [await _base(db_session, "Listed")])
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
    async def test_public_switch_off_hides_everything_but_admin(
        self, async_client: AsyncClient, db_session: AsyncSession, admin_headers, monkeypatch
    ):
        from backend.core.config import settings

        monkeypatch.setattr(settings, "BARSTOOL_CUSTOMIZER_PUBLIC", False)
        stools = await _stool_category(db_session)
        stool = await create_chair(db_session, category_id=stools.id, slug="hidden-stool")
        base = await _base(db_session, "Pedestal")
        await db_session.commit()

        detail = await async_client.get(f"/api/v1/products/{stool.id}")
        assert detail.json()["can_customize_base"] is False
        assert (await async_client.get("/api/v1/barstools/tops")).status_code == 404
        assert (await async_client.get("/api/v1/barstools/tops/hidden-stool")).status_code == 404
        with pytest.raises(Exception, match="not available"):
            await BarstoolService.resolve_base(db_session, stool.id, base.id)

        listing = (await async_client.get("/api/v1/admin/barstools/products", headers=admin_headers)).json()
        assert [r["product_id"] for r in listing["items"]] == [stool.id]
        assert listing["items"][0]["is_customizable"] is True

    @pytest.mark.asyncio
    async def test_products_flag_follows_categories(
        self, async_client: AsyncClient, db_session: AsyncSession
    ):
        stools = await _stool_category(db_session)
        swap = await create_chair(db_session, category_id=stools.id, name="Swap Stool")
        paused = await create_chair(db_session, category_id=stools.id, name="Paused Stool")
        fixed = await create_chair(db_session, name="Fixed Stool")
        await _base(db_session, "Pedestal")
        await _settings(db_session, paused, enabled=False)

        response = await async_client.get("/api/v1/products", params={"per_page": 50})

        assert response.status_code == 200
        flags = {p["id"]: p["can_customize_base"] for p in response.json()["items"]}
        assert flags == {swap.id: True, fixed.id: False, paused.id: False}

        detail = await async_client.get(f"/api/v1/products/{swap.id}")
        assert detail.json()["can_customize_base"] is True

    @pytest.mark.asyncio
    async def test_public_top_uses_all_active_bases_by_default(
        self, async_client: AsyncClient, db_session: AsyncSession
    ):
        stools = await _stool_category(db_session)
        await create_chair(db_session, category_id=stools.id, slug="swap-stool")
        await _base(db_session, "Pedestal", display_order=1)
        await _base(db_session, "Four Leg", display_order=2)
        await _base(db_session, "Retired", is_active=False)
        await db_session.commit()

        response = await async_client.get("/api/v1/barstools/tops/swap-stool")

        assert response.status_code == 200
        data = response.json()
        assert [b["name"] for b in data["bases"]] == ["Pedestal", "Four Leg"]
        assert data["default_base_id"] == data["bases"][0]["id"]

        listing = await async_client.get("/api/v1/barstools/tops")
        assert [t["product"]["slug"] for t in listing.json()] == ["swap-stool"]

    @pytest.mark.asyncio
    async def test_public_top_honors_product_base_list(
        self, async_client: AsyncClient, db_session: AsyncSession
    ):
        stools = await _stool_category(db_session)
        stool = await create_chair(db_session, category_id=stools.id, slug="swap-stool")
        second = await _base(db_session, "Four Leg")
        first = await _base(db_session, "Pedestal")
        retired = await _base(db_session, "Retired", is_active=False)
        await _base(db_session, "Unlisted")
        await _settings(db_session, stool, [first, second, retired], default_base_id=retired.id)

        data = (await async_client.get("/api/v1/barstools/tops/swap-stool")).json()

        assert [b["name"] for b in data["bases"]] == ["Pedestal", "Four Leg"]
        # An inactive default falls back to the first available base
        assert data["default_base_id"] == first.id

    @pytest.mark.asyncio
    async def test_unknown_top_is_404(self, async_client: AsyncClient):
        response = await async_client.get("/api/v1/barstools/tops/nope")
        assert response.status_code == 404


@pytest.mark.integration
@pytest.mark.admin
class TestBarstoolAdmin:
    @pytest.mark.asyncio
    async def test_category_switch_round_trips(
        self, async_client: AsyncClient, db_session: AsyncSession, admin_headers
    ):
        category = await create_category(db_session)
        subcategory = await create_product_subcategory(db_session, category_id=category.id)

        response = await async_client.put(
            f"/api/v1/admin/categories/{category.id}",
            json={"base_customizer": True},
            headers=admin_headers,
        )
        assert response.status_code == 200
        assert response.json()["base_customizer"] is True

        response = await async_client.put(
            f"/api/v1/admin/catalog/subcategories/{subcategory.id}",
            json={"base_customizer": False},
            headers=admin_headers,
        )
        assert response.status_code == 200

        listing = (await async_client.get("/api/v1/admin/categories", headers=admin_headers)).json()
        row = next(c for c in listing if c["id"] == category.id)
        assert row["base_customizer"] is True
        assert row["subcategories"][0]["base_customizer"] is False

    @pytest.mark.asyncio
    async def test_lists_category_products_and_saves_overrides(
        self, async_client: AsyncClient, db_session: AsyncSession, admin_headers
    ):
        stools = await _stool_category(db_session)
        stool = await create_chair(db_session, category_id=stools.id, name="Aria Stool")
        other = await create_chair(db_session, name="Side Chair")
        pedestal = await _base(db_session, "Pedestal")
        four_leg = await _base(db_session, "Four Leg")
        await db_session.commit()

        listing = (await async_client.get(
            "/api/v1/admin/barstools/products", headers=admin_headers
        )).json()
        assert [r["product_id"] for r in listing["items"]] == [stool.id]
        row = listing["items"][0]
        assert row["enabled"] is None
        assert row["category_source"] == stools.name
        assert row["is_customizable"] is True
        assert stools.name in listing["enabled_categories"]

        response = await async_client.put(
            f"/api/v1/admin/barstools/products/{stool.id}",
            json={"base_ids": [four_leg.id, pedestal.id], "default_base_id": pedestal.id, "nudge_y": 4},
            headers=admin_headers,
        )
        assert response.status_code == 200
        saved = response.json()
        assert saved["base_ids"] == [four_leg.id, pedestal.id]
        assert saved["default_base_id"] == pedestal.id

        # Back to "every base, follow the category": the product keeps no settings row
        response = await async_client.put(
            f"/api/v1/admin/barstools/products/{stool.id}",
            json={"base_ids": [], "default_base_id": None, "nudge_y": 0},
            headers=admin_headers,
        )
        assert response.json()["base_ids"] == []
        rows = (await db_session.execute(
            select(BarstoolTop).where(BarstoolTop.product_id == stool.id)
        )).scalars().all()
        assert rows == []

        # A product outside the categories can be turned on by itself
        response = await async_client.put(
            f"/api/v1/admin/barstools/products/{other.id}",
            json={"enabled": True},
            headers=admin_headers,
        )
        assert response.json()["is_customizable"] is True
        listing = (await async_client.get(
            "/api/v1/admin/barstools/products", params={"search": "side"}, headers=admin_headers
        )).json()
        assert [r["product_id"] for r in listing["items"]] == [other.id]

    @pytest.mark.asyncio
    async def test_admin_creates_bases(
        self, async_client: AsyncClient, admin_headers
    ):
        response = await async_client.post(
            "/api/v1/admin/barstools/bases",
            json={"name": "Pedestal", "price_adjustment": 1500, "nudge_y": 3},
            headers=admin_headers,
        )
        assert response.status_code == 201
        assert response.json()["slug"] == "pedestal"
        assert response.json()["scale"] == 100

        response = await async_client.put(
            f"/api/v1/admin/barstools/bases/{response.json()['id']}",
            json={"scale": 140, "nudge_x": -6},
            headers=admin_headers,
        )
        assert (response.json()["scale"], response.json()["nudge_x"], response.json()["nudge_y"]) == (140, -6, 3)

        response = await async_client.post(
            "/api/v1/admin/barstools/bases",
            json={"name": "Huge", "scale": 900},
            headers=admin_headers,
        )
        assert response.status_code == 422

    @pytest.mark.asyncio
    async def test_top_photo_and_placement(
        self, async_client: AsyncClient, db_session: AsyncSession, admin_headers
    ):
        stools = await _stool_category(db_session)
        stool = await create_chair(db_session, category_id=stools.id, slug="placed-stool")
        await _base(db_session, "Pedestal")
        await db_session.commit()

        response = await async_client.put(
            f"/api/v1/admin/barstools/products/{stool.id}",
            json={"photo_url": "/uploads/images/barstools/seat.jpg", "scale": 70, "nudge_x": 5, "nudge_y": -3},
            headers=admin_headers,
        )
        assert response.status_code == 200
        saved = response.json()
        assert saved["photo_url"] == "/uploads/images/barstools/seat.jpg"
        assert (saved["scale"], saved["nudge_x"], saved["nudge_y"]) == (70, 5, -3)

        public = (await async_client.get("/api/v1/barstools/tops/placed-stool")).json()
        assert public["photo_url"] == "/uploads/images/barstools/seat.jpg"
        assert (public["scale"], public["nudge_x"]) == (70, 5)
        assert {"scale", "nudge_x", "nudge_y"} <= set(public["bases"][0])

        # A size change alone is the product's own setting and keeps the row
        response = await async_client.put(
            f"/api/v1/admin/barstools/products/{stool.id}",
            json={"photo_url": None, "nudge_x": 0, "nudge_y": 0},
            headers=admin_headers,
        )
        assert response.json()["scale"] == 70
        response = await async_client.put(
            f"/api/v1/admin/barstools/products/{stool.id}",
            json={"scale": 100},
            headers=admin_headers,
        )
        rows = (await db_session.execute(
            select(BarstoolTop).where(BarstoolTop.product_id == stool.id)
        )).scalars().all()
        assert rows == []

    @pytest.mark.asyncio
    async def test_batch_edits_products_and_bases(
        self, async_client: AsyncClient, db_session: AsyncSession, admin_headers
    ):
        stools = await _stool_category(db_session)
        open_stool = await create_chair(db_session, category_id=stools.id, name="Open")
        listed = await create_chair(db_session, category_id=stools.id, name="Listed")
        pedestal = await _base(db_session, "Pedestal")
        four_leg = await _base(db_session, "Four Leg")
        wood = await _base(db_session, "Wood")
        await _settings(db_session, listed, [pedestal, four_leg])
        await db_session.commit()

        listing = (await async_client.get("/api/v1/admin/barstools/products", headers=admin_headers)).json()
        assert listing["public_enabled"] is True

        response = await async_client.post(
            "/api/v1/admin/barstools/products/batch",
            json={"product_ids": [open_stool.id, listed.id], "remove_base_ids": [pedestal.id]},
            headers=admin_headers,
        )
        assert response.status_code == 200
        assert response.json()["updated"] == 2
        rows = {
            row["product_id"]: row["base_ids"]
            for row in (await async_client.get("/api/v1/admin/barstools/products", headers=admin_headers)).json()["items"]
        }
        assert rows[open_stool.id] == [four_leg.id, wood.id]
        assert rows[listed.id] == [four_leg.id]

        response = await async_client.post(
            "/api/v1/admin/barstools/products/batch",
            json={"product_ids": [listed.id], "remove_base_ids": [four_leg.id]},
            headers=admin_headers,
        )
        assert response.status_code == 422
        still = (await async_client.get(
            f"/api/v1/admin/barstools/products/{listed.id}", headers=admin_headers
        )).json()
        assert still["base_ids"] == [four_leg.id]

        response = await async_client.post(
            "/api/v1/admin/barstools/products/batch",
            json={"product_ids": [open_stool.id, listed.id], "button": "off", "bases": "all"},
            headers=admin_headers,
        )
        assert response.status_code == 200
        off = (await async_client.get(
            f"/api/v1/admin/barstools/products/{listed.id}", headers=admin_headers
        )).json()
        assert off["enabled"] is False
        assert off["base_ids"] == []

        response = await async_client.post(
            "/api/v1/admin/barstools/bases/batch",
            json={"base_ids": [wood.id], "is_active": False},
            headers=admin_headers,
        )
        assert response.status_code == 200
        bases = (await async_client.get("/api/v1/admin/barstools/bases", headers=admin_headers)).json()
        assert next(base["is_active"] for base in bases if base["id"] == wood.id) is False

        response = await async_client.post(
            "/api/v1/admin/barstools/bases/batch",
            json={"base_ids": [wood.id], "delete": True},
            headers=admin_headers,
        )
        assert response.status_code == 200
        bases = (await async_client.get("/api/v1/admin/barstools/bases", headers=admin_headers)).json()
        assert wood.id not in {base["id"] for base in bases}

    @pytest.mark.asyncio
    async def test_deleting_base_unlinks_it(
        self, async_client: AsyncClient, db_session: AsyncSession, admin_headers
    ):
        category = await create_category(db_session)
        stool = await create_chair(db_session, category_id=category.id)
        base = await _base(db_session, "Pedestal")
        await _settings(db_session, stool, [base], enabled=True, default_base_id=base.id)

        response = await async_client.delete(
            f"/api/v1/admin/barstools/bases/{base.id}", headers=admin_headers
        )

        assert response.status_code == 200
        assert await BarstoolService.customizable_product_ids(db_session, [stool.id]) == set()
        settings = (await async_client.get(
            f"/api/v1/admin/barstools/products/{stool.id}", headers=admin_headers
        )).json()
        assert settings["base_ids"] == []
        assert settings["default_base_id"] is None

    @pytest.mark.asyncio
    async def test_rejects_unknown_base_ids(
        self, async_client: AsyncClient, db_session: AsyncSession, admin_headers
    ):
        stool = await create_chair(db_session)

        response = await async_client.put(
            f"/api/v1/admin/barstools/products/{stool.id}",
            json={"base_ids": [999999]},
            headers=admin_headers,
        )

        assert response.status_code in (400, 422)
