"""
Admin Service

Handles admin operations for products, companies, quotes, and content management
"""

import logging
import re
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import and_, asc, delete, desc, func, insert, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backend.core.exceptions import (
    AuthorizationError,
    BusinessLogicError,
    ResourceNotFoundError,
    ValidationError,
)
from backend.models.chair import (
    Category,
    Chair,
    Finish,
    ProductFamily,
    ProductSubcategory,
    ProductVariation,
    Upholstery,
    chair_categories,
    chair_secondary_families,
    chair_subcategories,
    variation_families,
)
from backend.models.company import AdminUser, Company, CompanyStatus
from backend.models.content import (
    FAQ,
    Catalog,
    CompanyInfo,
    ContactLocation,
    FAQCategory,
    Installation,
    TeamMember,
)
from backend.models.quote import Quote, QuoteItem, QuoteStatus

logger = logging.getLogger(__name__)


def _chair_in_category_tree(category_id: int):
    """
    Match products whose primary or additional categories include this
    category or one of its nested (child) categories.
    """
    tree = select(Category.id).where(or_(Category.id == category_id, Category.parent_id == category_id))
    return or_(
        Chair.category_id.in_(tree),
        Chair.id.in_(select(chair_categories.c.chair_id).where(chair_categories.c.category_id.in_(tree))),
    )


def _chair_in_subcategory(subcategory_id: int):
    """Match products whose primary or additional subcategories include this subcategory."""
    return or_(
        Chair.subcategory_id == subcategory_id,
        Chair.id.in_(
            select(chair_subcategories.c.chair_id).where(
                chair_subcategories.c.subcategory_id == subcategory_id
            )
        ),
    )


def _chair_has_no_subcategory():
    return and_(
        Chair.subcategory_id.is_(None),
        Chair.id.not_in(select(chair_subcategories.c.chair_id)),
    )


def _chair_in_family(family_id: int):
    """Match products whose main or secondary family is this family."""
    return or_(
        Chair.family_id == family_id,
        Chair.id.in_(
            select(chair_secondary_families.c.chair_id).where(
                chair_secondary_families.c.family_id == family_id
            )
        ),
    )


def _chair_has_no_family():
    return and_(
        Chair.family_id.is_(None),
        Chair.id.not_in(select(chair_secondary_families.c.chair_id)),
    )


def admin_product_filters(
    search: Optional[str] = None,
    category_id: Optional[int] = None,
    subcategory_id: Optional[int] = None,
    family_id: Optional[int] = None,
    is_active: Optional[bool] = None,
) -> list:
    """
    WHERE clauses for the admin product list (and its "all matching IDs").

    category_id also matches the category's nested categories; subcategory_id
    and family_id use 0 for "has none".
    """
    filters = []
    if search:
        filters.append(
            or_(
                Chair.name.ilike(f"%{search}%"),
                Chair.short_description.ilike(f"%{search}%"),
                Chair.full_description.ilike(f"%{search}%"),
                Chair.model_number.ilike(f"%{search}%"),
            )
        )
    if category_id:
        filters.append(_chair_in_category_tree(category_id))
    if subcategory_id is not None:
        filters.append(_chair_in_subcategory(subcategory_id) if subcategory_id else _chair_has_no_subcategory())
    if family_id is not None:
        filters.append(_chair_in_family(family_id) if family_id else _chair_has_no_family())
    if is_active is not None:
        filters.append(Chair.is_active == is_active)
    return filters


# Allowed company status transitions. Intentionally permissive - only blocks
# reverting back to PENDING once a company has left that initial state.
COMPANY_STATUS_TRANSITIONS: Dict[CompanyStatus, set] = {
    CompanyStatus.PENDING: {
        CompanyStatus.PENDING,
        CompanyStatus.ACTIVE,
        CompanyStatus.SUSPENDED,
        CompanyStatus.INACTIVE,
    },
    CompanyStatus.ACTIVE: {
        CompanyStatus.ACTIVE,
        CompanyStatus.SUSPENDED,
        CompanyStatus.INACTIVE,
    },
    CompanyStatus.SUSPENDED: {
        CompanyStatus.SUSPENDED,
        CompanyStatus.ACTIVE,
        CompanyStatus.INACTIVE,
    },
    CompanyStatus.INACTIVE: {
        CompanyStatus.INACTIVE,
        CompanyStatus.ACTIVE,
        CompanyStatus.SUSPENDED,
    },
}

# Allowed quote status transitions. Terminal statuses (ACCEPTED/DECLINED/EXPIRED)
# cannot be reverted back to DRAFT/SUBMITTED/UNDER_REVIEW/QUOTED.
QUOTE_STATUS_TRANSITIONS: Dict[QuoteStatus, set] = {
    QuoteStatus.DRAFT: {QuoteStatus.DRAFT, QuoteStatus.SUBMITTED},
    QuoteStatus.SUBMITTED: {
        QuoteStatus.SUBMITTED,
        QuoteStatus.UNDER_REVIEW,
        QuoteStatus.QUOTED,
        QuoteStatus.DECLINED,
        QuoteStatus.EXPIRED,
    },
    QuoteStatus.UNDER_REVIEW: {
        QuoteStatus.UNDER_REVIEW,
        QuoteStatus.QUOTED,
        QuoteStatus.DECLINED,
        QuoteStatus.EXPIRED,
    },
    QuoteStatus.QUOTED: {
        QuoteStatus.QUOTED,
        QuoteStatus.ACCEPTED,
        QuoteStatus.DECLINED,
        QuoteStatus.EXPIRED,
    },
    QuoteStatus.ACCEPTED: {QuoteStatus.ACCEPTED},
    QuoteStatus.DECLINED: {QuoteStatus.DECLINED},
    QuoteStatus.EXPIRED: {QuoteStatus.EXPIRED},
}


