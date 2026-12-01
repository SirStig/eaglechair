"""
Admin image uploads produce responsive renditions

Every way an admin can add a site image must go through
media_service.store_image, so the frontend's .w{N}.webp / .full.webp URLs
exist from the moment the image is saved.
"""

import io

import pytest
from PIL import Image

from backend.models.company import AdminRole, AdminUser
from backend.services import media_service

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) test", "X-Session-Token": "s", "X-Admin-Token": "a"}


def _png_bytes(size=(1800, 1200)):
    buf = io.BytesIO()
    Image.new("RGB", size, (20, 90, 160)).save(buf, format="PNG")
    return buf.getvalue()


def _assert_renditions_exist(master):
    assert master.is_file()
    missing = [p.name for p in media_service.variant_paths(master) if not p.is_file()]
    assert not missing, f"missing renditions: {missing}"


@pytest.fixture
def as_editor(async_client):
    from backend.api.dependencies import authenticate_admin
    from tests.conftest import get_app

    app = get_app()
    admin = AdminUser(id=424243, username="upload-editor", email="upload@example.com",
                      role=AdminRole.EDITOR, is_active=True)
    app.dependency_overrides[authenticate_admin] = lambda: admin
    yield
    app.dependency_overrides.pop(authenticate_admin, None)


@pytest.mark.integration
@pytest.mark.admin
async def test_upload_route_writes_every_rendition(async_client, as_editor, tmp_path, monkeypatch):
    from backend.api.v1.routes.admin import upload

    monkeypatch.setattr(upload, "UPLOAD_BASE_DIR", tmp_path)

    response = await async_client.post(
        "/api/v1/admin/upload/image",
        files={"file": ("hero.png", _png_bytes(), "image/png")},
        data={"subfolder": "hero"},
        headers=UA,
    )

    assert response.status_code == 200, response.text
    url = response.json()["url"]
    assert url.startswith("/uploads/images/hero/")
    _assert_renditions_exist(tmp_path / url.removeprefix("/uploads/"))


@pytest.mark.integration
@pytest.mark.admin
async def test_tiff_upload_is_stored_as_jpeg_with_renditions(async_client, as_editor, tmp_path, monkeypatch):
    from backend.api.v1.routes.admin import upload

    monkeypatch.setattr(upload, "UPLOAD_BASE_DIR", tmp_path)
    buf = io.BytesIO()
    Image.new("RGB", (32, 24), (4, 5, 6)).save(buf, format="TIFF")
    response = await async_client.post(
        "/api/v1/admin/upload/image",
        files={"file": ("scan.tif", buf.getvalue(), "image/tiff")},
        data={"subfolder": "products"},
        headers=UA,
    )
    assert response.status_code == 200, response.text
    url = response.json()["url"]
    assert url.endswith(".jpg")
    _assert_renditions_exist(tmp_path / url.removeprefix("/uploads/"))


@pytest.mark.integration
@pytest.mark.admin
@pytest.mark.parametrize("name,content,mime", [
    ("chair.psd", b"8BPS" + b"\x00" * 24, "image/vnd.adobe.photoshop"),
    ("photo.heic", b"\x00\x00\x00\x18ftypheic" + b"\x00" * 16, "image/heic"),
])
async def test_psd_and_heic_need_imagemagick(async_client, as_editor, tmp_path, monkeypatch, name, content, mime):
    from backend.api.v1.routes.admin import upload
    from backend.services import image_convert_service

    monkeypatch.setattr(upload, "UPLOAD_BASE_DIR", tmp_path)
    monkeypatch.setattr(image_convert_service, "find_magick", lambda: None)
    response = await async_client.post(
        "/api/v1/admin/upload/image",
        files={"file": (name, content, mime)},
        data={"subfolder": "products"},
        headers=UA,
    )
    assert response.status_code == 400
    assert "ImageMagick" in response.text


@pytest.mark.integration
@pytest.mark.admin
async def test_pdf_illustrator_upload_is_rasterized(async_client, as_editor, tmp_path, monkeypatch):
    import fitz

    from backend.api.v1.routes.admin import upload

    monkeypatch.setattr(upload, "UPLOAD_BASE_DIR", tmp_path)
    doc = fitz.open()
    doc.new_page(width=80, height=60)
    data = doc.tobytes()
    doc.close()
    response = await async_client.post(
        "/api/v1/admin/upload/image",
        files={"file": ("logo.ai", data, "application/pdf")},
        data={"subfolder": "products"},
        headers=UA,
    )
    assert response.status_code == 200, response.text
    url = response.json()["url"]
    assert url.endswith((".jpg", ".png"))
    _assert_renditions_exist(tmp_path / url.removeprefix("/uploads/"))


@pytest.mark.integration
@pytest.mark.admin
async def test_cad_document_is_stored_unchanged(async_client, as_editor, tmp_path, monkeypatch):
    from backend.api.v1.routes.admin import upload

    monkeypatch.setattr(upload, "UPLOAD_BASE_DIR", tmp_path)
    body = b"AC1015 sample drawing"
    response = await async_client.post(
        "/api/v1/admin/upload/document",
        files={"file": ("plan.dwg", body, "application/octet-stream")},
        data={"subfolder": "drawings"},
        headers=UA,
    )
    assert response.status_code == 200, response.text
    url = response.json()["url"]
    assert url.endswith(".dwg")
    assert (tmp_path / url.removeprefix("/uploads/")).read_bytes() == body

