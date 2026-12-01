"""
Upload Routes - API v1

Handles file uploads (images, documents, etc.)
"""

import logging
import mimetypes
import re
import secrets
import time
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from backend.api.dependencies import get_current_admin
from backend.core.config import settings
from backend.database.base import get_db
from backend.services import document_library_service, image_convert_service, media_library_service, media_service

logger = logging.getLogger(__name__)

router = APIRouter(tags=["Upload"])

# Base upload directory
# For production with separated server directories:
# Backend: /home/dh_wmujeb/api.eaglechair.com
# Frontend: /home/dh_wmujeb/joshua.eaglechair.com
# Files need to be uploaded to frontend's uploads directory
# In dev: Use project root /uploads (where main.py serves from)
# In prod: Use FRONTEND_PATH from settings + /uploads
def get_upload_base_dir() -> Path:
    """Get the base upload directory path for dev/prod"""
    frontend_path = Path(settings.FRONTEND_PATH)
    
    # If FRONTEND_PATH is an absolute path (production), use it + /uploads
    if frontend_path.is_absolute():
        # Production: Frontend is in separate directory, uploads go to frontend/uploads
        uploads_path = frontend_path / "uploads"
        logger.info(f"Using production upload path: {uploads_path}")
        return uploads_path
    
    # Development: Use project root /uploads (where main.py serves from)
    # upload.py is at: backend/api/v1/routes/admin/upload.py
    # main.py is at: backend/main.py
    # main.py uses: Path(__file__).parent.parent / "uploads" = project_root/uploads
    # So from upload.py we need to go: admin -> routes -> v1 -> api -> backend -> project_root
    current_file = Path(__file__).resolve()
    # Go up 6 levels: admin -> routes -> v1 -> api -> backend -> project_root
    project_root = current_file.parent.parent.parent.parent.parent.parent
    uploads_path = project_root / "uploads"
    logger.info(f"Using development upload path: {uploads_path}")
    return uploads_path

UPLOAD_BASE_DIR = get_upload_base_dir()

# Allowed file types with MIME type mapping
ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg"}
ALLOWED_IMAGE_MIMES = {
    "image/jpeg", "image/jpg", "image/png", "image/gif", 
    "image/webp", "image/svg+xml"
}

# CAD and spreadsheets are stored as the original file. Their bytes have no
# reliable shared magic, so the extension allowlist is what admits them.
RELAXED_DOCUMENT_EXTENSIONS = {".dwg", ".dxf", ".skp", ".rfa", ".xls", ".xlsx", ".csv"}
ALLOWED_DOCUMENT_EXTENSIONS = {".pdf", ".doc", ".docx", ".zip", *RELAXED_DOCUMENT_EXTENSIONS}
ALLOWED_DOCUMENT_MIMES = {
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/zip"
}

MAX_FILE_SIZE = 50 * 1024 * 1024  # 50MB
MAX_PDF_SIZE = 1 * 1024 * 1024 * 1024  # 1GB for PDFs


def sanitize_filename(filename: str) -> str:
    """
    Sanitize filename to prevent path traversal attacks.
    
    Args:
        filename: Original filename
        
    Returns:
        Sanitized filename safe for use in file paths
    """
    # Remove any path components (path traversal protection)
    filename = Path(filename).name
    
    # Remove leading dots and slashes
    filename = filename.lstrip('.\\/')
    
    # Remove or replace dangerous characters
    dangerous_chars = ['..', '/', '\\', '<', '>', ':', '"', '|', '?', '*']
    for char in dangerous_chars:
        filename = filename.replace(char, '_')
    
    return filename


def sanitize_subfolder(subfolder: str) -> str:
    """
    Sanitize subfolder name to prevent path traversal.
    
    Args:
        subfolder: Subfolder name
        
    Returns:
        Sanitized subfolder name
    """
    # Remove path components
    subfolder = Path(subfolder).name
    
    # Only allow alphanumeric, dash, and underscore
    subfolder = "".join(c for c in subfolder if c.isalnum() or c in "-_")
    
    return subfolder or "default"


MIME_TO_IMAGE_EXT = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "image/svg+xml": ".svg",
}


