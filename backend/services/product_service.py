"""
Product Service

Handles product catalog operations (chairs, categories, finishes, upholstery)
"""

import logging
import re
from typing import Any, Dict, List, Optional

from sqlalchemy import and_, case, cast, false, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.orm.attributes import set_committed_value
from sqlalchemy.types import String

from backend.core.exceptions import ResourceNotFoundError, ValidationError
from backend.services import family_categories as family_categories_service
from backend.models.chair import (
    Category,
    Chair,
    Color,
    CustomOption,
    Finish,
    ProductFamily,
    ProductSubcategory,
    ProductTag,
    ProductVariation,
    Upholstery,
    chair_categories,
    chair_secondary_families,
    chair_subcategories,
    variation_families,
)
from backend.utils.pagination import PaginationParams, paginate
from backend.utils.slug import slugify

logger = logging.getLogger(__name__)


# Chair.stock_status values (lower-cased) that count as orderable from stock.
# Excludes "Out of Stock", "Discontinued", "Pre-Order" and unknown values.
IN_STOCK_STATUSES = ("in stock", "instock", "low stock", "available")


def _features_include(features: Any, name: str) -> bool:
    """True if a Chair.features JSON array contains ``name`` (case-insensitive)."""
    if not isinstance(features, list):
        return False
    target = name.lower()
    for feature in features:
        if isinstance(feature, dict):
            feature = feature.get("name") or feature.get("label")
        if isinstance(feature, str) and feature.strip().lower() == target:
            return True
    return False


async def _increment_view_count(db: AsyncSession, product: Chair) -> None:
    """
    Bump Chair.view_count with a single UPDATE, leaving updated_at untouched
    (a view is not a content change) and without reloading the product.
    """
    await db.execute(
        update(Chair)
        .where(Chair.id == product.id)
        .values(view_count=Chair.view_count + 1, updated_at=Chair.updated_at)
        .execution_options(synchronize_session=False)
    )
    await db.commit()
    # Reflect the new count on the loaded instance without marking it dirty
    set_committed_value(product, "view_count", (product.view_count or 0) + 1)


def _chair_in_category(category_id: int):
    """
    Match products assigned to a category either as their primary category
    or through the chair_categories many-to-many table.
    """
    return or_(
        Chair.category_id == category_id,
        Chair.id.in_(
            select(chair_categories.c.chair_id).where(
                chair_categories.c.category_id == category_id
            )
        ),
    )


def _chair_in_subcategory(subcategory_id: int):
    """
    Match products assigned to a subcategory either as their primary
    subcategory or through the chair_subcategories many-to-many table.
    """
    return or_(
        Chair.subcategory_id == subcategory_id,
        Chair.id.in_(
            select(chair_subcategories.c.chair_id).where(
                chair_subcategories.c.subcategory_id == subcategory_id
            )
        ),
    )


def _chair_in_family(family_id: int):
    """Match products in a family as primary, secondary, or via a variation."""
    return or_(
        Chair.family_id == family_id,
        Chair.id.in_(
            select(chair_secondary_families.c.chair_id).where(
                chair_secondary_families.c.family_id == family_id
            )
        ),
        Chair.id.in_(
            select(ProductVariation.product_id)
            .select_from(variation_families)
            .join(
                ProductVariation,
                variation_families.c.variation_id == ProductVariation.id,
            )
            .where(variation_families.c.family_id == family_id)
        ),
    )


async def _assigned_ids(
    db: AsyncSession,
    link_column,
    chair_column,
    chair_id: int,
    primary: Optional[int],
) -> List[int]:
    """Primary id plus extra ids from a chair link table, primary first."""
    ids: List[int] = []
    if primary:
        ids.append(int(primary))
    extra = (
        await db.execute(select(link_column).where(chair_column == chair_id))
    ).scalars().all()
    for value in extra:
        if value and value not in ids:
            ids.append(int(value))
    return ids


async def _closest_category_ids(db: AsyncSession, category_ids: List[int]) -> List[int]:
    """
    Tightest category grouping already on the product.

    A nested category is the catalog's other subcategory grouping (shown as a
    child of its parent, same as a product subcategory). When the product is
    filed under one, stay in those nested categories instead of the parent.
    """
    if not category_ids:
        return []
    rows = (
        await db.execute(
            select(Category.id, Category.parent_id).where(Category.id.in_(category_ids))
        )
    ).all()
    parent_by_id = {row.id: row.parent_id for row in rows}
    nested = [cid for cid in category_ids if parent_by_id.get(cid) is not None]
    if nested:
        return nested
    return [cid for cid in category_ids if cid in parent_by_id]


def category_child_from_category(category: Category, product_count: int = 0) -> Dict[str, Any]:
    """Serialize a nested category as a child of its parent category."""
    return {
        "id": category.id,
        "name": category.name,
        "slug": category.slug,
        "description": category.description,
        "category_id": category.parent_id,
        "display_order": category.display_order,
        "is_active": category.is_active,
        "type": "category",
        "product_count": product_count,
        "icon_url": category.icon_url,
        "banner_image_url": category.banner_image_url,
        "spec_profile": category.spec_profile,
    }


def category_child_from_subcategory(
    subcategory: ProductSubcategory, product_count: int = 0
) -> Dict[str, Any]:
    """Serialize a product subcategory as a child of its category."""
    return {
        "id": subcategory.id,
        "name": subcategory.name,
        "slug": subcategory.slug,
        "description": subcategory.description,
        "category_id": subcategory.category_id,
        "display_order": subcategory.display_order,
        "is_active": subcategory.is_active,
        "type": "subcategory",
        "product_count": product_count,
        "icon_url": None,
        "banner_image_url": None,
        "spec_profile": subcategory.spec_profile,
    }


def _has_displayable_image_rank():
    """SQL rank: 1 when the product has a catalog image, else 0."""
    url_present = lambda col: and_(col.isnot(None), col != "")

    def json_gallery_has_url(col):
        serialized = cast(col, String)
        return and_(col.isnot(None), serialized.ilike("%url%"))

    return case(
        (
            or_(
                url_present(Chair.primary_image_url),
                url_present(Chair.thumbnail),
                json_gallery_has_url(Chair.images),
                json_gallery_has_url(Chair.hover_images),
            ),
            1,
        ),
        else_=0,
    )


_LEADING_NUMBER = re.compile(r"\s*(\d+)(.*)")


