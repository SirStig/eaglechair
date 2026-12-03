"""Blank optional codes are stored as NULL, so more than one can be left empty.

The admin editors send JSON bodies with "" for an empty code field. MySQL's
unique index allows many NULLs but only one "", which broke saving a second
finish without a code ("This record already exists").
"""

import pytest
from httpx import AsyncClient


@pytest.mark.integration
@pytest.mark.asyncio
async def test_two_finishes_can_omit_a_code(async_client: AsyncClient, admin_headers):
    first = await async_client.post(
        "/api/v1/admin/finishes",
        json={"name": "Clear Coat Steel", "finish_code": "  ", "image_url": ""},
        headers=admin_headers,
    )
    second = await async_client.post(
        "/api/v1/admin/finishes",
        json={"name": "Chrome", "finish_code": ""},
        headers=admin_headers,
    )

    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    assert first.json()["finish_code"] is None
    assert second.json()["finish_code"] is None

    updated = await async_client.put(
        f"/api/v1/admin/finishes/{second.json()['id']}",
        json={"name": "Chrome Plated", "finish_code": ""},
        headers=admin_headers,
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["finish_code"] is None


@pytest.mark.integration
@pytest.mark.asyncio
async def test_duplicate_finish_code_names_the_owner(
    async_client: AsyncClient, admin_headers
):
    first = await async_client.post(
        "/api/v1/admin/finishes",
        json={"name": "Walnut", "finish_code": "WN-1"},
        headers=admin_headers,
    )
    assert first.status_code == 201, first.text

    clash = await async_client.post(
        "/api/v1/admin/finishes",
        json={"name": "Dark Walnut", "finish_code": " WN-1 "},
        headers=admin_headers,
    )
    assert clash.status_code == 409
    assert "Walnut" in clash.text

    # Saving a finish with its own code is not a clash
    same = await async_client.put(
        f"/api/v1/admin/finishes/{first.json()['id']}",
        json={"finish_code": "WN-1", "description": "Walnut stain"},
        headers=admin_headers,
    )
    assert same.status_code == 200, same.text


@pytest.mark.integration
@pytest.mark.asyncio
async def test_two_colors_and_upholsteries_can_omit_a_code(
    async_client: AsyncClient, admin_headers
):
    for name in ("Black", "Grey"):
        res = await async_client.post(
            "/api/v1/admin/colors",
            json={"name": name, "color_code": ""},
            headers=admin_headers,
        )
        assert res.status_code in (200, 201), res.text
        assert res.json()["color_code"] is None

    for name in ("Vinyl A", "Vinyl B"):
        res = await async_client.post(
            "/api/v1/admin/upholsteries",
            json={"name": name, "material_type": "Vinyl", "material_code": ""},
            headers=admin_headers,
        )
        assert res.status_code == 201, res.text
        assert res.json()["material_code"] is None
