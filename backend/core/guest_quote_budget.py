"""
Per-IP guest quote budget shared across workers and entry points.

The rate-limit middleware keeps counts in each worker's memory and keys them
by path, so the guest quote form and the site guide would otherwise each get
their own allowance per worker. Both call consume() before creating a guest
quote; the count lives in the shared ephemeral store (Redis when available).
"""

from backend.core.ephemeral_store import ephemeral_store

GUEST_QUOTE_LIMIT = 10
GUEST_QUOTE_WINDOW_SECONDS = 600


async def consume(client_ip: str) -> bool:
    """Count one guest quote for this IP. False when over the limit."""
    count = await ephemeral_store.incr(f"guest_quote:{client_ip}", GUEST_QUOTE_WINDOW_SECONDS)
    return count <= GUEST_QUOTE_LIMIT
