"""
Eagle Bot's state machine.

Buttons, the state picker and quote fields are handled here without a model.
Only free text that local rules can't place is sent to the model, and its
answer is checked twice: by the Decision schema, then against what is legal
in the current state (offered product ids, US state codes). Every reply is
built from templates and our own records.
"""

import logging
import re
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Optional

from sqlalchemy.ext.asyncio import AsyncSession

from backend.core import guest_quote_budget
from backend.core.config import settings
from backend.core.ephemeral_store import ephemeral_store
from backend.core.exceptions import ResourceNotFoundError, ValidationError
from backend.models.support_chat import SupportChatOutcome
from backend.services.support_chat import catalog_index, blocks, model_client, tools
from backend.services.support_chat import catalog_index, session as sess
from backend.services.support_chat.redact import clean_text, redact, search_query
from backend.services.support_chat.slots import (
    MAX_ITEM_NOTES,
    MAX_ITEMS,
    SKIPPED,
    SLOT_BY_KEY,
    SLOTS,
    all_valid,
    next_missing,
    parse_quantity,
)
from backend.services.support_chat.templates import LABELS
from backend.services.support_chat.us_states import US_STATES, mentions_non_us, parse_state, state_name

logger = logging.getLogger(__name__)

_SUBMIT_LOCK_SECONDS = 30

_CANCEL = re.compile(r"^\s*(cancel|stop|never ?mind|nvm|start over|reset|clear( the)? quote|quit)\b", re.I)
_GREETING = re.compile(r"^\s*(hi|hello|hey|help|menu|start|options|good (morning|afternoon|evening))\W*$", re.I)
_OUT_OF_SCOPE = re.compile(
    r"\b(order status|my order|existing order|where('s| is) my|tracking|track (my )?(order|shipment)|"
    r"invoice|refund|return(s|ing)?\b|warranty claim|complain|complaint|broken|damaged|"
    r"job|jobs|career|hiring|employment|resume|pay (my|an|the) (bill|invoice)|talk to (a )?(person|human|someone))",
    re.I,
)
_REP = re.compile(r"\b(reps?|representatives?|sales ?(person|people|man|woman)|territory|who covers|dealer)\b", re.I)
_PRICE = re.compile(r"(\$|\b(price[sd]?|pricing|cost[s]?|how much|msrp|list price|discount|cheap(er|est)?|budget)\b)", re.I)
_QUOTE = re.compile(r"\b(quote|quotation|estimate|bid|rfq)\b", re.I)
_MODEL_NUMBER = re.compile(r"\b\d{3,5}[A-Za-z]{0,4}(?:[.\-][A-Za-z0-9]{1,4})?\b")


@dataclass
class Turn:
    blocks: list = field(default_factory=list)
    input: dict = field(default_factory=lambda: {"mode": "text"})
    detail: Optional[dict] = None
    track: list = field(default_factory=list)
    status: int = 200
    # Audit
    intent: Optional[str] = None
    tool: Optional[str] = None
    result: str = "accepted"
    outcome: Optional[str] = None
    used_model: bool = False
    model: Optional[model_client.ModelResult] = None
    redacted_message: Optional[str] = None
    quote_number: Optional[str] = None


@dataclass
class Context:
    db: AsyncSession
    data: dict  # session state (mutated in place)
    key: str  # session key (hash)
    client_ip: str


# ---------------------------------------------------------------------------
# Prompts for each state
# ---------------------------------------------------------------------------

def _field_input(slot) -> dict:
    spec = {
        "mode": "field",
        "field": slot.key,
        "label": slot.label,
        "input_type": slot.input_type,
        "autocomplete": slot.autocomplete,
        "optional": slot.optional,
    }
    if slot.input_type == "us_state":
        spec["options"] = [{"value": c, "label": n} for c, n in US_STATES.items()]
    return spec


def _state_input() -> dict:
    return {
        "mode": "field",
        "field": "rep_state",
        "label": "State",
        "input_type": "us_state",
        "autocomplete": "address-level1",
        "optional": False,
        "options": [{"value": c, "label": n} for c, n in US_STATES.items()],
    }


