"""
Eagle Bot's catalog index: everything about every active product, searchable.

Separate from the site search index (product_search_index), which stays as
it is. One document per product, with weighted fields:

  name      name, model number + suffix, keywords, tags                 x5
  type      category, parent category, subcategory, family, use         x4
  frame     frame material, construction                                x4
  material  features, certifications,
            outdoor / ADA flags, and the finishes, upholsteries
            (fabric / leather / vinyl, grade, maker) and colors the
            product offers, plus its variations' options                x3
  text      descriptions, suffix meaning, care, warranty                x1

and every dimension (product and variations) as a numeric range.

A query is parsed into a product type ("wood chairs" -> chair), size limits
("bar height", "under 20 inches wide", "18 inch seat height") and the
remaining words. Type and size are filters; words rank results by how many
of them match and in which field. Rebuilt when the catalog version changes
(admin writes bump it) or after INDEX_MAX_AGE, and never reused in tests.
"""

import logging
import re
import time
import unicodedata
from dataclasses import dataclass, field
from difflib import SequenceMatcher
from typing import Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backend.core.config import settings
from backend.models.chair import (
    Category,
    Chair,
    Color,
    Finish,
    ProductTag,
    ProductTagAssociation,
    ProductVariation,
    Upholstery,
)
from backend.services.catalog_cache import get_catalog_version

logger = logging.getLogger(__name__)

INDEX_MAX_AGE = 300  # seconds
WEIGHTS = {"name": 5.0, "type": 4.0, "frame": 4.0, "material": 3.0, "text": 1.0}
DIMENSIONS = (
    "height", "width", "depth", "seat_height", "seat_width", "seat_depth",
    "arm_height", "back_height", "weight",
)

# ---------------------------------------------------------------------------
# Words
# ---------------------------------------------------------------------------

_TOKEN = re.compile(r"[a-z0-9]+(?:\.[0-9]+)?")
# Joined forms so "bar stool" and "barstool" are the same thing
_JOINS = (
    (re.compile(r"\bbar\s+stools?\b"), "barstool"),
    (re.compile(r"\bcounter\s+stools?\b"), "counterstool barstool"),
    (re.compile(r"\btable\s*tops?\b"), "tabletop"),
    (re.compile(r"\btable\s*bases?\b"), "tablebase"),
    (re.compile(r"\barm\s*chairs?\b"), "armchair chair"),
    (re.compile(r"\bside\s*chairs?\b"), "sidechair chair"),
    (re.compile(r"\blounge\s*chairs?\b"), "lounge chair"),
    (re.compile(r"\bfaux\s+leather\b"), "vinyl"),
    (re.compile(r"\bcustomer'?s?\s+own\s+material\b"), "com"),
)
# Same meaning, one spelling
_SYNONYMS = {
    "wooden": "wood", "hardwood": "wood", "beech": "wood", "oak": "wood", "maple": "wood",
    "walnut": "walnut", "steel": "metal", "aluminum": "metal", "aluminium": "metal", "iron": "metal",
    "textile": "fabric", "cloth": "fabric", "upholstery": "upholstered", "padded": "upholstered",
    "cushion": "upholstered", "cushioned": "upholstered", "plastic": "resin", "polypropylene": "resin",
    "patio": "outdoor", "exterior": "outdoor", "outside": "outdoor", "stools": "barstool",
    "stool": "barstool", "banquette": "booth", "banquettes": "booth", "sofa": "lounge",
    "settee": "lounge", "loveseat": "lounge", "couch": "lounge", "armchair": "armchair",
}


def _singular(token: str) -> str:
    if len(token) > 4 and token.endswith("ies"):
        return token[:-3] + "y"
    if len(token) > 3 and token.endswith("es") and token[-3] in "sxz":
        return token[:-2]
    if len(token) > 3 and token.endswith("s") and not token.endswith("ss"):
        return token[:-1]
    return token


def normalize(text: object) -> str:
    if not text:
        return ""
    value = unicodedata.normalize("NFKD", str(text)).encode("ascii", "ignore").decode().lower()
    for pattern, joined in _JOINS:
        value = pattern.sub(joined, value)
    return value


def tokens(text: object) -> list[str]:
    out = []
    for tok in _TOKEN.findall(normalize(text)):
        tok = _singular(tok) if not tok[0].isdigit() else tok
        out.append(_SYNONYMS.get(tok, tok))
    return out


