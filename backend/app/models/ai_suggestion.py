"""What AI read in a Site Log entry, and what became of it (DEC-AI-SUGGEST-001).

Two tables, both additive. Neither is Truth (DEC-TRUTH-001): a suggestion is
a candidate until a person adds it, and adding it goes through the ordinary
create of a Task or a Potential Variation.

* ``ai_readings`` — one row per model call: which entry version, who asked,
  what was used (prompt, model), what it cost and how it ended. At most one
  reading per person and version is running or done; a failed one may be
  tried again.
* ``ai_candidates`` — one row per item the model returned: the item as it
  came, the wording that was shown, and what the person decided
  (DEC-EVIDENCE-001: evidence reference, candidate as proposed, human edit,
  final wording, who and when).

Boundary (DEC-AI-BOUNDARY-001), held by the database and not only by code: a
Task or flag of AI origin must name a candidate, and its foreign key points
at ``(candidate_id, accepted_by_user_id)``. It can only be written when that
candidate was accepted, by the person who creates the record. See
``uq_ai_candidate_accepted_by`` below and the constraints on ``tasks`` and
``potential_variations``.
"""

from __future__ import annotations

import enum
import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy import Enum as SqlaEnum
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base

# Single-tenant default shared with the Site Log, Task and flag tables.
_TENANT_DEFAULT = text("'00000000-0000-0000-0000-000000000001'::uuid")

# The length of a Task's and a flag's title: a wording can become either.
WORDING_MAX_CHARS = 200


class AiReadingStatus(str, enum.Enum):
    reading = "reading"
    done = "done"
    failed = "failed"


class AiCandidateKind(str, enum.Enum):
    """The three types of DEC-ONTOLOGY-001. A fact is only ever shown."""

    site_log_fact = "site_log_fact"
    task = "task"
    potential_variation = "potential_variation"


class AiCandidateStatus(str, enum.Enum):
    """What the person decided. ``dismissed`` can still become ``accepted``;
    ``accepted`` is final."""

    open = "open"
    accepted = "accepted"
    dismissed = "dismissed"


class AiReading(Base):
    """One model call about one version of one entry, for one person."""

    __tablename__ = "ai_readings"

    reading_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, server_default=_TENANT_DEFAULT
    )

    # Evidence ref: the exact entry version whose text was sent. The
    # composite FK in __table_args__ ties the pair to a real revision.
    site_log_event_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False
    )
    revision_no: Mapped[int] = mapped_column(Integer, nullable=False)

    # The only person who sees what came back.
    asked_by_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.user_id"), nullable=False
    )

    status: Mapped[AiReadingStatus] = mapped_column(
        SqlaEnum(
            AiReadingStatus,
            name="ai_reading_status",
            values_callable=lambda e: [m.value for m in e],
        ),
        nullable=False,
        default=AiReadingStatus.reading,
        server_default=AiReadingStatus.reading.value,
    )

    # A short code ("timeout", "http_529", "not_json"), never provider text.
    failure_reason: Mapped[str | None] = mapped_column(String(64), nullable=True)

    prompt_version: Mapped[str] = mapped_column(String(32), nullable=False)
    # Over the prompt AND the answer format: either one changes the result.
    prompt_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    model_asked: Mapped[str] = mapped_column(String(64), nullable=False)
    # What the provider says answered.
    model_answered: Mapped[str | None] = mapped_column(String(64), nullable=True)

    input_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    output_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    duration_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)

    asked_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=text("clock_timestamp()"),
        nullable=False,
    )
    finished_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    __table_args__ = (
        ForeignKeyConstraint(
            ["tenant_id", "site_log_event_id", "revision_no"],
            [
                "site_log_event_revisions.tenant_id",
                "site_log_event_revisions.site_log_event_id",
                "site_log_event_revisions.revision_no",
            ],
            name="fk_ai_reading_revision",
        ),
        CheckConstraint(
            "(status = 'failed') = (failure_reason IS NOT NULL)",
            name="ck_ai_reading_failed_has_reason",
        ),
        CheckConstraint(
            "(status = 'reading') = (finished_at IS NULL)",
            name="ck_ai_reading_finished_at",
        ),
        # Two taps, one paid call: at most one running or finished reading
        # per person and entry version. Failed ones do not count.
        Index(
            "uq_ai_reading_live",
            "tenant_id",
            "site_log_event_id",
            "revision_no",
            "asked_by_user_id",
            unique=True,
            postgresql_where=text("status IN ('reading', 'done')"),
        ),
        Index(
            "ix_ai_reading_entry_asker",
            "site_log_event_id",
            "asked_by_user_id",
            "asked_at",
        ),
    )


class AiCandidate(Base):
    """One item of one reading: shown to the person, decided by the person."""

    __tablename__ = "ai_candidates"

    candidate_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, server_default=_TENANT_DEFAULT
    )

    reading_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("ai_readings.reading_id"), nullable=False
    )
    # The item's place in the answer, from 1. Dropped items leave a gap.
    position: Mapped[int] = mapped_column(Integer, nullable=False)

    kind: Mapped[AiCandidateKind] = mapped_column(
        SqlaEnum(
            AiCandidateKind,
            name="ai_candidate_kind",
            values_callable=lambda e: [m.value for m in e],
        ),
        nullable=False,
    )

    # The item exactly as the model returned it, so every cut made for the
    # screen stays visible.
    item: Mapped[dict] = mapped_column(JSONB, nullable=False)

    # What the person was shown: one line, no amount on a flag.
    wording: Mapped[str] = mapped_column(String(WORDING_MAX_CHARS), nullable=False)

    status: Mapped[AiCandidateStatus] = mapped_column(
        SqlaEnum(
            AiCandidateStatus,
            name="ai_candidate_status",
            values_callable=lambda e: [m.value for m in e],
        ),
        nullable=False,
        default=AiCandidateStatus.open,
        server_default=AiCandidateStatus.open.value,
    )

    decided_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Set exactly when accepted. Always the person who asked for the reading.
    accepted_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.user_id"), nullable=True
    )
    # The wording the record was created with, edited or not.
    final_wording: Mapped[str | None] = mapped_column(
        String(WORDING_MAX_CHARS), nullable=True
    )

    __table_args__ = (
        UniqueConstraint("reading_id", "position", name="uq_ai_candidate_position"),
        # The target of the foreign keys on tasks and potential_variations.
        # NULL until accepted, and a foreign key never matches NULL.
        UniqueConstraint(
            "candidate_id", "accepted_by_user_id", name="uq_ai_candidate_accepted_by"
        ),
        CheckConstraint(
            "kind <> 'site_log_fact' OR status = 'open'",
            name="ck_ai_candidate_fact_undecided",
        ),
        CheckConstraint(
            "(status = 'accepted') = (accepted_by_user_id IS NOT NULL) "
            "AND (status = 'accepted') = (final_wording IS NOT NULL)",
            name="ck_ai_candidate_accepted_whole",
        ),
        CheckConstraint(
            "(status = 'open') = (decided_at IS NULL)",
            name="ck_ai_candidate_decided_at",
        ),
        CheckConstraint(
            "char_length(btrim(wording)) >= 1", name="ck_ai_candidate_wording_not_blank"
        ),
        CheckConstraint("position >= 1", name="ck_ai_candidate_position_ge_1"),
    )
