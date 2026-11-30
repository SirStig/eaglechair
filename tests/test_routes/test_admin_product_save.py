"""Admin product save: variation SKUs and dimension overrides.

Collected by pytest. Covers PATCH/POST/GET /api/v1/admin/products.
"""

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from tests.factories import create_category, create_chair, create_product_variation


def _message(response) -> str:
    body = response.json()
    return body.get("message") or body.get("detail") or ""


@pytest.mark.integration
@pytest.mark.asyncio
class TestAdminProductVariationSave:
    async def test_duplicate_sku_is_400_and_keeps_existing(
        self, async_client: AsyncClient, admin_headers, db_session: AsyncSession
    ):
        category = await create_category(db_session)
        other = await create_chair(db_session, category_id=category.id)
        await create_product_variation(db_session, other.id, sku="DUP-SKU")
        mine = await create_chair(db_session, category_id=category.id)
        keep = await create_product_variation(db_session, mine.id, sku="KEEP-SKU")

        response = await async_client.patch(
            f"/api/v1/admin/products/{mine.id}",
            json={
                "variations": [
                    {"id": keep.id, "sku": "KEEP-SKU"},
                    {"sku": "DUP-SKU", "name": "Should not save"},
                ]
            },
            headers=admin_headers,
        )

        assert response.status_code == 400
        assert "DUP-SKU" in _message(response)

        again = await async_client.get(
            f"/api/v1/admin/products/{mine.id}", headers=admin_headers
        )
        assert again.status_code == 200
        assert [v["sku"] for v in again.json()["variations"]] == ["KEEP-SKU"]

    async def test_blank_sku_does_not_delete_existing(
        self, async_client: AsyncClient, admin_headers, db_session: AsyncSession
    ):
        category = await create_category(db_session)
        product = await create_chair(db_session, category_id=category.id)
        keep = await create_product_variation(db_session, product.id, sku="KEEP-SKU")

        response = await async_client.patch(
            f"/api/v1/admin/products/{product.id}",
            json={
                "variations": [
                    {"id": keep.id, "sku": "  "},
                    {"sku": "", "name": "New row"},
                ]
            },
            headers=admin_headers,
        )

        assert response.status_code == 400
        assert "SKU" in _message(response)

        again = await async_client.get(
            f"/api/v1/admin/products/{product.id}", headers=admin_headers
        )
        assert again.status_code == 200
        assert [v["sku"] for v in again.json()["variations"]] == ["KEEP-SKU"]

    async def test_create_persists_variations_and_get_includes_overrides(
        self, async_client: AsyncClient, admin_headers, db_session: AsyncSession
    ):
        category = await create_category(db_session)
        response = await async_client.post(
            "/api/v1/admin/products",
            json={
                "name": "Override Chair",
                "model_number": "OV-1",
                "slug": "override-chair-ov-1",
                "category_id": None,
                "category_ids": [category.id],
                "variations": [
                    {
                        "sku": "OV-SKU",
                        "width": 18.5,
                        "depth": 20,
                        "height": 32,
                        "seat_width": 17,
                        "seat_depth": 16,
                        "seat_height": 19,
                        "arm_height": 25,
                        "back_height": 21,
                        "additional_dimensions": {"knee": 3},
                        "weight": 12,
                        "shipping_weight": 14,
                        "upholstery_amount": 1.5,
                        "upholstery_enabled": False,
                        "colors_enabled": True,
                        "laminates_enabled": False,
                    }
                ],
            },
            headers=admin_headers,
        )
        assert response.status_code == 201, response.text
        product_id = response.json()["id"]
        assert response.json()["category_id"] == category.id

        got = await async_client.get(
            f"/api/v1/admin/products/{product_id}", headers=admin_headers
        )
        assert got.status_code == 200
        variation = got.json()["variations"][0]
        assert variation["sku"] == "OV-SKU"
        assert variation["width"] == 18.5
        assert variation["depth"] == 20
        assert variation["height"] == 32
        assert variation["seat_width"] == 17
        assert variation["seat_depth"] == 16
        assert variation["seat_height"] == 19
        assert variation["arm_height"] == 25
        assert variation["back_height"] == 21
        assert variation["additional_dimensions"] == {"knee": 3}
        assert variation["weight"] == 12
        assert variation["shipping_weight"] == 14
        assert variation["upholstery_amount"] == 1.5
        assert variation["upholstery_enabled"] is False
        assert variation["colors_enabled"] is True
        assert variation["laminates_enabled"] is False

    async def test_create_without_category_names_the_field(
        self, async_client: AsyncClient, admin_headers
    ):
        response = await async_client.post(
            "/api/v1/admin/products",
            json={
                "name": "No Category",
                "model_number": "NC-1",
                "slug": "no-category-nc-1",
                "category_id": None,
            },
            headers=admin_headers,
        )
        assert response.status_code == 400
        assert "category" in _message(response).lower()
