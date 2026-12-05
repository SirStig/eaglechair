"""
Product base exports for admins: an Excel workbook (products + variations),
the grouping used by the contents-style product index PDF, and a filtered
product-register table (Excel and PDF) of the columns the register shows.
"""

import html
import io
from collections import OrderedDict
from datetime import date, datetime

import fitz
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from backend.services.catalog_pdf.layouts import model_label
from backend.services.catalog_pdf.renderer import _render_lock

_HEADER_FONT = Font(bold=True, color="FFFFFF")
_HEADER_FILL = PatternFill("solid", fgColor="221F1F")

PRODUCT_COLUMNS = (
    ("Model Number", 14),
    ("Suffix", 8),
    ("Full Model", 16),
    ("Name", 34),
    ("Family", 20),
    ("Category", 20),
    ("Subcategory", 20),
    ("Status", 10),
    ("Stock Status", 14),
    ("Variations", 11),
    ("Variation SKUs", 50),
    ("Has Photo", 10),
    ("Height", 9),
    ("Width", 9),
    ("Depth", 9),
    ("Seat Height", 11),
    ("Weight", 9),
)

VARIATION_COLUMNS = (
    ("Model Number", 16),
    ("Product Name", 34),
    ("Family", 20),
    ("SKU", 20),
    ("Variation Name", 34),
    ("Finish", 18),
    ("Upholstery", 18),
    ("Color", 14),
    ("Available", 10),
    ("Stock Status", 14),
)


def _category(product: dict) -> str:
    parent = product.get("parent_category_name")
    name = product.get("category_name") or ""
    return f"{parent} / {name}" if parent and name else name


def _sheet(wb: Workbook, title: str, columns, rows, first: bool = False):
    ws = wb.active if first else wb.create_sheet()
    ws.title = title
    ws.append([name for name, _ in columns])
    for cell in ws[1]:
        cell.font = _HEADER_FONT
        cell.fill = _HEADER_FILL
        cell.alignment = Alignment(vertical="center")
    for index, (_, width) in enumerate(columns, start=1):
        ws.column_dimensions[get_column_letter(index)].width = width
    for row in rows:
        ws.append(row)
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions
    return ws


def build_workbook(products: list[dict]) -> bytes:
    """Excel workbook with a Products sheet and a Variations sheet."""
    wb = Workbook()
    product_rows = []
    variation_rows = []
    for p in products:
        skus = [v["sku"] for v in p["variations"] if v.get("sku")]
        product_rows.append([
            p["model_number"],
            p.get("model_suffix") or "",
            model_label(p),
            p["name"],
            p.get("family_name") or "",
            _category(p),
            p.get("subcategory_name") or "",
            "Active" if p["is_active"] else "Inactive",
            p.get("stock_status") or "",
            len(p["variations"]),
            ", ".join(skus),
            "Yes" if p.get("default_image") else "No",
            p.get("height"),
            p.get("width"),
            p.get("depth"),
            p.get("seat_height"),
            p.get("weight"),
        ])
        for v in p["variations"]:
            variation_rows.append([
                model_label(p),
                p["name"],
                p.get("family_name") or "",
                v.get("sku") or "",
                v.get("name") or "",
                v.get("finish") or "",
                v.get("upholstery") or "",
                v.get("color") or "",
                "Yes" if v.get("is_available") else "No",
                v.get("stock_status") or "",
            ])

    _sheet(wb, "Products", PRODUCT_COLUMNS, product_rows, first=True)
    _sheet(wb, "Variations", VARIATION_COLUMNS, variation_rows)
    wb.properties.creator = "Eagle Chair"
    wb.properties.created = datetime.utcnow()

    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


REGISTER_COLUMNS = (
    ("Model", 16),
    ("Name", 34),
    ("Family", 20),
    ("Category", 28),
    ("Variations", 12),
    ("Status", 12),
    ("Missing", 36),
)