def _quote_summary(data: dict) -> dict:
    fields = data["quote"]["fields"]
    items = []
    for index, item in enumerate(data["quote"]["items"]):
        items.append({
            "index": index,
            "product_id": item["product_id"],
            "name": item.get("name") or sess.offered_name(data, item["product_id"]),
            "model_number": item.get("model") or "",
            "quantity": item["quantity"],
            "finish": item.get("finish_name"),
            "upholstery": item.get("upholstery_name"),
            "notes": item.get("notes") or None,
        })
    shown = {
        s.key: {"label": s.label, "value": fields.get(s.key) or None}
        for s in SLOTS
        if s.key in fields and fields.get(s.key) != SKIPPED
    }
    if "ship_state" in shown:
        shown["ship_state"]["value"] = f"{fields['ship_state']} · {state_name(fields['ship_state'])}"
    return {
        "type": "quote_summary",
        "items": items,
        "fields": shown,
        "ready": bool(items) and all_valid(fields),
    }


def _review_choices() -> dict:
    return blocks.choices([
        blocks.choice("submit", {"type": "confirm_submit"}, tone="primary"),
        blocks.choice("edit", {"type": "edit"}),
        blocks.choice("add_another", {"type": "menu", "value": "find_chair"}),
        blocks.choice("cancel_quote", {"type": "cancel"}, tone="quiet"),
    ])


def _contact_links() -> Optional[dict]:
    return blocks.links([
        blocks.link(LABELS["browse_catalog"], "route", "/products"),
        blocks.link(LABELS["contact_page"], "route", "/contact"),
    ])


def prompt_for_state(ctx: Context, turn: Turn) -> None:
    """Append the current step's question and set the input mode."""
    data = ctx.data
    state = data["state"]
    if state == "search":
        turn.blocks.append(blocks.text("ask_product"))
        turn.input = {"mode": "text", "placeholder": "Type, material, finish, size or model number"}
    elif state == "rep":
        turn.blocks.append(blocks.text("ask_state"))
        turn.input = _state_input()
    elif state == "quote":
        if data["quote"]["items"]:
            turn.blocks.append(_quote_summary(data))
            turn.blocks.append(blocks.text("quote_have_items"))
            turn.blocks.append(blocks.choices([
                blocks.choice("continue_details", {"type": "continue"}, tone="primary"),
                blocks.choice("add_another", {"type": "menu", "value": "find_chair"}),
                blocks.choice("cancel_quote", {"type": "cancel"}, tone="quiet"),
            ]))
        else:
            turn.blocks.append(blocks.text("quote_start"))
        turn.input = {"mode": "text", "placeholder": "Type, material, finish, size or model number"}
    elif state == "field":
        slot = next_missing(data["quote"]["fields"])
        if slot is None:
            data["state"] = "review"
            return prompt_for_state(ctx, turn)
        turn.blocks.append(blocks.text("ask_field", question=slot.question))
        options = [blocks.choice("skip", {"type": "skip"})] if slot.optional else []
        options.append(blocks.choice("cancel_quote", {"type": "cancel"}, tone="quiet"))
        turn.blocks.append(blocks.choices(options))
        turn.input = _field_input(slot)
    elif state == "review":
        turn.blocks.append(blocks.text("review"))
        turn.blocks.append(_quote_summary(data))
        turn.blocks.append(_review_choices())
        turn.input = {"mode": "none"}
    else:  # menu / done
        turn.blocks.append(blocks.menu_choices())
        turn.input = {"mode": "text", "placeholder": "Search products, find a rep, or start a quote"}


def _menu(ctx: Context, turn: Turn, template: str = "menu_again", **values) -> None:
    ctx.data["state"] = "menu" if ctx.data["state"] != "done" else "done"
    turn.blocks.append(blocks.text(template, **values))
    prompt_for_state(ctx, turn)


def _set_outcome(ctx: Context, turn: Turn, outcome: str) -> None:
    # A submitted quote is final; otherwise the latest result counts
    if ctx.data.get("outcome") == "quote_submitted":
        return
    ctx.data["outcome"] = outcome
    turn.outcome = outcome


# ---------------------------------------------------------------------------
# Tools wired into turns
# ---------------------------------------------------------------------------

