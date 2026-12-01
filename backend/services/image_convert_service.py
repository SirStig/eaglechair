"""Flatten uploads Pillow cannot open.

ImageMagick is the fallback for camera RAW, EPS, PSD, HEIC, and AVIF when the
admin browser did not already convert them. PDF and SVG never go through it.
Illustrator files that are PDFs are rasterized with PyMuPDF instead.
"""

import logging
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

logger = logging.getLogger(__name__)

MAGICK_MISSING = (
    "This file needs ImageMagick on the server. The browser can convert "
    "JPEG, PNG, WebP, GIF, SVG, BMP, AVIF, ICO, TIFF, HEIC, PSD, and PDF-based Illustrator files."
)

_RAW_EXT = {".cr2", ".nef", ".arw", ".dng", ".raf"}
_MAGICK_EXT = {".psd", ".psb", ".heic", ".heif", ".avif", ".eps", ".ai", *_RAW_EXT}
_PILLOW_EXT = {".tif": ".tif", ".tiff": ".tiff", ".bmp": ".bmp"}
_WEB_EXT = {
    "png": ".png",
    "jpeg": ".jpg",
    "gif": ".gif",
    "webp": ".webp",
    "svg": ".svg",
}


class MagickUnavailable(RuntimeError):
    """ImageMagick is not installed."""


def find_magick() -> str | None:
    return shutil.which("magick") or shutil.which("convert")


def magick_argv(binary: str, source: Path, dest: Path) -> list[str]:
    """Fixed argument list. Paths are server temp files, never the upload name."""
    return [
        binary,
        str(source),
        "-limit", "memory", "512MiB",
        "-limit", "map", "1GiB",
        "-limit", "time", "120",
        "-auto-orient",
        "-background", "none",
        "-flatten",
        "-resize", "16000x16000>",
        f"PNG:{dest}",
    ]


def _sniff(content: bytes) -> str:
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if content.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if content.startswith((b"GIF87a", b"GIF89a")):
        return "gif"
    if content.startswith(b"RIFF") and b"WEBP" in content[:12]:
        return "webp"
    if content.startswith(b"8BPS"):
        return "psd"
    if content.startswith((b"II*\x00", b"MM\x00*")):
        return "tiff"
    if content.startswith(b"BM"):
        return "bmp"
    if len(content) >= 12 and content[4:8] == b"ftyp":
        brand = content[8:12].lower()
        if brand in (b"avif", b"avis"):
            return "avif"
        if brand in (b"heic", b"heix", b"heif", b"mif1", b"msf1"):
            return "heif"
    if content.startswith(b"%PDF"):
        return "pdf"
    if content.startswith(b"%!PS") or content.startswith(b"\xc5\xd0\xd3\xc6"):
        return "eps"
    start = content.lstrip()[:300].lower()
    if b"<svg" in start:
        return "svg"
    return ""


def classify_upload(content: bytes, filename: str) -> tuple[str, str]:
    """
    (handler, extension) for an image upload.

    handler is web, pillow, magick, illustrator, or reject.
    """
    ext = Path(filename or "").suffix.lower()
    kind = _sniff(content)
    if kind in _WEB_EXT:
        return "web", _WEB_EXT[kind]
    if kind == "tiff":
        return "pillow", ".tif" if ext != ".tiff" else ".tiff"
    if kind == "bmp":
        return "pillow", ".bmp"
    if kind == "pdf":
        return ("illustrator", ".ai") if ext == ".ai" else ("reject", "")
    if kind in {"psd", "heif", "avif", "eps"} or ext in _MAGICK_EXT:
        stored = ext if ext in _MAGICK_EXT else {
            "psd": ".psd",
            "heif": ".heic",
            "avif": ".avif",
            "eps": ".eps",
        }.get(kind, ".psd")
        return "magick", stored
    if ext in _PILLOW_EXT:
        return "pillow", _PILLOW_EXT[ext]
    if ext in {".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg"}:
        return "web", ".jpg" if ext == ".jpeg" else ext
    return "reject", ""


def convert_with_imagemagick(content: bytes) -> tuple[bytes, str]:
    """Flatten `content` to PNG, or JPEG when the result has no alpha."""
    from backend.services import media_service

    binary = find_magick()
    if not binary:
        raise MagickUnavailable(MAGICK_MISSING)

    fd, src_name = tempfile.mkstemp(prefix="ecimg-")
    os.close(fd)
    source = Path(src_name)
    dest = Path(src_name + ".png")
    try:
        source.write_bytes(content)
        proc = subprocess.run(
            magick_argv(binary, source, dest),
            capture_output=True,
            timeout=120,
            check=False,
        )
        if proc.returncode != 0 or not dest.is_file() or dest.stat().st_size == 0:
            detail = (proc.stderr or proc.stdout or b"").decode("utf-8", "replace")[:400]
            logger.warning("ImageMagick failed: %s", detail)
            raise RuntimeError(detail or "ImageMagick failed")
        png = dest.read_bytes()
    finally:
        source.unlink(missing_ok=True)
        dest.unlink(missing_ok=True)
    return media_service._convert_to_web_safe(png)


def rasterize_illustrator(content: bytes) -> tuple[bytes, str]:
    """First page of a PDF-based .ai file. Does not invoke ImageMagick."""
    import fitz

    from backend.services import media_service

    with fitz.open(stream=content, filetype="pdf") as doc:
        if doc.needs_pass or doc.page_count == 0:
            raise ValueError("Illustrator file has no pages")
        page = doc[0]
        longest = max(page.rect.width, page.rect.height, 1)
        scale = min(2, 16000 / longest)
        pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=True)
        png = pix.tobytes("png")
    return media_service._convert_to_web_safe(png)
