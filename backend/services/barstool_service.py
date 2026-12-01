"""
Barstool Service

Barstool tops (catalog products whose base can be swapped), shared bases,
and which bases fit which top.
"""

import logging
from typing import Any, Iterable, Optional

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backend.core.exceptions import (
    ResourceAlreadyExistsError,
    ResourceNotFoundError,
    ValidationError,
)
from backend.models.chair import (
    BarstoolBase,
    BarstoolTop,
    BarstoolTopBase,
    Category,
    Chair,
    ProductVariation,
)
from backend.models.quote import CartItem, QuoteItem
from backend.utils.slug import ensure_unique_slug, slugify

logger = logging.getLogger(__name__)

NUDGE_LIMIT = 40


def _clamp_nudge(value: Optional[int]) -> int:
    return max(-NUDGE_LIMIT, min(NUDGE_LIMIT, int(value or 0)))


def serialize_base(base: BarstoolBase) -> dict[str, Any]:
    return {
        "id": base.id,
        "name": base.name,
        "slug": base.slug,
        "description": base.description,
        "price_adjustment": base.price_adjustment,
        "photo_url": base.photo_url,
        "cutout_url": base.cutout_url,
        "nudge_y": base.nudge_y,
        "is_active": base.is_active,
        "display_order": base.display_order,
    }


def _public_base(base: BarstoolBase) -> dict[str, Any]:
    return {
        "id": base.id,
        "name": base.name,
        "slug": base.slug,
        "description": base.description,
        "price_adjustment": base.price_adjustment,
        "photo_url": base.photo_url,
        "cutout_url": base.cutout_url,
        "nudge_y": base.nudge_y,
    }


def _category_summary(category) -> Optional[dict[str, Any]]:
    if not category:
        return None
    parent = category.parent
    return {
        "id": category.id,
        "name": category.name,
        "slug": category.slug,
        "parent_id": category.parent_id,
        "parent_slug": parent.slug if parent else None,
    }


def _product_summary(product: Chair) -> dict[str, Any]:
    subcategory = product.subcategory
    return {
        "id": product.id,
        "name": product.name,
        "slug": product.slug,
        "model_number": product.model_number,
        "short_description": product.short_description,
        "base_price": product.base_price,
        "primary_image_url": product.primary_image_url,
        "thumbnail": product.thumbnail,
        "hover_images": product.hover_images or [],
        "images": product.images or [],
        "minimum_order_quantity": product.minimum_order_quantity,
        "category_id": product.category_id,
        "category": _category_summary(product.category),
        "subcategory": {"id": subcategory.id, "name": subcategory.name, "slug": subcategory.slug} if subcategory else None,
    }


def _public_variation(variation: ProductVariation) -> dict[str, Any]:
    def named(obj):
        return {"id": obj.id, "name": obj.name} if obj else None

    return {
        "id": variation.id,
        "sku": variation.sku,
        "name": variation.name,
        "primary_image_url": variation.primary_image_url,
        "images": variation.images or [],
        "finish": named(variation.finish),
        "upholstery": named(variation.upholstery),
        "color": named(variation.color),
    }


def _active_bases(top: BarstoolTop) -> list[BarstoolBase]:
    return [link.base for link in top.base_links if link.base and link.base.is_active]


def _default_base_id(top: BarstoolTop, bases: list[BarstoolBase]) -> Optional[int]:
    ids = [b.id for b in bases]
    if top.default_base_id in ids:
        return top.default_base_id
    return ids[0] if ids else None


def _top_options():
    return (
        selectinload(BarstoolTop.product).selectinload(Chair.category).selectinload(Category.parent),
        selectinload(BarstoolTop.product).selectinload(Chair.subcategory),
        selectinload(BarstoolTop.base_links).selectinload(BarstoolTopBase.base),
    )


