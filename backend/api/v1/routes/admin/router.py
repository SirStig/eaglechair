"""
Admin Router

Aggregates all admin route modules
"""

from fastapi import APIRouter, Depends
from starlette.requests import HTTPConnection

from backend.api.v1.routes.admin import (
    admins,
    ai_chat,
    audit_log,
    barstools,
    bulk,
    bulk_delete,
    catalog,
    catalog_builder,
    categories,
    colors,
    companies,
    dashboard,
    emails,
    exports,
    families,
    finishes,
    inquiries,
    material_sources,
    media,
    models3d,
    pricing_tiers,
    products,
    quotes,
    register,
    subcategories,
    support_chat,
    time_machine,
    upholsteries,
    upload,
)

from backend.services.audit_service import audit_admin_request
from backend.services.catalog_cache import bump_catalog_version

# Admin sections whose writes never change public catalog data
_NON_CATALOG_SECTIONS = ("/admins", "/audit-log", "/companies", "/quotes", "/dashboard", "/emails", "/ai", "/catalog-builder", "/exports", "/models3d", "/support-chat")


async def _bump_catalog_version_after_write(conn: HTTPConnection):
    """
    After a successful admin write to catalog data, bump the catalog version
    so the public response cache, search index and option map refresh.

    Takes HTTPConnection, not Request: this runs for every admin route,
    including the AI chat WebSocket, where a Request can't be injected.
    """
    yield
    if conn.scope["type"] != "http" or conn.scope["method"] in ("GET", "HEAD", "OPTIONS"):
        return
    path = conn.url.path
    section = path.split("/admin", 1)[-1]
    if not section.startswith(_NON_CATALOG_SECTIONS):
        await bump_catalog_version()


router = APIRouter(
    prefix="/admin",
    tags=["Admin"],
    # audit_admin_request records every admin write in admin_audit_logs
    dependencies=[Depends(audit_admin_request), Depends(_bump_catalog_version_after_write)],
)

# Include admin route modules
router.include_router(products.router, prefix="/products", tags=["Admin - Products"])
router.include_router(companies.router, prefix="/companies", tags=["Admin - Companies"])
router.include_router(quotes.router, prefix="/quotes", tags=["Admin - Quotes"])
router.include_router(upholsteries.router, prefix="/upholsteries", tags=["Admin - Upholsteries"])
router.include_router(subcategories.router, prefix="/subcategories", tags=["Admin - Subcategories"])
router.include_router(families.router, prefix="/families", tags=["Admin - Families"])
router.include_router(barstools.router, prefix="/barstools", tags=["Admin - Barstools"])
router.include_router(finishes.router, prefix="/finishes", tags=["Admin - Finishes"])
router.include_router(colors.router, prefix="/colors", tags=["Admin - Colors"])
router.include_router(dashboard.router, prefix="/dashboard", tags=["Admin - Dashboard"])
router.include_router(catalog.router, prefix="/catalog", tags=["Admin - Catalog"])
router.include_router(categories.router, prefix="/categories", tags=["Admin - Categories"])
router.include_router(pricing_tiers.router, prefix="/pricing-tiers", tags=["Admin - Pricing Tiers"])
router.include_router(upload.router, prefix="/upload", tags=["Admin - Upload"])
router.include_router(media.router, prefix="/media", tags=["Admin - Media Library"])
router.include_router(models3d.router, prefix="/models3d", tags=["Admin - 3D Models"])
router.include_router(catalog_builder.router, prefix="/catalog-builder", tags=["Admin - Catalog Builder"])
router.include_router(exports.router, prefix="/exports", tags=["Admin - Exports"])
router.include_router(register.router, prefix="/register", tags=["Admin - Product Register"])
router.include_router(bulk.router, prefix="/bulk", tags=["Admin - Bulk Edit"])
router.include_router(admins.router, prefix="/admins", tags=["Admin - Admins"])
router.include_router(audit_log.router, prefix="/audit-log", tags=["Admin - Activity Log"])
router.include_router(time_machine.router, prefix="/time-machine", tags=["Admin - Time Machine"])
router.include_router(bulk_delete.router, prefix="/bulk", tags=["Admin - Permanent Delete"])
router.include_router(material_sources.router, prefix="/material-sources", tags=["Admin - Supplier Links"])
router.include_router(emails.router, prefix="/emails", tags=["Admin - Email Templates"])
router.include_router(inquiries.router, prefix="/inquiries", tags=["Admin - Inquiries"])
router.include_router(ai_chat.router, prefix="/ai", tags=["Admin - AI Chat"])
router.include_router(support_chat.router, prefix="/support-chat", tags=["Admin - Site Guide"])