async def _do_search(ctx: Context, turn: Turn, query: str, show_empty: bool = True) -> bool:
    """Search and show cards. False when nothing was shown."""
    turn.tool = "search_products"
    if not query:
        return False
    products, notes, parsed, relaxed = await tools.search_products(ctx.db, query)
    if not products and not show_empty:
        turn.track.append({"type": "search", "label": query, "value": 0})
        return False
    if ctx.data["state"] not in ("quote", "field", "review"):
        ctx.data["state"] = "search"
    if not products:
        turn.result = "accepted:no_results"
        turn.blocks.append(blocks.text("search_none", query=query))
        if parsed.product_type is None and not parsed.model:
            turn.blocks.append(blocks.text("search_type_hint"))
        turn.blocks.append(blocks.links([
            blocks.link(LABELS["browse_catalog"], "route", "/products"),
            blocks.link(LABELS["spec_library"], "route", "/resources/spec-sheets"),
        ]))
        turn.track.append({"type": "search", "label": query, "value": 0})
        return True
    sess.remember_offered(ctx.data, products)
    turn.blocks.append(blocks.text("search_closest" if relaxed else "search_results", query=query))
    turn.blocks.append(tools.product_cards_block(products, notes))
    if len(products) >= tools.SEARCH_LIMIT:
        turn.blocks.append(blocks.text("search_more", count=len(products)))
        turn.blocks.append(blocks.links([
            blocks.link(LABELS["search_catalog"], "route", f"/search?q={_url_q(query)}"),
        ]))
    turn.track.append({"type": "search", "label": query, "value": len(products)})
    _set_outcome(ctx, turn, SupportChatOutcome.SELF_SERVE)
    return True


def _url_q(query: str) -> str:
    from urllib.parse import quote

    return quote(query, safe="")


async def _show_product(ctx: Context, turn: Turn, product_id: int) -> None:
    turn.tool = "show_product"
    products = await tools.get_products(ctx.db, [product_id])
    if not products:
        turn.result = "rejected:inactive_product"
        turn.blocks.append(blocks.text("product_gone"))
        return
    product = products[0]
    turn.blocks.append(blocks.text("product_one", name=product.name))
    turn.blocks.append(tools.product_cards_block(products))
    _set_outcome(ctx, turn, SupportChatOutcome.SELF_SERVE)


async def _find_rep(ctx: Context, turn: Turn, code: Optional[str], non_us: bool = False) -> None:
    turn.tool = "find_rep"
    if non_us:
        ctx.data["state"] = "menu"
        turn.blocks.append(blocks.text("rep_international"))
        turn.blocks.append(tools.rep_card([await tools.house_contact(ctx.db)], None))
        turn.track.append({"type": "rep_search", "label": "International"})
        _set_outcome(ctx, turn, SupportChatOutcome.SELF_SERVE)
        prompt_for_state(ctx, turn)
        return
    if not code or code not in US_STATES:
        ctx.data["state"] = "rep"
        prompt_for_state(ctx, turn)
        return
    reps = await tools.find_reps(ctx.db, code)
    ctx.data["state"] = "menu"
    only_house = all(r["is_house"] for r in reps)
    turn.blocks.append(blocks.text("rep_house" if only_house else "rep_found", state=state_name(code)))
    turn.blocks.append(tools.rep_card(reps, code))
    turn.blocks.append(blocks.links([blocks.link(LABELS["find_a_rep_page"], "route", f"/find-a-rep?state={code}")]))
    turn.track.append({"type": "rep_search", "label": state_name(code)})
    _set_outcome(ctx, turn, SupportChatOutcome.SELF_SERVE)
    prompt_for_state(ctx, turn)


def _start_quote(ctx: Context, turn: Turn) -> None:
    turn.intent = "start_quote"
    if ctx.data["state"] not in ("field", "review"):
        ctx.data["state"] = "quote"
    if ctx.data.get("quote_number") and ctx.data["state"] == "done":
        ctx.data["state"] = "quote"
    turn.track.append({"type": "quote_start"})
    prompt_for_state(ctx, turn)


