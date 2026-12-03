"""
Admin Barstool Routes

Shared barstool bases, and per-product barstool settings. Which products
offer "Change the base" is set on categories (base_customizer); the product
settings here override that for one product. Writes bump the catalog version
(admin router), which refreshes the public barstool and product responses.
"""

import logging
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from backend.api.dependencies import get_current_admin
from backend.database.base import get_db
from backend.models.company import AdminUser
from backend.services.barstool_service import (
    NUDGE_LIMIT,
    SCALE_DEFAULT,
    SCALE_MAX,
    SCALE_MIN,
    BarstoolService,
)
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
    nudge_x: int = Field(0, ge=-NUDGE_LIMIT, le=NUDGE_LIMIT)
    scale: int = Field(SCALE_DEFAULT, ge=SCALE_MIN, le=SCALE_MAX)
    is_active: bool = True
    display_order: int = 0


class BaseUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    price_adjustment: Optional[int] = None
    photo_url: Optional[str] = Field(None, max_length=500)
    cutout_url: Optional[str] = Field(None, max_length=500)
    nudge_y: Optional[int] = Field(None, ge=-NUDGE_LIMIT, le=NUDGE_LIMIT)
    nudge_x: Optional[int] = Field(None, ge=-NUDGE_LIMIT, le=NUDGE_LIMIT)
    scale: Optional[int] = Field(None, ge=SCALE_MIN, le=SCALE_MAX)
    is_active: Optional[bool] = None
    display_order: Optional[int] = None


class ProductBatchUpdate(BaseModel):
    product_ids: List[int] = Field(..., min_length=1, max_length=500)
    # follow = inherit from categories
    button: Optional[Literal["follow", "on", "off"]] = None
    # "all" clears a product's own base list
    bases: Optional[Literal["all"]] = None
    add_base_ids: Optional[List[int]] = None
    remove_base_ids: Optional[List[int]] = None
    default_base_id: Optional[int] = None
    clear_default: bool = False


class BaseBatchUpdate(BaseModel):
    base_ids: List[int] = Field(..., min_length=1, max_length=500)
    is_active: Optional[bool] = None
    delete: bool = False


class ProductSettingsUpdate(BaseModel):
    # None follows the product's categories
    enabled: Optional[bool] = None
    photo_url: Optional[str] = Field(None, max_length=500)
    cutout_url: Optional[str] = Field(None, max_length=500)
    nudge_y: Optional[int] = Field(None, ge=-NUDGE_LIMIT, le=NUDGE_LIMIT)
    nudge_x: Optional[int] = Field(None, ge=-NUDGE_LIMIT, le=NUDGE_LIMIT)
    scale: Optional[int] = Field(None, ge=SCALE_MIN, le=SCALE_MAX)
    # Replaces the product's base list, in display order; [] = every active base
    base_ids: Optional[List[int]] = None
    default_base_id: Optional[int] = None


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
    base = await BarstoolService.create_base(db, body.model_dump())
    await cache_service.invalidate_all_products()
    return base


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


@router.get("/products")
async def list_products(
    search: Optional[str] = Query(None, max_length=200),
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    """Products in base-customizer categories, plus products with their own settings"""
    return await BarstoolService.list_products(db, search)


@router.post("/products/batch")
async def batch_update_products(
    body: ProductBatchUpdate,
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    """One change applied to every selected barstool"""
    result = await BarstoolService.batch_update_products(db, body.model_dump(exclude_unset=True))
    await cache_service.invalidate_all_products()
    return result


@router.post("/bases/batch")
async def batch_update_bases(
    body: BaseBatchUpdate,
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    """Show, hide, or delete every selected base"""
    result = await BarstoolService.batch_update_bases(db, body.model_dump(exclude_unset=True))
    await cache_service.invalidate_all_products()
    return result


@router.get("/products/{product_id}")
async def get_product(
    product_id: int,
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    return await BarstoolService.get_product(db, product_id)


@router.put("/products/{product_id}")
async def save_product(
    product_id: int,
    body: ProductSettingsUpdate,
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    settings = await BarstoolService.save_product(db, product_id, body.model_dump(exclude_unset=True))
    await cache_service.invalidate_product(product_id)
    return settings
