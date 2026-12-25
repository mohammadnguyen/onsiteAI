"""One reading: claim it, call the model, store what came back.

Three steps, two short transactions with the model call between them:

1. **Claim.** The entry is locked, checked and marked as read by a model
   (``site_log.release_to_model``), one ``reading`` row is written, commit.
   A second tap finds that row and starts nothing.
2. **Call.** Up to 45 seconds, holding no database connection: the commit
   gave it back.
3. **Finish.** Only a row still marked ``reading`` can be finished. An answer
   that comes after the row was given up is thrown away.

A server that stops during the call leaves a ``reading`` row behind. After
two minutes it counts as failed, and the next request says so in the row.
"""

from __future__ import annotations

import enum
import logging
import time
import uuid
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ai_suggestion import (
    AiCandidate,
    AiCandidateKind,
    AiCandidateStatus,
    AiReading,
    AiReadingStatus,
)
from app.models.potential_variation import PotentialVariation
from app.models.task import Task
from app.models.user import User
from app.services import site_log
from app.services.site_log_access import TENANT_ID

from . import checks, prompt
from .availability import in_sydney, is_available
from .errors import SuggestionsNotAvailable
from .reader import Reader, Reply

logger = logging.getLogger("app.services.suggestions")

# Longer entries are not read. The screen says so, with this number.
MAX_CHARS = 4000
# Well past the 45 seconds a call may take.
GIVEN_UP_AFTER = timedelta(minutes=2)


class ReadingState(str, enum.Enum):
    """What the entry's page shows."""

    unread = "unread"
    reading = "reading"
    read = "read"
    failed = "failed"
    too_long = "too_long"


@dataclass
class SuggestionView:
    candidate: AiCandidate
    details: dict[str, str]
    # The day "tomorrow" was counted from, when the card shows such a date.
    dates_counted_from: date | None
    # The Task or flag made from it.
    record_id: uuid.UUID | None


@dataclass
class SuggestionsView:
    """One person's suggestions for the current version of one entry.

    ``state`` is None when the feature has nothing to say about this entry:
    switched off, over, withdrawn, without text, or set aside for the
    official test. The app then draws nothing.
    """

    state: ReadingState | None = None
    suggestions: list[SuggestionView] = field(default_factory=list)


async def get_suggestions(
    db: AsyncSession, user: User, event_id: uuid.UUID
) -> SuggestionsView:
    """Reads only. An entry the caller may not read raises (404)."""
    note = await site_log.note_for_model(db, user, event_id)
    if note is None or not is_available():
        return SuggestionsView()

    reading = await _latest(db, user, note)
    if reading is None:
        too_long = len(note.text) > MAX_CHARS
        return SuggestionsView(ReadingState.too_long if too_long else ReadingState.unread)
    if reading.status is AiReadingStatus.done:
        return SuggestionsView(ReadingState.read, await _suggestions(db, reading, note))
    if reading.status is AiReadingStatus.failed or _is_given_up(reading):
        return SuggestionsView(ReadingState.failed)
    return SuggestionsView(ReadingState.reading)


async def ask(
    db: AsyncSession, *, user: User, event_id: uuid.UUID, read: Reader
) -> SuggestionsView:
    """Have the entry read once and answer with what is known afterwards.

    Already read, or being read, for this person: no new call. A reading that
    fails is an answer too (``failed``), not an error.
    """
    if not is_available():
        raise SuggestionsNotAvailable()
    claimed = await _claim(db, user, event_id)
    if claimed is not None:
        reading_id, message = claimed
        started = time.monotonic()
        reply = await read(message)
        await _finish(db, reading_id, reply, round((time.monotonic() - started) * 1000))
    return await get_suggestions(db, user, event_id)


def _of(user: User, note: site_log.NoteForModel):
    """This person's readings of this version."""
    return select(AiReading).where(
        AiReading.tenant_id == TENANT_ID,
        AiReading.site_log_event_id == note.site_log_event_id,
        AiReading.revision_no == note.revision_no,
        AiReading.asked_by_user_id == user.user_id,
    )


async def _latest(
    db: AsyncSession, user: User, note: site_log.NoteForModel, *, lock: bool = False
) -> AiReading | None:
    """The running or finished one, of which there is at most one; else the
    last that failed."""
    q = (
        _of(user, note)
        .order_by((AiReading.status == AiReadingStatus.failed), AiReading.asked_at.desc())
        .limit(1)
        .execution_options(populate_existing=True)
    )
    if lock:
        q = q.with_for_update()
    return (await db.execute(q)).scalar_one_or_none()


def _is_given_up(reading: AiReading) -> bool:
    return (
        reading.status is AiReadingStatus.reading
        and datetime.now(UTC) - reading.asked_at > GIVEN_UP_AFTER
    )


