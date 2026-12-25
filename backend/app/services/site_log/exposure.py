"""The one door through which an entry's text leaves for a model
(DEC-AI-SUGGEST-001).

Two things are decided here and nowhere else:

* **What may be sent**: :class:`NoteForModel` is all of it. The entry must be
  readable by the person who asks, not withdrawn, have text, and not be set
  aside for the official extraction test.
* **That it is on record first.** An entry a model has read can never serve
  as an unseen note again. The one-way step to ``development_only`` is
  written under the entry's lock, and the caller commits it before the text
  leaves.

This module is the second writer of ``capture_eligibility_transitions``
(``capture`` writes the first transition of every entry).
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.job import Job
from app.models.site_log import (
    CaptureEligibilityState,
    CaptureEligibilityTransition,
    SiteLogAuditAction,
    SiteLogEvent,
)
from app.models.user import User

from .core import _audit, _is_nonempty_text, _lock_event, _lock_scope, _next_transition_no, logger
from .errors import (
    SiteLogNoText,
    SiteLogNotFound,
    SiteLogSetAside,
    SiteLogTextTooLong,
    SiteLogWithdrawn,
)
from .views import _current_revision, _readable_event

EXPOSURE_REASON = "read_by_model"

_MAY_BE_READ = (
    None,  # entries from before every capture recorded a first state
    CaptureEligibilityState.eligibility_pending_unexposed,
    CaptureEligibilityState.development_only,
)


@dataclass(frozen=True)
class NoteForModel:
    """Everything that may be sent about one entry, and which version it is."""

    site_log_event_id: uuid.UUID
    revision_no: int
    text: str
    # When it happened, or when it was recorded if nobody said.
    noted_at: datetime
    job_name: str | None


async def _eligibility(
    db: AsyncSession, event: SiteLogEvent
) -> CaptureEligibilityState | None:
    q = (
        select(CaptureEligibilityTransition.to_state)
        .where(
            CaptureEligibilityTransition.site_log_event_id == event.site_log_event_id,
            CaptureEligibilityTransition.tenant_id == event.tenant_id,
        )
        .order_by(CaptureEligibilityTransition.transition_no.desc())
        .limit(1)
    )
    return (await db.execute(q)).scalar_one_or_none()


async def _note(db: AsyncSession, event: SiteLogEvent, job: Job | None) -> NoteForModel:
    revision = await _current_revision(db, event)
    if revision.withdrawn:
        raise SiteLogWithdrawn()
    if not _is_nonempty_text(revision.body_text):
        raise SiteLogNoText()
    if await _eligibility(db, event) not in _MAY_BE_READ:
        raise SiteLogSetAside()
    return NoteForModel(
        site_log_event_id=event.site_log_event_id,
        revision_no=revision.revision_no,
        text=revision.body_text,
        noted_at=revision.occurred_at or event.created_at,
        job_name=job.job_name if job is not None else None,
    )


async def note_for_model(
    db: AsyncSession, user: User, event_id: uuid.UUID
) -> NoteForModel | None:
    """What could be sent about an entry, or None if nothing may be. Writes
    nothing. An entry the caller may not read raises, as in every read."""
    event, job = await _readable_event(db, user, event_id)
    try:
        return await _note(db, event, job)
    except (SiteLogWithdrawn, SiteLogNoText, SiteLogSetAside):
        return None


async def release_to_model(
    db: AsyncSession, user: User, event_id: uuid.UUID, *, max_chars: int
) -> NoteForModel:
    """Lock the entry, refuse what may not be sent, and put on record that a
    model gets to read it.

    The caller commits before sending anything. Until then the entry stays
    locked, so two requests about one entry pass here one after the other.
    """
    async with _lock_scope(db):
        if await _lock_event(db, event_id) is None:
            raise SiteLogNotFound()
        event, job = await _readable_event(db, user, event_id)
        note = await _note(db, event, job)
        if len(note.text) > max_chars:
            raise SiteLogTextTooLong()

        before = await _eligibility(db, event)
        if before is not CaptureEligibilityState.development_only:
            after = CaptureEligibilityState.development_only
            transition_no = await _next_transition_no(db, event)
            db.add(
                CaptureEligibilityTransition(
                    tenant_id=event.tenant_id,
                    site_log_event_id=event.site_log_event_id,
                    transition_no=transition_no,
                    from_state=before,
                    to_state=after,
                    reason=EXPOSURE_REASON,
                    actor_user_id=user.user_id,
                )
            )
            db.add(
                _audit(
                    event.site_log_event_id,
                    event.tenant_id,
                    user.user_id,
                    SiteLogAuditAction.eligibility_transition,
                    {
                        "transition_no": transition_no,
                        "from_state": before.value if before is not None else None,
                        "to_state": after.value,
                        "reason": EXPOSURE_REASON,
                    },
                )
            )
            logger.info(
                "site_log read_by_model event_id=%s revision_no=%d transition_no=%d",
                event.site_log_event_id,
                note.revision_no,
                transition_no,
            )
    return note
