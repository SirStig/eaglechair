"""
Admin Barstool Routes

Manage barstool bases, which products are customizable tops, and which
bases fit each top. Writes bump the catalog version (admin router), which
refreshes the public barstool and product responses.
"""

import logging
from typing import List, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from backend.api.dependencies import get_current_admin
from backend.database.base import get_db
from backend.models.company import AdminUser
from backend.services.barstool_service import NUDGE_LIMIT, BarstoolService
from backend.services.cache_service import cache_service

logger = logging.getLogger(__name__)

router = APIRouter()


class BaseCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    price_adjustment: int = 0  # In cents
    photo_url: Optional[str] = Field(None, max_length=500)
    cutout_url: Optional[str] = Field(None, max_length=500)
    nudge_y: int = Field(0, ge=-NUDGE_LIMIT, le=NUDGE_LIMIT)
    is_active: bool = True
    display_order: int = 0


class BaseUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    price_adjustment: Optional[int] = None
    photo_url: Optional[str] = Field(None, max_length=500)
    cutout_url: Optional[str] = Field(None, max_length=500)
    nudge_y: Optional[int] = Field(None, ge=-NUDGE_LIMIT, le=NUDGE_LIMIT)
    is_active: Optional[bool] = None
    display_order: Optional[int] = None


class TopCreate(BaseModel):
    product_id: int
    cutout_url: Optional[str] = Field(None, max_length=500)
    nudge_y: int = Field(0, ge=-NUDGE_LIMIT, le=NUDGE_LIMIT)
    base_ids: List[int] = []
    default_base_id: Optional[int] = None
    is_active: bool = True
    display_order: int = 0


class TopUpdate(BaseModel):
    cutout_url: Optional[str] = Field(None, max_length=500)
    nudge_y: Optional[int] = Field(None, ge=-NUDGE_LIMIT, le=NUDGE_LIMIT)
    # Replaces the whole compatible-base list, in display order
    base_ids: Optional[List[int]] = None
    default_base_id: Optional[int] = None
    is_active: Optional[bool] = None
    display_order: Optional[int] = None


@router.get("/bases")
async def list_bases(
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    return await BarstoolService.list_bases(db)


@router.post("/bases", status_code=201)
async def create_base(
    body: BaseCreate,
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    return await BarstoolService.create_base(db, body.model_dump())


@router.put("/bases/{base_id}")
async def update_base(
    base_id: int,
    body: BaseUpdate,
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    base = await BarstoolService.update_base(db, base_id, body.model_dump(exclude_unset=True))
    await cache_service.invalidate_all_products()
    return base


@router.delete("/bases/{base_id}")
async def delete_base(
    base_id: int,
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    await BarstoolService.delete_base(db, base_id)
    await cache_service.invalidate_all_products()
    return {"message": "Base deleted"}


@router.get("/tops")
async def list_tops(
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    return await BarstoolService.list_tops(db)


@router.get("/tops/by-product/{product_id}")
async def get_top_for_product(
    product_id: int,
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    """The top record for a product, or null when it isn't customizable"""
    top_id = await BarstoolService.get_top_id_for_product(db, product_id)
    return await BarstoolService.get_top(db, top_id) if top_id else None


@router.get("/tops/{top_id}")
async def get_top(
    top_id: int,
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    return await BarstoolService.get_top(db, top_id)


@router.post("/tops", status_code=201)
async def create_top(
    body: TopCreate,
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    top = await BarstoolService.create_top(db, body.model_dump())
    await cache_service.invalidate_product(top["product_id"])
    return top


@router.put("/tops/{top_id}")
async def update_top(
    top_id: int,
    body: TopUpdate,
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    top = await BarstoolService.update_top(db, top_id, body.model_dump(exclude_unset=True))
    await cache_service.invalidate_product(top["product_id"])
    return top


@router.delete("/tops/{top_id}")
async def delete_top(
    top_id: int,
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    product_id = await BarstoolService.delete_top(db, top_id)
    await cache_service.invalidate_product(product_id)
    return {"message": "Barstool customization removed"}
