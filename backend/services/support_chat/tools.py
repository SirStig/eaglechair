"""
The only things the guide can do with data. Each tool reads our catalog, rep
list or site settings, or submits a quote through QuoteService. Nothing here
takes model text except a sanitized search query and ids the engine has
already checked against the session.
"""

import logging
from typing import Any, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backend.api.v1.schemas.quote import GuestQuoteRequest
from backend.models.chair import Category, Chair, Finish, Upholstery
from backend.models.content import SalesRepresentative, SiteSettings
from backend.services.support_chat import blocks
from backend.services.support_chat.slots import SKIPPED
from backend.services.support_chat.us_states import state_name

logger = logging.getLogger(__name__)

SEARCH_LIMIT = 5
_SPEC_FIELDS = (
    "height", "width", "depth", "seat_height", "seat_width", "seat_depth",
    "arm_height", "back_height", "weight", "shipping_weight", "upholstery_amount",
)


# ---------------------------------------------------------------------------
# Products
# ---------------------------------------------------------------------------

def _image(product: Chair) -> Optional[str]:
    candidates = [product.primary_image_url, product.thumbnail]
    images = product.images if isinstance(product.images, list) else []
    if images:
        first = images[0]
        candidates.append(first.get("url") if isinstance(first, dict) else first)
    for url in candidates:
        if isinstance(url, str) and (
            (url.startswith("/") and not url.startswith("//")) or url.startswith("https://")
        ):
            return url[:500]
    return None


def _model_label(product: Chair) -> str:
    return f"{product.model_number or ''}{product.model_suffix or ''}".strip()


def _lead_time(product: Chair) -> Optional[str]:
    if product.lead_time_days:
        weeks = max(1, round(product.lead_time_days / 7))
        return f"About {weeks} week{'s' if weeks != 1 else ''}"
    return product.stock_status or None


def product_card(product: Chair) -> dict:
    """Compact row: image, name, model number, list price, lead time."""
    price = product.base_price if product.base_price and product.base_price > 0 else None
    return {
        "id": product.id,
        "name": product.name,
        "model_number": _model_label(product),
        "list_price_cents": price,
        "lead_time": _lead_time(product),
        "image": _image(product),
        "url": blocks.safe_href("route", blocks.product_url(product)),
    }


def product_cards_block(products: list[Chair]) -> Optional[dict]:
    if not products:
        return None
    return {"type": "product_cards", "products": [product_card(p) for p in products]}


async def _load_products(db: AsyncSession, ids: list[int]) -> list[Chair]:
    if not ids:
        return []
    result = await db.execute(
        select(Chair)
        .options(selectinload(Chair.category).selectinload(Category.parent))
        .where(Chair.id.in_(ids), Chair.is_active)
    )
    by_id = {p.id: p for p in result.scalars().all()}
    return [by_id[i] for i in ids if i in by_id]


async def search_products(db: AsyncSession, query: str) -> list[Chair]:
    """
    Catalog search (same index as the site search). The index needs every
    word to match, so when a phrase finds nothing each word is tried alone
    and products matching more words rank first.
    """
    from backend.services.product_service import ProductService

    if not query:
        return []
    found = await ProductService.search_products_fuzzy(db, query, limit=SEARCH_LIMIT)
    if not found:
        words = [w for w in dict.fromkeys(query.split()) if len(w) >= 3][:4]
        if len(words) > 1:
            hits: dict[int, int] = {}
            order: list[int] = []
            for word in words:
                for product in await ProductService.search_products_fuzzy(db, word, limit=10):
                    if product.id not in hits:
                        order.append(product.id)
                    hits[product.id] = hits.get(product.id, 0) + 1
            ranked = sorted(order, key=lambda pid: -hits[pid])[:SEARCH_LIMIT]
            return await _load_products(db, ranked)
    return await _load_products(db, [p.id for p in found])


async def get_products(db: AsyncSession, ids: list[int]) -> list[Chair]:
    return await _load_products(db, ids)


async def product_options(db: AsyncSession, product: Chair) -> dict:
    """Finishes and upholsteries this chair offers (active rows only)."""
    finish_ids = [i for i in (product.available_finishes or []) if isinstance(i, int)]
    uph_ids = (
        [i for i in (product.available_upholsteries or []) if isinstance(i, int)]
        if product.upholstery_enabled
        else []
    )
    finishes, upholsteries = [], []
    if finish_ids:
        rows = await db.execute(
            select(Finish.id, Finish.name).where(Finish.id.in_(finish_ids), Finish.is_active)
            .order_by(Finish.display_order, Finish.name)
        )
        finishes = [{"id": r.id, "name": r.name} for r in rows]
    if uph_ids:
        rows = await db.execute(
            select(Upholstery.id, Upholstery.name).where(Upholstery.id.in_(uph_ids), Upholstery.is_active)
            .order_by(Upholstery.display_order, Upholstery.name)
        )
        upholsteries = [{"id": r.id, "name": r.name} for r in rows]
    return {"finishes": finishes, "upholsteries": upholsteries}


async def product_detail(db: AsyncSession, product: Chair) -> dict:
    """Expand / quick view data: specs, materials, documents, options."""
    specs = {f: getattr(product, f) for f in _SPEC_FIELDS if getattr(product, f) is not None}
    documents = blocks.compact([
        blocks.link("Spec sheet", "file", product.spec_sheet_url),
        blocks.link("Dimensional drawing", "file", product.dimensional_drawing_url),
    ])
    images = [product.primary_image_url, *(product.hover_images or [])]
    return {
        **product_card(product),
        "category_id": product.category_id,
        "subcategory_id": product.subcategory_id,
        "short_description": (product.short_description or "")[:600] or None,
        "specs": specs,
        "frame_material": product.frame_material,
        "flame_certifications": product.flame_certifications if isinstance(product.flame_certifications, list) else [],
        "ada_compliant": bool(product.ada_compliant),
        "outdoor": bool(product.is_outdoor_suitable),
        "minimum_order_quantity": product.minimum_order_quantity or 1,
        "images": [
            u for u in images
            if isinstance(u, str) and ((u.startswith("/") and not u.startswith("//")) or u.startswith("https://"))
        ][:6],
        "documents": documents,
        "options": await product_options(db, product),
    }


