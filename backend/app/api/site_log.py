"""Site Log capture endpoints (WP A A2a).

Routes (absolute paths — included unprefixed like evidence/labour
because the job-scoped listing lives under ``/jobs``):

* ``POST /site-log-events`` — declare (two-phase protocol phase 1).
* ``PUT  /site-log-events/{id}/attachments/{client_id}`` — upload bytes.
* ``POST /site-log-events/{id}/attachments/{client_id}/reset`` — admin.
* ``POST /site-log-events/{id}/finalize``.
* ``POST /site-log-events/{id}/assign-job`` / ``relink-job``.
* ``POST /site-log-events/{id}/revisions`` — correct the text, or withdraw.
* ``GET  /site-log-events/{id}/revisions`` — every version, oldest first.
* ``GET  /site-log-events/unassigned`` — newest first, paged (declared
  before ``/{id}``).
* ``GET  /site-log-events/latest-per-job`` (declared before ``/{id}``).
* ``GET  /site-log-events/{id}``.
* ``GET  /jobs/{job_id}/site-log-events`` — newest first, paged.

Routes map domain exceptions to status codes and hold no business or
transaction logic. Denials: existence-hiding → 404; admin-only role
denial on a readable object → 403 "Admin only" (repo convention from
``app.deps.require_admin`` and the evidence relink precedent); a change
to somebody else's readable entry → 403 as well.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Query,
    Response,
    UploadFile,
    status,
)
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.database import get_db, get_sessionmaker
from app.deps import get_current_user
from app.models.site_log import SiteLogEvent, SiteLogEventAttachment
from app.models.user import User
from app.schemas.site_log import (
    AssignJobIn,
    AttachmentOut,
    CaptureDeclareIn,
    RelinkJobIn,
    ResetAttachmentIn,
    RevisionIn,
    RevisionOut,
    RevisionWithActorOut,
    SiteLogAuthorOut,
    SiteLogEventOut,
    SiteLogEventWithAuthorOut,
    UploadOut,
)
from app.services import evidence as evidence_service
from app.services import site_log as svc
from app.services.evidence_storage import (
    EvidenceStorage,
    EvidenceStorageError,
    get_evidence_storage,
)

router = APIRouter(tags=["site-log"])


def get_session_factory():
    """Fresh-session factory for Txn B retries (overridden in tests)."""
    return get_sessionmaker()


def _attachment_out(
    att: SiteLogEventAttachment, capture_client_id: uuid.UUID
) -> AttachmentOut:
    """One attachment row, with the server saying whether it is the row the
    server itself owns.

    By identity - the same uuid5 the row was minted with - never by media
    type: a .txt the user attached is "text" too and must stay listed. Every
    route that returns an ``AttachmentOut`` goes through here, so the flag
    cannot differ between a fetch and a reset of the same row.
    """
    inline_id = svc.inline_attachment_id(capture_client_id)
    return AttachmentOut.model_validate(att).model_copy(
        update={"is_inline_text": att.attachment_client_id == inline_id}
    )


def _out(view: svc.EventView) -> SiteLogEventOut:
    e = view.event
    return SiteLogEventOut(
        site_log_event_id=e.site_log_event_id,
        capture_client_id=e.capture_client_id,
        author_user_id=e.author_user_id,
        job_id=e.job_id,
        job_state="unassigned" if e.job_id is None else "confirmed",
        capture_status=e.capture_status,
        created_at=e.created_at,
        revision=RevisionOut.model_validate(view.revision),
        attachments=[_attachment_out(a, e.capture_client_id) for a in view.attachments],
    )


def _out_with_author(view: svc.AuthoredEventView) -> SiteLogEventWithAuthorOut:
    return SiteLogEventWithAuthorOut(
        **dict(_out(view)),
        author=SiteLogAuthorOut(
            user_id=view.author.user_id, full_name=view.author.full_name
        ),
    )


def _map(exc: svc.SiteLogError) -> HTTPException:
    m = {
        svc.SiteLogNotFound: (404, "Site log event not found"),
        svc.SiteLogJobNotFound: (404, "Job not found"),
        svc.SiteLogJobCompleted: (422, "Job is completed"),
        svc.SiteLogFingerprintMismatch: (
            409, "capture_client_id reused with a different declaration"),
        svc.SiteLogUploadInProgress: (409, "Upload in progress"),
        svc.SiteLogAttemptSuperseded: (409, "Upload attempt superseded"),
        svc.SiteLogMediaMismatch: (422, "MIME type disagrees with declared media type"),
        svc.SiteLogInlineReserved: (
            422, "inline_text_reserved: the inline-text attachment is written by "
            "the server from the event's own text and cannot be uploaded"),
        svc.SiteLogContentMismatch: (
            422, "inline_text_content_mismatch: the stored object does not match "
            "the event's text"),
        svc.SiteLogTooLarge: (413, "Upload exceeds the evidence size limit"),
        svc.SiteLogResetNotEligible: (409, "Pending attempt is not yet eligible for reset"),
        svc.SiteLogNothingToReset: (409, "Attachment is not pending"),
        svc.SiteLogForbidden: (403, "Admin only"),
        svc.SiteLogNotAuthor: (403, "Only its author or an admin can change an entry"),
        svc.SiteLogWithdrawn: (409, "The entry is withdrawn"),
        svc.SiteLogChanged: (409, "The entry has changed"),
        svc.SiteLogReasonRequired: (422, "A non-empty reason is required"),
        svc.SiteLogSameJob: (409, "Event is already linked to this job"),
        svc.SiteLogAlreadyAssigned: (409, "Job assignment state does not permit this action"),
    }
    for cls, (code, detail) in m.items():
        if isinstance(exc, cls):
            return HTTPException(status_code=code, detail=detail)
    if isinstance(exc, svc.SiteLogValidationError):
        return HTTPException(status_code=422, detail=exc.message)
    if isinstance(exc, svc.SiteLogNotReady):
        return HTTPException(
            status_code=409,
            detail={"message": "Attachments still in flight", "states": exc.states},
        )
    return HTTPException(status_code=500, detail="Site log error")


@router.post("/site-log-events", response_model=SiteLogEventOut)
async def declare_capture(
    payload: CaptureDeclareIn,
    response: Response,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
    storage: EvidenceStorage = Depends(get_evidence_storage),
    session_factory=Depends(get_session_factory),
):
    try:
        result = await svc.declare_capture(
            db, storage, session_factory,
            user=user,
            capture_client_id=payload.capture_client_id,
            job_id=payload.job_id,
            occurred_at=payload.occurred_at,
            internal_location=payload.internal_location,
            body_text=payload.body_text,
            attachments=[a.model_dump() for a in payload.attachments],
            max_bytes=get_settings().evidence_max_upload_bytes,
        )
    except svc.SiteLogError as exc:
        raise _map(exc) from exc
    body = _out(result.view)
    if result.inline_failed:
        # Durable, replayable state: 502 carries the current state.
        raise HTTPException(status_code=502, detail=body.model_dump(mode="json"))
    response.status_code = status.HTTP_201_CREATED if result.created else status.HTTP_200_OK
    return body


@router.put(
    "/site-log-events/{event_id}/attachments/{attachment_client_id}",
    response_model=UploadOut,
)
async def upload_attachment(
    event_id: uuid.UUID,
    attachment_client_id: uuid.UUID,
    file: UploadFile,
    response: Response,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
    storage: EvidenceStorage = Depends(get_evidence_storage),
    session_factory=Depends(get_session_factory),
):
    try:
        result = await svc.upload_attachment(
            db, storage, session_factory,
            user=user, event_id=event_id,
            attachment_client_id=attachment_client_id,
            mime_type=file.content_type or "application/octet-stream",
            chunks=evidence_service.upload_chunks_from(file),
            max_bytes=get_settings().evidence_max_upload_bytes,
        )
    except svc.SiteLogError as exc:
        raise _map(exc) from exc
    except EvidenceStorageError as exc:
        raise HTTPException(status_code=502, detail="Evidence storage backend error") from exc
    response.status_code = status.HTTP_200_OK if result.replay else status.HTTP_201_CREATED
    return UploadOut(
        attachment_client_id=result.attachment.attachment_client_id,
        state=result.attachment.state,
        evidence_id=result.evidence.evidence_id,
        sha256=result.evidence.sha256,
        size_bytes=result.evidence.size_bytes,
    )


@router.post(
    "/site-log-events/{event_id}/attachments/{attachment_client_id}/reset",
    response_model=AttachmentOut,
)
async def reset_attachment(
    event_id: uuid.UUID,
    attachment_client_id: uuid.UUID,
    payload: ResetAttachmentIn,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    try:
        att = await svc.reset_attachment(
            db, admin=user, event_id=event_id,
            attachment_client_id=attachment_client_id,
            reason=payload.reason, now=datetime.now(UTC),
        )
    except svc.SiteLogError as exc:
        raise _map(exc) from exc
    # The service returns the row alone; its event's capture_client_id is
    # what identifies the inline row. One column, read after the commit -
    # ``att.event`` is lazy and must not be touched from async code.
    capture_client_id = await db.scalar(
        select(SiteLogEvent.capture_client_id).where(
            SiteLogEvent.site_log_event_id == event_id
        )
    )
    return _attachment_out(att, capture_client_id)


@router.post("/site-log-events/{event_id}/finalize", response_model=SiteLogEventOut)
async def finalize_capture(
    event_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    try:
        return _out(await svc.finalize_capture(db, user=user, event_id=event_id))
    except svc.SiteLogError as exc:
        raise _map(exc) from exc


@router.post("/site-log-events/{event_id}/assign-job", response_model=SiteLogEventOut)
async def assign_job(
    event_id: uuid.UUID,
    payload: AssignJobIn,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    try:
        return _out(await svc.assign_job(db, user=user, event_id=event_id, job_id=payload.job_id))
    except svc.SiteLogError as exc:
        raise _map(exc) from exc


@router.post("/site-log-events/{event_id}/relink-job", response_model=SiteLogEventOut)
async def relink_job(
    event_id: uuid.UUID,
    payload: RelinkJobIn,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    try:
        return _out(await svc.relink_job(
            db, user=user, event_id=event_id, job_id=payload.job_id, reason=payload.reason,
        ))
    except svc.SiteLogError as exc:
        raise _map(exc) from exc


@router.post(
    "/site-log-events/{event_id}/revisions",
    response_model=SiteLogEventOut,
    status_code=status.HTTP_201_CREATED,
)
async def add_revision(
    event_id: uuid.UUID,
    payload: RevisionIn,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Correct the text of a saved entry, or withdraw the entry. Nothing is
    overwritten: the change is a new version."""
    try:
        return _out(await svc.add_revision(
            db, user=user, event_id=event_id,
            expected_revision_no=payload.expected_revision_no,
            reason=payload.reason,
            body_text=payload.body_text,
            withdrawn=payload.withdrawn,
            max_bytes=get_settings().evidence_max_upload_bytes,
        ))
    except svc.SiteLogError as exc:
        raise _map(exc) from exc