def compact(text: object) -> str:
    return re.sub(r"[^a-z0-9]", "", normalize(text))


def _flatten(value: object) -> str:
    """Text from JSON lists/dicts (features, additional dimensions, ...)."""
    if value is None:
        return ""
    if isinstance(value, dict):
        return " ".join(f"{k} {_flatten(v)}" for k, v in value.items())
    if isinstance(value, (list, tuple, set)):
        return " ".join(_flatten(v) for v in value)
    return str(value)


# ---------------------------------------------------------------------------
# Product types
# ---------------------------------------------------------------------------

# Canonical type -> tokens that mark a product as that type (in its name or
# type fields), and tokens that rule it out
PRODUCT_TYPES: dict[str, tuple[frozenset, frozenset]] = {
    "chair": (frozenset({"chair", "armchair", "sidechair"}), frozenset({"barstool", "counterstool"})),
    "barstool": (frozenset({"barstool", "counterstool"}), frozenset()),
    "booth": (frozenset({"booth"}), frozenset()),
    "table": (frozenset({"table"}), frozenset({"tabletop", "tablebase"})),
    "tabletop": (frozenset({"tabletop"}), frozenset()),
    "tablebase": (frozenset({"tablebase"}), frozenset()),
    "lounge": (frozenset({"lounge"}), frozenset()),
    "bench": (frozenset({"bench"}), frozenset()),
}
# Query token -> the type it asks for (specific forms first)
_TYPE_WORDS = {
    "armchair": "chair", "sidechair": "chair", "chair": "chair",
    "counterstool": "barstool", "barstool": "barstool",
    "booth": "booth", "tabletop": "tabletop", "tablebase": "tablebase", "table": "table",
    "lounge": "lounge", "bench": "bench",
}
# Words that narrow within a type and should still be matched as words
_KEEP_AS_TERM = {"armchair", "sidechair", "counterstool"}

TYPE_LABELS = {
    "chair": "chairs", "barstool": "barstools", "booth": "booths", "table": "tables",
    "tabletop": "table tops", "tablebase": "table bases", "lounge": "lounge seating", "bench": "benches",
}

# ---------------------------------------------------------------------------
# Query parsing
# ---------------------------------------------------------------------------

_DIM_WORDS = {
    "seat height": "seat_height", "seat width": "seat_width", "seat depth": "seat_depth",
    "arm height": "arm_height", "back height": "back_height",
    "wide": "width", "width": "width", "deep": "depth", "depth": "depth",
    "tall": "height", "high": "height", "height": "height", "weight": "weight", "weighs": "weight",
}
_NUM = r"(\d{1,3}(?:\.\d+)?)"
_UNIT = r"\s*(?:\"|''|in\b|in\.|inch(?:es)?\b|lbs?\b|pounds?\b)?\s*"
_DIM_ALT = "|".join(sorted((re.escape(k) for k in _DIM_WORDS), key=len, reverse=True))
_RE_LIMIT = re.compile(
    rf"\b(under|below|less than|max(?:imum)?|at most|up to|over|above|more than|at least|min(?:imum)?)\s+"
    rf"{_NUM}{_UNIT}(?:of\s+)?({_DIM_ALT})?",
)
_RE_EXACT = re.compile(rf"\b{_NUM}{_UNIT}({_DIM_ALT})\b")
_RE_EXACT_AFTER = re.compile(rf"\b({_DIM_ALT})\s*(?:of|is|=|:)?\s*{_NUM}{_UNIT}")

_STOP = frozenset(
    """a an and any are can could do does find for from get give have help i im i'm in is it
    looking me my need of on or our please show some something that the there these this those
    to us we want what which with would you your got hi hello hey like about tell more see all
    available options option offer offered best good nice new item items product products
    one ones kind type types style styles eagle seating""".split()
)


@dataclass
class Query:
    raw: str
    terms: list[str] = field(default_factory=list)
    product_type: Optional[str] = None
    # dimension -> (min, max) inches/lbs
    ranges: dict[str, tuple[float, float]] = field(default_factory=dict)
    model: Optional[str] = None

    @property
    def is_empty(self) -> bool:
        return not (self.terms or self.product_type or self.ranges or self.model)


def _add_range(ranges: dict, dim: str, low: float, high: float) -> None:
    old_low, old_high = ranges.get(dim, (0.0, 1e9))
    ranges[dim] = (max(old_low, low), min(old_high, high))


