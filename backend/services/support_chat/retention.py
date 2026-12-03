"""Daily purge of site guide events past SUPPORT_CHAT_EVENT_RETENTION_DAYS."""

import asyncio
import logging
from datetime import datetime, timedelta

from sqlalchemy import delete

from backend.core.config import settings
from backend.models.support_chat import SupportChatEvent

logger = logging.getLogger(__name__)

PURGE_INTERVAL_SECONDS = 6 * 3600
_PURGE_KEY = "eaglechair:support_chat:purge:{day}"


async def purge_expired(db) -> int:
    cutoff = datetime.utcnow() - timedelta(days=settings.SUPPORT_CHAT_EVENT_RETENTION_DAYS)
    result = await db.execute(delete(SupportChatEvent).where(SupportChatEvent.created_at < cutoff))
    await db.commit()
    return result.rowcount or 0


async def purge_loop() -> None:
    """Background task: one purge a day across workers (idempotent without Redis)."""
    import redis.asyncio as redis

    from backend.database.base import AsyncSessionLocal

    await asyncio.sleep(90)
    while True:
        try:
            claimed = True
            try:
                client = redis.from_url(settings.REDIS_URL, socket_connect_timeout=2, socket_timeout=5)
                try:
                    day = datetime.utcnow().strftime("%Y-%m-%d")
                    claimed = bool(await client.set(_PURGE_KEY.format(day=day), "1", nx=True, ex=2 * 86400))
                finally:
                    await client.aclose()
            except Exception:
                pass  # no Redis: every worker purges; the delete is idempotent
            if claimed:
                async with AsyncSessionLocal() as db:
                    removed = await purge_expired(db)
                if removed:
                    logger.info(f"[SUPPORT_CHAT] Purged {removed} guide events")
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning(f"[SUPPORT_CHAT] Purge failed: {exc}")
        await asyncio.sleep(PURGE_INTERVAL_SECONDS)
