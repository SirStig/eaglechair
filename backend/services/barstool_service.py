"""
Barstool Service

Shared barstool bases and which catalog products can swap them.

A product offers "Change the base" when one of its categories or
subcategories has base_customizer on (inherited down the tree), unless its
BarstoolTop row turns it off; a row can also turn it on for a product outside
those categories. Every active base fits, unless the row lists its own bases.
"""

import logging
from typing import Any, Iterable, Optional

from sqlalchemy import delete, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backend.core.exceptions import ResourceNotFoundError, ValidationError
from backend.models.chair import (
    BarstoolBase,
    BarstoolTop,
    BarstoolTopBase,
    Category,
    Chair,
    ProductSubcategory,
    ProductVariation,
    chair_categories,
    chair_subcategories,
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
        "is_active": product.is_active,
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


def _product_options():
    return (
        selectinload(Chair.category).selectinload(Category.parent),
        selectinload(Chair.subcategory),
    )


class _Scope:
    """Resolved base_customizer for every category and subcategory"""

    def __init__(self, categories, subcategories):
        own = {c.id: c.base_customizer for c in categories}
        parents = {c.id: c.parent_id for c in categories}
        self.names = {("category", c.id): c.name for c in categories}

        def resolve(category_id):
            seen = set()
            while category_id is not None and category_id not in seen:
                seen.add(category_id)
                if own.get(category_id) is not None:
                    return own[category_id]
                category_id = parents.get(category_id)
            return False

        self.category_on = {cid: resolve(cid) for cid in own}
        self.subcategory_category = {s.id: s.category_id for s in subcategories}
        self.subcategory_on = {
            s.id: s.base_customizer if s.base_customizer is not None else self.category_on.get(s.category_id, False)
            for s in subcategories
        }
        for s in subcategories:
            self.names[("subcategory", s.id)] = s.name

    def enabled_ids(self) -> tuple[set[int], set[int]]:
        return (
            {cid for cid, on in self.category_on.items() if on},
            {sid for sid, on in self.subcategory_on.items() if on},
        )

    def source(self, category_ids: set[int], subcategory_ids: set[int]) -> Optional[str]:
        """
        Name of the category / subcategory that turns the customizer on for
        a product with these memberships, or None. A subcategory decides for
        its own category, so a subcategory switched off wins over its parent.
        """
        covered = {self.subcategory_category.get(sid) for sid in subcategory_ids}
        for sid in sorted(subcategory_ids):
            if self.subcategory_on.get(sid):
                return self.names.get(("subcategory", sid))
        for cid in sorted(category_ids - covered):
            if self.category_on.get(cid):
                return self.names.get(("category", cid))
        return None


async def _load_scope(db: AsyncSession) -> _Scope:
    categories = (await db.execute(
        select(Category.id, Category.parent_id, Category.name, Category.base_customizer)
    )).all()
    subcategories = (await db.execute(
        select(
            ProductSubcategory.id,
            ProductSubcategory.category_id,
            ProductSubcategory.name,
            ProductSubcategory.base_customizer,
        )
    )).all()
    return _Scope(categories, subcategories)


async def _memberships(
    db: AsyncSession, product_ids: set[int]
) -> dict[int, tuple[set[int], set[int]]]:
    """product id -> (category ids, subcategory ids), primary and extra"""
    found: dict[int, tuple[set[int], set[int]]] = {pid: (set(), set()) for pid in product_ids}
    if not product_ids:
        return found
    rows = await db.execute(
        select(Chair.id, Chair.category_id, Chair.subcategory_id).where(Chair.id.in_(product_ids))
    )
    for pid, category_id, subcategory_id in rows.all():
        if category_id:
            found[pid][0].add(category_id)
        if subcategory_id:
            found[pid][1].add(subcategory_id)
    rows = await db.execute(
        select(chair_categories.c.chair_id, chair_categories.c.category_id)
        .where(chair_categories.c.chair_id.in_(product_ids))
    )
    for pid, category_id in rows.all():
        found[pid][0].add(category_id)
    rows = await db.execute(
        select(chair_subcategories.c.chair_id, chair_subcategories.c.subcategory_id)
        .where(chair_subcategories.c.chair_id.in_(product_ids))
    )
    for pid, subcategory_id in rows.all():
        found[pid][1].add(subcategory_id)
    return found


async def _settings(db: AsyncSession, product_ids: Iterable[int]) -> dict[int, BarstoolTop]:
    ids = set(product_ids)
    if not ids:
        return {}
    result = await db.execute(
        select(BarstoolTop)
        .options(selectinload(BarstoolTop.base_links).selectinload(BarstoolTopBase.base))
        .where(BarstoolTop.product_id.in_(ids))
        .execution_options(populate_existing=True)
    )
    return {top.product_id: top for top in result.scalars().all()}


async def _active_bases(db: AsyncSession) -> list[BarstoolBase]:
    result = await db.execute(
        select(BarstoolBase)
        .where(BarstoolBase.is_active.is_(True))
        .order_by(BarstoolBase.display_order, BarstoolBase.name)
    )
    return list(result.scalars().all())


def _bases_for(top: Optional[BarstoolTop], active: list[BarstoolBase]) -> list[BarstoolBase]:
    if top and top.base_links:
        return [link.base for link in top.base_links if link.base and link.base.is_active]
    return active


def _default_base_id(top: Optional[BarstoolTop], bases: list[BarstoolBase]) -> Optional[int]:
    ids = [b.id for b in bases]
    if top and top.default_base_id in ids:
        return top.default_base_id
    return ids[0] if ids else None


def _is_on(top: Optional[BarstoolTop], source: Optional[str]) -> bool:
    if top is not None and top.enabled is not None:
        return top.enabled
    return source is not None


async def _candidate_ids(db: AsyncSession, scope: _Scope, active_only: bool) -> set[int]:
    """Products in an enabled category or subcategory, plus products with settings"""
    category_ids, subcategory_ids = scope.enabled_ids()
    conditions = [Chair.id.in_(select(BarstoolTop.product_id))]
    if category_ids:
        conditions += [
            Chair.category_id.in_(category_ids),
            Chair.id.in_(
                select(chair_categories.c.chair_id).where(chair_categories.c.category_id.in_(category_ids))
            ),
        ]
    if subcategory_ids:
        conditions += [
            Chair.subcategory_id.in_(subcategory_ids),
            Chair.id.in_(
                select(chair_subcategories.c.chair_id)
                .where(chair_subcategories.c.subcategory_id.in_(subcategory_ids))
            ),
        ]
    query = select(Chair.id).where(or_(*conditions))
    if active_only:
        query = query.where(Chair.is_active.is_(True))
    return set((await db.execute(query)).scalars().all())


class BarstoolService:
    """Barstool bases and which products can change them"""

    # ------------------------------------------------------------------
    # Storefront
    # ------------------------------------------------------------------

    @staticmethod
    async def customizable_product_ids(db: AsyncSession, product_ids: Iterable[int]) -> set[int]:
        """Of `product_ids`, those that offer "Change the base" with at least one active base"""
        ids = {pid for pid in product_ids if pid is not None}
        if not ids:
            return set()
        scope = await _load_scope(db)
        memberships = await _memberships(db, ids)
        settings = await _settings(db, ids)
        active = await _active_bases(db)
        return {
            pid for pid in ids
            if _is_on(settings.get(pid), scope.source(*memberships[pid]))
            and _bases_for(settings.get(pid), active)
        }

    @staticmethod
    async def list_public_tops(db: AsyncSession) -> list[dict[str, Any]]:
        scope = await _load_scope(db)
        candidates = await _candidate_ids(db, scope, active_only=True)
        customizable = await BarstoolService.customizable_product_ids(db, candidates)
        if not customizable:
            return []
        settings = await _settings(db, customizable)
        active = await _active_bases(db)
        products = (await db.execute(
            select(Chair).options(*_product_options())
            .where(Chair.id.in_(customizable))
            .order_by(Chair.display_order, Chair.name)
        )).scalars().all()
        tops = []
        for product in products:
            bases = _bases_for(settings.get(product.id), active)
            tops.append({
                "id": product.id,
                "product": _product_summary(product),
                "default_base_id": _default_base_id(settings.get(product.id), bases),
                "base_count": len(bases),
            })
        return tops

    @staticmethod
    async def get_public_top(db: AsyncSession, slug: str) -> dict[str, Any]:
        product = (await db.execute(
            select(Chair).options(*_product_options())
            .where(Chair.slug == slug, Chair.is_active.is_(True))
        )).scalar_one_or_none()
        if not product or not await BarstoolService.customizable_product_ids(db, [product.id]):
            raise ResourceNotFoundError(resource_type="Barstool", resource_id=slug)

        top = (await _settings(db, [product.id])).get(product.id)
        bases = _bases_for(top, await _active_bases(db))
        variations = (await db.execute(
            select(ProductVariation)
            .options(
                selectinload(ProductVariation.finish),
                selectinload(ProductVariation.upholstery),
                selectinload(ProductVariation.color),
            )
            .where(
                ProductVariation.product_id == product.id,
                ProductVariation.is_available.is_(True),
            )
            .order_by(ProductVariation.display_order, ProductVariation.id)
        )).scalars().all()
        return {
            "id": product.id,
            "cutout_url": top.cutout_url if top else None,
            "nudge_y": top.nudge_y if top else 0,
            "default_base_id": _default_base_id(top, bases),
            "product": _product_summary(product),
            "variations": [_public_variation(v) for v in variations],
            "bases": [_public_base(b) for b in bases],
        }

    @staticmethod
    async def resolve_base(
        db: AsyncSession, product_id: int, base_id: Optional[int]
    ) -> Optional[BarstoolBase]:
        """
        The active base `base_id` if this product offers it.
        None when no base was chosen; ValidationError for any other pairing.
        """
        if base_id is None:
            return None
        if product_id in await BarstoolService.customizable_product_ids(db, [product_id]):
            top = (await _settings(db, [product_id])).get(product_id)
            for base in _bases_for(top, await _active_bases(db)):
                if base.id == base_id:
                    return base
        raise ValidationError("The selected base is not available for this barstool")

    # ------------------------------------------------------------------
    # Admin: bases
    # ------------------------------------------------------------------

    @staticmethod
    async def list_bases(db: AsyncSession) -> list[dict[str, Any]]:
        result = await db.execute(
            select(BarstoolBase).order_by(BarstoolBase.display_order, BarstoolBase.name)
        )
        return [serialize_base(b) for b in result.scalars().all()]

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
        return serialize_base(base)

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
        return serialize_base(base)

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
    # Admin: products
    # ------------------------------------------------------------------

    @staticmethod
    async def _admin_rows(
        db: AsyncSession, products: list[Chair], scope: _Scope
    ) -> list[dict[str, Any]]:
        ids = {p.id for p in products}
        memberships = await _memberships(db, ids)
        settings = await _settings(db, ids)
        active = await _active_bases(db)
        rows = []
        for product in products:
            top = settings.get(product.id)
            source = scope.source(*memberships[product.id])
            enabled = _is_on(top, source)
            bases = _bases_for(top, active)
            rows.append({
                "product_id": product.id,
                "product": _product_summary(product),
                # None follows the categories; True / False is set on this product
                "enabled": top.enabled if top else None,
                "category_source": source,
                "is_customizable": bool(enabled and bases and product.is_active),
                "cutout_url": top.cutout_url if top else None,
                "nudge_y": top.nudge_y if top else 0,
                # Empty = every active base
                "base_ids": [link.base_id for link in top.base_links] if top else [],
                "default_base_id": _default_base_id(top, bases),
            })
        return rows

    @staticmethod
    async def list_products(db: AsyncSession, search: Optional[str] = None) -> dict[str, Any]:
        """Products in an enabled category, plus any product with its own settings"""
        scope = await _load_scope(db)
        candidates = await _candidate_ids(db, scope, active_only=False)
        query = (
            select(Chair).options(*_product_options())
            .where(Chair.id.in_(candidates))
            .order_by(Chair.name)
        )
        term = (search or "").strip()
        if term:
            like = f"%{term}%"
            query = query.where(or_(Chair.name.ilike(like), Chair.model_number.ilike(like)))
        products = list((await db.execute(query)).scalars().all()) if candidates else []
        category_ids, subcategory_ids = scope.enabled_ids()
        return {
            "items": await BarstoolService._admin_rows(db, products, scope),
            "enabled_categories": sorted(
                [scope.names[("category", cid)] for cid in category_ids]
                + [scope.names[("subcategory", sid)] for sid in subcategory_ids]
            ),
        }

    @staticmethod
    async def get_product(db: AsyncSession, product_id: int) -> dict[str, Any]:
        product = (await db.execute(
            select(Chair).options(*_product_options()).where(Chair.id == product_id)
        )).scalar_one_or_none()
        if not product:
            raise ResourceNotFoundError(resource_type="Product", resource_id=product_id)
        return (await BarstoolService._admin_rows(db, [product], await _load_scope(db)))[0]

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
    async def save_product(db: AsyncSession, product_id: int, data: dict[str, Any]) -> dict[str, Any]:
        """
        Update a product's barstool settings. A product left with nothing of
        its own (follows its categories, no cutout, all bases) keeps no row.
        """
        if not await db.get(Chair, product_id):
            raise ResourceNotFoundError(resource_type="Product", resource_id=product_id)
        top = (await _settings(db, [product_id])).get(product_id)
        if top is None:
            top = BarstoolTop(product_id=product_id, nudge_y=0)
            db.add(top)
            await db.flush()

        if "enabled" in data:
            top.enabled = data["enabled"]
        if "cutout_url" in data:
            top.cutout_url = data["cutout_url"] or None
        if "nudge_y" in data:
            top.nudge_y = _clamp_nudge(data["nudge_y"])

        base_ids = None
        if data.get("base_ids") is not None:
            base_ids = await BarstoolService._validate_base_ids(db, data["base_ids"])
            await db.execute(delete(BarstoolTopBase).where(BarstoolTopBase.top_id == top.id))
            for order, base_id in enumerate(base_ids):
                db.add(BarstoolTopBase(top_id=top.id, base_id=base_id, display_order=order))
        else:
            base_ids = list((await db.execute(
                select(BarstoolTopBase.base_id)
                .where(BarstoolTopBase.top_id == top.id)
                .order_by(BarstoolTopBase.display_order)
            )).scalars().all())

        if "default_base_id" in data:
            default_id = data["default_base_id"]
            if default_id is not None:
                allowed = base_ids or await BarstoolService._validate_base_ids(db, [default_id])
                if default_id not in allowed:
                    raise ValidationError("The default base must be one of this barstool's bases")
            top.default_base_id = default_id
        elif base_ids and top.default_base_id not in base_ids:
            top.default_base_id = base_ids[0]

        if (
            top.enabled is None and not top.cutout_url and not top.nudge_y
            and not base_ids and top.default_base_id is None
        ):
            await db.execute(delete(BarstoolTopBase).where(BarstoolTopBase.top_id == top.id))
            await db.execute(delete(BarstoolTop).where(BarstoolTop.id == top.id))
        await db.commit()
        return await BarstoolService.get_product(db, product_id)