def model_number_sort_key(model_number: Optional[str]):
    """Natural sort key for a model number ("6020A" sorts as 6020, then "A")."""
    text = (model_number or "").strip()
    match = _LEADING_NUMBER.match(text)
    if not match:
        return (3, 0, text.upper())
    number, rest = int(match.group(1)), match.group(2).upper()
    return (0, number, rest)


def _id_rank(rows):
    """CASE rank so a Python sort is the same on MySQL, PostgreSQL and SQLite."""
    if not rows:
        return Chair.id
    return case(
        {row.id: rank for rank, row in enumerate(rows)},
        value=Chair.id,
        else_=len(rows),
    )


async def _model_number_rank(db: AsyncSession, query):
    """SQL rank putting the query's products in model number order.

    Model numbers mix digits and letters, which SQL can't sort naturally
    the same way on MySQL, PostgreSQL and SQLite, so the order is worked out
    here and handed back as a CASE on the product id.
    """
    sub = query.order_by(None).subquery()
    rows = (await db.execute(select(sub.c.id, sub.c.model_number))).all()
    rows.sort(key=lambda row: (model_number_sort_key(row.model_number), row.id))
    return _id_rank(rows)


async def _category_order_rows(db: AsyncSession, category_ids):
    """Categories used for Recommended order, including parent categories."""
    found = {}
    pending = {category_id for category_id in category_ids if category_id}
    seen = set()
    while pending:
        pending -= seen
        if not pending:
            break
        seen |= set(pending)
        loaded = (
            await db.execute(
                select(
                    Category.id,
                    Category.parent_id,
                    Category.display_order,
                    Category.name,
                ).where(Category.id.in_(pending))
            )
        ).all()
        pending = set()
        for row in loaded:
            found[row.id] = row
            if row.parent_id and row.parent_id not in found and row.parent_id not in seen:
                pending.add(row.parent_id)
    return found


def _top_level_category(categories, category_id):
    """Walk parent_id to the category the admin lists as a primary category."""
    row = categories.get(category_id)
    guard = set()
    while row and row.parent_id and row.parent_id not in guard:
        guard.add(row.id)
        parent = categories.get(row.parent_id)
        if parent is None:
            break
        row = parent
    return row


async def _recommended_catalog_rank(db: AsyncSession, query):
    """SQL rank for the catalog's Recommended sort.

    Parent categories stay together in their display_order, then name.
    Inside a parent, subcategories stay together in their display_order,
    then name. A product subcategory is that group. When the product has
    no product subcategory but its category is nested, the nested category
    is the group. Products with a parent category and no subcategory stay
    in that parent, after its groups — they are not collected into one
    bucket with other categories. Products with no category stay last.
    Inside a group, products use display_order then name. Model number
    is not part of the key.
    """
    sub = query.order_by(None).subquery()
    rows = (
        await db.execute(
            select(
                sub.c.id,
                sub.c.category_id,
                sub.c.subcategory_id,
                sub.c.display_order,
                sub.c.name,
            )
        )
    ).all()
    categories = await _category_order_rows(db, {row.category_id for row in rows})
    sub_ids = {row.subcategory_id for row in rows if row.subcategory_id}
    sub_key = {}
    if sub_ids:
        sub_rows = (
            await db.execute(
                select(
                    ProductSubcategory.id,
                    ProductSubcategory.display_order,
                    ProductSubcategory.name,
                ).where(ProductSubcategory.id.in_(sub_ids))
            )
        ).all()
        sub_key = {
            row.id: (row.display_order or 0, row.name or "", row.id) for row in sub_rows
        }

    def sort_key(row):
        parent = _top_level_category(categories, row.category_id)
        if parent is None:
            # No category at all: after every categorized product.
            return (
                1,
                (0, "", 0),
                0,
                (0, "", 0),
                row.display_order or 0,
                row.name or "",
                row.id,
            )
        parent_key = (parent.display_order or 0, parent.name or "", parent.id)
        assigned = categories.get(row.category_id)
        group = sub_key.get(row.subcategory_id) if row.subcategory_id else None
        if group is not None:
            grouped = 0
        elif assigned is not None and assigned.parent_id:
            grouped = 0
            group = (assigned.display_order or 0, assigned.name or "", assigned.id)
        else:
            grouped = 1
            group = (0, "", 0)
        return (
            0,
            parent_key,
            grouped,
            group,
            row.display_order or 0,
            row.name or "",
            row.id,
        )

    rows.sort(key=sort_key)
    return _id_rank(rows)


