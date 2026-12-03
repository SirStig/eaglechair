"""
Local clean-up of customer text before it is stored or sent to the model.

Emails, phone numbers and long digit runs (card, account and order numbers)
are replaced with placeholders here, so they never leave the server. Product
model numbers ("6246", "6246WB.P") are short enough to survive.
"""

import re
import unicodedata

MAX_MESSAGE_CHARS = 500
MAX_MODEL_CHARS = 300
MAX_QUERY_CHARS = 60

_EMAIL = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
# 7+ digits, optionally broken up by spaces, dots, dashes or parentheses
_PHONE = re.compile(r"\+?\(?\d[\d\s().\-]{5,}\d")
_URL = re.compile(r"\b(?:https?://|www\.)\S+", re.IGNORECASE)


def clean_text(value: object, limit: int = MAX_MESSAGE_CHARS) -> str:
    """Drop control and format characters, collapse whitespace, cap length."""
    if not isinstance(value, str):
        return ""
    text = unicodedata.normalize("NFKC", value)
    text = "".join(
        ch if unicodedata.category(ch)[0] != "C" else " "
        for ch in text
    )
    return re.sub(r"\s+", " ", text).strip()[:limit]


def _digits(match: re.Match) -> int:
    return sum(ch.isdigit() for ch in match.group(0))


def redact(value: object, limit: int = MAX_MODEL_CHARS) -> str:
    """Customer text with contact details and long numbers removed."""
    text = clean_text(value, MAX_MESSAGE_CHARS)
    text = _EMAIL.sub("[email]", text)
    text = _URL.sub("[link]", text)
    text = _PHONE.sub(lambda m: "[number]" if _digits(m) >= 7 else m.group(0), text)
    return text[:limit].strip()


# Filler words: product search needs every word to match, so a sentence
# ("do you have a wood chair for a restaurant") is cut down to its terms
_STOPWORDS = frozenset(
    """a an and any are can chair chairs could do does find for from get have
    help i im i'm in is it looking me my need of on or our please show some
    something that the there these this those to us we want what which with
    would you your got hi hello hey looking like about tell more see""".split()
)


def search_query(value: object) -> str:
    """A short product-search query: letters, digits, spaces and . - / only."""
    text = redact(value, MAX_MESSAGE_CHARS)
    text = re.sub(r"\[(email|link|number)\]", " ", text)
    text = re.sub(r"[^A-Za-z0-9 .\-/]", " ", text)
    words = [w for w in text.split() if w.lower().strip(".-/") not in _STOPWORDS]
    if not words:
        # "chairs" alone is still a search
        words = [w for w in text.split() if w.lower() in ("chair", "chairs")][:1]
    return " ".join(words)[:MAX_QUERY_CHARS].strip()
