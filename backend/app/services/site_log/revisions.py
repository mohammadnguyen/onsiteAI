"""Correcting the text of a saved entry, or withdrawing the entry.

The one writer of versions 2 and up; :mod:`capture` writes version 1. A
change is added as a new, complete version with who, when and why. No version
is ever updated or deleted, so the first one and its evidence stay as they
were captured. Place and time are carried over as they are.

The caller names the version they changed. When that is no longer the newest
one, nothing is written: a change never replaces words its author has not
seen. It also makes a request that is sent twice one version.

A withdrawal is final, and it does not change who may open the entry.
"""

from __future__ import annotations

import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.job import Job
from app.models.site_log import SiteLogAuditAction, SiteLogEventRevision
from app.models.user import User, UserRole
from app.services.site_log_access import can_read_event

from .core import _audit, _is_nonempty_text, _lock_event, _lock_scope, logger
from .errors import (
    SiteLogChanged,
    SiteLogNotAuthor,
    SiteLogNotFound,
    SiteLogReasonRequired,
    SiteLogValidationError,
    SiteLogWithdrawn,
)
from .views import EventView, _current_revision, _view

# The app's reason fields stop at the same number.
REVISION_REASON_MAX_CHARS = 500


def _size(text: str) -> int:
    """The text's size in bytes. Refuses what the database cannot hold: half a
    surrogate pair, or a NUL."""
    try:
        encoded = text.encode("utf-8")
    except UnicodeEncodeError:
        encoded = b"\0"
    if b"\0" in encoded:
        raise SiteLogValidationError("The text has characters that cannot be stored")
    return len(encoded)


def _checked_reason(reason: str) -> str:
    cleaned = reason.strip()
    if not cleaned:
        raise SiteLogReasonRequired()
    if len(cleaned) > REVISION_REASON_MAX_CHARS:
        raise SiteLogValidationError(
            f"The reason can have at most {REVISION_REASON_MAX_CHARS} characters"
        )
    _size(cleaned)
    return cleaned


async def add_revision(
    db: AsyncSession,
    *,
    user: User,
    event_id: uuid.UUID,
    expected_revision_no: int,
    reason: str,
    body_text: str | None = None,
    withdrawn: bool = False,
    max_bytes: int,
) -> EventView:
    """Add the next version: a new text, or the withdrawal.

    Order of refusals: a request that makes no sense by itself (422) → the
    entry is not there for this person (404) → neither author nor admin (403)
    → already withdrawn (409) → changed since (409) → the same text (422).

    A completed Job and unfinished uploads are no reason to refuse. The text
    may be as long as one that is captured, and is stored byte for byte.
    """
    if (body_text is not None) == withdrawn:
        raise SiteLogValidationError("Send either a corrected text or a withdrawal")
    reason = _checked_reason(reason)
    if body_text is not None:
        if not _is_nonempty_text(body_text):
            raise SiteLogValidationError("body_text must contain non-whitespace text")
        if _size(body_text) > max_bytes:
            raise SiteLogValidationError("The text is too long")

    async with _lock_scope(db):
        event = await _lock_event(db, event_id)
        job = None if event is None or event.job_id is None else await db.get(Job, event.job_id)
        if event is None or not can_read_event(user, event, job):
            raise SiteLogNotFound()
        if user.role != UserRole.admin and event.author_user_id != user.user_id:
            raise SiteLogNotAuthor()
        current = await _current_revision(db, event)
        if current.withdrawn:
            raise SiteLogWithdrawn()
        if current.revision_no != expected_revision_no:
            raise SiteLogChanged()
        if not withdrawn and body_text == current.body_text:
            raise SiteLogValidationError("The text is the same as before")

        revision_id, revision_no = uuid.uuid4(), current.revision_no + 1
        db.add(
            SiteLogEventRevision(
                revision_id=revision_id,
                tenant_id=event.tenant_id,
                site_log_event_id=event.site_log_event_id,
                revision_no=revision_no,
                body_text=current.body_text if withdrawn else body_text,
                internal_location=current.internal_location,
                occurred_at=current.occurred_at,
                withdrawn=withdrawn,
                reason=reason,
                actor_user_id=user.user_id,
            )
        )
        db.add(
            _audit(
                event.site_log_event_id, event.tenant_id, user.user_id,
                SiteLogAuditAction.withdrawn if withdrawn else SiteLogAuditAction.revised,
                # Neither the words nor the reason: both are in the version.
                {"revision_id": str(revision_id), "revision_no": revision_no,
                 "changed": ["withdrawn" if withdrawn else "body_text"]},
            )
        )
    await db.commit()
    logger.info(
        "site_log %s event_id=%s revision_no=%d",
        "withdrawn" if withdrawn else "revised",
        event.site_log_event_id,
        revision_no,
    )
    return await _view(db, event)
