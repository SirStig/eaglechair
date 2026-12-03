"""
API v1 Main Router

Aggregates all v1 route modules
"""

from fastapi import APIRouter

from backend.api.v1.routes import (
    admin_auth,
    analytics,
    auth,
    barstools,
    cms_admin,
    cms_content,
    content,
    dashboard,
    products,
    quotes,
    seo,
    support_chat,
)
from backend.api.v1.routes.admin.router import router as admin_router

router = APIRouter()

router.include_router(auth.router)
router.include_router(admin_auth.router)

# Include product catalog routes
router.include_router(products.router)
router.include_router(barstools.router)

# Include dashboard routes at /dashboard (frontend expects /api/v1/dashboard/*)
router.include_router(dashboard.router, prefix="/dashboard")

# Include quote and cart routes with /quotes prefix
router.include_router(quotes.router, prefix="/quotes")

# Include content routes (FAQ, team, contact, catalogs, feedback)
router.include_router(content.router, prefix="/content")

# Include CMS content routes (hero slides, features, values, milestones, etc.)
router.include_router(cms_content.router, prefix="/content")

# Include CMS admin routes (admin-only content management with static export)
router.include_router(cms_admin.router)

# Include anonymous site analytics ingest
router.include_router(analytics.router)

# Eagle Bot: public site chat (template-only replies; separate from the admin assistant)
router.include_router(support_chat.router)

# Include SEO routes (sitemap, meta tags)
router.include_router(seo.router)

# Include admin routes
router.include_router(admin_router)