def parse_query(text: str) -> Query:
    q = Query(raw=text or "")
    value = normalize(text)

    # Named heights for seating
    if re.search(r"\bbar[\s-]+height\b", value):
        _add_range(q.ranges, "seat_height", 28, 33)
        q.product_type = q.product_type or "barstool"
        value = re.sub(r"\bbar[\s-]+height\b", " ", value)
    if re.search(r"\bcounter[\s-]+height\b", value):
        _add_range(q.ranges, "seat_height", 23, 28)
        q.product_type = q.product_type or "barstool"
        value = re.sub(r"\bcounter[\s-]+height\b", " ", value)

    for match in _RE_LIMIT.finditer(value):
        word, num, dim_word = match.group(1), float(match.group(2)), match.group(3)
        dim = _DIM_WORDS.get(dim_word or "", "width" if not dim_word else None)
        if not dim:
            continue
        if word in ("under", "below", "less than", "max", "maximum", "at most", "up to"):
            _add_range(q.ranges, dim, 0, num)
        else:
            _add_range(q.ranges, dim, num, 1e9)
    value = _RE_LIMIT.sub(" ", value)
    for regex, num_group, dim_group in ((_RE_EXACT, 1, 2), (_RE_EXACT_AFTER, 2, 1)):
        for match in regex.finditer(value):
            num, dim = float(match.group(num_group)), _DIM_WORDS[match.group(dim_group)]
            _add_range(q.ranges, dim, num - 1, num + 1)
        value = regex.sub(" ", value)

    # Model numbers like 6246, 6246WB.P, 9811-30
    model = re.search(r"\b(\d{3,5}[a-z]{0,4}(?:[.\-][a-z0-9]{1,4})?)\b", value)
    if model:
        q.model = compact(model.group(1))

    for tok in tokens(value):
        if tok in _STOP or (len(tok) < 2 and not tok.isdigit()):
            continue
        product_type = _TYPE_WORDS.get(tok)
        if product_type:
            # The most specific type wins ("arm chair" -> chair, keeps "armchair")
            if q.product_type is None or q.product_type == "table" and product_type in ("tabletop", "tablebase"):
                q.product_type = product_type
            if tok not in _KEEP_AS_TERM:
                continue
        if q.model and q.model.startswith(compact(tok)):
            continue
        if tok not in q.terms:
            q.terms.append(tok)
    q.terms = q.terms[:8]
    return q


# ---------------------------------------------------------------------------
# Index
# ---------------------------------------------------------------------------

@dataclass
class Doc:
    id: int
    models: tuple[str, ...]
    fields: dict[str, frozenset]  # field -> tokens
    type_tokens: frozenset
    dims: dict[str, tuple[float, float]]
    outdoor: bool
    # Readable facts for "why this matched" notes: (tokens, label)
    facts: list[tuple[frozenset, str]]
    display_order: int = 0


@dataclass
class Index:
    docs: dict[int, Doc] = field(default_factory=dict)
    vocabulary: frozenset = frozenset()
    built_at: float = 0.0
    version: object = None


_index = Index()


def invalidate() -> None:
    _index.version = None


def _toks(*parts) -> frozenset:
    out: set[str] = set()
    for part in parts:
        out.update(tokens(_flatten(part)))
    return frozenset(out)


