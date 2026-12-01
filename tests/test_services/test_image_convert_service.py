"""ImageMagick fallback: fixed argv, and a real flatten when the binary exists."""

import io
import shutil

import pytest
from PIL import Image

from backend.services import image_convert_service

pytestmark = pytest.mark.unit


def test_magick_argv_is_a_fixed_list_with_no_shell():
    argv = image_convert_service.magick_argv(
        "/usr/bin/magick",
        image_convert_service.Path("/tmp/ecimg-source"),
        image_convert_service.Path("/tmp/ecimg-source.png"),
    )
    assert argv[0] == "/usr/bin/magick"
    assert "-flatten" in argv
    assert argv[-1] == "PNG:/tmp/ecimg-source.png"
    assert all(isinstance(part, str) for part in argv)
    assert not any(token in part for part in argv for token in (";", "|", "`", "$("))


def test_classify_sends_psd_and_heic_to_magick_and_ai_pdf_to_fitz():
    assert image_convert_service.classify_upload(b"8BPS\x00\x00", "chair.psd")[0] == "magick"
    heic = b"\x00\x00\x00\x18ftypheic" + b"\x00" * 8
    assert image_convert_service.classify_upload(heic, "photo.heic")[0] == "magick"
    assert image_convert_service.classify_upload(b"%PDF-1.6\n", "logo.ai") == ("illustrator", ".ai")
    assert image_convert_service.classify_upload(b"%PDF-1.6\n", "spec.pdf")[0] == "reject"
    assert image_convert_service.classify_upload(b"<svg xmlns='http://www.w3.org/2000/svg'/>", "mark.svg")[0] == "web"


def test_convert_without_magick_raises(monkeypatch):
    monkeypatch.setattr(image_convert_service.shutil, "which", lambda _name: None)
    with pytest.raises(image_convert_service.MagickUnavailable, match="ImageMagick"):
        image_convert_service.convert_with_imagemagick(b"8BPS")


@pytest.mark.skipif(
    not shutil.which("magick") and not shutil.which("convert"),
    reason="ImageMagick not installed",
)
def test_magick_flattens_a_tiff_when_installed():
    buf = io.BytesIO()
    Image.new("RGBA", (12, 8), (255, 0, 0, 128)).save(buf, format="TIFF")
    out, ext = image_convert_service.convert_with_imagemagick(buf.getvalue())
    assert ext == ".png"
    with Image.open(io.BytesIO(out)) as img:
        assert img.size == (12, 8)
        assert img.mode == "RGBA"