def _cancel(ctx: Context, turn: Turn) -> None:
    turn.intent = "cancel"
    had_quote = bool(ctx.data["quote"]["items"] or ctx.data["quote"]["fields"])
    ctx.data["quote"] = {"items": [], "fields": {}}
    ctx.data["state"] = "menu"
    turn.blocks.append(blocks.text("quote_cancelled" if had_quote else "menu_again"))
    prompt_for_state(ctx, turn)


def _out_of_scope(ctx: Context, turn: Turn) -> None:
    turn.intent = "out_of_scope"
    turn.blocks.append(blocks.text("out_of_scope"))
    turn.blocks.append(blocks.links([blocks.link(LABELS["contact_page"], "route", "/contact")]))
    _set_outcome(ctx, turn, SupportChatOutcome.HANDOFF)
    if ctx.data["state"] not in ("field", "review", "quote"):
        ctx.data["state"] = "menu"
    prompt_for_state(ctx, turn)


def _pricing(ctx: Context, turn: Turn) -> None:
    """Eagle Bot never shows or discusses prices; sales quotes them."""
    turn.intent = "pricing"
    turn.result = "accepted:pricing"
    turn.blocks.append(blocks.text("pricing"))
    if ctx.data["state"] in ("field", "review", "quote"):
        prompt_for_state(ctx, turn)
        return
    turn.blocks.append(blocks.choices([
        blocks.choice("start_quote", {"type": "menu", "value": "start_quote"}, tone="primary"),
        blocks.choice("find_rep", {"type": "menu", "value": "find_rep"}),
    ]))


def _fallback(ctx: Context, turn: Turn, reason: str) -> None:
    turn.result = f"fallback:{reason}"
    ctx.data["misses"] = ctx.data.get("misses", 0) + 1
    if ctx.data["misses"] >= 2:
        # Second miss in a row: different words, and the way to a person
        turn.blocks.append(blocks.text("fallback_repeat"))
        turn.blocks.append(blocks.links([blocks.link(LABELS["contact_page"], "route", "/contact")]))
    else:
        turn.blocks.append(blocks.text("fallback"))
    # One plain fallback, then the three jobs. In a quote, stay on its step.
    if ctx.data["state"] in ("field", "review", "quote"):
        prompt_for_state(ctx, turn)
    else:
        ctx.data["state"] = "menu"
        prompt_for_state(ctx, turn)


# ---------------------------------------------------------------------------
# Quote items and fields
# ---------------------------------------------------------------------------

async def _add_item(
    ctx: Context,
    turn: Turn,
    product_id: Any,
    quantity: Any = 1,
    finish_id: Any = None,
    upholstery_id: Any = None,
    notes: Any = None,
) -> None:
    turn.intent = "add_item"
    turn.tool = "add_item"
    if not isinstance(product_id, int) or product_id not in sess.offered_ids(ctx.data):
        turn.result = "rejected:not_offered"
        turn.blocks.append(blocks.text("item_unknown"))
        return
    qty = parse_quantity(quantity if quantity is not None else 1)
    if qty is None:
        turn.result = "rejected:quantity"
        turn.blocks.append(blocks.text("item_bad_quantity"))
        return
    if len(ctx.data["quote"]["items"]) >= MAX_ITEMS:
        turn.result = "rejected:item_limit"
        turn.blocks.append(blocks.text("item_limit"))
        return
    products = await tools.get_products(ctx.db, [product_id])
    if not products:
        turn.result = "rejected:inactive_product"
        turn.blocks.append(blocks.text("product_gone"))
        return
    product = products[0]

    options = await tools.product_options(ctx.db, product)
    finishes = {f["id"]: f["name"] for f in options["finishes"]}
    upholsteries = {u["id"]: u["name"] for u in options["upholsteries"]}
    if (finish_id is not None and finish_id not in finishes) or (
        upholstery_id is not None and upholstery_id not in upholsteries
    ):
        turn.result = "rejected:option"
        turn.blocks.append(blocks.text("item_bad_option", name=product.name))
        return

    ctx.data["quote"]["items"].append({
        "product_id": product.id,
        "name": (product.name or "")[:120],
        "model": f"{product.model_number or ''}{product.model_suffix or ''}"[:40],
        "quantity": qty,
        "finish_id": finish_id,
        "finish_name": finishes.get(finish_id),
        "upholstery_id": upholstery_id,
        "upholstery_name": upholsteries.get(upholstery_id),
        "notes": clean_text(notes, MAX_ITEM_NOTES) or None,
    })
    turn.track.append({"type": "cart_add", "product_id": product.id, "value": qty})
    turn.blocks.append(blocks.text("item_added", qty=qty, name=product.name))
    if ctx.data["state"] == "review":
        prompt_for_state(ctx, turn)
    elif ctx.data["state"] == "field":
        prompt_for_state(ctx, turn)
    else:
        ctx.data["state"] = "quote"
        prompt_for_state(ctx, turn)