async def _build(db: AsyncSession, version) -> Index:
    chairs = (await db.execute(
        select(Chair)
        .options(
            selectinload(Chair.category).selectinload(Category.parent),
            selectinload(Chair.subcategory),
            selectinload(Chair.family),
        )
        .where(Chair.is_active)
    )).scalars().all()
    ids = [c.id for c in chairs]

    finishes = {f.id: f for f in (await db.execute(select(Finish).where(Finish.is_active))).scalars()}
    upholsteries = {u.id: u for u in (await db.execute(select(Upholstery).where(Upholstery.is_active))).scalars()}
    colors = {c.id: c for c in (await db.execute(select(Color).where(Color.is_active))).scalars()}

    tags: dict[int, list[str]] = {}
    if ids:
        rows = await db.execute(
            select(ProductTagAssociation.product_id, ProductTag.tag_name)
            .join(ProductTag, ProductTag.id == ProductTagAssociation.tag_id)
            .where(ProductTagAssociation.product_id.in_(ids), ProductTag.is_active)
        )
        for pid, name in rows:
            tags.setdefault(pid, []).append(name)

    variations: dict[int, list[ProductVariation]] = {}
    if ids:
        rows = (await db.execute(
            select(ProductVariation).where(ProductVariation.product_id.in_(ids), ProductVariation.is_available)
        )).scalars().all()
        for v in rows:
            variations.setdefault(v.product_id, []).append(v)

    docs: dict[int, Doc] = {}
    vocab: set[str] = set()
    for c in chairs:
        category = c.category
        parent = category.parent if category is not None else None
        sub = c.subcategory
        family = c.family
        vars_ = variations.get(c.id, [])

        fin = [finishes[i] for i in (c.available_finishes or []) if i in finishes]
        uph = [upholsteries[i] for i in (c.available_upholsteries or []) if i in upholsteries] if c.upholstery_enabled else []
        col = [colors[i] for i in (c.available_colors or []) if i in colors] if c.colors_enabled else []
        for v in vars_:
            if v.finish_id in finishes and finishes[v.finish_id] not in fin:
                fin.append(finishes[v.finish_id])
            if v.upholstery_id in upholsteries and upholsteries[v.upholstery_id] not in uph:
                uph.append(upholsteries[v.upholstery_id])
            if v.color_id in colors and colors[v.color_id] not in col:
                col.append(colors[v.color_id])

        name_f = _toks(c.name, c.model_number, f"{c.model_number or ''}{c.model_suffix or ''}", c.keywords,
                       tags.get(c.id), [v.name for v in vars_], [v.sku for v in vars_])
        type_f = _toks(getattr(category, "name", None), getattr(parent, "name", None),
                       getattr(sub, "name", None), getattr(family, "name", None), c.recommended_use)
        flags = []
        if c.is_outdoor_suitable:
            flags.append("outdoor")
        if c.ada_compliant:
            flags.append("ada accessible")
        if uph:
            flags.append("upholstered")
        if any(u.is_com for u in uph):
            flags.append("com")
        frame_f = _toks(c.frame_material, c.construction_details)
        material_f = _toks(
            c.features, c.flame_certifications,
            c.green_certifications, flags,
            [(f.name, f.finish_type, f.grade, f.description) for f in fin],
            [(u.name, u.material_type, u.manufacturer, u.grade, u.pattern, u.color, u.texture_description)
             for u in uph],
            [(k.name, k.category) for k in col],
        )
        text_f = _toks(c.short_description, c.full_description, c.suffix_description,
                       c.care_instructions, c.warranty_info, c.meta_description, c.additional_dimensions)

        dims: dict[str, tuple[float, float]] = {}
        for dim in DIMENSIONS:
            values = [getattr(c, dim)] + [getattr(v, dim) for v in vars_]
            values = [float(x) for x in values if isinstance(x, (int, float)) and x > 0]
            if values:
                dims[dim] = (min(values), max(values))

        facts: list[tuple[frozenset, str]] = []
        if c.frame_material:
            facts.append((_toks(c.frame_material), f"{c.frame_material} frame"))
        kinds = sorted({u.material_type for u in uph if u.material_type})
        for kind in kinds:
            facts.append((_toks(kind, "upholstered"), f"{kind} upholstery"))
        for f in fin[:40]:
            facts.append((_toks(f.name, f.finish_type), f"{f.name} finish"))
        if c.is_outdoor_suitable:
            facts.append((frozenset({"outdoor"}), "Outdoor rated"))
        if c.ada_compliant:
            facts.append((frozenset({"ada", "accessible"}), "ADA compliant"))
        for cert in (c.flame_certifications or []) if isinstance(c.flame_certifications, list) else []:
            facts.append((_toks(cert), str(cert)))

        fields = {"name": name_f, "type": type_f, "frame": frame_f, "material": material_f, "text": text_f}
        for toks_ in fields.values():
            vocab.update(toks_)
        docs[c.id] = Doc(
            id=c.id,
            models=tuple(m for m in dict.fromkeys([
                compact(c.model_number), compact(f"{c.model_number or ''}{c.model_suffix or ''}"),
                *[compact(v.sku) for v in vars_],
            ]) if m),
            fields=fields,
            type_tokens=name_f | type_f,
            dims=dims,
            outdoor=bool(c.is_outdoor_suitable),
            facts=facts,
            display_order=c.display_order or 0,
        )
    return Index(docs=docs, vocabulary=frozenset(vocab), built_at=time.monotonic(), version=version)


