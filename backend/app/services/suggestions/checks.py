"""From the model's answer to what a person is shown. Pure: no database.

The answer is taken as it is or not at all; nothing in it is repaired. What
the screen leaves out or cuts stays visible in the stored item.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass

from app.models.ai_suggestion import WORDING_MAX_CHARS, AiCandidateKind

from .amounts import without_amounts

_KINDS = {kind.value for kind in AiCandidateKind}

# The small line under a card, in this order. The answer's ``change`` and
# ``status`` are kept but never shown: the first repeats the wording, the
# second could read like an approval.
DETAILS = ("requester", "person", "trade", "location", "when", "due", "dependency")

_ISO_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")


class NotUsable(Exception):
    """The answer as a whole is no use; ``reason`` is the code to record."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class Item:
    # Its place in the answer, from 1. Dropped items leave a gap.
    position: int
    kind: AiCandidateKind
    wording: str
    as_returned: dict


def _refuse(constant: str) -> None:
    raise ValueError(f"{constant} is not JSON")


def _can_be_stored(item: dict) -> bool:
    """Postgres takes neither a NUL character, half a surrogate pair nor an
    endless number, and a model can write all three in valid JSON."""
    try:
        blob = json.dumps(item, ensure_ascii=False, allow_nan=False)
        blob.encode("utf-8")
    except ValueError:
        return False
    return "\\u0000" not in blob


def _has_the_agreed_shape(item: object) -> bool:
    return (
        isinstance(item, dict)
        and isinstance(item.get("type"), str)
        # The provider does not promise the capitals of an enum value.
        and item["type"].lower() in _KINDS
        and isinstance(item.get("summary"), str)
        and isinstance(item.get("attrs"), dict)
        and all(isinstance(value, str) for value in item["attrs"].values())
        and _can_be_stored(item)
    )


def shown_text(kind: AiCandidateKind, text: str) -> str:
    """One line, short enough for a title, and for a flag without amounts.
    Empty when no letter or digit is left."""
    line = " ".join(text.split())
    if kind is AiCandidateKind.potential_variation:
        line = without_amounts(line)
    line = line[:WORDING_MAX_CHARS].rstrip()
    return line if any(char.isalnum() for char in line) else ""


def _all_of(kind: AiCandidateKind, item: dict) -> tuple:
    """The whole item, spacing aside. Only the very same is a repeat: two
    whose cards look alike ("Order tiles", for two bathrooms) are two."""
    attrs = ((name, " ".join(value.split())) for name, value in item["attrs"].items())
    return (kind, " ".join(item["summary"].split()), *sorted(a for a in attrs if a[1]))


def read_answer(text: str) -> list[Item]:
    """The items worth showing, without empty ones and repeats."""
    try:
        answer = json.loads(text, parse_constant=_refuse)
    except (ValueError, RecursionError):
        raise NotUsable("not_json") from None
    facts = answer.get("facts") if isinstance(answer, dict) else None
    if not isinstance(facts, list) or not all(map(_has_the_agreed_shape, facts)):
        raise NotUsable("wrong_shape")

    items: list[Item] = []
    seen: set[tuple] = set()
    for position, fact in enumerate(facts, start=1):
        kind = AiCandidateKind(fact["type"].lower())
        wording = shown_text(kind, fact["summary"])
        whole = _all_of(kind, fact)
        if wording and whole not in seen:
            seen.add(whole)
            items.append(Item(position, kind, wording, fact))
    return items


def details_of(kind: AiCandidateKind, item: dict) -> dict[str, str]:
    shown = {
        name: shown_text(kind, item["attrs"][name])
        for name in DETAILS
        if name in item["attrs"]
    }
    return {name: value for name, value in shown.items() if value}


def has_worked_out_date(note: str, *shown: str) -> bool:
    """Whether a shown date is not in the note itself, so that the person
    needs to know which day it was counted from."""
    return any(day not in note for text in shown for day in _ISO_DATE.findall(text))