def detect_mime_from_content(content: bytes, filename: str) -> str | None:
    if content.startswith(b'\x89PNG\r\n\x1a\n'):
        return "image/png"
    if content.startswith(b'\xff\xd8\xff'):
        return "image/jpeg"
    if content.startswith(b'GIF87a') or content.startswith(b'GIF89a'):
        return "image/gif"
    if content.startswith(b'RIFF') and b'WEBP' in content[:12]:
        return "image/webp"
    if content.startswith(b'%PDF'):
        return "application/pdf"
    if content.startswith(b'PK\x03\x04'):
        return "application/vnd.openxmlformats-officedocument.wordprocessingml.document" if filename.lower().endswith('.docx') else "application/zip"
    if content.startswith(b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1'):
        return "application/msword"
    content_start = content.lstrip()
    if content_start.startswith(b'\xef\xbb\xbf'):
        content_start = content_start[3:]
    if content_start.startswith(b'<?xml') or content_start.startswith(b'<svg') or content_start.startswith(b'<!DOCTYPE'):
        return "image/svg+xml"
    detected, _ = mimetypes.guess_type(filename)
    return detected


def validate_mime_type(content: bytes, expected_mimes: set, filename: str) -> bool:
    detected_mime = detect_mime_from_content(content, filename)
    return detected_mime in expected_mimes if detected_mime else False


def process_image_to_webp(content: bytes, mime_type: str) -> tuple[bytes, str]:
    """
    Compress and convert an image to a single WebP (no variants).

    SVG and GIF are returned unchanged. Returns (processed_bytes, new_extension).
    Kept for scripts; the upload route uses media_service.store_image.
    """
    if mime_type in ("image/svg+xml", "image/gif"):
        ext = ".svg" if mime_type == "image/svg+xml" else ".gif"
        return content, ext
    try:
        return media_service.encode_master(content), ".webp"
    except Exception as exc:
        logger.warning(f"Image processing failed, storing original: {exc}")
        return content, MIME_TO_IMAGE_EXT.get(mime_type, ".jpg")


def unique_stem(base_name: str) -> str:
    """Timestamp + random suffix so two uploads in the same second never collide."""
    return f"{base_name}_{int(time.time())}_{secrets.token_hex(3)}"


def stored_base_name(filename: str) -> str:
    """Upload base name: the original name without extension, path or unsafe characters."""
    base_name = Path(sanitize_filename(filename or "file")).stem
    # Drop the timestamp / random suffix an earlier upload added (replacing keeps the name tidy)
    base_name = re.sub(r"(_\d{9,11})(_[0-9a-f]{6})?$", "", base_name)
    return "".join(c for c in base_name if c.isalnum() or c in "-_") or "file"


async def store_uploaded_image(
    content: bytes, filename: str, content_type: str | None, subfolder: str, base_name: str | None = None
) -> tuple[str, int]:
    """
    Validate an image upload and store it (full-resolution original plus
    renditions) under images/<subfolder> with a unique name.
    Returns (url, bytes written). Raises HTTPException(400) for bad input.
    """
    if len(content) < 1:
        raise HTTPException(status_code=400, detail="File is empty")
    if len(content) > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=400,
            detail=f"File too large. Maximum size: {MAX_FILE_SIZE / 1024 / 1024}MB"
        )

    handler, file_ext = image_convert_service.classify_upload(content, filename or "")
    if handler == "reject" or not file_ext:
        logger.warning(
            f"Image upload rejected: len={len(content)}, content_type={content_type}, "
            f"filename={filename}, first_bytes={content[:16].hex()}"
        )
        raise HTTPException(
            status_code=400,
            detail=f"Invalid file type. Allowed: {', '.join(sorted(ALLOWED_IMAGE_EXTENSIONS))} "
            "plus TIFF, BMP, HEIC, AVIF, PSD, Illustrator, EPS, and camera RAW"
        )
    if handler == "magick":
        try:
            content, file_ext = await run_in_threadpool(image_convert_service.convert_with_imagemagick, content)
        except image_convert_service.MagickUnavailable as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            logger.warning(f"ImageMagick conversion failed for {filename}: {exc}")
            raise HTTPException(
                status_code=400,
                detail="Could not convert this file. Export a JPEG or PNG and upload that."
            ) from exc
    elif handler == "illustrator":
        try:
            content, file_ext = await run_in_threadpool(image_convert_service.rasterize_illustrator, content)
        except Exception as exc:
            logger.warning(f"Illustrator rasterize failed for {filename}: {exc}")
            raise HTTPException(
                status_code=400,
                detail="Could not read this Illustrator file. Export a JPEG or PNG and upload that."
            ) from exc

    subfolder = sanitize_subfolder(subfolder)
    base_name = stored_base_name(base_name or filename or "image")

    upload_dir = UPLOAD_BASE_DIR / "images" / subfolder
    if not upload_dir.resolve().is_relative_to(UPLOAD_BASE_DIR.resolve()):
        raise HTTPException(status_code=400, detail="Invalid upload path")

    # Keep the full-resolution original and write progressive WebP renditions
    # (SVG/GIF kept as-is). Pillow is CPU-bound, so keep it off the event loop.
    file_path, processed_size = await run_in_threadpool(
        media_service.store_image, content, upload_dir, unique_stem(base_name), file_ext
    )
    return f"/uploads/images/{subfolder}/{file_path.name}", processed_size


