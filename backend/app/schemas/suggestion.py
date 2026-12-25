"""Pydantic schemas for the AI suggestions API (DEC-AI-SUGGEST-001).

No response carries an amount or an approval, the item as the model returned
it, or its ``change`` and ``status``: those are kept in the database and not
shown. Tests pin the exact key sets.
"""

from __future__ import annotations

import uuid
from datetime import date

from pydantic import BaseModel

from app.models.ai_suggestion import AiCandidateKind, AiCandidateStatus
from app.services.suggestions import ReadingState


class SuggestionDetailsOut(BaseModel):
    """Read-only extras of a suggestion. Adding it does not save them."""

    requester: str | None = None
    person: str | None = None
    trade: str | None = None
    location: str | None = None
    when: str | None = None
    due: str | None = None
    dependency: str | None = None


class SuggestionOut(BaseModel):
    candidate_id: uuid.UUID
    kind: AiCandidateKind
    # What becomes the title of the Task or flag, unless it is changed first.
    wording: str
    details: SuggestionDetailsOut
    # Set when a shown date is not in the note itself: the day "tomorrow" was
    # counted from.
    dates_counted_from: date | None
    status: AiCandidateStatus
    # The wording it was added with; null until then.
    final_wording: str | None
    # The Task or flag made from it; null until then.
    record_id: uuid.UUID | None


class SuggestionsOut(BaseModel):
    # False: nothing to show for this entry, and ``state`` is null.
    available: bool
    state: ReadingState | None
    # Longer entries are not read (``too_long``).
    max_chars: int
    suggestions: list[SuggestionOut]