def _remove_item(ctx: Context, turn: Turn, index: Any) -> None:
    turn.intent = "remove_item"
    items = ctx.data["quote"]["items"]
    if not isinstance(index, int) or not 0 <= index < len(items):
        turn.result = "rejected:bad_index"
        prompt_for_state(ctx, turn)
        return
    removed = items.pop(index)
    turn.blocks.append(blocks.text("item_removed", name=removed.get("name") or "chair"))
    if not items and ctx.data["state"] in ("field", "review"):
        ctx.data["state"] = "quote"
    prompt_for_state(ctx, turn)


def _field_value(ctx: Context, turn: Turn, raw: str) -> None:
    turn.intent = "set_slot"
    slot = next_missing(ctx.data["quote"]["fields"])
    if slot is None:
        ctx.data["state"] = "review"
        prompt_for_state(ctx, turn)
        return
    value, error = slot.validate(raw)
    if error:
        turn.result = f"rejected:{slot.key}"
        turn.blocks.append(blocks.text(error))
        turn.input = _field_input(slot)
        return
    ctx.data["quote"]["fields"][slot.key] = value
    if next_missing(ctx.data["quote"]["fields"]) is None:
        ctx.data["state"] = "review"
    prompt_for_state(ctx, turn)


async def _confirm_submit(ctx: Context, turn: Turn) -> None:
    turn.intent = "confirm_submit"
    data = ctx.data
    if data["state"] == "done" and data.get("quote_number"):
        turn.result = "rejected:already_submitted"
        turn.blocks.append(blocks.text("already_submitted", quote_number=data["quote_number"]))
        prompt_for_state(ctx, turn)
        return
    if data["state"] != "review":
        turn.result = "rejected:not_in_review"
        turn.blocks.append(blocks.text("submit_not_ready"))
        prompt_for_state(ctx, turn)
        return
    if not data["quote"]["items"]:
        turn.result = "rejected:no_items"
        data["state"] = "quote"
        turn.blocks.append(blocks.text("need_item"))
        prompt_for_state(ctx, turn)
        return
    if not all_valid(data["quote"]["fields"]):
        turn.result = "rejected:fields"
        # Drop values that no longer validate and ask again
        fields = data["quote"]["fields"]
        for slot in SLOTS:
            value = fields.get(slot.key)
            if value is None or (slot.optional and value == SKIPPED):
                continue
            if slot.validate(value)[1] is not None:
                fields.pop(slot.key, None)
        data["state"] = "field"
        turn.blocks.append(blocks.text("submit_not_ready"))
        prompt_for_state(ctx, turn)
        return

    # One submit per session at a time (double taps, two tabs)
    lock = await ephemeral_store.incr(f"support_chat:submit:{ctx.key}", _SUBMIT_LOCK_SECONDS)
    if lock > 1:
        turn.result = "rejected:submit_in_progress"
        turn.status = 409
        turn.blocks.append(blocks.text("submit_failed"))
        turn.input = {"mode": "none"}
        return

    try:
        if not await guest_quote_budget.consume(ctx.client_ip):
            turn.result = "rejected:quote_rate_limit"
            turn.status = 429
            turn.blocks.append(blocks.text("submit_limit"))
            turn.blocks.append(_contact_links())
            turn.input = {"mode": "none"}
            return

        tool_rep = await tools.rep_name_for_state(ctx.db, data["quote"]["fields"]["ship_state"])
        turn.tool = "submit_quote"
        try:
            payload = tools.build_guest_payload(data["quote"]["fields"], data["quote"]["items"], tool_rep)
            quote = await tools.submit_quote(ctx.db, payload)
        except (ValidationError, ResourceNotFoundError) as exc:
            await ctx.db.rollback()
            turn.result = "error:submit_validation"
            logger.info(f"[SUPPORT_CHAT] Quote submit refused: {type(exc).__name__}")
            turn.blocks.append(blocks.text("submit_failed"))
            prompt_for_state(ctx, turn)
            return
        except Exception as exc:  # pragma: no cover - logged, customer sees a retry
            await ctx.db.rollback()
            turn.result = "error:submit"
            logger.error(f"[SUPPORT_CHAT] Quote submit failed: {type(exc).__name__}")
            turn.blocks.append(blocks.text("submit_failed"))
            prompt_for_state(ctx, turn)
            return
    finally:
        if turn.tool != "submit_quote" or turn.result != "accepted":
            await ephemeral_store.delete(f"support_chat:submit:{ctx.key}")

    item_count = len(data["quote"]["items"])
    ship_state = data["quote"]["fields"]["ship_state"]
    data["quote_number"] = quote.quote_number
    data["quote"] = {"items": [], "fields": {}}  # contact details leave the session
    data["state"] = "done"
    turn.quote_number = quote.quote_number
    if tool_rep:
        turn.blocks.append(blocks.text(
            "submitted_rep", quote_number=quote.quote_number, rep=tool_rep, state=state_name(ship_state),
        ))
    else:
        turn.blocks.append(blocks.text("submitted", quote_number=quote.quote_number))
    turn.track.append({"type": "quote_submit", "value": item_count})
    _set_outcome(ctx, turn, SupportChatOutcome.SELF_SERVE)
    data["outcome"] = "quote_submitted"
    turn.outcome = SupportChatOutcome.SELF_SERVE
    prompt_for_state(ctx, turn)