async def store_uploaded_document(
    content: bytes, filename: str, subfolder: str, base_name: str | None = None
) -> str:
    """
    Validate a document upload and store it under documents/<subfolder> with
    a unique name. Returns its URL. Raises HTTPException(400) for bad input.
    """
    sanitized_filename = sanitize_filename(filename or "")
    if not sanitized_filename:
        raise HTTPException(status_code=400, detail="Filename is required")
    file_ext = Path(sanitized_filename).suffix.lower()
    if file_ext not in ALLOWED_DOCUMENT_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid file type. Allowed: {', '.join(sorted(ALLOWED_DOCUMENT_EXTENSIONS))}"
        )
    max_size = MAX_PDF_SIZE if file_ext == ".pdf" else MAX_FILE_SIZE
    if len(content) > max_size:
        raise HTTPException(
            status_code=400,
            detail=f"File too large. Maximum size: {max_size / 1024 / 1024}MB"
        )
    # PDF, Word, and ZIP are checked against their magic bytes. CAD and
    # spreadsheet originals have no shared signature, so the extension is enough.
    if file_ext not in RELAXED_DOCUMENT_EXTENSIONS and not validate_mime_type(
        content, ALLOWED_DOCUMENT_MIMES, sanitized_filename
    ):
        raise HTTPException(status_code=400, detail="File content does not match declared file type")

    subfolder = sanitize_subfolder(subfolder)
    upload_dir = UPLOAD_BASE_DIR / "documents" / subfolder
    if not upload_dir.resolve().is_relative_to(UPLOAD_BASE_DIR.resolve()):
        raise HTTPException(status_code=400, detail="Invalid upload path")
    upload_dir.mkdir(parents=True, exist_ok=True)
    name = f"{unique_stem(stored_base_name(base_name or sanitized_filename))}{file_ext}"
    await run_in_threadpool((upload_dir / name).write_bytes, content)
    return f"/uploads/documents/{subfolder}/{name}"


class DeleteImageRequest(BaseModel):
    """Request to delete an image"""
    url: str
    # Delete even when records still reference the image
    force: bool = False


