"""What a person decides about a suggestion.

``dismiss`` is the whole of "No". ``accept`` is only half of "Add": the
create service of a Task or a flag calls it inside its own transaction, so a
suggestion is never accepted without its record, or the other way round.
Nothing here can create a record, and nothing in this package may import the
services that do (``tests/test_suggestions_boundary.py``).

Both lock the suggestion's row first, so "No" and "Add" at the same moment,
or two "Add", are decided one after the other.
"""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ai_suggestion import (
    AiCandidate,
    AiCandidateKind,
    AiCandidateStatus,
    AiReading,
)
from app.models.user import User
from app.services import site_log
from app.services.site_log_access import TENANT_ID

from .availability import is_available
from .errors import SuggestionNotFound, SuggestionsNotAvailable, SuggestionUnusable
from .readings import SuggestionsView, get_suggestions

logger = logging.getLogger("app.services.suggestions")


async def _lock(
    db: AsyncSession, user: User, candidate_id: uuid.UUID
) -> tuple[AiCandidate, AiReading] | None:
    """The caller's own suggestion, locked, and the reading it came from.
    None for an unknown one and for somebody else's."""
    q = (
        select(AiCandidate, AiReading)
        .join(AiReading, AiReading.reading_id == AiCandidate.reading_id)
        .where(
            AiCandidate.candidate_id == candidate_id,
            AiCandidate.tenant_id == TENANT_ID,
            AiReading.asked_by_user_id == user.user_id,
        )
        .with_for_update(of=AiCandidate)
        .execution_options(populate_existing=True)
    )
    row = (await db.execute(q)).one_or_none()
    return None if row is None else (row[0], row[1])


async def accept(
    db: AsyncSession,
    *,
    candidate_id: uuid.UUID,
    user: User,
    event_id: uuid.UUID,
    revision_no: int,
    kind: AiCandidateKind,
    final_wording: str,
) -> str:
    """Mark a suggestion as added by ``user`` and return the wording they
    were shown, for the record's audit row.

    Flushes, because the record's foreign key needs the accepted row to be
    there first; the caller commits both. A dismissed suggestion can still be
    accepted, an accepted one cannot be accepted again.
    """
    found = await _lock(db, user, candidate_id) if is_available() else None
    if found is None:
        raise SuggestionUnusable()
    candidate, reading = found
    if (
        candidate.kind is not kind
        or candidate.status is AiCandidateStatus.accepted
        or reading.site_log_event_id != event_id
        or reading.revision_no != revision_no
    ):
        raise SuggestionUnusable()

    candidate.status = AiCandidateStatus.accepted
    candidate.accepted_by_user_id = user.user_id
    candidate.final_wording = final_wording
    candidate.decided_at = datetime.now(UTC)
    await db.flush()
    logger.info(
        "ai suggestion accepted candidate_id=%s kind=%s edited=%s",
        candidate_id,
        kind.value,
        final_wording != candidate.wording,
    )
    return candidate.wording


async def dismiss(
    db: AsyncSession, *, user: User, candidate_id: uuid.UUID
) -> SuggestionsView:
    """"No". Saying it twice changes nothing, and neither does saying it to a
    suggestion that was already added."""
    if not is_available():
        raise SuggestionsNotAvailable()
    found = await _lock(db, user, candidate_id)
    # A plain fact is only shown: there is nothing to decide about it.
    if found is None or found[0].kind is AiCandidateKind.site_log_fact:
        raise SuggestionNotFound()
    candidate, reading = found
    note = await site_log.note_for_model(db, user, reading.site_log_event_id)
    if note is None or note.revision_no != reading.revision_no:
        raise SuggestionNotFound()

    if candidate.status is AiCandidateStatus.open:
        candidate.status = AiCandidateStatus.dismissed
        candidate.decided_at = datetime.now(UTC)
        logger.info(
            "ai suggestion dismissed candidate_id=%s kind=%s",
            candidate_id,
            candidate.kind.value,
        )
    await db.commit()
    return await get_suggestions(db, user, reading.site_log_event_id)
