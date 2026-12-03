"""
Eagle Bot (public site chat) - API v1

One route, POST /support/chat. The body is one typed action; the response is
blocks built from templates and our own records. Session state stays on the
server behind an httpOnly cookie. This is not the admin assistant and shares
none of its tools.
"""

import logging
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from backend.core.config import settings
from backend.core.ephemeral_store import ephemeral_store
from backend.core.security import auth_cookie_kwargs
from backend.database.base import get_db
from backend.models.support_chat import SupportChatEvent
from backend.services.support_chat import engine
from backend.services.support_chat import session as sess
from backend.services.support_chat.blocks import text as text_block

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/support", tags=["Eagle Bot"])

ActionType = Literal[
    "open", "reset", "menu", "message", "state", "show_product", "product_detail",
    "add_item", "remove_item", "continue", "skip", "edit", "edit_field", "review",
    "confirm_submit", "cancel", "handoff",
]


class ChatAction(BaseModel):
    """One customer action. Unknown keys are rejected; every field is capped."""

    model_config = ConfigDict(extra="forbid")

    type: ActionType
    text: Optional[str] = Field(None, max_length=1000)
    value: Optional[str] = Field(None, max_length=40)
    product_id: Optional[int] = Field(None, ge=1, le=2**31 - 1)
    quantity: Optional[int] = Field(None, ge=1, le=10000)
    finish_id: Optional[int] = Field(None, ge=1, le=2**31 - 1)
    upholstery_id: Optional[int] = Field(None, ge=1, le=2**31 - 1)
    notes: Optional[str] = Field(None, max_length=300)
    index: Optional[int] = Field(None, ge=0, le=100)


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: ChatAction


def _client_ip(request: Request) -> str:
    # Same source as the rate limiter: gunicorn/uvicorn already resolved
    # trusted proxies; client-sent forwarding headers are not trusted here
    return request.client.host if request.client else "unknown"


async def _record(db: AsyncSession, key: str, before: str, action: ChatAction, turn: engine.Turn) -> None:
    model = turn.model
    try:
        db.add(SupportChatEvent(
            session_key=key,
            turn_type=action.type,
            state=before,
            intent=(turn.intent or "")[:32] or None,
            tool=turn.tool,
            result=turn.result[:64],
            outcome=turn.outcome,
            used_model=1 if turn.used_model else 0,
            model_latency_ms=model.latency_ms if model else None,
            prompt_tokens=model.prompt_tokens if model else None,
            completion_tokens=model.completion_tokens if model else None,
            redacted_message=(turn.redacted_message or None),
            model_output=model.raw if model else None,
            quote_number=turn.quote_number,
        ))
        await db.commit()
    except Exception as exc:  # auditing must never break the chat
        logger.warning(f"[SUPPORT_CHAT] Event not recorded: {type(exc).__name__}")
        await db.rollback()


@router.post(
    "/chat",
    summary="Eagle Bot turn",
    description="One action in Eagle Bot, the public site chat. Returns template blocks only.",
)
async def chat_turn(
    body: ChatRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    if not settings.SUPPORT_CHAT_ENABLED:
        return JSONResponse(status_code=404, content={"detail": "Not found"})

    action = body.action

    # Per-IP turn budget shared across workers (the middleware limit is
    # per process)
    turns = await ephemeral_store.incr(f"support_chat:ip:{_client_ip(request)}", 600)
    if turns > settings.SUPPORT_CHAT_TURNS_PER_IP:
        logger.info("[SUPPORT_CHAT] turn rate limit")
        return JSONResponse(
            status_code=429,
            content={"blocks": [text_block("rate_limited")], "input": {"mode": "none"}},
        )

    cookie = request.cookies.get(sess.COOKIE_NAME)
    is_new = not sess.valid_session_id(cookie)
    session_id = sess.new_session_id() if is_new else cookie
    key = sess.session_key(session_id)
    data = await sess.load(key)
    before = data["state"]

    ctx = engine.Context(db=db, data=data, key=key, client_ip=_client_ip(request))
    turn = await engine.handle(ctx, action)

    await sess.save(key, data)
    await _record(db, key, before, action, turn)
    logger.info(f"[SUPPORT_CHAT] {action.type} {before}->{data['state']} {turn.result}")

    content = {
        "blocks": turn.blocks,
        "input": turn.input,
        "state": data["state"],
        "quote_items": len(data["quote"]["items"]),
        "track": turn.track,
    }
    if turn.detail is not None:
        content["detail"] = turn.detail
    result = JSONResponse(status_code=turn.status, content=content)
    result.headers["Cache-Control"] = "no-store"
    # Set on every turn: sliding expiry that matches the server-side TTL
    result.set_cookie(
        sess.COOKIE_NAME,
        session_id,
        max_age=settings.SUPPORT_CHAT_SESSION_TTL_SECONDS,
        **auth_cookie_kwargs(settings.is_production),
    )
    return result
