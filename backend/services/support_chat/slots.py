"""
Quote checklist: the fields Eagle Bot collects and their validators.

Every value is untrusted text. Each validator returns (value, None) or
(None, error template id). Nothing here is ever sent to the model.
"""

import re
from dataclasses import dataclass
from typing import Callable, Optional

from backend.services.support_chat.redact import clean_text
from backend.services.support_chat.us_states import parse_state
from backend.utils.validators import normalize_phone, validate_email

MAX_ITEMS = 20
MAX_QUANTITY = 10000
MAX_ITEM_NOTES = 300

_NAME_OK = re.compile(r"^[^\d@<>{}\[\]\\|^~`=]+$")
_ZIP = re.compile(r"^\d{5}(?:-\d{4})?$")


def _name(raw: str):
    value = clean_text(raw, 120)
    if len(value) < 2 or not _NAME_OK.match(value):
        return None, "err_name"
    return value, None


def _email(raw: str):
    value = clean_text(raw, 255).lower()
    if not validate_email(value):
        return None, "err_email"
    return value, None


def _phone(raw: str):
    value = normalize_phone(clean_text(raw, 40))
    if not value:
        return None, "err_phone"
    return value, None


def _company(raw: str):
    value = clean_text(raw, 150)
    if len(value) < 2:
        return None, "err_company"
    return value, None


def _line1(raw: str):
    value = clean_text(raw, 255)
    if len(value) < 4 or not re.search(r"\d", value) or not re.search(r"[A-Za-z]", value):
        return None, "err_line1"
    return value, None


def _city(raw: str):
    value = clean_text(raw, 100)
    if len(value) < 2 or re.search(r"\d", value):
        return None, "err_city"
    return value, None


def _state(raw: str):
    code = parse_state(clean_text(raw, 40))
    if not code:
        return None, "err_state"
    return code, None


def _zip(raw: str):
    value = clean_text(raw, 20)
    if not _ZIP.match(value):
        return None, "err_zip"
    return value, None


@dataclass(frozen=True)
class Slot:
    key: str
    label: str  # summary label and screen-reader label
    question: str  # what Eagle Bot asks
    input_type: str  # text | email | tel | us_state | zip
    autocomplete: str
    validate: Callable[[str], tuple]
    optional: bool = False


# Order is the order Eagle Bot asks in
SLOTS: tuple[Slot, ...] = (
    Slot("contact_name", "Name", "What's your name?", "text", "name", _name),
    Slot("contact_email", "Email", "What email should sales reply to?", "email", "email", _email),
    Slot("contact_phone", "Phone", "What's the best phone number for you?", "tel", "tel", _phone),
    Slot("company", "Company", "What's your company called? You can skip this.", "text", "organization",
         _company, optional=True),
    Slot("ship_line1", "Ship to", "Where should the chairs ship? Enter the street address.", "text",
         "address-line1", _line1),
    Slot("ship_city", "City", "Which city?", "text", "address-level2", _city),
    Slot("ship_state", "State", "Which state?", "us_state", "address-level1", _state),
    Slot("ship_zip", "ZIP code", "And the ZIP code?", "zip", "postal-code", _zip),
)
SLOT_BY_KEY = {s.key: s for s in SLOTS}

# Placeholder stored for an optional field the customer skipped
SKIPPED = ""


def next_missing(fields: dict) -> Optional[Slot]:
    for slot in SLOTS:
        if slot.key not in fields:
            return slot
    return None


def all_valid(fields: dict) -> bool:
    """Re-run every validator (stored values could predate a rule change)."""
    for slot in SLOTS:
        if slot.key not in fields:
            return False
        value = fields[slot.key]
        if slot.optional and value == SKIPPED:
            continue
        if not isinstance(value, str) or slot.validate(value)[1] is not None:
            return False
    return True


def parse_quantity(raw: object) -> Optional[int]:
    try:
        qty = int(raw)
    except (TypeError, ValueError):
        return None
    if 1 <= qty <= MAX_QUANTITY:
        return qty
    return None