# ---------------------------------------------------------------------------
# Free text
# ---------------------------------------------------------------------------

async def _model_allowed(ctx: Context) -> bool:
    if not model_client.is_configured():
        return False
    if ctx.data["model_calls"] >= settings.SUPPORT_CHAT_MODEL_CALLS_PER_SESSION:
        return False
    day = datetime.utcnow().strftime("%Y%m%d")
    count = await ephemeral_store.incr(f"support_chat:model_calls:{day}", 2 * 86400)
    return count <= settings.SUPPORT_CHAT_MODEL_CALLS_PER_DAY


def _model_context(ctx: Context, redacted: str) -> dict:
    """What the model sees: no contact values, only which fields are filled."""
    return {
        "state": ctx.data["state"],
        "offered_products": [
            {"id": o["id"], "name": o["name"], "model": o["model"]}
            for o in ctx.data["offered"][-10:]
        ],
        "quote": {
            "items": len(ctx.data["quote"]["items"]),
            "fields_filled": sorted(ctx.data["quote"]["fields"].keys()),
        },
        "message": redacted,
    }


async def _apply_decision(ctx: Context, turn: Turn, decision: model_client.Decision, raw_text: str) -> None:
    turn.intent = decision.action
    action = decision.action
    if action == "search_products":
        query = search_query(decision.query or "") or search_query(raw_text)
        if not await _do_search(ctx, turn, query):
            _fallback(ctx, turn, "empty_query")
        return
    if action == "show_product":
        if decision.product_id not in sess.offered_ids(ctx.data):
            _fallback(ctx, turn, "not_offered")
            turn.result = "rejected:not_offered"
            return
        await _show_product(ctx, turn, decision.product_id)
        return
    if action == "add_item":
        if decision.product_id not in sess.offered_ids(ctx.data):
            _fallback(ctx, turn, "not_offered")
            turn.result = "rejected:not_offered"
            return
        await _add_item(ctx, turn, decision.product_id, decision.quantity or 1)
        return
    if action == "find_rep":
        code = (decision.state or "").upper()
        await _find_rep(ctx, turn, code if code in US_STATES else None)
        return
    if action == "start_quote":
        _start_quote(ctx, turn)
        return
    if action == "out_of_scope":
        _out_of_scope(ctx, turn)
        return
    if action == "cancel":
        _cancel(ctx, turn)
        return
    _fallback(ctx, turn, "unknown")