class BarstoolService:
    """Barstool tops, bases and compatibility"""

    # ------------------------------------------------------------------
    # Storefront
    # ------------------------------------------------------------------

    @staticmethod
    async def customizable_product_ids(db: AsyncSession, product_ids: Iterable[int]) -> set[int]:
        """Of `product_ids`, those that are active barstool tops with an active base"""
        ids = {pid for pid in product_ids if pid is not None}
        if not ids:
            return set()
        result = await db.execute(
            select(BarstoolTop.product_id)
            .join(BarstoolTopBase, BarstoolTopBase.top_id == BarstoolTop.id)
            .join(BarstoolBase, BarstoolBase.id == BarstoolTopBase.base_id)
            .where(
                BarstoolTop.product_id.in_(ids),
                BarstoolTop.is_active.is_(True),
                BarstoolBase.is_active.is_(True),
            )
            .distinct()
        )
        return set(result.scalars().all())

    @staticmethod
    async def list_public_tops(db: AsyncSession) -> list[dict[str, Any]]:
        result = await db.execute(
            select(BarstoolTop)
            .options(*_top_options())
            .join(Chair, Chair.id == BarstoolTop.product_id)
            .where(BarstoolTop.is_active.is_(True), Chair.is_active.is_(True))
            .order_by(BarstoolTop.display_order, Chair.name)
        )
        tops = []
        for top in result.scalars().all():
            bases = _active_bases(top)
            if not bases:
                continue
            tops.append({
                "id": top.id,
                "product": _product_summary(top.product),
                "default_base_id": _default_base_id(top, bases),
                "base_count": len(bases),
            })
        return tops

    @staticmethod
    async def get_public_top(db: AsyncSession, slug: str) -> dict[str, Any]:
        result = await db.execute(
            select(BarstoolTop)
            .options(*_top_options())
            .join(Chair, Chair.id == BarstoolTop.product_id)
            .where(
                Chair.slug == slug,
                Chair.is_active.is_(True),
                BarstoolTop.is_active.is_(True),
            )
        )
        top = result.scalar_one_or_none()
        if not top:
            raise ResourceNotFoundError(resource_type="Barstool", resource_id=slug)

        variations_result = await db.execute(
            select(ProductVariation)
            .options(
                selectinload(ProductVariation.finish),
                selectinload(ProductVariation.upholstery),
                selectinload(ProductVariation.color),
            )
            .where(
                ProductVariation.product_id == top.product_id,
                ProductVariation.is_available.is_(True),
            )
            .order_by(ProductVariation.display_order, ProductVariation.id)
        )
        bases = _active_bases(top)
        return {
            "id": top.id,
            "cutout_url": top.cutout_url,
            "nudge_y": top.nudge_y,
            "default_base_id": _default_base_id(top, bases),
            "product": _product_summary(top.product),
            "variations": [_public_variation(v) for v in variations_result.scalars().all()],
            "bases": [_public_base(b) for b in bases],
        }

    @staticmethod
    async def resolve_base(
        db: AsyncSession, product_id: int, base_id: Optional[int]
    ) -> Optional[BarstoolBase]:
        """
        The active base `base_id` if it fits the active top for `product_id`.
        None when no base was chosen; ValidationError for any other pairing.
        """
        if base_id is None:
            return None
        result = await db.execute(
            select(BarstoolBase)
            .join(BarstoolTopBase, BarstoolTopBase.base_id == BarstoolBase.id)
            .join(BarstoolTop, BarstoolTop.id == BarstoolTopBase.top_id)
            .where(
                BarstoolBase.id == base_id,
                BarstoolBase.is_active.is_(True),
                BarstoolTop.product_id == product_id,
                BarstoolTop.is_active.is_(True),
            )
        )
        base = result.scalar_one_or_none()
        if not base:
            raise ValidationError("The selected base is not available for this barstool")
        return base

    # ------------------------------------------------------------------
    # Admin: bases
    # ------------------------------------------------------------------

    @staticmethod
    async def list_bases(db: AsyncSession) -> list[dict[str, Any]]:
        result = await db.execute(
            select(BarstoolBase).order_by(BarstoolBase.display_order, BarstoolBase.name)
        )
        bases = result.scalars().all()
        counts: dict[int, int] = {}
        links = await db.execute(select(BarstoolTopBase.base_id))
        for base_id in links.scalars().all():
            counts[base_id] = counts.get(base_id, 0) + 1
        return [{**serialize_base(b), "top_count": counts.get(b.id, 0)} for b in bases]

    @staticmethod
    async def _unique_base_slug(db: AsyncSession, name: str, exclude_id: Optional[int] = None) -> str:
        slug = slugify(name) or "base"
        query = select(BarstoolBase.slug).where(BarstoolBase.slug.like(f"{slug}%"))
        if exclude_id is not None:
            query = query.where(BarstoolBase.id != exclude_id)
        existing = (await db.execute(query)).scalars().all()
        return ensure_unique_slug(slug, list(existing))

    @staticmethod
    async def create_base(db: AsyncSession, data: dict[str, Any]) -> dict[str, Any]:
        name = (data.get("name") or "").strip()
        if not name:
            raise ValidationError("Base name is required")
        base = BarstoolBase(
            name=name,
            slug=await BarstoolService._unique_base_slug(db, name),
            description=data.get("description"),
            price_adjustment=int(data.get("price_adjustment") or 0),
            photo_url=data.get("photo_url"),
            cutout_url=data.get("cutout_url"),
            nudge_y=_clamp_nudge(data.get("nudge_y")),
            is_active=data.get("is_active", True),
            display_order=int(data.get("display_order") or 0),
        )
        db.add(base)
        await db.commit()
        await db.refresh(base)
        return {**serialize_base(base), "top_count": 0}

    @staticmethod
    async def update_base(db: AsyncSession, base_id: int, data: dict[str, Any]) -> dict[str, Any]:
        base = await db.get(BarstoolBase, base_id)
        if not base:
            raise ResourceNotFoundError(resource_type="Barstool base", resource_id=base_id)
        if "name" in data:
            name = (data["name"] or "").strip()
            if not name:
                raise ValidationError("Base name is required")
            if name != base.name:
                base.slug = await BarstoolService._unique_base_slug(db, name, exclude_id=base.id)
            base.name = name
        for field in ("description", "photo_url", "cutout_url", "is_active"):
            if field in data:
                setattr(base, field, data[field])
        if "price_adjustment" in data:
            base.price_adjustment = int(data["price_adjustment"] or 0)
        if "nudge_y" in data:
            base.nudge_y = _clamp_nudge(data["nudge_y"])
        if "display_order" in data:
            base.display_order = int(data["display_order"] or 0)
        await db.commit()
        await db.refresh(base)
        top_count = len((await db.execute(
            select(BarstoolTopBase.id).where(BarstoolTopBase.base_id == base.id)
        )).scalars().all())
        return {**serialize_base(base), "top_count": top_count}

    @staticmethod
    async def delete_base(db: AsyncSession, base_id: int) -> None:
        base = await db.get(BarstoolBase, base_id)
        if not base:
            raise ResourceNotFoundError(resource_type="Barstool base", resource_id=base_id)
        # Databases that skip FK actions (SQLite, columns added by ALTER) need
        # the cascades done by hand
        await db.execute(delete(BarstoolTopBase).where(BarstoolTopBase.base_id == base_id))
        await db.execute(
            update(BarstoolTop).where(BarstoolTop.default_base_id == base_id).values(default_base_id=None)
        )
        for model in (CartItem, QuoteItem):
            await db.execute(
                update(model)
                .where(model.selected_barstool_base_id == base_id)
                .values(selected_barstool_base_id=None)
            )
        await db.delete(base)
        await db.commit()

    # ------------------------------------------------------------------
    # Admin: tops
    # ------------------------------------------------------------------

    @staticmethod
    def _serialize_top(top: BarstoolTop) -> dict[str, Any]:
        product = top.product
        return {
            "id": top.id,
            "product_id": top.product_id,
            "product": _product_summary(product) if product else None,
            "product_is_active": bool(product and product.is_active),
            "cutout_url": top.cutout_url,
            "nudge_y": top.nudge_y,
            "default_base_id": top.default_base_id,
            "is_active": top.is_active,
            "display_order": top.display_order,
            "base_ids": [link.base_id for link in top.base_links],
        }

    @staticmethod
    async def _load_top(db: AsyncSession, top_id: int) -> BarstoolTop:
        result = await db.execute(
            select(BarstoolTop).options(*_top_options()).where(BarstoolTop.id == top_id)
            .execution_options(populate_existing=True)
        )
        top = result.scalar_one_or_none()
        if not top:
            raise ResourceNotFoundError(resource_type="Barstool top", resource_id=top_id)
        return top

    @staticmethod
    async def list_tops(db: AsyncSession) -> list[dict[str, Any]]:
        result = await db.execute(
            select(BarstoolTop)
            .options(*_top_options())
            .join(Chair, Chair.id == BarstoolTop.product_id)
            .order_by(BarstoolTop.display_order, Chair.name)
        )
        return [BarstoolService._serialize_top(t) for t in result.scalars().all()]

    @staticmethod
    async def get_top(db: AsyncSession, top_id: int) -> dict[str, Any]:
        return BarstoolService._serialize_top(await BarstoolService._load_top(db, top_id))

    @staticmethod
    async def get_top_id_for_product(db: AsyncSession, product_id: int) -> Optional[int]:
        result = await db.execute(
            select(BarstoolTop.id).where(BarstoolTop.product_id == product_id)
        )
        return result.scalar_one_or_none()

    @staticmethod
    async def _validate_base_ids(db: AsyncSession, base_ids: list[int]) -> list[int]:
        ordered = list(dict.fromkeys(int(b) for b in base_ids))
        if not ordered:
            return []
        found = set((await db.execute(
            select(BarstoolBase.id).where(BarstoolBase.id.in_(ordered))
        )).scalars().all())
        missing = [b for b in ordered if b not in found]
        if missing:
            raise ValidationError(f"Unknown base id(s): {', '.join(map(str, missing))}")
        return ordered

    @staticmethod
    async def _apply_top_fields(db: AsyncSession, top: BarstoolTop, data: dict[str, Any]) -> None:
        for field in ("cutout_url", "is_active"):
            if field in data:
                setattr(top, field, data[field])
        if "nudge_y" in data:
            top.nudge_y = _clamp_nudge(data["nudge_y"])
        if "display_order" in data:
            top.display_order = int(data["display_order"] or 0)

        base_ids = None
        if "base_ids" in data and data["base_ids"] is not None:
            base_ids = await BarstoolService._validate_base_ids(db, data["base_ids"])
            await db.execute(delete(BarstoolTopBase).where(BarstoolTopBase.top_id == top.id))
            for order, base_id in enumerate(base_ids):
                db.add(BarstoolTopBase(top_id=top.id, base_id=base_id, display_order=order))

        if "default_base_id" in data:
            top.default_base_id = data["default_base_id"]
        if base_ids is not None and top.default_base_id not in base_ids:
            top.default_base_id = base_ids[0] if base_ids else None
        if top.default_base_id is not None and base_ids is None:
            linked = set((await db.execute(
                select(BarstoolTopBase.base_id).where(BarstoolTopBase.top_id == top.id)
            )).scalars().all())
            if top.default_base_id not in linked:
                raise ValidationError("The default base must be one of this barstool's bases")

    @staticmethod
    async def create_top(db: AsyncSession, data: dict[str, Any]) -> dict[str, Any]:
        product_id = data.get("product_id")
        product = await db.get(Chair, product_id) if product_id else None
        if not product:
            raise ResourceNotFoundError(resource_type="Product", resource_id=product_id)
        if await BarstoolService.get_top_id_for_product(db, product_id):
            raise ResourceAlreadyExistsError(resource_type="Barstool top", field="product")
        top = BarstoolTop(product_id=product_id, is_active=True, nudge_y=0, display_order=0)
        db.add(top)
        await db.flush()
        await BarstoolService._apply_top_fields(db, top, data)
        await db.commit()
        return await BarstoolService.get_top(db, top.id)

    @staticmethod
    async def update_top(db: AsyncSession, top_id: int, data: dict[str, Any]) -> dict[str, Any]:
        top = await db.get(BarstoolTop, top_id)
        if not top:
            raise ResourceNotFoundError(resource_type="Barstool top", resource_id=top_id)
        await BarstoolService._apply_top_fields(db, top, data)
        await db.commit()
        return await BarstoolService.get_top(db, top_id)

    @staticmethod
    async def delete_top(db: AsyncSession, top_id: int) -> int:
        top = await db.get(BarstoolTop, top_id)
        if not top:
            raise ResourceNotFoundError(resource_type="Barstool top", resource_id=top_id)
        product_id = top.product_id
        await db.execute(delete(BarstoolTopBase).where(BarstoolTopBase.top_id == top_id))
        await db.execute(delete(BarstoolTop).where(BarstoolTop.id == top_id))
        await db.commit()
        return product_id
