"""
Barstool Routes - API v1

Public reads for the barstool base customizer
"""

import logging
from typing import Any

from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from backend.database.base import get_db
from backend.services.barstool_service import BarstoolService
from backend.services.catalog_cache import (
    get_cached_public_response,
    public_json_response,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/barstools", tags=["Barstools"])


@router.get(
    "/tops",
    summary="Customizable barstools",
    description="Barstool tops whose base can be changed, with their default base",
)
async def list_barstool_tops(request: Request, db: AsyncSession = Depends(get_db)):
    cached = await get_cached_public_response(request)
    if cached is not None:
        return cached
    tops = await BarstoolService.list_public_tops(db)
    return await public_json_response(request, tops, list[dict[str, Any]])


@router.get(
    "/tops/{slug}",
    summary="Barstool top with compatible bases",
    description="One customizable barstool (by product slug), its variations and compatible bases in order",
)
async def get_barstool_top(slug: str, request: Request, db: AsyncSession = Depends(get_db)):
    cached = await get_cached_public_response(request)
    if cached is not None:
        return cached
    top = await BarstoolService.get_public_top(db, slug)
    return await public_json_response(request, top, dict[str, Any])