async def get_index(db: AsyncSession) -> Index:
    global _index
    version = await get_catalog_version()
    max_age = 0.0 if settings.TESTING else INDEX_MAX_AGE
    if _index.version is None or _index.version != version or time.monotonic() - _index.built_at >= max_age:
        started = time.perf_counter()
        _index = await _build(db, version)
        logger.info(
            f"[SUPPORT_CHAT] Built catalog index: {len(_index.docs)} products, "
            f"{len(_index.vocabulary)} terms in {(time.perf_counter() - started) * 1000:.0f}ms"
        )
    return _index


# ---------------------------------------------------------------------------
# Search
# ---------------------------------------------------------------------------

@dataclass
class Hit:
    id: int
    matched: int  # query words matched
    score: float
    notes: list[str]


@dataclass
class SearchResult:
    hits: list[Hit]
    query: Query
    relaxed: bool = False  # nothing matched everything; these are the closest


def _fuzzy_terms(term: str, vocabulary: frozenset) -> dict[str, float]:
    """Vocabulary words close to a misspelled term ("upholstred")."""
    if len(term) < 4 or term.isdigit():
        return {}
    out = {}
    for word in vocabulary:
        if abs(len(word) - len(term)) > 2 or word[0] != term[0]:
            continue
        ratio = SequenceMatcher(None, term, word).ratio()
        if ratio >= 0.84:
            out[word] = ratio
    return out


def _term_score(term: str, doc: Doc, fuzzy: dict[str, float]) -> float:
    best = 0.0
    for name, toks_ in doc.fields.items():
        weight = WEIGHTS[name]
        if term in toks_:
            best = max(best, weight)
        elif len(term) >= 3 and any(t.startswith(term) for t in toks_):
            best = max(best, weight * 0.75)
        elif fuzzy and fuzzy.keys() & toks_:
            best = max(best, weight * 0.6 * max(fuzzy[w] for w in fuzzy.keys() & toks_))
    return best


def _is_type(doc: Doc, product_type: str) -> bool:
    marks, excludes = PRODUCT_TYPES[product_type]
    return bool(doc.type_tokens & marks) and not (doc.type_tokens & excludes)


def _in_ranges(doc: Doc, ranges: dict) -> bool:
    for dim, (low, high) in ranges.items():
        have = doc.dims.get(dim)
        if have is None or have[1] < low or have[0] > high:
            return False
    return True


def _notes(doc: Doc, terms: list[str]) -> list[str]:
    wanted = set(terms)
    notes = []
    for toks_, label in doc.facts:
        if toks_ & wanted and label not in notes:
            notes.append(label)
        if len(notes) == 3:
            break
    return notes


def search(index: Index, query: Query, limit: int = 6) -> SearchResult:
    if query.is_empty:
        return SearchResult([], query)

    # Exact model number or SKU first
    if query.model:
        exact = [d for d in index.docs.values() if query.model in d.models]
        prefix = [d for d in index.docs.values()
                  if d not in exact and any(m.startswith(query.model) for m in d.models)]
        if exact or prefix:
            hits = [Hit(d.id, len(query.terms), 100.0, []) for d in (exact + prefix)[:limit]]
            return SearchResult(hits, query)

    pool = list(index.docs.values())
    if query.product_type:
        pool = [d for d in pool if _is_type(d, query.product_type)]
    sized = [d for d in pool if _in_ranges(d, query.ranges)] if query.ranges else pool

    fuzzy = {t: _fuzzy_terms(t, index.vocabulary) for t in query.terms if t not in index.vocabulary}

    def rank(docs: list[Doc]) -> list[Hit]:
        hits = []
        for doc in docs:
            scores = [_term_score(t, doc, fuzzy.get(t, {})) for t in query.terms]
            matched = sum(1 for s in scores if s > 0)
            if query.terms and not matched:
                continue
            hits.append(Hit(doc.id, matched, sum(scores), _notes(doc, query.terms)))
        hits.sort(key=lambda h: (-h.matched, -h.score, index.docs[h.id].display_order, h.id))
        return hits

    hits = rank(sized)
    full = [h for h in hits if h.matched == len(query.terms)]
    if full:
        return SearchResult(full[:limit], query)
    if hits:
        return SearchResult(hits[:limit], query, relaxed=True)
    if query.ranges and pool is not sized:
        # Nothing at that size: closest matches of the right type
        hits = rank(pool)
        if hits:
            return SearchResult(hits[:limit], query, relaxed=True)
    return SearchResult([], query)
