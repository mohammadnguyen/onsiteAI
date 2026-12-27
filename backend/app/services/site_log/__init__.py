"""Site Log capture service.


Sole writer of the five WP A tables (``site_log_events``,
``site_log_event_revisions``, ``site_log_event_attachments``,
``site_log_event_audit_log``, ``capture_eligibility_transitions``) and
the ONLY code that creates, binds or changes the status of Evidence rows
attached to an event. Thinness tests pin those write sites.

Governing rules baked in:

* **Global lock order** for every multi-row write: event → manifest rows
  (``attachment_id`` asc) → Evidence rows (``evidence_id`` asc). No lock
  is ever held across byte streaming.
* **Evidence governed before bytes** (2.1 §2 row 1): upload Txn A creates
  the Evidence row, binds it (the only NULL→value write of
  ``evidence_id``), sets ``pending`` and increments
  ``upload_attempt_no`` — then commits — before a single byte is read.
* **Attempt-versioned completion** (2.1 §1): Txn B completes only when the
  locked manifest row is still ``pending`` AT the acquired attempt number;
  an obsolete attempt can never complete after an admin reset + retry.
* **No time-based self-heal**: a ``pending`` row answers 409 until an
  admin reset (≥ 15 minutes, reason, audited) moves it to ``failed``.
* **Txn B internal retry**: three total attempts on a fresh session each,
  100 ms / 300 ms backoff, only for connection invalidation or SQLSTATE
  40001 / 40P01 / 55P03. Never for IntegrityError, CAS misses or
  validation.
* **Content-free audit**: every audit write passes
  :func:`validate_audit_detail`; nothing in this module logs body text,
  filenames or payload bytes.
* **Tenant**: copied from the locked parent row (or the single-tenant
  constant at event creation), never from client input; every query
  filters on it.

* **Transaction ownership** (founder ruling B): every locked section runs
  in :func:`_lock_scope` — a SAVEPOINT. A denial, conflict, not-found or
  no-write replay rolls back only that SAVEPOINT (locks release, the
  caller's outer transaction and unrelated pending state are untouched);
  only a positive write path commits.

Services raise domain exceptions only — the API layer maps them.

**Founder ruling D (A2a), carried out by A2a.1:** before any A2b behaviour
was added, the one file this used to be had to be split into cohesive
modules, keeping ONE public mutation boundary and the global lock order.
New behaviour gets a module of its own.

**Package layout (A2a.1).** The rules above did not change; the code that
carries them now lives in cohesive modules:

* :mod:`errors` — the exception types. One definition site each.
* :mod:`core` — constants, the lock helpers, the savepoint scope, the audit
  builders. The leaf: everything imports it, it imports nothing back.
* :mod:`inline` — inline-text identity and revision 1's expectation, shared
  by declare and upload without depending on either.
* :mod:`views` — access resolution, the view model, the read entry points.
* :mod:`upload` — the two-phase upload, deliberately one module.
* :mod:`admin` — reset, finalize, job attribution.
* :mod:`revisions` — correcting and withdrawing a saved entry: the one
  writer of versions 2 and up.
* :mod:`capture` — declare, and the server-owned inline upload.
* :mod:`exposure` — what of an entry may be sent to a model, and the record
  that one got to read it (DEC-AI-SUGGEST-001).

Dependencies run one way: ``errors`` → ``core`` → ``inline`` → ``views`` →
``upload``/``admin``/``revisions``/``exposure`` → ``capture``. There are no
cycles.

This module re-exports the service's public surface, so callers keep using
``from app.services import site_log as svc``. It is a surface, not a
behaviour: patching a name here does NOT change what a submodule resolves
internally, so fault injection must target the module that performs the
lookup.
"""

from __future__ import annotations

from .admin import (
    assign_job,
    finalize_capture,
    relink_job,
    reset_attachment,
)
from .capture import DeclareResult, declare_capture
from .core import (
    INLINE_TEXT_MIME,
    INLINE_TEXT_NAMESPACE,
    RESET_MIN_AGE,
    TXN_B_ATTEMPTS,
    TXN_B_BACKOFF_SECONDS,
    SessionFactory,
)
from .errors import (
    SiteLogAlreadyAssigned,
    SiteLogAttemptSuperseded,
    SiteLogChanged,
    SiteLogContentMismatch,
    SiteLogError,
    SiteLogFingerprintMismatch,
    SiteLogForbidden,
    SiteLogInlineReserved,
    SiteLogJobCompleted,
    SiteLogJobNotFound,
    SiteLogMediaMismatch,
    SiteLogNotAuthor,
    SiteLogNoText,
    SiteLogNotFound,
    SiteLogNothingToReset,
    SiteLogNotReady,
    SiteLogReasonRequired,
    SiteLogResetNotEligible,
    SiteLogSameJob,
    SiteLogSetAside,
    SiteLogTextTooLong,
    SiteLogTooLarge,
    SiteLogUploadInProgress,
    SiteLogValidationError,
    SiteLogWithdrawn,
)
from .exposure import NoteForModel, note_for_model, release_to_model
from .inline import inline_attachment_id
from .revisions import REVISION_REASON_MAX_CHARS, add_revision
from .upload import (
    UploadResult,
    acquire_attachment,
    complete_attachment,
    upload_attachment,
)
from .views import (
    JOB_PAGE_DEFAULT,
    JOB_PAGE_MAX,
    MINE_PAGE_DEFAULT,
    MINE_PAGE_MAX,
    AuthoredEventView,
    EventView,
    RevisionView,
    get_event,
    latest_per_job,
    list_job_events,
    list_mine,
    list_revisions,
    list_unassigned,
)

__all__ = [
    "INLINE_TEXT_MIME",
    "INLINE_TEXT_NAMESPACE",
    "RESET_MIN_AGE",
    "REVISION_REASON_MAX_CHARS",
    "TXN_B_ATTEMPTS",
    "TXN_B_BACKOFF_SECONDS",
    "AuthoredEventView",
    "DeclareResult",
    "EventView",
    "JOB_PAGE_DEFAULT",
    "JOB_PAGE_MAX",
    "MINE_PAGE_DEFAULT",
    "MINE_PAGE_MAX",
    "NoteForModel",
    "RevisionView",
    "SessionFactory",
    "SiteLogAlreadyAssigned",
    "SiteLogAttemptSuperseded",
    "SiteLogChanged",
    "SiteLogContentMismatch",
    "SiteLogError",
    "SiteLogFingerprintMismatch",
    "SiteLogForbidden",
    "SiteLogInlineReserved",
    "SiteLogJobCompleted",
    "SiteLogJobNotFound",
    "SiteLogMediaMismatch",
    "SiteLogNoText",
    "SiteLogNotAuthor",
    "SiteLogNotFound",
    "SiteLogNotReady",
    "SiteLogNothingToReset",
    "SiteLogReasonRequired",
    "SiteLogResetNotEligible",
    "SiteLogSameJob",
    "SiteLogSetAside",
    "SiteLogTextTooLong",
    "SiteLogTooLarge",
    "SiteLogUploadInProgress",
    "SiteLogValidationError",
    "SiteLogWithdrawn",
    "UploadResult",
    "acquire_attachment",
    "add_revision",
    "assign_job",
    "complete_attachment",
    "declare_capture",
    "finalize_capture",
    "get_event",
    "inline_attachment_id",
    "latest_per_job",
    "list_job_events",
    "list_mine",
    "list_revisions",
    "list_unassigned",
    "note_for_model",
    "release_to_model",
    "relink_job",
    "reset_attachment",
    "upload_attachment",
]
