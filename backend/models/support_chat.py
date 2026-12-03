"""
Eagle Bot (public site chat): audit events

One row per chat turn. Holds reason codes, the chosen action and model
timing, never contact details: messages are redacted (emails, phone numbers,
long digit runs) before they are stored. Admin-only, purged after
SUPPORT_CHAT_EVENT_RETENTION_DAYS.
"""

from sqlalchemy import Column, Index, Integer, String, Text

from backend.database.base import Base


class SupportChatOutcome:
    SELF_SERVE = "self_serve"  # product answer, rep card or quote submitted
    HANDOFF = "handoff"  # contact link used, or a question Eagle Bot can't answer


class SupportChatEvent(Base):
    __tablename__ = "support_chat_events"

    id = Column(Integer, primary_key=True)
    # Hash of the session cookie value, so a stored row can't resume a chat
    session_key = Column(String(64), nullable=False)

    # What the turn was: button, field, message, add_item, ...
    turn_type = Column(String(32), nullable=False)
    state = Column(String(32), nullable=True)  # session state before the turn
    intent = Column(String(32), nullable=True)  # action taken
    tool = Column(String(32), nullable=True)  # tool run, if any
    # accepted | rejected:<reason> | fallback:<reason> | error:<reason>
    result = Column(String(64), nullable=False)
    # self_serve / handoff, set on the turn that reached it
    outcome = Column(String(16), nullable=True)

    used_model = Column(Integer, nullable=False, default=0)  # 0/1
    model_latency_ms = Column(Integer, nullable=True)
    prompt_tokens = Column(Integer, nullable=True)
    completion_tokens = Column(Integer, nullable=True)

    # Redacted customer message (content gaps) and raw model output. Admin
    # only; never returned to the browser.
    redacted_message = Column(String(500), nullable=True)
    model_output = Column(Text, nullable=True)

    quote_number = Column(String(50), nullable=True)

    __table_args__ = (
        Index("ix_support_chat_events_created", "created_at"),
        Index("ix_support_chat_events_session", "session_key"),
    )