@router.get(
    "/images",
    summary="List uploaded images",
    description="Media library: uploaded originals with the records that use them (Admin only)"
)
async def list_media_images(
    q: str = Query("", max_length=200, description="Search filename, folder, or the product/record using it"),
    folder: str = Query("", max_length=100),
    usage: str = Query("all", pattern="^(all|used|unused)$"),
    used_by_type: str = Query("", max_length=100, description="Only images used by this record type, e.g. Product"),
    page: int = Query(1, ge=1),
    page_size: int = Query(60, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_admin = Depends(get_current_admin)
):
    return await media_library_service.list_images(
        db,
        UPLOAD_BASE_DIR,
        q=q,
        folder=sanitize_subfolder(folder) if folder else "",
        usage=usage,
        used_by_type=used_by_type,
        page=page,
        page_size=page_size,
    )


@router.post(
    "/image",
    summary="Upload an image",
    description="Upload an image file to the server (Admin only)"
)
async def upload_image(
    file: UploadFile = File(...),
    subfolder: str = Form("products"),
    current_admin = Depends(get_current_admin)
):
    """
    Upload an image file.
    
    **Admin only** - Requires admin authentication.
    
    - **file**: The image file to upload
    - **subfolder**: Subfolder to organize images (e.g., 'products', 'team', 'hero')
    - **filename**: Optional custom filename (will be sanitized)
    """
    try:
        content = await file.read()
        url_path, processed_size = await store_uploaded_image(
            content, file.filename or "", file.content_type, subfolder
        )
        filename = url_path.rsplit("/", 1)[-1]

        original_kb = len(content) // 1024
        processed_kb = processed_size // 1024
        logger.info(
            f"Image uploaded: {url_path} "
            f"({original_kb}KB → {processed_kb}KB) by admin {current_admin.id}"
        )

        return {
            "success": True,
            "url": url_path,
            "filename": filename,
            "size": processed_size,
            "original_size": len(content),
            "message": "Image uploaded successfully"
        }
        
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Image upload failed: {str(e)}")
        raise HTTPException(status_code=500, detail="Upload failed")


@router.delete(
    "/image",
    summary="Delete an image",
    description="Delete an image file from the server (Admin only)"
)
async def delete_image(
    request: DeleteImageRequest,
    db: AsyncSession = Depends(get_db),
    current_admin = Depends(get_current_admin)
):
    """
    Delete an image file.
    
    **Admin only** - Requires admin authentication.
    """
    try:
        url_path = request.url.strip()
        file_path = media_service.resolve_uploaded_image_path(url_path, UPLOAD_BASE_DIR)
        if file_path is None:
            raise HTTPException(status_code=400, detail="Invalid file path")
        if not request.force:
            used_by = (await media_library_service.find_usages(db)).get(
                media_library_service.normalize_url(url_path) or "", []
            )
            if used_by:
                labels = ", ".join(f"{u.type} {u.label}" for u in used_by[:5])
                raise HTTPException(status_code=409, detail=f"Image is still used by: {labels}")
        if file_path.is_file():
            media_service.delete_image_files(file_path, UPLOAD_BASE_DIR)
            logger.info(f"Image deleted: {url_path} by admin {current_admin.id}")
        return {
            "success": True,
            "message": "Image deleted successfully"
        }
        
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Image deletion failed: {str(e)}")
        raise HTTPException(status_code=500, detail="Deletion failed")


@router.get(
    "/documents",
    summary="List uploaded documents",
    description="Document library: uploaded documents with the records that use them (Admin only)"
)
async def list_documents(
    q: str = Query("", max_length=200, description="Search filename, folder, or the product/record using it"),
    folder: str = Query("", max_length=100),
    kind: str = Query("", pattern="^(|pdf|word|zip|cad|spreadsheet|other)$"),
    usage: str = Query("all", pattern="^(all|used|unused)$"),
    used_by_type: str = Query("", max_length=100, description="Only documents used by this record type, e.g. Family"),
    page: int = Query(1, ge=1),
    page_size: int = Query(60, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_admin = Depends(get_current_admin)
):
    return await document_library_service.list_documents(
        db,
        UPLOAD_BASE_DIR,
        q=q,
        folder=sanitize_subfolder(folder) if folder else "",
        kind=kind,
        usage=usage,
        used_by_type=used_by_type,
        page=page,
        page_size=page_size,
    )


@router.delete(
    "/document",
    summary="Delete a document",
    description="Delete an uploaded document; refused while a record still uses it (Admin only)"
)
async def delete_document(
    request: DeleteImageRequest,
    db: AsyncSession = Depends(get_db),
    current_admin = Depends(get_current_admin)
):
    url_path = request.url.strip()
    file_path = document_library_service.resolve_document_path(url_path, UPLOAD_BASE_DIR)
    if file_path is None:
        raise HTTPException(status_code=400, detail="Invalid file path")
    if not request.force:
        usages, _ = await document_library_service.find_usages(db)
        used_by = usages.get(document_library_service.normalize_url(url_path) or "", [])
        if used_by:
            labels = ", ".join(f"{u.type} {u.label}" for u in used_by[:5])
            raise HTTPException(status_code=409, detail=f"Document is still used by: {labels}")
    if file_path.is_file():
        file_path.unlink()
        logger.info(f"Document deleted: {url_path} by admin {current_admin.id}")
    return {"success": True, "message": "Document deleted successfully"}


@router.post(
    "/document",
    summary="Upload a document (PDF, etc.)",
    description="Upload a document file to the server (Admin only)"
)
async def upload_document(
    file: UploadFile = File(...),
    subfolder: str = Form("catalogs"),
    current_admin = Depends(get_current_admin)
):
    """
    Upload a document file (PDF, etc.).
    
    **Admin only** - Requires admin authentication.
    
    - **file**: The document file to upload
    - **subfolder**: Subfolder to organize documents (e.g., 'catalogs', 'guides')
    """
    try:
        content = await file.read()
        url_path = await store_uploaded_document(content, file.filename or "", subfolder)
        filename = url_path.rsplit("/", 1)[-1]

        logger.info(f"Document uploaded: {url_path} by admin {current_admin.id}")
        
        return {
            "success": True,
            "url": url_path,
            "filename": filename,
            "size": len(content),
            "message": "Document uploaded successfully"
        }
        
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Document upload failed: {str(e)}")
        raise HTTPException(status_code=500, detail="Upload failed")

