"""US state codes and names for rep lookup and ship-to validation."""

import re
from typing import Optional

US_STATES: dict[str, str] = {
    "AL": "Alabama", "AK": "Alaska", "AZ": "Arizona", "AR": "Arkansas",
    "CA": "California", "CO": "Colorado", "CT": "Connecticut", "DE": "Delaware",
    "DC": "District of Columbia", "FL": "Florida", "GA": "Georgia", "HI": "Hawaii",
    "ID": "Idaho", "IL": "Illinois", "IN": "Indiana", "IA": "Iowa",
    "KS": "Kansas", "KY": "Kentucky", "LA": "Louisiana", "ME": "Maine",
    "MD": "Maryland", "MA": "Massachusetts", "MI": "Michigan", "MN": "Minnesota",
    "MS": "Mississippi", "MO": "Missouri", "MT": "Montana", "NE": "Nebraska",
    "NV": "Nevada", "NH": "New Hampshire", "NJ": "New Jersey", "NM": "New Mexico",
    "NY": "New York", "NC": "North Carolina", "ND": "North Dakota", "OH": "Ohio",
    "OK": "Oklahoma", "OR": "Oregon", "PA": "Pennsylvania", "RI": "Rhode Island",
    "SC": "South Carolina", "SD": "South Dakota", "TN": "Tennessee", "TX": "Texas",
    "UT": "Utah", "VT": "Vermont", "VA": "Virginia", "WA": "Washington",
    "WV": "West Virginia", "WI": "Wisconsin", "WY": "Wyoming", "PR": "Puerto Rico",
}

_NAME_TO_CODE = {name.lower(): code for code, name in US_STATES.items()}
# Longest names first so "west virginia" wins over "virginia"
_NAMES_BY_LENGTH = sorted(_NAME_TO_CODE, key=len, reverse=True)

# Places that mean "not a US state": the main office handles these
_NON_US = re.compile(
    r"\b(canada|mexico|international|overseas|outside (of )?the (us|u\.s\.|united states)|"
    r"uk|united kingdom|england|europe|australia|caribbean|bahamas|ontario|quebec|"
    r"british columbia|alberta)\b",
    re.IGNORECASE,
)


def state_name(code: Optional[str]) -> str:
    return US_STATES.get((code or "").upper(), code or "")


def parse_state(text: Optional[str]) -> Optional[str]:
    """
    A state code from a whole answer ("tx", "Texas") or from a sentence
    ("who covers north carolina", "rep for TX"). Two-letter codes inside a
    sentence must be upper case so words like "in", "or" and "me" don't match.
    """
    if not text:
        return None
    value = text.strip().strip(".!?").strip()
    if value.upper() in US_STATES:
        return value.upper()
    lowered = re.sub(r"\s+", " ", value.lower())
    if lowered in _NAME_TO_CODE:
        return _NAME_TO_CODE[lowered]
    for name in _NAMES_BY_LENGTH:
        if re.search(rf"\b{re.escape(name)}\b", lowered):
            return _NAME_TO_CODE[name]
    for token in re.findall(r"\b[A-Z]{2}\b", value):
        if token in US_STATES:
            return token
    return None


def mentions_non_us(text: Optional[str]) -> bool:
    return bool(text and _NON_US.search(text))