_REGISTER_CSS = """
body {font-family: sans-serif; color: #221f1f;}
h1 {font-size: 14px; margin: 0 0 2px 0;}
p {font-size: 8px; color: #606066; margin: 0 0 8px 0;}
table {width: 100%; border-collapse: collapse;}
th {font-size: 8px; font-weight: bold; text-align: left; color: white; background-color: #221f1f; padding: 4px 5px;}
td {font-size: 8px; text-align: left; padding: 3px 5px; border-bottom: 0.4px solid #d0d0d4; vertical-align: top;}
"""


def register_cells(product: dict, issue_labels: dict | None = None) -> list[str]:
    """One register row: model, name, family, category, variation count, status, missing data."""
    labels = issue_labels or {}
    issues = product.get("issues") or []
    missing = ", ".join(labels.get(key, key) for key in issues)
    return [
        model_label(product),
        product.get("name") or "",
        product.get("family_name") or "",
        _category(product),
        str(len(product.get("variations") or [])),
        "Active" if product.get("is_active") else "Inactive",
        missing,
    ]


def build_register_workbook(products: list[dict], issue_labels: dict | None = None) -> bytes:
    """Excel of the register columns for an already-filtered product list."""
    wb = Workbook()
    _sheet(wb, "Register", REGISTER_COLUMNS, [register_cells(p, issue_labels) for p in products], first=True)
    wb.properties.creator = "Eagle Chair"
    wb.properties.created = datetime.utcnow()
    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def build_register_pdf(products: list[dict], issue_labels: dict | None = None) -> bytes:
    """
    A landscape table of the same columns the product register shows.

    MuPDF is not thread-safe; this shares the catalog renderer's lock.
    """
    head = "".join(f"<th>{html.escape(name)}</th>" for name, _ in REGISTER_COLUMNS)
    body = []
    for product in products:
        cells = "".join(f"<td>{html.escape(value)}</td>" for value in register_cells(product, issue_labels))
        body.append(f"<tr>{cells}</tr>")
    if not body:
        body.append('<tr><td colspan="7">No products.</td></tr>')
    story_html = (
        "<h1>Product Register</h1>"
        f"<p>{html.escape(date.today().isoformat())} · {len(products)} products</p>"
        f"<table><thead><tr>{head}</tr></thead><tbody>{''.join(body)}</tbody></table>"
    )
    with _render_lock:
        story = fitz.Story(story_html, user_css=_REGISTER_CSS)
        buffer = io.BytesIO()
        writer = fitz.DocumentWriter(buffer)
        letter = fitz.paper_rect("letter")
        mediabox = fitz.Rect(0, 0, letter.height, letter.width)
        where = fitz.Rect(28, 28, mediabox.width - 28, mediabox.height - 28)
        more = True
        for _ in range(500):
            device = writer.begin_page(mediabox)
            more, _ = story.place(where)
            story.draw(device)
            writer.end_page()
            if not more:
                break
        else:
            raise RuntimeError("Product register PDF exceeded 500 pages")
        writer.close()
        return buffer.getvalue()


def index_groups(products: list[dict]) -> list[dict]:
    """Products grouped category -> family for render_product_index, sorted by name."""
    categories: "OrderedDict[str, OrderedDict[str, list]]" = OrderedDict()
    ordered = sorted(products, key=lambda p: (_category(p) or "~", p.get("family_name") or "~", p["model_number"]))
    for p in ordered:
        families = categories.setdefault(_category(p) or "Uncategorized", OrderedDict())
        families.setdefault(p.get("family_name") or "Other", []).append({
            "model": model_label(p),
            "name": p["name"],
            "variations": [v["sku"] for v in p["variations"] if v.get("sku")],
            "is_active": p["is_active"],
        })
    return [
        {"name": category, "families": [{"name": f, "products": items} for f, items in families.items()]}
        for category, families in categories.items()
    ]
