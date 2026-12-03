"""
Admin: site guide activity (read-only)

Turns, rejects, quote submits and self-serve vs handoff outcomes from
support_chat_events. Messages there are already redacted.
"""

from datetime import datetime, timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import and_, case, distinct, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.api.dependencies import get_current_admin
from backend.database.base import get_db
from backend.models.company import AdminUser
from backend.models.support_chat import SupportChatEvent as E
from backend.models.support_chat import SupportChatOutcome

router = APIRouter(tags=["Admin - Site Guide"])


def _serialize(e: E) -> dict:
    return {
        "id": e.id,
        "created_at": e.created_at.isoformat() if e.created_at else None,
        "session": e.session_key[:10],
        "turn_type": e.turn_type,
        "state": e.state,
        "intent": e.intent,
        "tool": e.tool,
        "result": e.result,
        "outcome": e.outcome,
        "used_model": bool(e.used_model),
        "model_latency_ms": e.model_latency_ms,
        "prompt_tokens": e.prompt_tokens,
        "completion_tokens": e.completion_tokens,
        "message": e.redacted_message,
        "model_output": e.model_output,
        "quote_number": e.quote_number,
    }


@router.get("/summary", summary="Site guide totals (Admin)")
async def guide_summary(
    days: int = Query(30, ge=1, le=90),
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    since = datetime.utcnow() - timedelta(days=days)
    in_range = E.created_at >= since

    totals = (await db.execute(
        select(
            func.count().label("turns"),
            func.count(distinct(E.session_key)).label("sessions"),
            func.sum(E.used_model).label("model_calls"),
            func.sum(case((E.result.like("rejected:%"), 1), else_=0)).label("rejects"),
            func.sum(case((E.result.like("fallback%"), 1), else_=0)).label("fallbacks"),
            func.sum(case((E.quote_number.isnot(None), 1), else_=0)).label("quotes_submitted"),
            func.avg(E.model_latency_ms).label("avg_model_latency_ms"),
            func.sum(func.coalesce(E.prompt_tokens, 0) + func.coalesce(E.completion_tokens, 0)).label("tokens"),
        ).where(in_range)
    )).one()

    # Each session's latest outcome
    latest = (
        select(E.session_key, func.max(E.id).label("last_id"))
        .where(and_(in_range, E.outcome.isnot(None)))
        .group_by(E.session_key)
        .subquery()
    )
    outcomes = dict((await db.execute(
        select(E.outcome, func.count())
        .join(latest, E.id == latest.c.last_id)
        .group_by(E.outcome)
    )).all())

    reasons = (await db.execute(
        select(E.result, func.count().label("n"))
        .where(and_(in_range, E.result.notlike("accepted%")))
        .group_by(E.result)
        .order_by(func.count().desc())
        .limit(15)
    )).all()

    per_day = (await db.execute(
        select(func.date(E.created_at).label("day"), func.count().label("turns"),
               func.sum(case((E.result.like("rejected:%"), 1), else_=0)).label("rejects"))
        .where(in_range)
        .group_by(func.date(E.created_at))
        .order_by(func.date(E.created_at))
    )).all()

    return {
        "days": days,
        "turns": int(totals.turns or 0),
        "sessions": int(totals.sessions or 0),
        "model_calls": int(totals.model_calls or 0),
        "rejects": int(totals.rejects or 0),
        "fallbacks": int(totals.fallbacks or 0),
        "quotes_submitted": int(totals.quotes_submitted or 0),
        "avg_model_latency_ms": round(float(totals.avg_model_latency_ms)) if totals.avg_model_latency_ms else None,
        "tokens": int(totals.tokens or 0),
        "self_serve_sessions": int(outcomes.get(SupportChatOutcome.SELF_SERVE, 0)),
        "handoff_sessions": int(outcomes.get(SupportChatOutcome.HANDOFF, 0)),
        "reasons": [{"result": r.result, "count": int(r.n)} for r in reasons],
        "per_day": [{"day": str(d.day), "turns": int(d.turns), "rejects": int(d.rejects or 0)} for d in per_day],
    }


@router.get("/events", summary="Site guide turns (Admin)")
async def list_guide_events(
    kind: Literal["all", "rejects", "quotes", "handoffs", "model"] = "all",
    page: int = Query(1, ge=1),
    page_size: int = Query(100, ge=1, le=500),
    session: Optional[str] = Query(None, max_length=64),
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    query = select(E)
    if kind == "rejects":
        query = query.where(E.result.notlike("accepted%"))
    elif kind == "quotes":
        query = query.where(E.quote_number.isnot(None))
    elif kind == "handoffs":
        query = query.where(E.outcome == SupportChatOutcome.HANDOFF)
    elif kind == "model":
        query = query.where(E.used_model == 1)
    if session:
        query = query.where(E.session_key.startswith(session))

    total = (await db.execute(select(func.count()).select_from(query.subquery()))).scalar() or 0
    rows = (await db.execute(
        query.order_by(E.id.desc()).offset((page - 1) * page_size).limit(page_size)
    )).scalars().all()
    return {"items": [_serialize(r) for r in rows], "total": int(total), "page": page, "page_size": page_size}