class AdminService:
    """Service for admin operations"""

    # ========================================================================
    # Product Management
    # ========================================================================

    @staticmethod
    async def get_all_products(
        db: AsyncSession,
        page: int = 1,
        page_size: int = 20,
        search: Optional[str] = None,
        category_id: Optional[int] = None,
        is_active: Optional[bool] = None,
        sort_by: Optional[str] = None,
        sort_dir: Optional[str] = None,
        subcategory_id: Optional[int] = None,
        family_id: Optional[int] = None,
    ) -> Tuple[List[Chair], int]:
        """
        Get all products with pagination, filtering and sorting.

        sort_by: name, model_number, base_price, view_count, quote_count, is_active, created_at, category
        sort_dir: asc, desc (default asc)
        """
        query = select(Chair).options(
            selectinload(Chair.category),
            selectinload(Chair.subcategory),
            selectinload(Chair.family),
            selectinload(Chair.variations).selectinload(ProductVariation.finish),
            selectinload(Chair.variations).selectinload(ProductVariation.upholstery),
            selectinload(Chair.variations).selectinload(ProductVariation.color),
            selectinload(Chair.variations).selectinload(ProductVariation.families),
        )

        filters = admin_product_filters(search, category_id, subcategory_id, family_id, is_active)
        query = query.where(*filters)
        count_query = select(func.count(Chair.id)).where(*filters)

        total_result = await db.execute(count_query)
        total_count = total_result.scalar()

        order_col = None
        if sort_by and sort_by != "category":
            col = getattr(Chair, sort_by, None)
            if col is not None:
                order_col = desc(col) if (sort_dir or "asc").lower() == "desc" else asc(col)
        if order_col is None and sort_by == "category":
            query = query.join(Chair.category)
            order_col = desc(Category.name) if (sort_dir or "asc").lower() == "desc" else asc(Category.name)
        if order_col is None:
            order_col = desc(Chair.created_at)

        offset = (page - 1) * page_size
        query = query.order_by(order_col).offset(offset).limit(page_size)

        result = await db.execute(query)
        products = result.scalars().all()

        logger.info(
            f"Retrieved {len(products)} products (page {page}, total: {total_count})"
        )

        return list(products), total_count

    @staticmethod
    async def create_product(db: AsyncSession, product_data: Dict[str, Any]) -> Chair:
        """
        Create new product with variations if provided

        Args:
            db: Database session
            product_data: Product data (may include 'variations' key)

        Returns:
            Created product
        """
        variations_data = product_data.pop("variations", None)
        secondary_family_ids = product_data.pop("secondary_family_ids", None) or []
        category_ids = product_data.pop("category_ids", None)
        subcategory_ids = product_data.pop("subcategory_ids", None)

        # The primary category/subcategory falls back to the first entry of
        # the multi-select when it wasn't sent explicitly.
        if not product_data.get("category_id") and category_ids:
            product_data["category_id"] = category_ids[0]
        if not product_data.get("category_id"):
            raise ValidationError(
                "A primary category is required. Choose a category before saving."
            )
        if not product_data.get("subcategory_id") and subcategory_ids:
            product_data["subcategory_id"] = subcategory_ids[0]

        if product_data.get("category_id"):
            result = await db.execute(
                select(Category).where(Category.id == product_data["category_id"])
            )
            category = result.scalar_one_or_none()
            if not category:
                raise ValidationError("Invalid category ID")
        if product_data.get("subcategory_id"):
            result = await db.execute(
                select(ProductSubcategory).where(ProductSubcategory.id == product_data["subcategory_id"])
            )
            if not result.scalar_one_or_none():
                raise ValidationError(f"Subcategory ID {product_data['subcategory_id']} not found")
        if product_data.get("family_id"):
            result = await db.execute(
                select(ProductFamily).where(ProductFamily.id == product_data["family_id"])
            )
            if not result.scalar_one_or_none():
                raise ValidationError(f"Family ID {product_data['family_id']} not found")

        product = Chair(**product_data)
        db.add(product)
        await db.flush()

        if secondary_family_ids:
            fam_result = await db.execute(
                select(ProductFamily).where(ProductFamily.id.in_(secondary_family_ids))
            )
            product.secondary_families = list(fam_result.scalars().all())

        await AdminService._sync_product_categories(
            db=db,
            product=product,
            category_ids=category_ids,
            subcategory_ids=subcategory_ids,
        )

        if variations_data:
            await AdminService._update_product_variations(
                db=db, product_id=product.id, variations_data=variations_data
            )

        await AdminService._commit_or_validation_error(db)
        await db.refresh(product)

        logger.info(f"Created product {product.id}: {product.name}")

        return product

    @staticmethod
    async def update_product(
        db: AsyncSession, product_id: int, update_data: Dict[str, Any]
    ) -> Chair:
        """
        Update product

        Args:
            db: Database session
            product_id: Product ID
            update_data: Update data

        Returns:
            Updated product
        """
        result = await db.execute(
            select(Chair)
            .where(Chair.id == product_id)
            .options(
                selectinload(Chair.secondary_families),
                selectinload(Chair.categories),
                selectinload(Chair.subcategories),
            )
        )
        product = result.scalar_one_or_none()

        if not product:
            raise ResourceNotFoundError(resource_type="Product", resource_id=product_id)

        # Read-only fields that should not be updated via this method
        read_only_fields = {
            "id",
            "created_at",
            "updated_at",
            "view_count",
            "quote_count",
            "cart_items",
            "quote_items",
            "image_records",
            "category",
            "subcategory",
            "categories",
            "subcategories",
            "family",
            "secondary_families",
        }

        category_ids = update_data.pop("category_ids", None)
        subcategory_ids = update_data.pop("subcategory_ids", None)

        if "secondary_family_ids" in update_data:
            secondary_family_ids = update_data.pop("secondary_family_ids") or []
            fam_result = await db.execute(
                select(ProductFamily).where(ProductFamily.id.in_(secondary_family_ids))
            )
            product.secondary_families = list(fam_result.scalars().all())

        if "category_id" in update_data:
            cat_id = update_data["category_id"]
            if cat_id is not None:
                cat_result = await db.execute(select(Category).where(Category.id == cat_id))
                if not cat_result.scalar_one_or_none():
                    raise ValidationError(f"Category ID {cat_id} not found")
        if "subcategory_id" in update_data:
            subcat_id = update_data["subcategory_id"]
            if subcat_id is not None:
                subcat_result = await db.execute(
                    select(ProductSubcategory).where(ProductSubcategory.id == subcat_id)
                )
                if not subcat_result.scalar_one_or_none():
                    raise ValidationError(f"Subcategory ID {subcat_id} not found")
        if "family_id" in update_data:
            fam_id = update_data["family_id"]
            if fam_id is not None:
                fam_result = await db.execute(
                    select(ProductFamily).where(ProductFamily.id == fam_id)
                )
                if not fam_result.scalar_one_or_none():
                    raise ValidationError(f"Family ID {fam_id} not found")

        if "variations" in update_data:
            variations_data = update_data.pop("variations")
            await AdminService._update_product_variations(
                db=db, product_id=product_id, variations_data=variations_data
            )

        for key, value in update_data.items():
            if key not in read_only_fields and hasattr(product, key):
                setattr(product, key, value)

        await AdminService._sync_product_categories(
            db=db,
            product=product,
            category_ids=category_ids,
            subcategory_ids=subcategory_ids,
        )

        await AdminService._commit_or_validation_error(db)
        await db.refresh(product)

        logger.info(f"Updated product {product_id}")

        return product

    @staticmethod
    async def _sync_product_categories(
        db: AsyncSession,
        product: Chair,
        category_ids: Optional[List[int]] = None,
        subcategory_ids: Optional[List[int]] = None,
    ) -> None:
        """
        Set a product's full category / subcategory assignments.

        A product can be listed under several categories and subcategories.
        ``Chair.category_id`` / ``Chair.subcategory_id`` stay the primary
        assignment (breadcrumbs, URLs, pricing tiers) and are always part of
        the stored set: when the current primary isn't in the submitted list,
        the first submitted entry becomes the new primary. Passing None leaves
        an assignment untouched.

        The association rows are written directly rather than through the
        relationship so no lazy load is triggered mid-request.

        Raises:
            ValidationError: If any ID does not exist
        """
        if category_ids is not None:
            ids = list(dict.fromkeys(category_ids))

            if ids:
                found = await db.execute(
                    select(Category.id).where(Category.id.in_(ids))
                )
                missing = set(ids) - set(found.scalars().all())
                if missing:
                    raise ValidationError(f"Category ID {sorted(missing)[0]} not found")

                # The primary category must always be part of the set
                if product.category_id not in ids:
                    product.category_id = ids[0]
            elif product.category_id:
                ids = [product.category_id]

            await db.execute(
                delete(chair_categories).where(
                    chair_categories.c.chair_id == product.id
                )
            )
            if ids:
                await db.execute(
                    insert(chair_categories),
                    [{"chair_id": product.id, "category_id": cid} for cid in ids],
                )

        if subcategory_ids is not None:
            ids = list(dict.fromkeys(subcategory_ids))

            if ids:
                found = await db.execute(
                    select(ProductSubcategory.id).where(
                        ProductSubcategory.id.in_(ids)
                    )
                )
                missing = set(ids) - set(found.scalars().all())
                if missing:
                    raise ValidationError(
                        f"Subcategory ID {sorted(missing)[0]} not found"
                    )

                if product.subcategory_id not in ids:
                    product.subcategory_id = ids[0]
            elif product.subcategory_id:
                # An empty list clears the extra assignments and the primary
                product.subcategory_id = None

            await db.execute(
                delete(chair_subcategories).where(
                    chair_subcategories.c.chair_id == product.id
                )
            )
            if ids:
                await db.execute(
                    insert(chair_subcategories),
                    [{"chair_id": product.id, "subcategory_id": sid} for sid in ids],
                )

    @staticmethod
    def _require_variation_skus(
        variations_data: Optional[List[Dict[str, Any]]],
    ) -> List[Dict[str, Any]]:
        """Reject a save that would drop or delete variations over a blank SKU."""
        if not variations_data:
            return []
        cleaned: List[Dict[str, Any]] = []
        seen = set()
        for var_data in variations_data:
            sku = str(var_data.get("sku") or "").strip()
            if not sku:
                raise ValidationError(
                    "Each variation needs a SKU. SKUs are required and must be unique."
                )
            if sku in seen:
                raise ValidationError(
                    f"SKU '{sku}' is listed more than once. Each variation SKU must be unique."
                )
            seen.add(sku)
            cleaned.append({**var_data, "sku": sku})
        return cleaned

    @staticmethod
    async def _reject_duplicate_variation_skus(
        db: AsyncSession, product_id: int, skus: List[str]
    ) -> None:
        if not skus:
            return
        result = await db.execute(
            select(ProductVariation.sku).where(
                ProductVariation.sku.in_(skus),
                ProductVariation.product_id != product_id,
            )
        )
        taken = result.scalars().first()
        if taken:
            raise ValidationError(
                f"SKU '{taken}' is already used by another product. Each variation SKU must be unique."
            )

    @staticmethod
    def _integrity_message(exc: IntegrityError) -> str:
        raw = str(getattr(exc, "orig", None) or exc)
        lowered = raw.lower()
        duplicate = "duplicate" in lowered or "unique" in lowered
        sku_match = re.search(r"Duplicate entry '([^']+)'", raw)
        sku = sku_match.group(1) if sku_match else None
        if duplicate and "sku" in lowered:
            if sku:
                return (
                    f"SKU '{sku}' is already used. Each variation SKU must be unique."
                )
            return "That variation SKU is already used. Each variation SKU must be unique."
        if duplicate and "slug" in lowered:
            if sku:
                return (
                    f"A product with the slug '{sku}' already exists. Choose a different slug."
                )
            return "A product with this URL slug already exists. Choose a different slug."
        if duplicate:
            return "This record already exists. Please use different values."
        return "A database constraint was violated. Please check your data and try again."

    @staticmethod
    async def _commit_or_validation_error(db: AsyncSession) -> None:
        try:
            await db.commit()
        except IntegrityError as exc:
            await db.rollback()
            raise ValidationError(AdminService._integrity_message(exc)) from exc

    @staticmethod
    async def _update_product_variations(
        db: AsyncSession, product_id: int, variations_data: List[Dict[str, Any]]
    ) -> None:
        """
        Update product variations - create new, update existing, delete removed

        Args:
            db: Database session
            product_id: Product ID
            variations_data: List of variation dictionaries
        """
        from backend.models.chair import ProductVariation
        from sqlalchemy import select

        variations_data = AdminService._require_variation_skus(variations_data)
        await AdminService._reject_duplicate_variation_skus(
            db, product_id, [v["sku"] for v in variations_data]
        )

        stmt = select(ProductVariation).where(ProductVariation.product_id == product_id)
        result = await db.execute(stmt)
        existing_variations = result.scalars().all()
        existing_variations_by_id = {v.id: v for v in existing_variations}
        existing_variations_by_sku = {v.sku: v for v in existing_variations if v.sku}

        # Track which variations we're keeping
        kept_variation_ids = set()
        variations_to_create = []

        # First pass: identify which variations to update vs create
        for var_data in variations_data:
            var_id = var_data.get("id")
            sku = var_data.get("sku")

            # Check if we should update an existing variation
            variation_to_update = None

            if var_id and var_id in existing_variations_by_id:
                # Update by ID
                variation_to_update = existing_variations_by_id[var_id]
                kept_variation_ids.add(var_id)
            elif sku and sku in existing_variations_by_sku:
                # Update by SKU (variation without ID but SKU matches existing for this product)
                variation_to_update = existing_variations_by_sku[sku]
                kept_variation_ids.add(variation_to_update.id)
                logger.debug(
                    f"Updating variation by SKU {sku} (ID: {variation_to_update.id}) for product {product_id}"
                )

            if variation_to_update:
                # Update existing variation
                if "name" in var_data:
                    variation_to_update.name = var_data["name"] or None
                if "sku" in var_data and var_data["sku"] != variation_to_update.sku:
                    # SKU is changing - need to handle this carefully
                    variation_to_update.sku = var_data["sku"]
                if "finish_id" in var_data:
                    variation_to_update.finish_id = var_data["finish_id"]
                if "upholstery_id" in var_data:
                    variation_to_update.upholstery_id = var_data["upholstery_id"]
                if "color_id" in var_data:
                    variation_to_update.color_id = var_data["color_id"]
                if "price_adjustment" in var_data:
                    variation_to_update.price_adjustment = int(
                        var_data["price_adjustment"]
                    )
                if "stock_status" in var_data:
                    variation_to_update.stock_status = var_data["stock_status"]
                if "is_available" in var_data:
                    variation_to_update.is_available = bool(var_data["is_available"])
                if "lead_time_days" in var_data:
                    variation_to_update.lead_time_days = var_data["lead_time_days"]
                if "display_order" in var_data:
                    variation_to_update.display_order = int(
                        var_data.get("display_order", 0)
                    )
                if "images" in var_data:
                    variation_to_update.images = var_data["images"]
                if "primary_image_url" in var_data:
                    variation_to_update.primary_image_url = var_data[
                        "primary_image_url"
                    ]
                for attr in (
                    "width", "depth", "height", "seat_width", "seat_depth",
                    "seat_height", "arm_height", "back_height",
                    "additional_dimensions", "weight", "shipping_weight",
                    "upholstery_amount", "upholstery_enabled", "colors_enabled",
                    "laminates_enabled",
                ):
                    if attr in var_data:
                        setattr(variation_to_update, attr, var_data[attr])
                if "family_ids" in var_data:
                    family_ids = var_data["family_ids"]
                    if not isinstance(family_ids, list):
                        family_ids = []
                    await db.execute(
                        delete(variation_families).where(
                            variation_families.c.variation_id == variation_to_update.id
                        )
                    )
                    if family_ids:
                        await db.execute(
                            insert(variation_families),
                            [
                                {"variation_id": variation_to_update.id, "family_id": fid}
                                for fid in family_ids
                            ],
                        )

                logger.debug(
                    f"Updated variation {variation_to_update.id} for product {product_id}"
                )
            else:
                # Mark for creation (will create after deletions to avoid constraint violations)
                variations_to_create.append(var_data)

        # Delete variations that were not in the update data FIRST
        # This must happen before creating new ones to avoid unique constraint violations
        for var_id, variation in existing_variations_by_id.items():
            if var_id not in kept_variation_ids:
                await db.delete(variation)
                logger.debug(f"Deleted variation {var_id} for product {product_id}")

        # Flush deletions before creating new variations
        await db.flush()

        # Now create new variations (after deletions are flushed)
        for var_data in variations_to_create:
            sku = var_data.get("sku")
            new_variation = ProductVariation(
                product_id=product_id,
                sku=sku,
                name=var_data.get("name") or None,
                finish_id=var_data.get("finish_id"),
                upholstery_id=var_data.get("upholstery_id"),
                color_id=var_data.get("color_id"),
                price_adjustment=int(var_data.get("price_adjustment", 0)),
                stock_status=var_data.get("stock_status", "Available"),
                is_available=bool(var_data.get("is_available", True)),
                lead_time_days=var_data.get("lead_time_days"),
                display_order=int(var_data.get("display_order", 0)),
                images=var_data.get("images", []),
                primary_image_url=var_data.get("primary_image_url"),
                width=var_data.get("width"),
                depth=var_data.get("depth"),
                height=var_data.get("height"),
                seat_width=var_data.get("seat_width"),
                seat_depth=var_data.get("seat_depth"),
                seat_height=var_data.get("seat_height"),
                arm_height=var_data.get("arm_height"),
                back_height=var_data.get("back_height"),
                additional_dimensions=var_data.get("additional_dimensions"),
                weight=var_data.get("weight"),
                shipping_weight=var_data.get("shipping_weight"),
                upholstery_amount=var_data.get("upholstery_amount"),
                upholstery_enabled=var_data.get("upholstery_enabled"),
                colors_enabled=var_data.get("colors_enabled"),
                laminates_enabled=var_data.get("laminates_enabled"),
            )
            db.add(new_variation)
            await db.flush()
            if var_data.get("family_ids"):
                family_ids = var_data["family_ids"]
                if isinstance(family_ids, list) and family_ids:
                    await db.execute(
                        insert(variation_families),
                        [
                            {"variation_id": new_variation.id, "family_id": fid}
                            for fid in family_ids
                        ],
                    )
            logger.debug(
                f"Created new variation with SKU {sku} for product {product_id}"
            )

    @staticmethod
    async def _create_product_variations(
        db: AsyncSession, product_id: int, variations_data: List[Dict[str, Any]]
    ) -> None:
        """
        Create product variations

        Args:
            db: Database session
            product_id: Product ID
            variations_data: List of variation dictionaries
        """
        from backend.models.chair import ProductVariation

        if not variations_data:
            return

        for var_data in variations_data:
            if not str(var_data.get("sku") or "").strip():
                raise ValidationError(
                    "Each variation needs a SKU. SKUs are required and must be unique."
                )

            new_variation = ProductVariation(
                product_id=product_id,
                sku=var_data["sku"],
                name=var_data.get("name") or None,
                finish_id=var_data.get("finish_id"),
                upholstery_id=var_data.get("upholstery_id"),
                color_id=var_data.get("color_id"),
                price_adjustment=int(var_data.get("price_adjustment", 0)),
                stock_status=var_data.get("stock_status", "Available"),
                is_available=bool(var_data.get("is_available", True)),
                lead_time_days=var_data.get("lead_time_days"),
                display_order=int(var_data.get("display_order", 0)),
                images=var_data.get("images", []),
                primary_image_url=var_data.get("primary_image_url"),
                width=var_data.get("width"),
                depth=var_data.get("depth"),
                height=var_data.get("height"),
                seat_width=var_data.get("seat_width"),
                seat_depth=var_data.get("seat_depth"),
                seat_height=var_data.get("seat_height"),
                arm_height=var_data.get("arm_height"),
                back_height=var_data.get("back_height"),
                additional_dimensions=var_data.get("additional_dimensions"),
                weight=var_data.get("weight"),
                shipping_weight=var_data.get("shipping_weight"),
                upholstery_amount=var_data.get("upholstery_amount"),
                upholstery_enabled=var_data.get("upholstery_enabled"),
                colors_enabled=var_data.get("colors_enabled"),
                laminates_enabled=var_data.get("laminates_enabled"),
            )
            db.add(new_variation)
            await db.flush()
            if var_data.get("family_ids") and isinstance(var_data["family_ids"], list):
                family_ids = var_data["family_ids"]
                if family_ids:
                    await db.execute(
                        insert(variation_families),
                        [
                            {"variation_id": new_variation.id, "family_id": fid}
                            for fid in family_ids
                        ],
                    )
            logger.debug(
                f"Created variation with SKU {var_data['sku']} for product {product_id}"
            )

    @staticmethod
    async def delete_product(
        db: AsyncSession, product_id: int, hard_delete: bool = False
    ) -> bool:
        """
        Delete product. By default soft-deletes (is_active=False).
        Use hard_delete=True to permanently remove the product and its variations
        (frees up SKUs for reuse when consolidating products).

        Args:
            db: Database session
            product_id: Product ID
            hard_delete: If True, permanently delete; otherwise soft delete

        Returns:
            True if successful
        """
        result = await db.execute(select(Chair).where(Chair.id == product_id))
        product = result.scalar_one_or_none()

        if not product:
            raise ResourceNotFoundError(resource_type="Product", resource_id=product_id)

        if hard_delete:
            await db.execute(
                delete(ProductVariation).where(ProductVariation.product_id == product_id)
            )
            await db.delete(product)
        else:
            product.is_active = False
        await db.commit()

        logger.info(f"Deleted product {product_id}")

        return True

    # ========================================================================
    # Company Management
    # ========================================================================

    @staticmethod
    async def get_all_companies(
        db: AsyncSession,
        page: int = 1,
        page_size: int = 20,
        search: Optional[str] = None,
        status: Optional[CompanyStatus] = None,
        sort_by: Optional[str] = None,
        sort_dir: Optional[str] = None,
    ) -> Tuple[List[Company], int]:
        """
        Get all companies with pagination, filtering and sorting.

        sort_by: company_name, status, contact, created_at
        sort_dir: asc, desc
        """
        query = select(Company)

        if search:
            query = query.where(
                or_(
                    Company.company_name.ilike(f"%{search}%"),
                    Company.rep_email.ilike(f"%{search}%"),
                    Company.rep_first_name.ilike(f"%{search}%"),
                    Company.rep_last_name.ilike(f"%{search}%"),
                )
            )

        if status:
            query = query.where(Company.status == status)

        count_query = select(func.count(Company.id))
        if search:
            count_query = count_query.where(
                or_(
                    Company.company_name.ilike(f"%{search}%"),
                    Company.rep_email.ilike(f"%{search}%"),
                    Company.rep_first_name.ilike(f"%{search}%"),
                    Company.rep_last_name.ilike(f"%{search}%"),
                )
            )
        if status:
            count_query = count_query.where(Company.status == status)

        total_result = await db.execute(count_query)
        total_count = total_result.scalar()

        order_cols = None
        if sort_by:
            if sort_by == "contact":
                if (sort_dir or "asc").lower() == "desc":
                    order_cols = [desc(Company.rep_last_name), desc(Company.rep_first_name)]
                else:
                    order_cols = [asc(Company.rep_last_name), asc(Company.rep_first_name)]
            else:
                col = getattr(Company, sort_by, None)
                if col is not None:
                    order_cols = [desc(col) if (sort_dir or "asc").lower() == "desc" else asc(col)]
        if order_cols is None:
            order_cols = [desc(Company.created_at)]

        offset = (page - 1) * page_size
        query = query.order_by(*order_cols).offset(offset).limit(page_size)

        result = await db.execute(query)
        companies = result.scalars().all()

        logger.info(
            f"Retrieved {len(companies)} companies (page {page}, total: {total_count})"
        )

        return list(companies), total_count

    @staticmethod
    async def update_company_status(
        db: AsyncSession,
        company_id: int,
        status: CompanyStatus,
        admin_notes: Optional[str] = None,
    ) -> Company:
        """
        Update company status

        Args:
            db: Database session
            company_id: Company ID
            status: New status
            admin_notes: Optional admin notes

        Returns:
            Updated company
        """
        result = await db.execute(select(Company).where(Company.id == company_id))
        company = result.scalar_one_or_none()

        if not company:
            raise ResourceNotFoundError(resource_type="Company", resource_id=company_id)

        allowed_next_statuses = COMPANY_STATUS_TRANSITIONS.get(company.status, set())
        if status not in allowed_next_statuses:
            raise BusinessLogicError(
                f"Invalid status transition for company {company_id}: "
                f"cannot go from '{company.status.value}' to '{status.value}'"
            )

        company.status = status
        if admin_notes:
            company.admin_notes = admin_notes

        await db.commit()
        await db.refresh(company)

        logger.info(f"Updated company {company_id} status to {status}")

        return company

    # ========================================================================
    # Quote Management
    # ========================================================================

    @staticmethod
    async def get_all_quotes(
        db: AsyncSession,
        page: int = 1,
        page_size: int = 20,
        status: Optional[QuoteStatus] = None,
        company_id: Optional[int] = None,
        sort_by: Optional[str] = None,
        sort_dir: Optional[str] = None,
    ) -> Tuple[List[Quote], int]:
        """
        Get all quotes with pagination, filtering and sorting.

        sort_by: quote_number, status, created_at, company_name, contact_name, items_count
        sort_dir: asc, desc
        """
        query = select(Quote).options(
            selectinload(Quote.company),
            selectinload(Quote.items).selectinload(QuoteItem.product),
        )

        if status:
            query = query.where(Quote.status == status)

        if company_id is not None:
            query = query.where(Quote.company_id == company_id)

        count_query = select(func.count(Quote.id))
        if status:
            count_query = count_query.where(Quote.status == status)
        if company_id is not None:
            count_query = count_query.where(Quote.company_id == company_id)

        total_result = await db.execute(count_query)
        total_count = total_result.scalar()

        order_col = None
        if sort_by:
            if sort_by == "company_name":
                query = query.outerjoin(Quote.company)
                order_col = (
                    desc(Company.company_name) if (sort_dir or "asc").lower() == "desc" else asc(Company.company_name)
                )
            elif sort_by == "items_count":
                items_subq = (
                    select(QuoteItem.quote_id, func.count(QuoteItem.id).label("items_count"))
                    .group_by(QuoteItem.quote_id)
                    .subquery()
                )
                query = query.outerjoin(items_subq, Quote.id == items_subq.c.quote_id)
                order_col = (
                    desc(items_subq.c.items_count) if (sort_dir or "asc").lower() == "desc" else asc(items_subq.c.items_count)
                )
            else:
                col = getattr(Quote, sort_by, None)
                if col is not None:
                    order_col = desc(col) if (sort_dir or "asc").lower() == "desc" else asc(col)
        if order_col is None:
            order_col = desc(Quote.created_at)

        offset = (page - 1) * page_size
        query = query.order_by(order_col).offset(offset).limit(page_size)

        result = await db.execute(query)
        quotes = result.scalars().all()

        logger.info(
            f"Retrieved {len(quotes)} quotes (page {page}, total: {total_count})"
        )

        return list(quotes), total_count

    @staticmethod
    async def update_quote_status(
        db: AsyncSession,
        quote_id: int,
        status: QuoteStatus,
        quoted_price: Optional[int] = None,
        quoted_lead_time: Optional[str] = None,
        quote_notes: Optional[str] = None,
        admin_notes: Optional[str] = None,
    ) -> Quote:
        """
        Update quote status and pricing

        Args:
            db: Database session
            quote_id: Quote ID
            status: New status
            quoted_price: Quoted price in cents
            quoted_lead_time: Lead time
            quote_notes: Quote notes
            admin_notes: Admin notes

        Returns:
            Updated quote
        """
        result = await db.execute(select(Quote).where(Quote.id == quote_id))
        quote = result.scalar_one_or_none()

        if not quote:
            raise ResourceNotFoundError(resource_type="Quote", resource_id=quote_id)

        allowed_next_statuses = QUOTE_STATUS_TRANSITIONS.get(quote.status, set())
        if status not in allowed_next_statuses:
            raise BusinessLogicError(
                f"Invalid status transition for quote {quote_id}: "
                f"cannot go from '{quote.status.value}' to '{status.value}'"
            )

        quote.status = status

        if quoted_price is not None:
            quote.quoted_price = quoted_price

        if quoted_lead_time:
            quote.quoted_lead_time = quoted_lead_time

        if quote_notes:
            quote.quote_notes = quote_notes

        if admin_notes:
            quote.admin_notes = admin_notes

        # Set quoted date if status is being set to quoted
        if status == QuoteStatus.QUOTED:
            quote.quoted_at = datetime.utcnow().isoformat()

        await db.commit()
        await db.refresh(quote)

        logger.info(f"Updated quote {quote_id} status to {status}")

        # Send email notification to company
        try:
            from backend.services.email_service import EmailService
            from backend.core.config import settings
            from sqlalchemy.orm import selectinload

            # Reload quote with company and items for email
            result = await db.execute(
                select(Quote)
                .where(Quote.id == quote_id)
                .options(
                    selectinload(Quote.company),
                    selectinload(Quote.items).selectinload(QuoteItem.product),
                )
            )
            quote_for_email = result.scalar_one_or_none()

            if quote_for_email and quote_for_email.contact_email:
                to_email = quote_for_email.company.rep_email if quote_for_email.company else quote_for_email.contact_email
                company_name = quote_for_email.company.company_name if quote_for_email.company else (quote_for_email.contact_name or "Guest")
                quote_url = (
                    f"{settings.FRONTEND_URL}/quotes/{quote_for_email.quote_number}"
                )

                items_data = []
                if quote_for_email.items:
                    for item in quote_for_email.items:
                        items_data.append(
                            {
                                "product_name": item.product_name,
                                "product_model_number": item.product_model_number,
                                "barstool_base_name": item.barstool_base_name,
                                "quantity": item.quantity,
                                "unit_price": item.unit_price,
                                "line_total": item.line_total,
                            }
                        )

                # Sent after the response (own DB session, errors logged)
                if items_data:
                    EmailService.send_in_background(
                        EmailService.send_quote_detailed_email,
                        to_email=to_email,
                        company_name=company_name,
                        quote_number=quote_for_email.quote_number,
                        status=status.value,
                        items=items_data,
                        subtotal=quote_for_email.subtotal,
                        tax_amount=quote_for_email.tax_amount,
                        shipping_cost=quote_for_email.shipping_cost,
                        total_amount=quote_for_email.total_amount,
                        quoted_price=quote_for_email.quoted_price,
                        quoted_lead_time=quote_for_email.quoted_lead_time,
                        quote_valid_until=quote_for_email.quote_valid_until,
                        quote_notes=quote_for_email.quote_notes,
                        quote_url=quote_url,
                    )
                else:
                    EmailService.send_in_background(
                        EmailService.send_quote_updated_email,
                        to_email=to_email,
                        company_name=company_name,
                        quote_number=quote_for_email.quote_number,
                        status=status.value,
                        admin_notes=admin_notes,
                        quoted_price=quote_for_email.quoted_price,
                        quoted_lead_time=quote_for_email.quoted_lead_time,
                        quote_url=quote_url,
                    )
                logger.info(f"Quote update email queued for {to_email}")
        except Exception as e:
            logger.error(f"Failed to send quote update email: {e}", exc_info=True)
            # Don't fail the update if email fails

        return quote

    @staticmethod
    async def recalculate_quote_totals(db: AsyncSession, quote_id: int) -> Quote:
        """
        Recalculate quote totals based on items

        Args:
            db: Database session
            quote_id: Quote ID

        Returns:
            Updated quote with recalculated totals
        """
        from backend.models.quote import Quote, QuoteItem
        from sqlalchemy.orm import selectinload

        result = await db.execute(
            select(Quote).where(Quote.id == quote_id).options(selectinload(Quote.items))
        )
        quote = result.scalar_one_or_none()

        if not quote:
            raise ResourceNotFoundError(resource_type="Quote", resource_id=quote_id)

        # Calculate subtotal from items
        subtotal = sum(item.line_total for item in quote.items) if quote.items else 0

        # Quotes carry no tax by default (quote creation sets 0). Keep whatever
        # tax is on the quote (0, or an amount an admin entered by hand) rather
        # than applying a rate.
        tax_amount = quote.tax_amount or 0

        # Shipping cost and discount_amount are already set or calculated separately
        # Calculate total
        total_amount = (
            subtotal + tax_amount + quote.shipping_cost - quote.discount_amount
        )

        quote.subtotal = subtotal
        quote.tax_amount = tax_amount
        quote.total_amount = total_amount

        await db.commit()
        await db.refresh(quote)

        logger.info(
            f"Recalculated totals for quote {quote_id}: subtotal={subtotal}, total={total_amount}"
        )

        return quote

    # ========================================================================
    # Analytics
    # ========================================================================

    @staticmethod
    async def get_dashboard_stats(db: AsyncSession) -> Dict[str, Any]:
        """
        Get dashboard statistics

        Args:
            db: Database session

        Returns:
            Dashboard statistics
        """
        # Get counts
        companies_result = await db.execute(select(func.count(Company.id)))
        total_companies = companies_result.scalar()

        active_companies_result = await db.execute(
            select(func.count(Company.id)).where(Company.status == CompanyStatus.ACTIVE)
        )
        active_companies = active_companies_result.scalar()

        products_result = await db.execute(select(func.count(Chair.id)))
        total_products = products_result.scalar()

        active_products_result = await db.execute(
            select(func.count(Chair.id)).where(Chair.is_active == True)
        )
        active_products = active_products_result.scalar()

        quotes_result = await db.execute(select(func.count(Quote.id)))
        total_quotes = quotes_result.scalar()

        pending_quotes_result = await db.execute(
            select(func.count(Quote.id)).where(Quote.status == QuoteStatus.SUBMITTED)
        )
        pending_quotes = pending_quotes_result.scalar()

        # Get recent activity
        recent_quotes_result = await db.execute(
            select(Quote)
            .options(selectinload(Quote.company))
            .order_by(desc(Quote.created_at))
            .limit(5)
        )
        recent_quotes = recent_quotes_result.scalars().all()

        recent_companies_result = await db.execute(
            select(Company).order_by(desc(Company.created_at)).limit(5)
        )
        recent_companies = recent_companies_result.scalars().all()

        # Convert recent quotes to dicts
        recent_quotes_data = []
        for quote in recent_quotes:
            recent_quotes_data.append(
                {
                    "id": quote.id,
                    "company_id": quote.company_id,
                    "company_name": quote.company.company_name
                    if quote.company
                    else None,
                    "status": quote.status.value if quote.status else None,
                    "total_price": quote.total_amount,
                    "created_at": quote.created_at.isoformat()
                    if quote.created_at
                    else None,
                }
            )

        # Convert recent companies to dicts
        recent_companies_data = []
        for company in recent_companies:
            recent_companies_data.append(
                {
                    "id": company.id,
                    "name": company.company_name,
                    "status": company.status.value if company.status else None,
                    "created_at": company.created_at.isoformat()
                    if company.created_at
                    else None,
                }
            )

        stats = {
            "companies": {
                "total": total_companies,
                "active": active_companies,
                "pending": total_companies - active_companies,
            },
            "products": {
                "total": total_products,
                "active": active_products,
                "inactive": total_products - active_products,
            },
            "quotes": {"total": total_quotes, "pending": pending_quotes},
            "recent_quotes": recent_quotes_data,
            "recent_companies": recent_companies_data,
        }

        logger.info("Retrieved dashboard statistics")

        return stats