async def _free_text(ctx: Context, turn: Turn, text: str) -> None:
    turn.redacted_message = redact(text, 500)
    lowered = text.lower()

    if _CANCEL.search(text):
        _cancel(ctx, turn)
        return
    if _GREETING.match(text):
        turn.intent = "menu"
        _menu(ctx, turn)
        return
    if _OUT_OF_SCOPE.search(lowered):
        _out_of_scope(ctx, turn)
        return
    if _PRICE.search(text):
        _pricing(ctx, turn)
        return
    if _REP.search(text) or ctx.data["state"] == "rep":
        code = parse_state(text)
        if code or mentions_non_us(text) or _REP.search(text):
            turn.intent = "find_rep"
            await _find_rep(ctx, turn, code, non_us=not code and mentions_non_us(text))
            return
    if _QUOTE.search(text) and not _MODEL_NUMBER.search(text):
        _start_quote(ctx, turn)
        return
    parsed = catalog_index.parse_query(search_query(text))
    if _MODEL_NUMBER.search(text) or parsed.product_type or parsed.ranges:
        # Model numbers, product types ("wood chairs", "booths") and sizes
        # ("bar height", "under 20 inches wide") are answered from the
        # catalog directly
        turn.intent = "search_products"
        if await _do_search(ctx, turn, search_query(text), show_empty=False):
            return

    if await _model_allowed(ctx):
        ctx.data["model_calls"] += 1
        turn.used_model = True
        result = await model_client.classify(_model_context(ctx, redact(text)))
        turn.model = result
        if result.decision is None:
            # Model failed or answered off-schema: show local search hits if
            # any, else the one fallback. Nothing from the model is used.
            query = search_query(text)
            if query and await _do_search(ctx, turn, query, show_empty=False):
                turn.result = f"fallback_search:{result.reason}"
                return
            _fallback(ctx, turn, f"model_{result.reason}")
            return
        await _apply_decision(ctx, turn, result.decision, text)
        return

    turn.intent = "search_products"
    query = search_query(text)
    if query and await _do_search(ctx, turn, query):
        return
    _fallback(ctx, turn, "no_match")


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

async def handle(ctx: Context, action: Any) -> Turn:
    """Run one turn. `action` is the validated ChatAction from the route."""
    turn = Turn()
    turn.intent = action.type
    await _handle(ctx, action, turn)
    # _fallback counts misses in a row; anything else ends the streak
    if not turn.result.startswith("fallback"):
        ctx.data["misses"] = 0
    return turn