async def _claim(
    db: AsyncSession, user: User, event_id: uuid.UUID
) -> tuple[uuid.UUID, str] | None:
    """The new reading and the message to send, or None if there is nothing
    to do. Holds the entry's lock until its commit."""
    note = await site_log.release_to_model(db, user, event_id, max_chars=MAX_CHARS)
    # Locked: an answer that is being stored right now is waited for.
    latest = await _latest(db, user, note, lock=True)
    if latest is not None and _is_given_up(latest):
        latest.status = AiReadingStatus.failed
        latest.failure_reason = "given_up"
        latest.finished_at = datetime.now(UTC)
        # Before the insert below: the index allows one live row.
        await db.flush()
    elif latest is not None and latest.status is not AiReadingStatus.failed:
        await db.commit()
        return None

    reading = AiReading(
        reading_id=uuid.uuid4(),
        tenant_id=TENANT_ID,
        site_log_event_id=note.site_log_event_id,
        revision_no=note.revision_no,
        asked_by_user_id=user.user_id,
        status=AiReadingStatus.reading,
        prompt_version=prompt.VERSION,
        prompt_sha256=prompt.SHA256,
        model_asked=prompt.MODEL,
    )
    db.add(reading)
    await db.commit()
    return reading.reading_id, prompt.user_message(
        reference_time=in_sydney(note.noted_at).isoformat(),
        job_name=note.job_name,
        text=note.text,
    )


async def _finish(
    db: AsyncSession, reading_id: uuid.UUID, reply: Reply, duration_ms: int
) -> None:
    items: list[checks.Item] = []
    failure = reply.failure
    if failure is None:
        try:
            items = checks.read_answer(reply.text)
        except checks.NotUsable as exc:
            failure = exc.reason

    q = (
        select(AiReading)
        .where(AiReading.reading_id == reading_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    reading = (await db.execute(q)).scalar_one()
    if reading.status is not AiReadingStatus.reading:
        await db.commit()
        logger.warning("ai reading late, thrown away reading_id=%s", reading_id)
        return

    reading.status = AiReadingStatus.failed if failure else AiReadingStatus.done
    reading.failure_reason = failure[:64] if failure else None
    reading.model_answered = reply.model[:64] if reply.model else None
    reading.input_tokens = reply.input_tokens
    reading.output_tokens = reply.output_tokens
    reading.duration_ms = duration_ms
    reading.finished_at = datetime.now(UTC)
    db.add_all(
        AiCandidate(
            tenant_id=TENANT_ID,
            reading_id=reading_id,
            position=item.position,
            kind=item.kind,
            item=item.as_returned,
            wording=item.wording,
            status=AiCandidateStatus.open,
        )
        for item in items
    )
    await db.commit()
    # Ids, codes and counts only: never the note, the message or the answer.
    logger.info(
        "ai reading reading_id=%s event_id=%s revision_no=%d status=%s failure=%s "
        "prompt=%s sha256=%s model=%s input_tokens=%s output_tokens=%s ms=%d "
        "to_decide=%d facts=%d",
        reading_id,
        reading.site_log_event_id,
        reading.revision_no,
        reading.status.value,
        failure,
        reading.prompt_version,
        reading.prompt_sha256[:12],
        reading.model_answered,
        reading.input_tokens,
        reading.output_tokens,
        duration_ms,
        sum(item.kind is not AiCandidateKind.site_log_fact for item in items),
        sum(item.kind is AiCandidateKind.site_log_fact for item in items),
    )


async def _suggestions(
    db: AsyncSession, reading: AiReading, note: site_log.NoteForModel
) -> list[SuggestionView]:
    q = (
        select(AiCandidate)
        .where(AiCandidate.reading_id == reading.reading_id)
        .order_by(AiCandidate.position)
        .execution_options(populate_existing=True)
    )
    candidates = list((await db.execute(q)).scalars().all())
    records = await _records(
        db, [c.candidate_id for c in candidates if c.status is AiCandidateStatus.accepted]
    )
    noted_on = in_sydney(note.noted_at).date()
    views = []
    for candidate in candidates:
        details = checks.details_of(candidate.kind, candidate.item)
        dated = checks.has_worked_out_date(note.text, candidate.wording, *details.values())
        views.append(
            SuggestionView(
                candidate=candidate,
                details=details,
                dates_counted_from=noted_on if dated else None,
                record_id=records.get(candidate.candidate_id),
            )
        )
    return views


async def _records(
    db: AsyncSession, candidate_ids: list[uuid.UUID]
) -> dict[uuid.UUID, uuid.UUID]:
    """The Task or flag made from each of these suggestions."""
    if not candidate_ids:
        return {}
    found: dict[uuid.UUID, uuid.UUID] = {}
    for candidate_id, record_id in (
        (Task.ai_candidate_id, Task.task_id),
        (PotentialVariation.ai_candidate_id, PotentialVariation.potential_variation_id),
    ):
        q = select(candidate_id, record_id).where(candidate_id.in_(candidate_ids))
        found.update({c: r for c, r in (await db.execute(q)).tuples()})
    return found
