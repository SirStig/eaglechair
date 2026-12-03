"""
Response blocks the widget renders. The browser gets structured data only:
template text, records from our database and links the server chose.

Every href passes safe_href(): a same-origin site route, a file under our
upload/static folders, tel: or mailto:. Anything else is dropped.
"""

import re
from typing import Any, Iterable, Optional
from urllib.parse import quote

from backend.services.support_chat.templates import LABELS, render

# Site routes a link may point at (first path segment)
_ROUTE_PREFIXES = (
    "/products",
    "/families/",
    "/find-a-rep",
    "/contact",
    "/quote-request",
    "/resources/",
    "/virtual-catalogs",
    "/customize/barstools",
    "/search",
)
# Our own document and image files
_FILE_PREFIXES = ("/uploads/", "/static/", "/assets/")
_SAFE_PATH = re.compile(r"^/[A-Za-z0-9._~!$&'()*+,;=:@%/\-?]*$")
_EMAIL = re.compile(r"^[^\s@<>\"']+@[^\s@<>\"']+\.[A-Za-z]{2,}$")


def safe_href(kind: str, href: Optional[str]) -> Optional[str]:
    if not href or not isinstance(href, str) or len(href) > 600:
        return None
    href = href.strip()
    if kind == "tel":
        digits = re.sub(r"[^\d+,]", "", href.removeprefix("tel:"))
        return f"tel:{digits}" if len(re.sub(r"\D", "", digits)) >= 7 else None
    if kind == "mailto":
        email = href.removeprefix("mailto:")
        return f"mailto:{email}" if _EMAIL.match(email) else None
    # Same-origin paths only: no scheme, no protocol-relative //host, no backslashes
    if href.startswith("//") or "\\" in href or not _SAFE_PATH.match(href):
        return None
    if kind == "route" and href.startswith(_ROUTE_PREFIXES):
        return href
    if kind == "file" and href.startswith(_FILE_PREFIXES) and ".." not in href:
        return href
    return None


def tel_href(phone: Optional[str]) -> Optional[str]:
    if not phone:
        return None
    main, *ext = re.split(r"\s*(?:ext\.?|x|#)\s*", phone, maxsplit=1, flags=re.IGNORECASE)
    digits = re.sub(r"[^\d+]", "", main)
    ext_digits = re.sub(r"\D", "", ext[0]) if ext else ""
    return safe_href("tel", f"tel:{digits}{',' + ext_digits if ext_digits else ''}")


def mailto_href(email: Optional[str]) -> Optional[str]:
    return safe_href("mailto", f"mailto:{(email or '').strip()}") if email else None


def text(template_id: str, **values) -> dict:
    return {"type": "text", "template": template_id, "text": render(template_id, **values)}


def link(label: str, kind: str, href: Optional[str]) -> Optional[dict]:
    clean = safe_href(kind, href)
    return {"label": label, "kind": kind, "href": clean} if clean else None


def links(items: Iterable[Optional[dict]]) -> Optional[dict]:
    kept = [i for i in items if i]
    return {"type": "links", "links": kept} if kept else None


def choice(label_key: str, action: dict, *, label: Optional[str] = None, tone: str = "default") -> dict:
    return {"label": label or LABELS[label_key], "action": action, "tone": tone}


def choices(items: Iterable[dict]) -> dict:
    return {"type": "choices", "choices": list(items)}


def menu_choices() -> dict:
    return choices([
        choice("find_chair", {"type": "menu", "value": "find_chair"}),
        choice("find_rep", {"type": "menu", "value": "find_rep"}),
        choice("start_quote", {"type": "menu", "value": "start_quote"}),
    ])


def product_url(product: Any) -> str:
    """Same rules as buildProductUrl() in frontend/src/utils/apiHelpers.js."""
    segment = quote(str(product.slug or product.id), safe="")
    category = getattr(product, "category", None)
    if category is not None:
        parent = getattr(category, "parent", None)
        if getattr(category, "parent_id", None) and parent is not None and parent.slug:
            return f"/products/{parent.slug}/{category.slug}/{segment}"
        if category.slug:
            return f"/products/{category.slug}/uncategorized/{segment}"
    return f"/products/{segment}"


def compact(blocks: Iterable[Optional[dict]]) -> list[dict]:
    return [b for b in blocks if b]