async def _handle(ctx: Context, action: Any, turn: Turn) -> Turn:
    data = ctx.data
    kind = action.type

    if kind == "open":
        if not data["greeted"]:
            data["greeted"] = True
            turn.blocks.append(blocks.text("welcome"))
        else:
            turn.blocks.append(blocks.text("resume"))
        prompt_for_state(ctx, turn)
        return turn

    if kind == "reset":
        data["quote"] = {"items": [], "fields": {}}
        data["state"] = "menu"
        data["quote_number"] = None
        turn.blocks.append(blocks.text("restart"))
        prompt_for_state(ctx, turn)
        return turn

    if kind == "menu":
        value = action.value
        if value == "find_chair":
            if data["state"] not in ("quote", "field", "review"):
                data["state"] = "search"
                prompt_for_state(ctx, turn)
            else:
                turn.blocks.append(blocks.text("ask_product"))
                turn.input = {"mode": "text", "placeholder": "Type, material, finish, size or model number"}
        elif value == "find_rep":
            data["state"] = "rep"
            prompt_for_state(ctx, turn)
        elif value == "start_quote":
            if data["state"] == "done":
                data["state"] = "menu"
            _start_quote(ctx, turn)
        else:
            turn.result = "rejected:bad_menu"
            _menu(ctx, turn)
        return turn

    if kind == "message":
        text = clean_text(action.text or "")
        if not text:
            turn.result = "rejected:empty"
            prompt_for_state(ctx, turn)
            return turn
        if data["state"] == "field":
            turn.redacted_message = None  # contact details are never stored
            if _CANCEL.search(text):
                _cancel(ctx, turn)
            else:
                _field_value(ctx, turn, text)
            return turn
        await _free_text(ctx, turn, text)
        return turn

    if kind == "state":
        code = (action.value or "").upper()
        if code not in US_STATES:
            turn.result = "rejected:bad_state"
            turn.blocks.append(blocks.text("bad_state"))
            prompt_for_state(ctx, turn)
            return turn
        slot = next_missing(data["quote"]["fields"]) if data["state"] == "field" else None
        if slot is not None and slot.key == "ship_state":
            _field_value(ctx, turn, code)
            return turn
        await _find_rep(ctx, turn, code)
        return turn

    if kind == "show_product":
        if action.product_id not in sess.offered_ids(data):
            turn.result = "rejected:not_offered"
            turn.blocks.append(blocks.text("item_unknown"))
            return turn
        await _show_product(ctx, turn, action.product_id)
        return turn

    if kind == "product_detail":
        # Expand / quick view: data only, nothing added to the thread
        turn.tool = "product_detail"
        if action.product_id not in sess.offered_ids(data):
            turn.result = "rejected:not_offered"
            turn.status = 404
            return turn
        products = await tools.get_products(ctx.db, [action.product_id])
        if not products:
            turn.result = "rejected:inactive_product"
            turn.status = 404
            return turn
        turn.detail = await tools.product_detail(ctx.db, products[0])
        turn.track.append({"type": "product_interaction", "product_id": products[0].id, "label": "chat_detail"})
        return turn

    if kind == "add_item":
        await _add_item(
            ctx, turn, action.product_id, action.quantity, action.finish_id, action.upholstery_id, action.notes,
        )
        return turn

    if kind == "remove_item":
        _remove_item(ctx, turn, action.index)
        return turn

    if kind == "continue":
        if data["state"] != "quote" or not data["quote"]["items"]:
            turn.result = "rejected:not_ready"
            if not data["quote"]["items"]:
                turn.blocks.append(blocks.text("need_item"))
            prompt_for_state(ctx, turn)
            return turn
        data["state"] = "field"
        prompt_for_state(ctx, turn)
        return turn

    if kind == "skip":
        slot = next_missing(data["quote"]["fields"]) if data["state"] == "field" else None
        if slot is None or not slot.optional:
            turn.result = "rejected:not_optional"
            prompt_for_state(ctx, turn)
            return turn
        data["quote"]["fields"][slot.key] = SKIPPED
        if next_missing(data["quote"]["fields"]) is None:
            data["state"] = "review"
        prompt_for_state(ctx, turn)
        return turn

    if kind == "edit":
        if data["state"] != "review":
            turn.result = "rejected:not_in_review"
            prompt_for_state(ctx, turn)
            return turn
        turn.blocks.append(blocks.choices(
            [blocks.choice("edit", {"type": "edit_field", "value": s.key}, label=s.label) for s in SLOTS]
            + [blocks.choice("back_to_review", {"type": "review"}, tone="quiet")]
        ))
        turn.input = {"mode": "none"}
        return turn

    if kind == "edit_field":
        if data["state"] != "review" or action.value not in SLOT_BY_KEY:
            turn.result = "rejected:bad_edit"
            prompt_for_state(ctx, turn)
            return turn
        data["quote"]["fields"].pop(action.value, None)
        data["state"] = "field"
        prompt_for_state(ctx, turn)
        return turn

    if kind == "review":
        if data["state"] != "review":
            turn.result = "rejected:not_in_review"
        prompt_for_state(ctx, turn)
        return turn

    if kind == "confirm_submit":
        await _confirm_submit(ctx, turn)
        return turn

    if kind == "cancel":
        _cancel(ctx, turn)
        return turn

    if kind == "handoff":
        # Footer contact link used: record only, nothing to show
        turn.intent = "handoff"
        if data.get("outcome") != "quote_submitted":
            data["outcome"] = SupportChatOutcome.HANDOFF
            turn.outcome = SupportChatOutcome.HANDOFF
        turn.input = None
        return turn

    turn.result = "rejected:unknown_action"
    prompt_for_state(ctx, turn)
    return turn