@router.get(
    "/site-log-events/{event_id}/revisions", response_model=list[RevisionWithActorOut]
)
async def list_revisions(
    event_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Every version of an entry with who made it, when and why, for whoever
    may read the entry."""
    try:
        views = await svc.list_revisions(db, user, event_id)
    except svc.SiteLogError as exc:
        raise _map(exc) from exc
    return [
        RevisionWithActorOut(
            **RevisionOut.model_validate(v.revision).model_dump(),
            reason=v.revision.reason,
            actor=SiteLogAuthorOut(user_id=v.actor.user_id, full_name=v.actor.full_name),
        )
        for v in views
    ]


@router.get("/site-log-events/mine", response_model=list[SiteLogEventOut])
async def list_mine(
    limit: int = Query(svc.MINE_PAGE_DEFAULT, ge=1, le=svc.MINE_PAGE_MAX),
    offset: int = Query(0, ge=0),
    capture_client_id: uuid.UUID | None = Query(None),
    include_withdrawn: bool = Query(False),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """The caller's own captures, newest first, one capped page at a time.

    Declared before ``/{event_id}`` so the literal path wins, like
    ``/unassigned``. ``capture_client_id`` narrows to the single record a
    client already created, which is how it recovers from a lost response;
    that record is found even when it was withdrawn. Otherwise withdrawn
    entries are left out unless ``include_withdrawn`` asks for them.
    """
    views = await svc.list_mine(
        db, user, limit=limit, offset=offset, capture_client_id=capture_client_id,
        include_withdrawn=include_withdrawn,
    )
    return [_out(v) for v in views]


@router.get(
    "/site-log-events/unassigned", response_model=list[SiteLogEventWithAuthorOut]
)
async def list_unassigned(
    limit: int = Query(svc.JOB_PAGE_DEFAULT, ge=1, le=svc.JOB_PAGE_MAX),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """The entries without a Job, newest first, one capped page at a time:
    every author's for an admin, the caller's own for anybody else."""
    views = await svc.list_unassigned(db, user, limit=limit, offset=offset)
    return [_out_with_author(v) for v in views]


@router.get(
    "/site-log-events/latest-per-job", response_model=list[SiteLogEventWithAuthorOut]
)
async def latest_per_job(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """The newest entry of each active Job that the caller may see listed, for
    the Jobs list. Declared before ``/{event_id}`` so the literal path wins."""
    return [_out_with_author(v) for v in await svc.latest_per_job(db, user)]


@router.get("/site-log-events/{event_id}", response_model=SiteLogEventWithAuthorOut)
async def get_event(
    event_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    try:
        return _out_with_author(await svc.get_event(db, user, event_id))
    except svc.SiteLogError as exc:
        raise _map(exc) from exc


@router.get(
    "/jobs/{job_id}/site-log-events", response_model=list[SiteLogEventWithAuthorOut]
)
async def list_job_events(
    job_id: uuid.UUID,
    limit: int = Query(svc.JOB_PAGE_DEFAULT, ge=1, le=svc.JOB_PAGE_MAX),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """The entries on one Job, newest first, one capped page at a time: every
    author's for an admin, the caller's own for anybody else."""
    try:
        views = await svc.list_job_events(db, user, job_id, limit=limit, offset=offset)
    except svc.SiteLogError as exc:
        raise _map(exc) from exc
    return [_out_with_author(v) for v in views]