# ---------------------------------------------------------------------------
# Reps and contact
# ---------------------------------------------------------------------------

async def site_settings(db: AsyncSession) -> Optional[SiteSettings]:
    result = await db.execute(select(SiteSettings).order_by(SiteSettings.id).limit(1))
    return result.scalar_one_or_none()


async def sales_contact(db: AsyncSession) -> dict:
    """Sales phone and email from site settings (main office as fallback)."""
    settings_row = await site_settings(db)
    if not settings_row:
        return {"phone": None, "email": None, "company": "Eagle Chair", "city_state": ""}
    return {
        "phone": settings_row.sales_phone or settings_row.primary_phone,
        "email": settings_row.sales_email or settings_row.primary_email,
        "company": settings_row.company_name or "Eagle Chair",
        "city_state": ", ".join(filter(None, [settings_row.city, settings_row.state])),
    }


def _rep_entry(rep: SalesRepresentative, area: Optional[str]) -> dict:
    return {
        "name": rep.name,
        "territory": rep.territory_name,
        "area": area,
        "phone": rep.phone,
        "email": rep.email,
        "tel": blocks.tel_href(rep.phone),
        "mailto": blocks.mailto_href(rep.email),
        "is_house": False,
    }


def _house_entry(contact: dict, area: Optional[str] = None) -> dict:
    return {
        "name": f"{contact['company']} Sales",
        "territory": f"Main Office · {contact['city_state']}" if contact["city_state"] else "Main Office",
        "area": area,
        "phone": contact["phone"],
        "email": contact["email"],
        "tel": blocks.tel_href(contact["phone"]),
        "mailto": blocks.mailto_href(contact["email"]),
        "is_house": True,
    }


async def find_reps(db: AsyncSession, code: str) -> list[dict]:
    """
    Everyone serving a state, the same way the Find a Rep page does: reps
    limited to part of the state first, then the statewide rep, or the main
    office when no rep covers the whole state.
    """
    result = await db.execute(
        select(SalesRepresentative)
        .where(SalesRepresentative.is_active)
        .order_by(SalesRepresentative.display_order, SalesRepresentative.name)
    )
    covering = [
        r for r in result.scalars().all()
        if isinstance(r.states_covered, list) and code in r.states_covered
    ]
    areas = lambda r: r.state_areas if isinstance(r.state_areas, dict) else {}  # noqa: E731
    partial = [_rep_entry(r, f"{areas(r)[code]} only") for r in covering if areas(r).get(code)]
    statewide = next((r for r in covering if not areas(r).get(code)), None)
    rest = f"Rest of {state_name(code)}" if partial else None
    if statewide:
        return [*partial, _rep_entry(statewide, rest)]
    return [*partial, _house_entry(await sales_contact(db), rest)]


async def house_contact(db: AsyncSession) -> dict:
    return _house_entry(await sales_contact(db))


def rep_card(reps: list[dict], code: Optional[str]) -> dict:
    return {
        "type": "rep_card",
        "state": code,
        "state_name": state_name(code) if code else None,
        "reps": reps,
    }


# ---------------------------------------------------------------------------
# Quote
# ---------------------------------------------------------------------------

def build_guest_payload(fields: dict, items: list[dict], rep_name: Optional[str]) -> dict:
    """
    GuestQuoteRequest has no company field, and the service ignores rep_name
    and the billing address, so company and rep go into special_instructions
    and the ship-to address doubles as the required billing address.
    """
    address = {
        "line1": fields["ship_line1"],
        "city": fields["ship_city"],
        "state": fields["ship_state"],
        "zip": fields["ship_zip"],
        "country": "USA",
    }
    notes = ["Submitted through the site chat guide."]
    if fields.get("company") and fields["company"] != SKIPPED:
        notes.append(f"Company: {fields['company']}")
    if rep_name:
        notes.append(f"Rep for {fields['ship_state']}: {rep_name}")
    payload = {
        "contact_name": fields["contact_name"],
        "contact_email": fields["contact_email"],
        "contact_phone": fields["contact_phone"],
        "rep_name": rep_name,
        "billing_address": dict(address),
        "shipping_destinations": [dict(address)],
        "special_instructions": "\n".join(notes),
        "rush_order": False,
        "items": [
            {
                "product_id": item["product_id"],
                "quantity": item["quantity"],
                "selected_finish_id": item.get("finish_id"),
                "selected_upholstery_id": item.get("upholstery_id"),
                "item_notes": item.get("notes") or None,
            }
            for item in items
        ],
    }
    # Same schema the guest quote route validates against
    return GuestQuoteRequest(**payload).model_dump(mode="json")


async def submit_quote(db: AsyncSession, payload: dict) -> Any:
    from backend.services.quote_service import QuoteService

    return await QuoteService.create_guest_quote_request(db=db, payload=payload)


async def rep_name_for_state(db: AsyncSession, code: str) -> Optional[str]:
    reps = await find_reps(db, code)
    statewide = reps[-1] if reps else None
    if statewide and not statewide["is_house"]:
        return statewide["name"]
    return None
