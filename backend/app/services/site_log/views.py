"""Reading an event: access resolution, the view model, and the read API.

No writes. The write clusters use :func:`_view` to shape their result and
:func:`_readable_event` / :func:`_target_job` to resolve access.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from dataclasses import dataclass

from sqlalchemy import ColumnElement, Select, and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.models.job import Job, JobStatus
from app.models.site_log import (
    SiteLogAuditAction,
    SiteLogEvent,
    SiteLogEventAttachment,
    SiteLogEventAuditLog,
    SiteLogEventRevision,
)
from app.models.user import User, UserRole
from app.services.site_log_access import TENANT_ID, can_read_event, can_read_job

from .core import _FRESH
from .errors import SiteLogJobCompleted, SiteLogJobNotFound, SiteLogNotFound


async def _readable_event(
    db: AsyncSession, user: User, event_id: uuid.UUID
) -> tuple[SiteLogEvent, Job | None]:
    q = (
        select(SiteLogEvent)
        .where(
            SiteLogEvent.site_log_event_id == event_id,
            SiteLogEvent.tenant_id == TENANT_ID,
        )
        .execution_options(**_FRESH)
    )
    event = (await db.execute(q)).scalar_one_or_none()
    job = None
    if event is not None and event.job_id is not None:
        job = await db.get(Job, event.job_id)
    if event is None or not can_read_event(user, event, job):
        raise SiteLogNotFound()
    return event, job


async def _current_revision(
    db: AsyncSession, event: SiteLogEvent
) -> SiteLogEventRevision:
    q = (
        select(SiteLogEventRevision)
        .where(
            SiteLogEventRevision.site_log_event_id == event.site_log_event_id,
            SiteLogEventRevision.tenant_id == event.tenant_id,
        )
        .order_by(SiteLogEventRevision.revision_no.desc())
        .limit(1)
    )
    return (await db.execute(q)).scalar_one()


async def _attachments(
    db: AsyncSession, event: SiteLogEvent
) -> list[SiteLogEventAttachment]:
    q = (
        select(SiteLogEventAttachment)
        .where(
            SiteLogEventAttachment.site_log_event_id == event.site_log_event_id,
            SiteLogEventAttachment.tenant_id == event.tenant_id,
        )
        .order_by(SiteLogEventAttachment.attachment_id)
        .execution_options(**_FRESH)
    )
    return list((await db.execute(q)).scalars().all())


@dataclass
class EventView:
    event: SiteLogEvent
    revision: SiteLogEventRevision
    attachments: list[SiteLogEventAttachment]


@dataclass
class AuthoredEventView(EventView):
    """The view of the reads that name the writer: one entry by id, the two
    that show entries on their Job (DEC-SITELOG-JOB-001), and the list of
    entries without one."""

    author: User


@dataclass
class RevisionView:
    """One version of an entry and who made it."""

    revision: SiteLogEventRevision
    actor: User


async def _view(db: AsyncSession, event: SiteLogEvent) -> EventView:
    return EventView(
        event=event,
        revision=await _current_revision(db, event),
        attachments=await _attachments(db, event),
    )


async def _fingerprint_of(db: AsyncSession, event: SiteLogEvent) -> str | None:
    q = (
        select(SiteLogEventAuditLog)
        .where(
            SiteLogEventAuditLog.site_log_event_id == event.site_log_event_id,
            SiteLogEventAuditLog.action == SiteLogAuditAction.created.value,
        )
        .limit(1)
    )
    row = (await db.execute(q)).scalar_one_or_none()
    return None if row is None else row.changed_fields.get("declaration_fingerprint")


async def _target_job(db: AsyncSession, job_id: uuid.UUID, user: User) -> Job:
    job = await db.get(Job, job_id)
    if job is None or not can_read_job(user, job):
        raise SiteLogJobNotFound()
    if job.status == JobStatus.completed:
        raise SiteLogJobCompleted()
    return job


# ------------------------------------------------------------------ reads


async def get_event(
    db: AsyncSession, user: User, event_id: uuid.UUID
) -> AuthoredEventView:
    event, _ = await _readable_event(db, user, event_id)
    view = await _view(db, event)
    author = (
        await db.execute(select(User).where(User.user_id == event.author_user_id))
    ).scalar_one()
    return AuthoredEventView(
        event=view.event,
        revision=view.revision,
        attachments=view.attachments,
        author=author,
    )


async def list_revisions(
    db: AsyncSession, user: User, event_id: uuid.UUID
) -> list[RevisionView]:
    """Every version of one entry, the captured one first, for whoever may
    read the entry - withdrawn or not."""
    event, _ = await _readable_event(db, user, event_id)
    q = (
        select(SiteLogEventRevision, User)
        .join(User, User.user_id == SiteLogEventRevision.actor_user_id)
        .where(
            SiteLogEventRevision.site_log_event_id == event.site_log_event_id,
            SiteLogEventRevision.tenant_id == event.tenant_id,
        )
        .order_by(SiteLogEventRevision.revision_no)
    )
    return [
        RevisionView(revision=revision, actor=actor)
        for revision, actor in (await db.execute(q)).all()
    ]


def _is_current_revision() -> ColumnElement[bool]:
    """Joins an entry to its current revision: the one with the highest
    number."""
    numbered = aliased(SiteLogEventRevision)
    current_no = (
        select(func.max(numbered.revision_no))
        .where(
            numbered.site_log_event_id == SiteLogEvent.site_log_event_id,
            numbered.tenant_id == SiteLogEvent.tenant_id,
        )
        .correlate(SiteLogEvent)
        .scalar_subquery()
    )
    return and_(
        SiteLogEventRevision.site_log_event_id == SiteLogEvent.site_log_event_id,
        SiteLogEventRevision.tenant_id == SiteLogEvent.tenant_id,
        SiteLogEventRevision.revision_no == current_no,
    )


def _without_withdrawn(q: Select[tuple[SiteLogEvent]]) -> Select[tuple[SiteLogEvent]]:
    """Leaves withdrawn entries out in the query, not after it, so a page is
    never shorter than asked for because of them."""
    return q.join(SiteLogEventRevision, _is_current_revision()).where(
        SiteLogEventRevision.withdrawn.is_(False)
    )


JOB_PAGE_DEFAULT = 20
JOB_PAGE_MAX = 50


def _entries_to_list(
    user: User,
) -> Select[tuple[SiteLogEvent, SiteLogEventRevision, User]]:
    """The entries the caller may see LISTED, on a Job or without one, each
    with its current revision and its author.

    Who (DEC-SITELOG-JOB-001, and "Entries without a Job" in PRODUCT.md): an
    admin lists every author's entries, anybody else only their own. Opening
    one entry by id keeps its own, wider rule (:func:`can_read_event`); every
    entry listed here passes it.

    Withdrawn entries are left out in the query, not after it, so a page is
    never shorter than asked for because of them.
    """
    q = (
        select(SiteLogEvent, SiteLogEventRevision, User)
        .select_from(SiteLogEvent)
        .join(SiteLogEventRevision, _is_current_revision())
        .join(User, User.user_id == SiteLogEvent.author_user_id)
        .where(
            SiteLogEvent.tenant_id == TENANT_ID,
            SiteLogEventRevision.withdrawn.is_(False),
        )
        .execution_options(**_FRESH)
    )
    if user.role != UserRole.admin:
        q = q.where(SiteLogEvent.author_user_id == user.user_id)
    return q


def _newest_first(
    q: Select[tuple[SiteLogEvent, SiteLogEventRevision, User]], limit: int, offset: int
) -> Select[tuple[SiteLogEvent, SiteLogEventRevision, User]]:
    """One capped page of an :func:`_entries_to_list` query. The id separates
    entries recorded at the same moment, so the pages of an unchanged list
    neither repeat nor skip one; it is the order :func:`list_mine` uses."""
    return (
        q.order_by(
            SiteLogEvent.created_at.desc(), SiteLogEvent.site_log_event_id.desc()
        )
        .limit(max(1, min(limit, JOB_PAGE_MAX)))
        .offset(max(0, offset))
    )


async def _authored_views(
    db: AsyncSession, q: Select[tuple[SiteLogEvent, SiteLogEventRevision, User]]
) -> list[AuthoredEventView]:
    """Run an :func:`_entries_to_list` query and add the attachments: two
    queries, however many entries there are."""
    rows = (await db.execute(q)).all()
    if not rows:
        return []
    attachments: dict[uuid.UUID, list[SiteLogEventAttachment]] = defaultdict(list)
    found = await db.execute(
        select(SiteLogEventAttachment)
        .where(
            SiteLogEventAttachment.site_log_event_id.in_(
                [event.site_log_event_id for event, _, _ in rows]
            ),
            SiteLogEventAttachment.tenant_id == TENANT_ID,
        )
        .order_by(SiteLogEventAttachment.attachment_id)
        .execution_options(**_FRESH)
    )
    for att in found.scalars():
        attachments[att.site_log_event_id].append(att)
    return [
        AuthoredEventView(
            event=event,
            revision=revision,
            attachments=attachments[event.site_log_event_id],
            author=author,
        )
        for event, revision, author in rows
    ]


async def list_job_events(
    db: AsyncSession,
    user: User,
    job_id: uuid.UUID,
    *,
    limit: int = JOB_PAGE_DEFAULT,
    offset: int = 0,
) -> list[AuthoredEventView]:
    """The entries on one Job, newest first, one capped page at a time. A
    completed Job lists its entries like any other."""
    job = await db.get(Job, job_id)
    if job is None or not can_read_job(user, job):
        raise SiteLogJobNotFound()
    q = _entries_to_list(user).where(SiteLogEvent.job_id == job_id)
    return await _authored_views(db, _newest_first(q, limit, offset))


async def list_unassigned(
    db: AsyncSession,
    user: User,
    *,
    limit: int = JOB_PAGE_DEFAULT,
    offset: int = 0,
) -> list[AuthoredEventView]:
    """The entries that still need a Job, newest first, one capped page at a
    time: every author's for an admin, who chooses the Job of what others left
    without one; the caller's own for anybody else. A withdrawn entry needs
    none.
    """
    q = _entries_to_list(user).where(SiteLogEvent.job_id.is_(None))
    return await _authored_views(db, _newest_first(q, limit, offset))


async def latest_per_job(db: AsyncSession, user: User) -> list[AuthoredEventView]:
    """The newest entry of each active Job, for the Jobs list: at most one per
    Job, and the same one :func:`list_job_events` puts first. A Job without an
    entry the caller may see listed is simply absent.

    It says what was last recorded, never what state the Job is in.
    """
    return await _authored_views(
        db,
        _entries_to_list(user)
        .join(Job, Job.job_id == SiteLogEvent.job_id)
        .where(Job.status == JobStatus.active)
        .distinct(SiteLogEvent.job_id)
        .order_by(
            SiteLogEvent.job_id,
            SiteLogEvent.created_at.desc(),
            SiteLogEvent.site_log_event_id.desc(),
        ),
    )


MINE_PAGE_DEFAULT = 20
MINE_PAGE_MAX = 50


async def list_mine(
    db: AsyncSession,
    user: User,
    *,
    limit: int = MINE_PAGE_DEFAULT,
    offset: int = 0,
    capture_client_id: uuid.UUID | None = None,
    include_withdrawn: bool = False,
) -> list[EventView]:
    """The caller's own captures, assigned and unassigned alike. Withdrawn
    ones only when asked for.

    Scoped to ``author_user_id`` for everyone, admins included: this answers
    "what did I record", not "what exists". It widens nobody's visibility -
    an author can already read every one of these by id.

    Bounded on purpose, like the paged lists above: it would otherwise grow without
    limit and carry every historical attachment with it. The order is
    ``created_at DESC, site_log_event_id DESC`` - the second key makes paging
    stable when two captures share a timestamp, which two offline captures
    submitted together plausibly do.

    ``capture_client_id`` narrows to one record. That is how a client whose
    declare response was lost finds the record it already created, rather
    than declaring again and risking a second one - so a withdrawn record is
    never left out of that answer.
    """
    limit = max(1, min(limit, MINE_PAGE_MAX))
    q = (
        select(SiteLogEvent)
        .where(
            SiteLogEvent.author_user_id == user.user_id,
            SiteLogEvent.tenant_id == TENANT_ID,
        )
        .order_by(
            SiteLogEvent.created_at.desc(), SiteLogEvent.site_log_event_id.desc()
        )
        .limit(limit)
        .offset(max(0, offset))
    )
    if capture_client_id is not None:
        q = q.where(SiteLogEvent.capture_client_id == capture_client_id)
    elif not include_withdrawn:
        q = _without_withdrawn(q)
    events = list((await db.execute(q)).scalars().all())
    return [await _view(db, e) for e in events]
