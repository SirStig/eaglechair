"""
Chat session state, kept server-side with a short TTL.

The browser holds only a random id in an httpOnly cookie. State lives in the
shared ephemeral store (Redis across workers, in-process fallback), keyed by
a hash of that id, so a stored key or an audit row can't resume a chat. The
client never sends or chooses the state.
"""

import hashlib
import json
import secrets
import time
from typing import Optional

from backend.core.config import settings
from backend.core.ephemeral_store import ephemeral_store

COOKIE_NAME = "ec_guide"
_KEY = "support_chat:session:{key}"
MAX_OFFERED = 40

STATES = ("menu", "search", "rep", "quote", "field", "review", "done")


def new_session_id() -> str:
    return secrets.token_urlsafe(32)


def session_key(session_id: str) -> str:
    return hashlib.sha256(session_id.encode()).hexdigest()


def valid_session_id(value: Optional[str]) -> bool:
    return bool(value) and 30 <= len(value) <= 64 and all(
        c.isalnum() or c in "-_" for c in value
    )


def blank_state() -> dict:
    return {
        "v": 1,
        "state": "menu",
        "greeted": False,
        # Products this session has shown: [{id, name, model}]
        "offered": [],
        "quote": {"items": [], "fields": {}},
        "model_calls": 0,
        "misses": 0,  # fallbacks in a row
        "outcome": None,
        "quote_number": None,
        "created": int(time.time()),
    }


async def load(key: str) -> dict:
    raw = await ephemeral_store.get(_KEY.format(key=key))
    if raw:
        try:
            data = json.loads(raw)
            if isinstance(data, dict) and data.get("v") == 1 and data.get("state") in STATES:
                return data
        except ValueError:
            pass
    return blank_state()


async def save(key: str, data: dict) -> None:
    await ephemeral_store.set(
        _KEY.format(key=key),
        json.dumps(data, separators=(",", ":")),
        settings.SUPPORT_CHAT_SESSION_TTL_SECONDS,
    )


def remember_offered(data: dict, products: list) -> None:
    offered = [o for o in data["offered"] if o["id"] not in {p.id for p in products}]
    for p in products:
        offered.append({
            "id": p.id,
            "name": (p.name or "")[:120],
            "model": f"{p.model_number or ''}{p.model_suffix or ''}"[:40],
        })
    data["offered"] = offered[-MAX_OFFERED:]


def offered_ids(data: dict) -> set[int]:
    return {o["id"] for o in data["offered"]}


def offered_name(data: dict, product_id: int) -> str:
    for o in data["offered"]:
        if o["id"] == product_id:
            return o["name"]
    return "chair"