class ProductService:
    """Service for product catalog operations"""

    # ========================================================================
    # Category Operations
    # ========================================================================

    @staticmethod
    async def get_categories(
        db: AsyncSession,
        include_inactive: bool = False,
        parent_id: Optional[int] = None,
        top_level_only: bool = False,
    ) -> List[Category]:
        """
        Get all categories

        Args:
            db: Database session
            include_inactive: Include inactive categories
            parent_id: Filter by parent category ID
            top_level_only: Only return categories without a parent. Nested
                categories are children and must never be presented as
                primary categories on the storefront.

        Returns:
            List of categories
        """
        query = select(Category)

        if not include_inactive:
            query = query.where(Category.is_active == True)

        if parent_id is not None:
            query = query.where(Category.parent_id == parent_id)
        elif top_level_only:
            query = query.where(Category.parent_id.is_(None))

        query = query.order_by(Category.display_order, Category.name)

        result = await db.execute(query)
        categories = result.scalars().all()

        logger.info(f"Retrieved {len(categories)} categories")
        return list(categories)

    @staticmethod
    async def get_child_categories_by_parent(
        db: AsyncSession,
        parent_ids: Optional[List[int]] = None,
        include_inactive: bool = False,
    ) -> Dict[int, List[Category]]:
        """
        Get nested (child) categories grouped by their parent category ID.

        Child categories are a second way of expressing a subcategory (the
        other being the ``product_subcategories`` table). Both must be shown
        as children of their parent, never as primary categories.

        Args:
            db: Database session
            parent_ids: Restrict to these parent category IDs (all when None)
            include_inactive: Include inactive categories

        Returns:
            Mapping of parent category ID -> list of child categories
        """
        query = select(Category).where(Category.parent_id.is_not(None))

        if not include_inactive:
            query = query.where(Category.is_active == True)

        if parent_ids is not None:
            if not parent_ids:
                return {}
            query = query.where(Category.parent_id.in_(parent_ids))

        query = query.order_by(Category.display_order, Category.name)

        result = await db.execute(query)

        children: Dict[int, List[Category]] = {}
        for category in result.scalars().all():
            children.setdefault(category.parent_id, []).append(category)

        return children

    @staticmethod
    async def get_category_product_counts(db: AsyncSession) -> Dict[int, int]:
        """
        Count active products per category, counting both the primary category
        and any additional categories assigned through chair_categories.
        """
        primary = select(
            Chair.id.label("chair_id"), Chair.category_id.label("cat_id")
        ).where(Chair.is_active == True, Chair.category_id.is_not(None))
        extra = (
            select(
                chair_categories.c.chair_id.label("chair_id"),
                chair_categories.c.category_id.label("cat_id"),
            )
            .select_from(
                chair_categories.join(Chair, Chair.id == chair_categories.c.chair_id)
            )
            .where(Chair.is_active == True)
        )
        pairs = primary.union(extra).subquery()

        result = await db.execute(
            select(pairs.c.cat_id, func.count()).group_by(pairs.c.cat_id)
        )
        return {row[0]: row[1] for row in result.all() if row[0] is not None}

    @staticmethod
    async def get_subcategory_product_counts(db: AsyncSession) -> Dict[int, int]:
        """
        Count active products per subcategory, counting both the primary
        subcategory and any assigned through chair_subcategories.
        """
        primary = select(
            Chair.id.label("chair_id"), Chair.subcategory_id.label("sub_id")
        ).where(Chair.is_active == True, Chair.subcategory_id.is_not(None))
        extra = (
            select(
                chair_subcategories.c.chair_id.label("chair_id"),
                chair_subcategories.c.subcategory_id.label("sub_id"),
            )
            .select_from(
                chair_subcategories.join(
                    Chair, Chair.id == chair_subcategories.c.chair_id
                )
            )
            .where(Chair.is_active == True)
        )
        pairs = primary.union(extra).subquery()

        result = await db.execute(
            select(pairs.c.sub_id, func.count()).group_by(pairs.c.sub_id)
        )
        return {row[0]: row[1] for row in result.all() if row[0] is not None}

    @staticmethod
    async def get_category_children(
        db: AsyncSession,
        category_id: Optional[int] = None,
        include_inactive: bool = False,
        with_counts: bool = False,
    ) -> Dict[int, List[Dict[str, Any]]]:
        """
        Get the children of categories, grouped by parent category ID.

        Children are the union of ``product_subcategories`` rows and nested
        categories (categories with a ``parent_id``), each tagged with a
        ``type`` so callers can build the right link for them.

        Args:
            db: Database session
            category_id: Only return children of this category (all when None)
            include_inactive: Include inactive children
            with_counts: Populate ``product_count`` on each child

        Returns:
            Mapping of parent category ID -> list of child dictionaries
        """
        subcategories = await ProductService.get_subcategories(
            db=db, category_id=category_id, include_inactive=include_inactive
        )
        child_categories = await ProductService.get_child_categories_by_parent(
            db=db,
            parent_ids=[category_id] if category_id else None,
            include_inactive=include_inactive,
        )

        subcategory_counts: Dict[int, int] = {}
        category_counts: Dict[int, int] = {}
        if with_counts:
            subcategory_counts = await ProductService.get_subcategory_product_counts(db)
            category_counts = await ProductService.get_category_product_counts(db)

        children: Dict[int, List[Dict[str, Any]]] = {}

        for sub in subcategories:
            children.setdefault(sub.category_id, []).append(
                category_child_from_subcategory(
                    sub, subcategory_counts.get(sub.id, 0)
                )
            )

        for parent_id, categories in child_categories.items():
            for category in categories:
                children.setdefault(parent_id, []).append(
                    category_child_from_category(
                        category, category_counts.get(category.id, 0)
                    )
                )

        for items in children.values():
            items.sort(key=lambda c: (c["display_order"] or 0, c["name"] or ""))

        return children

    @staticmethod
    async def get_category_by_id(db: AsyncSession, category_id: int) -> Category:
        """
        Get category by ID

        Args:
            db: Database session
            category_id: Category ID

        Returns:
            Category instance

        Raises:
            ResourceNotFoundError: If category not found
        """
        result = await db.execute(select(Category).where(Category.id == category_id))
        category = result.scalar_one_or_none()

        if not category:
            raise ResourceNotFoundError(
                resource_type="Category", resource_id=category_id
            )

        return category

    @staticmethod
    async def get_category_by_slug(db: AsyncSession, slug: str) -> Category:
        """
        Get category by slug

        Args:
            db: Database session
            slug: Category slug

        Returns:
            Category instance

        Raises:
            ResourceNotFoundError: If category not found
        """
        result = await db.execute(select(Category).where(Category.slug == slug))
        category = result.scalar_one_or_none()

        if not category:
            raise ResourceNotFoundError(resource_type="Category", resource_id=slug)

        return category

    # ========================================================================
    # Product Operations
    # ========================================================================

    @staticmethod
    async def get_products(
        db: AsyncSession,
        pagination: PaginationParams,
        category_id: Optional[int] = None,
        category_ids: Optional[List[int]] = None,
        subcategory_ids: Optional[List[int]] = None,
        subcategory_id: Optional[int] = None,
        family_id: Optional[int] = None,
        search_query: Optional[str] = None,
        is_featured: Optional[bool] = None,
        is_new: Optional[bool] = None,
        finish_ids: Optional[List[int]] = None,
        upholstery_ids: Optional[List[int]] = None,
        color_ids: Optional[List[int]] = None,
        min_seat_height: Optional[float] = None,
        max_seat_height: Optional[float] = None,
        min_height: Optional[float] = None,
        max_height: Optional[float] = None,
        min_width: Optional[float] = None,
        max_width: Optional[float] = None,
        is_stackable: Optional[bool] = None,
        is_outdoor: Optional[bool] = None,
        is_ada_compliant: Optional[bool] = None,
        max_lead_time_days: Optional[int] = None,
        in_stock_only: bool = False,
        exclude_variations: bool = False,
        smart_sort: bool = False,
        sort: Optional[str] = None,
        featured_first: bool = False,
        include_inactive: bool = False,
    ) -> Dict[str, Any]:
        """
        Get paginated products with comprehensive filters and smart sorting

        Args:
            db: Database session
            pagination: Pagination parameters
            category_id: Filter by category
            subcategory_id: Filter by subcategory
            family_id: Filter by product family
            category_ids / subcategory_ids: Match products in ANY of these
                categories or subcategories (multi-select catalog filter)
            search_query: Search in name, description, model number (uses fuzzy search)
            is_featured: Filter featured products
            is_new: Filter new products
            finish_ids: Filter by finish IDs
            upholstery_ids: Filter by upholstery IDs
            color_ids: Filter by color IDs
            min_seat_height: Minimum seat height filter
            max_seat_height: Maximum seat height filter
            min_height: Minimum overall height filter
            max_height: Maximum overall height filter
            min_width: Minimum width filter
            max_width: Maximum width filter
            is_stackable: Filter stackable products
            is_outdoor: Filter outdoor products
            is_ada_compliant: Filter ADA compliant products
            max_lead_time_days: Maximum lead time in days
            in_stock_only: Show only in-stock products
            exclude_variations: Ignored. Variations are ProductVariation rows,
                so every Chair is a base product, suffixed or not; kept so
                existing callers still work
            smart_sort: Use smart sorting (new → with image → popular → rest)
            sort: Explicit sort order (recommended, model, name-asc, name-desc,
                featured); ignored when smart_sort is True. recommended walks
                parent categories (display_order, then name), then each
                category's subcategories (display_order, then name), then
                product display_order and name. Products with a category but
                no subcategory stay in that category, after its subcategories.
                Products with no category stay last. model is natural model
                number order.
            featured_first: Put featured products ahead of the rest, then
                apply the sort
            include_inactive: Include inactive products

        Returns:
            Paginated response dictionary
        """
        query = select(Chair).options(
            selectinload(Chair.category).selectinload(Category.parent),
            selectinload(Chair.family),
            selectinload(Chair.subcategory),
        )

        if not include_inactive:
            query = query.where(Chair.is_active)

        if category_id:
            query = query.where(_chair_in_category(category_id))

        if subcategory_id:
            query = query.where(_chair_in_subcategory(subcategory_id))

        if category_ids or subcategory_ids:
            query = query.where(
                or_(
                    *[_chair_in_category(cid) for cid in category_ids or []],
                    *[_chair_in_subcategory(sid) for sid in subcategory_ids or []],
                )
            )

        if family_id:
            chair_in_family = or_(
                Chair.family_id == family_id,
                Chair.id.in_(
                    select(chair_secondary_families.c.chair_id).where(
                        chair_secondary_families.c.family_id == family_id
                    )
                ),
                Chair.id.in_(
                    select(ProductVariation.product_id)
                    .select_from(variation_families)
                    .join(
                        ProductVariation,
                        variation_families.c.variation_id == ProductVariation.id,
                    )
                    .where(variation_families.c.family_id == family_id)
                ),
            )
            query = query.where(chair_in_family)

        if is_featured is not None:
            query = query.where(Chair.is_featured == is_featured)

        if is_new is not None:
            query = query.where(Chair.is_new == is_new)

        # Finish / upholstery / color filters — these are stored as JSON id
        # arrays on Chair (available_finishes/available_upholsteries/
        # available_colors), not FK columns, and JSON "contains any of"
        # isn't portable across MySQL/SQLite/Postgres, so resolve the
        # matching ids in Python and filter by Chair.id.in_(...).
        if finish_ids or upholstery_ids or color_ids:
            from backend.services.product_search_index import get_option_map

            option_map = await get_option_map(db)
            for position, wanted in (
                (0, finish_ids),
                (1, upholstery_ids),
                (2, color_ids),
            ):
                if wanted:
                    wanted_set = set(wanted)
                    matching_ids = {
                        chair_id
                        for chair_id, options in option_map.items()
                        if not wanted_set.isdisjoint(options[position])
                    }
                    query = query.where(Chair.id.in_(matching_ids))

        # Dimension filters
        if min_seat_height is not None:
            query = query.where(Chair.seat_height >= min_seat_height)

        if max_seat_height is not None:
            query = query.where(Chair.seat_height <= max_seat_height)

        if min_height is not None:
            query = query.where(Chair.height >= min_height)

        if max_height is not None:
            query = query.where(Chair.height <= max_height)

        if min_width is not None:
            query = query.where(Chair.width >= min_width)

        if max_width is not None:
            query = query.where(Chair.width <= max_width)

        # Feature filters
        if is_stackable is not None:
            # No dedicated column: "Stackable" lives in the Chair.features JSON
            # array. Resolve matching ids in Python (portable across dialects).
            feature_rows = (
                await db.execute(select(Chair.id, Chair.features))
            ).all()
            stackable_ids = {
                row.id
                for row in feature_rows
                if _features_include(row.features, "stackable")
            }
            if is_stackable:
                query = query.where(Chair.id.in_(stackable_ids))
            else:
                query = query.where(Chair.id.not_in(stackable_ids))

        if is_outdoor is not None:
            query = query.where(Chair.is_outdoor_suitable == is_outdoor)

        if is_ada_compliant is not None:
            query = query.where(Chair.ada_compliant == is_ada_compliant)

        # Lead time filter
        if max_lead_time_days is not None:
            query = query.where(Chair.lead_time_days <= max_lead_time_days)

        # Stock filter
        if in_stock_only:
            query = query.where(
                func.lower(Chair.stock_status).in_(IN_STOCK_STATUSES)
            )

        if search_query:
            search_term = f"%{search_query}%"
            keyword_match = cast(Chair.keywords, String).ilike(search_term)
            # Full model numbers ("6246WB.P", "6246 WB.P", "6246-wbp") match the
            # number and suffix run together, ignoring spaces, dashes and dots
            model_term = re.sub(r"[\s.\-]+", "", search_query).lower()
            full_model = func.replace(
                func.lower(
                    func.coalesce(Chair.model_number, "")
                    + func.coalesce(Chair.model_suffix, "")
                ),
                ".",
                "",
            )
            query = query.where(
                or_(
                    Chair.name.ilike(search_term),
                    Chair.model_number.ilike(search_term),
                    full_model.like(f"%{model_term}%") if model_term else false(),
                    Chair.short_description.ilike(search_term),
                    Chair.full_description.ilike(search_term),
                    keyword_match,
                )
            )

        has_image = _has_displayable_image_rank()
        if featured_first:
            query = query.order_by(Chair.is_featured.desc())
        if smart_sort:
            query = query.order_by(
                Chair.is_new.desc(),
                has_image.desc(),
                Chair.view_count.desc(),
                Chair.display_order,
                Chair.name,
            )
        elif sort == "recommended":
            query = query.order_by(await _recommended_catalog_rank(db, query), Chair.id)
        elif sort == "model":
            query = query.order_by(await _model_number_rank(db, query), Chair.id)
        elif sort == "name-asc":
            query = query.order_by(Chair.name.asc())
        elif sort == "name-desc":
            query = query.order_by(Chair.name.desc())
        elif sort == "featured":
            query = query.order_by(
                Chair.is_featured.desc(),
                has_image.desc(),
                Chair.display_order,
                Chair.name,
            )
        else:
            query = query.order_by(
                has_image.desc(),
                Chair.display_order,
                Chair.name,
            )

        result = await paginate(db, query, pagination)

        for product in result["items"]:
            if product.category and product.category.parent:
                product.category.parent_slug = product.category.parent.slug

        if family_id and result["items"]:
            chair_ids = [p.id for p in result["items"]]
            vf_stmt = (
                select(ProductVariation)
                .join(
                    variation_families,
                    variation_families.c.variation_id == ProductVariation.id,
                )
                .where(
                    variation_families.c.family_id == family_id,
                    ProductVariation.product_id.in_(chair_ids),
                )
                .order_by(ProductVariation.display_order, ProductVariation.id)
            )
            vf_result = await db.execute(vf_stmt)
            vf_rows = vf_result.scalars().all()
            chair_to_variation = {}
            for v in vf_rows:
                if v.product_id not in chair_to_variation:
                    chair_to_variation[v.product_id] = v
            for product in result["items"]:
                v = chair_to_variation.get(product.id)
                if v:
                    setattr(product, "variation_id", v.id)
                    var_img = v.primary_image_url
                    if not var_img and v.images:
                        imgs = v.images
                        if isinstance(imgs, list) and imgs:
                            first = imgs[0]
                            var_img = (
                                first.get("url", first)
                                if isinstance(first, dict)
                                else first
                            )
                    if var_img:
                        setattr(product, "primary_image_url", var_img)
                        setattr(product, "primary_image", var_img)

        logger.info(
            f"Retrieved {len(result['items'])} products (page {pagination.page}, "
            f"total {result['total']}, filters applied: {len([f for f in [category_id, subcategory_id, family_id, search_query] if f])})"
        )

        return result

    @staticmethod
    async def get_product_by_id(
        db: AsyncSession, product_id: int, increment_view: bool = False
    ) -> Chair:
        """
        Get product by ID

        Args:
            db: Database session
            product_id: Product ID
            increment_view: Whether to increment view count

        Returns:
            Chair instance

        Raises:
            ResourceNotFoundError: If product not found
        """
        result = await db.execute(
            select(Chair)
            .options(
                selectinload(Chair.category).selectinload(Category.parent),
                selectinload(Chair.subcategory),
                selectinload(Chair.family),
                selectinload(Chair.secondary_families),
                selectinload(Chair.variations).selectinload(ProductVariation.finish),
                selectinload(Chair.variations).selectinload(
                    ProductVariation.upholstery
                ),
                selectinload(Chair.variations).selectinload(ProductVariation.color),
                selectinload(Chair.variations).selectinload(ProductVariation.families),
            )
            .where(Chair.id == product_id)
        )
        product = result.scalar_one_or_none()

        if not product:
            raise ResourceNotFoundError(resource_type="Product", resource_id=product_id)

        # Populate parent_slug for frontend routing
        if product.category and product.category.parent:
            product.category.parent_slug = product.category.parent.slug

        # Increment view count
        if increment_view:
            await _increment_view_count(db, product)

        return product

    @staticmethod
    async def get_product_by_model_number(
        db: AsyncSession, model_number: str, increment_view: bool = False
    ) -> Chair:
        """
        Get product by model number

        Args:
            db: Database session
            model_number: Product model number
            increment_view: Whether to increment view count

        Returns:
            Chair instance

        Raises:
            ResourceNotFoundError: If product not found
        """
        # model_number is not unique (variations/suffixes share it): prefer an
        # active product, then the lowest id, for a deterministic result.
        result = await db.execute(
            select(Chair)
            .options(selectinload(Chair.category))
            .where(Chair.model_number == model_number)
            .order_by(Chair.is_active.desc(), Chair.id.asc())
            .limit(1)
        )
        product = result.scalars().first()

        if not product:
            raise ResourceNotFoundError(
                resource_type="Product", resource_id=model_number
            )

        # Increment view count
        if increment_view:
            await _increment_view_count(db, product)

        return product

    @staticmethod
    async def get_product_by_slug(
        db: AsyncSession, slug: str, increment_view: bool = False
    ) -> Chair:
        """
        Get product by slug

        Args:
            db: Database session
            slug: Product slug
            increment_view: Whether to increment view count

        Returns:
            Chair instance

        Raises:
            ResourceNotFoundError: If product not found
        """
        result = await db.execute(
            select(Chair)
            .options(
                selectinload(Chair.category).selectinload(Category.parent),
                selectinload(Chair.subcategory),
                selectinload(Chair.family),
                selectinload(Chair.variations).selectinload(ProductVariation.finish),
                selectinload(Chair.variations).selectinload(
                    ProductVariation.upholstery
                ),
                selectinload(Chair.variations).selectinload(ProductVariation.color),
            )
            .where(Chair.slug == slug)
        )
        product = result.scalar_one_or_none()

        if not product:
            raise ResourceNotFoundError(resource_type="Product", resource_id=slug)

        # Populate parent_slug for frontend routing
        if product.category and product.category.parent:
            product.category.parent_slug = product.category.parent.slug

        # Increment view count
        if increment_view:
            await _increment_view_count(db, product)

        return product

    @staticmethod
    async def search_products_fuzzy(
        db: AsyncSession, search_query: str, limit: int = 50, threshold: int = 75
    ) -> List[Chair]:
        """
        Fuzzy search for products using the in-process search index

        Ranking: exact model number, model number prefix, name token matches,
        other text (description, category/family names, keywords) token
        matches, then fuzzy (typo-tolerant) matches scoring >= threshold.

        Args:
            db: Database session
            search_query: Search query
            limit: Maximum results
            threshold: Minimum similarity score (0-100) for fuzzy matches

        Returns:
            List of matching products sorted by relevance
        """
        from backend.services import product_search_index

        index = await product_search_index.get_index(db)
        product_ids = product_search_index.search(
            index, search_query, limit=limit, threshold=threshold
        )
        if not product_ids:
            logger.info(f"Fuzzy search for '{search_query}' returned 0 results")
            return []

        result = await db.execute(
            select(Chair)
            .options(selectinload(Chair.category))
            .where(and_(Chair.id.in_(product_ids), Chair.is_active))
        )
        by_id = {p.id: p for p in result.scalars().all()}
        products = [by_id[pid] for pid in product_ids if pid in by_id]

        logger.info(
            f"Fuzzy search for '{search_query}' returned {len(products)} results"
        )
        return products

    # ========================================================================
    # Finish Operations
    # ========================================================================

    @staticmethod
    async def get_finishes(
        db: AsyncSession,
        finish_type: Optional[str] = None,
        grade: Optional[str] = None,
        include_inactive: bool = False,
    ) -> List[Finish]:
        """
        Get all finishes

        Args:
            db: Database session
            finish_type: Filter by finish type
            grade: Filter by grade (Standard, Premium, Premium Plus, Artisan)
            include_inactive: Include inactive finishes

        Returns:
            List of finishes
        """
        query = select(Finish)

        if not include_inactive:
            query = query.where(Finish.is_active == True)

        if finish_type:
            query = query.where(Finish.finish_type == finish_type)

        if grade:
            query = query.where(Finish.grade == grade)

        query = query.order_by(Finish.display_order, Finish.name)

        result = await db.execute(query)
        finishes = result.scalars().all()

        logger.info(f"Retrieved {len(finishes)} finishes")
        return list(finishes)

    @staticmethod
    async def get_finish_by_id(db: AsyncSession, finish_id: int) -> Finish:
        """
        Get finish by ID

        Args:
            db: Database session
            finish_id: Finish ID

        Returns:
            Finish instance

        Raises:
            ResourceNotFoundError: If finish not found
        """
        result = await db.execute(select(Finish).where(Finish.id == finish_id))
        finish = result.scalar_one_or_none()

        if not finish:
            raise ResourceNotFoundError(resource_type="Finish", resource_id=finish_id)

        return finish

    # ========================================================================
    # Upholstery Operations
    # ========================================================================

    @staticmethod
    async def get_upholsteries(
        db: AsyncSession,
        material_type: Optional[str] = None,
        include_inactive: bool = False,
    ) -> List[Upholstery]:
        """
        Get all upholsteries

        Args:
            db: Database session
            material_type: Filter by material type
            include_inactive: Include inactive upholsteries

        Returns:
            List of upholsteries
        """
        query = select(Upholstery)

        if not include_inactive:
            query = query.where(Upholstery.is_active == True)

        if material_type:
            query = query.where(Upholstery.material_type == material_type)

        query = query.order_by(Upholstery.display_order, Upholstery.name)

        result = await db.execute(query)
        upholsteries = result.scalars().all()

        logger.info(f"Retrieved {len(upholsteries)} upholsteries")
        return list(upholsteries)

    @staticmethod
    async def get_upholstery_by_id(db: AsyncSession, upholstery_id: int) -> Upholstery:
        """
        Get upholstery by ID

        Args:
            db: Database session
            upholstery_id: Upholstery ID

        Returns:
            Upholstery instance

        Raises:
            ResourceNotFoundError: If upholstery not found
        """
        result = await db.execute(
            select(Upholstery).where(Upholstery.id == upholstery_id)
        )
        upholstery = result.scalar_one_or_none()

        if not upholstery:
            raise ResourceNotFoundError(
                resource_type="Upholstery", resource_id=upholstery_id
            )

        return upholstery

    # ========================================================================
    # Enhanced Product Methods (NEW - Product System Overhaul)
    # ========================================================================

    @staticmethod
    async def get_product_with_variations(
        db: AsyncSession, product_id: int, include_inactive_variations: bool = False
    ) -> Dict[str, Any]:
        """
        Get product with all variations and related data

        Args:
            db: Database session
            product_id: Product ID
            include_inactive_variations: Include inactive variations

        Returns:
            dict with product, variations, family, subcategory info
        """
        # Get product with relationships
        # Load variations with their finish, upholstery, and color relationships
        stmt = (
            select(Chair)
            .options(
                selectinload(Chair.category),
                selectinload(Chair.subcategory),
                selectinload(Chair.family),
                selectinload(Chair.variations).selectinload(ProductVariation.finish),
                selectinload(Chair.variations).selectinload(
                    ProductVariation.upholstery
                ),
                selectinload(Chair.variations).selectinload(ProductVariation.color),
                selectinload(Chair.variations).selectinload(ProductVariation.families),
            )
            .where(Chair.id == product_id)
        )
        result = await db.execute(stmt)
        product = result.scalar_one_or_none()

        if not product:
            raise ResourceNotFoundError(resource_type="Product", resource_id=product_id)

        # Filter variations
        variations = product.variations
        if not include_inactive_variations:
            variations = [v for v in variations if v.is_available]

        # Sort variations by display order
        variations.sort(key=lambda v: v.display_order)

        return {
            "product": product,
            "variations": variations,
            "family": product.family,
            "subcategory": product.subcategory,
            "category": product.category,
        }

    @staticmethod
    async def get_available_options(
        db: AsyncSession, product_id: int
    ) -> Dict[str, Any]:
        """
        Get all available options for a product (colors, finishes, upholsteries)

        Args:
            db: Database session
            product_id: Product ID

        Returns:
            dict with colors, finishes, upholsteries lists
        """
        # Get product to check available_colors field
        stmt = select(Chair).where(Chair.id == product_id)
        result = await db.execute(stmt)
        product = result.scalar_one_or_none()

        if not product:
            raise ResourceNotFoundError(resource_type="Product", resource_id=product_id)

        # Get colors (filter by product's available_colors if specified)
        colors_query = select(Color).where(Color.is_active == True)
        if product.available_colors:
            colors_query = colors_query.where(Color.id.in_(product.available_colors))
        colors_query = colors_query.order_by(Color.display_order, Color.name)
        colors_result = await db.execute(colors_query)
        colors = list(colors_result.scalars().all())
        if not product.colors_enabled:
            colors = []

        # Get active finishes
        finishes_query = (
            select(Finish)
            .where(Finish.is_active == True)
            .order_by(Finish.display_order, Finish.name)
        )
        finishes_result = await db.execute(finishes_query)
        finishes = list(finishes_result.scalars().all())

        # Get active upholsteries
        upholsteries_query = (
            select(Upholstery)
            .where(Upholstery.is_active == True)
            .order_by(Upholstery.display_order, Upholstery.name)
        )
        upholsteries_result = await db.execute(upholsteries_query)
        upholsteries = list(upholsteries_result.scalars().all())
        if not product.upholstery_enabled:
            upholsteries = []

        # Get custom options applicable to this product's category
        options_query = select(CustomOption).where(CustomOption.is_active == True)
        options_result = await db.execute(options_query)
        all_options = options_result.scalars().all()

        # Filter options by applicable categories
        applicable_options = []
        for option in all_options:
            if (
                not option.applicable_categories
                or product.category_id in option.applicable_categories
            ):
                applicable_options.append(option)

        applicable_options.sort(key=lambda o: o.display_order)

        return {
            "colors": colors,
            "finishes": finishes,
            "upholsteries": upholsteries,
            "custom_options": applicable_options,
        }

    @staticmethod
    async def get_product_images(
        db: AsyncSession, product_id: int, variation_id: Optional[int] = None
    ) -> Dict[str, Any]:
        """
        Get product images organized by type (side, front, gallery)

        Args:
            db: Database session
            product_id: Product ID
            variation_id: Optional variation ID for variation-specific images

        Returns:
            dict with primary_image, hover_image, gallery images
        """
        # Get product
        stmt = select(Chair).where(Chair.id == product_id)
        result = await db.execute(stmt)
        product = result.scalar_one_or_none()

        if not product:
            raise ResourceNotFoundError(resource_type="Product", resource_id=product_id)

        hover = product.hover_images or []
        images = {
            "primary_image_url": product.primary_image_url,
            "hover_image_url": hover[0] if len(hover) > 0 else None,
            "hover_images": hover,
            "gallery": product.images or [],
        }

        # If variation specified, overlay variation images
        if variation_id:
            var_stmt = select(ProductVariation).where(
                ProductVariation.id == variation_id
            )
            var_result = await db.execute(var_stmt)
            variation = var_result.scalar_one_or_none()

            if variation:
                if variation.primary_image_url:
                    images["primary_image_url"] = variation.primary_image_url
                if variation.images:
                    images["gallery"] = variation.images + images["gallery"]

        return images

    @staticmethod
    async def filter_products(
        db: AsyncSession,
        category_id: Optional[int] = None,
        subcategory_id: Optional[int] = None,
        family_id: Optional[int] = None,
        tags: Optional[List[str]] = None,
        search: Optional[str] = None,
        is_active: bool = True,
        pagination: Optional[PaginationParams] = None,
    ):
        """
        Advanced product filtering

        Args:
            db: Database session
            category_id: Filter by category
            subcategory_id: Filter by subcategory
            family_id: Filter by family
            tags: Filter by tag slugs
            search: Search in name, model_number, description
            is_active: Filter active products
            pagination: Pagination parameters

        Returns:
            Paginated product results
        """
        query = select(Chair).options(
            selectinload(Chair.category),
            selectinload(Chair.subcategory),
            selectinload(Chair.family),
        )

        # Apply filters
        if is_active:
            query = query.where(Chair.is_active == True)

        if category_id:
            query = query.where(_chair_in_category(category_id))

        if subcategory_id:
            query = query.where(_chair_in_subcategory(subcategory_id))

        if family_id:
            chair_in_family = or_(
                Chair.family_id == family_id,
                Chair.id.in_(
                    select(chair_secondary_families.c.chair_id).where(
                        chair_secondary_families.c.family_id == family_id
                    )
                ),
                Chair.id.in_(
                    select(ProductVariation.product_id)
                    .select_from(variation_families)
                    .join(
                        ProductVariation,
                        variation_families.c.variation_id == ProductVariation.id,
                    )
                    .where(variation_families.c.family_id == family_id)
                ),
            )
            query = query.where(chair_in_family)

        if search:
            search_term = f"%{search}%"
            query = query.where(
                or_(
                    Chair.name.ilike(search_term),
                    Chair.model_number.ilike(search_term),
                    Chair.short_description.ilike(search_term),
                    Chair.full_description.ilike(search_term),
                )
            )

        # Tag filtering (requires join)
        if tags:
            from backend.models.chair import ProductTagAssociation

            query = (
                query.join(
                    ProductTagAssociation, Chair.id == ProductTagAssociation.product_id
                )
                .join(ProductTag, ProductTagAssociation.tag_id == ProductTag.id)
                .where(ProductTag.slug.in_(tags))
                .distinct()
            )

        # Default ordering
        query = query.order_by(Chair.display_order, Chair.name)

        # Paginate if requested
        if pagination:
            return await paginate(db, query, pagination)

        result = await db.execute(query)
        products = result.scalars().all()
        return list(products)

    @staticmethod
    async def get_related_products(
        db: AsyncSession, product_id: int, limit: int = 6
    ) -> List[Chair]:
        """
        Products to recommend alongside this one.

        Same subcategory (primary or an extra chair_subcategories assignment).
        Model number and keywords do not pull in other subcategories. With no
        subcategory, the next grouping already on the product: its closest
        category (a nested category when it has one), then its family.
        """
        stmt = select(Chair).where(Chair.id == product_id)
        result = await db.execute(stmt)
        product = result.scalar_one_or_none()

        if not product:
            raise ResourceNotFoundError(resource_type="Product", resource_id=product_id)

        subcategory_ids = await _assigned_ids(
            db,
            chair_subcategories.c.subcategory_id,
            chair_subcategories.c.chair_id,
            product.id,
            product.subcategory_id,
        )
        if subcategory_ids:
            group = "subcategory"
            membership = or_(*[_chair_in_subcategory(sid) for sid in subcategory_ids])
        else:
            category_ids = await _closest_category_ids(
                db,
                await _assigned_ids(
                    db,
                    chair_categories.c.category_id,
                    chair_categories.c.chair_id,
                    product.id,
                    product.category_id,
                ),
            )
            if category_ids:
                group = "category"
                membership = or_(*[_chair_in_category(cid) for cid in category_ids])
            else:
                family_ids = await _assigned_ids(
                    db,
                    chair_secondary_families.c.family_id,
                    chair_secondary_families.c.chair_id,
                    product.id,
                    product.family_id,
                )
                variation_family_ids = (
                    await db.execute(
                        select(variation_families.c.family_id)
                        .select_from(variation_families)
                        .join(
                            ProductVariation,
                            variation_families.c.variation_id == ProductVariation.id,
                        )
                        .where(ProductVariation.product_id == product.id)
                    )
                ).scalars().all()
                for family_id in variation_family_ids:
                    if family_id and family_id not in family_ids:
                        family_ids.append(int(family_id))
                if not family_ids:
                    return []
                group = "family"
                membership = or_(*[_chair_in_family(fid) for fid in family_ids])

        result = await db.execute(
            select(Chair)
            .options(selectinload(Chair.category))
            .where(
                Chair.id != product_id,
                Chair.is_active == True,
                membership,
            )
            .order_by(Chair.display_order, Chair.name, Chair.id)
            .limit(limit)
        )
        products = list(result.scalars().all())
        logger.info(
            f"Related products for {product_id}: {len(products)} via {group}"
        )
        return products

    # ========================================================================
    # Family & Subcategory Methods (NEW)
    # ========================================================================

    @staticmethod
    async def get_families(
        db: AsyncSession,
        category_id: Optional[int] = None,
        featured_only: bool = False,
        include_inactive: bool = False,
        category_ids: Optional[List[int]] = None,
    ) -> List[ProductFamily]:
        """Get product families with category and subcategory loaded."""
        query = (
            select(ProductFamily)
            .options(
                selectinload(ProductFamily.category),
                selectinload(ProductFamily.subcategory),
            )
        )

        if not include_inactive:
            query = query.where(ProductFamily.is_active == True)

        if featured_only:
            query = query.where(ProductFamily.is_featured == True)

        # A family listed under several categories matches any of them
        if category_id:
            query = query.where(family_categories_service.in_categories([category_id]))

        if category_ids:
            query = query.where(family_categories_service.in_categories(category_ids))

        query = query.order_by(ProductFamily.display_order, ProductFamily.name)

        result = await db.execute(query)
        return list(result.scalars().all())

    @staticmethod
    async def get_subcategories(
        db: AsyncSession,
        category_id: Optional[int] = None,
        include_inactive: bool = False,
    ) -> List[ProductSubcategory]:
        """Get product subcategories"""
        query = select(ProductSubcategory)

        if not include_inactive:
            query = query.where(ProductSubcategory.is_active == True)

        if category_id:
            query = query.where(ProductSubcategory.category_id == category_id)

        query = query.order_by(
            ProductSubcategory.display_order, ProductSubcategory.name
        )

        result = await db.execute(query)
        return list(result.scalars().all())

    # ========================================================================
    # Cache Management
    # ========================================================================

    @staticmethod
    async def get_cache_timestamps(db: AsyncSession) -> Dict[str, str]:
        """
        Get latest update timestamps for all product-related data

        This endpoint helps mobile apps determine if their cached data is stale
        by checking the last modification time for each data type.

        Args:
            db: Database session

        Returns:
            Dict with timestamps for each data type:
            {
                "products": "2024-12-27T10:30:00Z",
                "categories": "2024-12-27T10:30:00Z",
                "variations": "2024-12-27T10:30:00Z",
                "colors": "2024-12-27T10:30:00Z",
                "finishes": "2024-12-27T10:30:00Z",
                "upholsteries": "2024-12-27T10:30:00Z",
                "families": "2024-12-27T10:30:00Z",
                "subcategories": "2024-12-27T10:30:00Z"
            }
        """
        timestamps = {}

        # Products (chairs)
        result = await db.execute(
            select(func.max(Chair.updated_at)).where(Chair.is_active == True)
        )
        timestamps["products"] = result.scalar() or None

        # Categories
        result = await db.execute(
            select(func.max(Category.updated_at)).where(Category.is_active == True)
        )
        timestamps["categories"] = result.scalar() or None

        # Product Variations
        result = await db.execute(
            select(func.max(ProductVariation.updated_at)).where(
                ProductVariation.is_available == True
            )
        )
        timestamps["variations"] = result.scalar() or None

        # Colors
        result = await db.execute(
            select(func.max(Color.updated_at)).where(Color.is_active == True)
        )
        timestamps["colors"] = result.scalar() or None

        # Finishes
        result = await db.execute(
            select(func.max(Finish.updated_at)).where(Finish.is_active == True)
        )
        timestamps["finishes"] = result.scalar() or None

        # Upholsteries
        result = await db.execute(
            select(func.max(Upholstery.updated_at)).where(Upholstery.is_active == True)
        )
        timestamps["upholsteries"] = result.scalar() or None

        # Product Families
        result = await db.execute(
            select(func.max(ProductFamily.updated_at)).where(
                ProductFamily.is_active == True
            )
        )
        timestamps["families"] = result.scalar() or None

        # Product Subcategories
        result = await db.execute(
            select(func.max(ProductSubcategory.updated_at)).where(
                ProductSubcategory.is_active == True
            )
        )
        timestamps["subcategories"] = result.scalar() or None

        # Convert datetime objects to ISO format strings
        for key, timestamp in timestamps.items():
            if timestamp:
                # Convert to UTC and format as ISO string
                timestamps[key] = (
                    timestamp.isoformat() + "Z"
                    if timestamp.tzinfo
                    else timestamp.isoformat() + "Z"
                )
            else:
                timestamps[key] = None

        logger.info("Retrieved cache timestamps")
        return timestamps

    # ========================================================================
    # Search Index Management
    # ========================================================================

    @staticmethod
    async def warm_search_cache(db: AsyncSession) -> int:
        """
        Build this worker's in-process product search index ahead of the
        first search request.

        Args:
            db: Database session

        Returns:
            int: Number of products indexed
        """
        from backend.services import product_search_index

        try:
            index = await product_search_index.get_index(db)
            return len(index.entries)
        except Exception as e:
            logger.error(f"Error warming search index: {e}")
            return 0
