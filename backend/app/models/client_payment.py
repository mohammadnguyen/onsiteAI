"""Client payments: what the client is to pay on a Job, kept by the builder
(DEC-CLIENT-PAY-001).

Three tables, all additive:

* ``client_payments`` — one payment the client is to make: its name, the
  amount the client pays, the day it is expected and, once the builder has
  asked for it, the day asked and the day it falls due.
* ``client_payment_receipts`` — money the builder says has arrived for one
  payment, in one part or several.
* ``client_payment_audit_log`` — append-only history of every change.

Boundary notes:

* Every value is the builder's own statement. Nothing is derived from a bank,
  an invoice, the Site Log, a Task, a flag or AI, and nothing is sent.
* What may be asked for, what is overdue and what is still open follow from
  the dates and the receipts. They are worked out on read, never stored.
* ``amount`` is what the client pays: with GST on a Job that has GST. The
  server does no GST arithmetic (the rule of ``Job.gst_mode``).
* Nothing is erased. A receipt is taken back and a payment is removed by
  recording who and when; both rows stay.
* ``version`` goes up by one with every change to a payment or its receipts.
  A change names the version the person was looking at; if the payment was
  changed since, nothing is written and they look again.
"""

from __future__ import annotations

import enum
import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base

# Single-tenant default shared with the Site Log and Task tables.
_TENANT_DEFAULT = text("'00000000-0000-0000-0000-000000000001'::uuid")

NAME_MAX_CHARS = 120


class ClientPaymentAuditAction(str, enum.Enum):
    """Application-validated audit vocabulary (String column, like the task
    and Site Log audit precedents)."""

    created = "created"
    name_changed = "name_changed"
    amount_changed = "amount_changed"
    expected_on_changed = "expected_on_changed"
    asked = "asked"
    asked_changed = "asked_changed"
    ask_taken_back = "ask_taken_back"
    received = "received"
    receipt_taken_back = "receipt_taken_back"
    removed = "removed"


class ClientPayment(Base):
    """One payment the client is to make on a Job."""

    __tablename__ = "client_payments"

    client_payment_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, server_default=_TENANT_DEFAULT
    )

    # NO ACTION, like every other reference to a Job: a Job with payments
    # cannot be hard-deleted.
    job_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("jobs.job_id"), nullable=False
    )

    name: Mapped[str] = mapped_column(String(NAME_MAX_CHARS), nullable=False)

    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)

    # Calendar dates only: no time, no timezone.
    expected_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    asked_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    due_on: Mapped[date | None] = mapped_column(Date, nullable=True)

    version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )

    removed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    removed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.user_id"), nullable=True
    )

    created_by_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.user_id"), nullable=False
    )

    # Device-generated idempotency key: a resend of the same create returns
    # the existing payment instead of making a second one.
    create_client_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False
    )

    # The moment it was typed in, which is also the order the list is shown in.
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=text("clock_timestamp()"),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    __table_args__ = (
        UniqueConstraint(
            "tenant_id",
            "created_by_user_id",
            "create_client_id",
            name="uq_client_payment_create_client",
        ),
        CheckConstraint(
            "char_length(btrim(name)) >= 1", name="ck_client_payment_name_not_blank"
        ),
        CheckConstraint("amount > 0", name="ck_client_payment_amount_positive"),
        CheckConstraint("version >= 1", name="ck_client_payment_version_ge_1"),
        # Asked means both days are known, so a payment that was asked for can
        # always become overdue.
        CheckConstraint(
            "(asked_on IS NULL) = (due_on IS NULL)", name="ck_client_payment_asked_pair"
        ),
        CheckConstraint(
            "due_on IS NULL OR due_on >= asked_on",
            name="ck_client_payment_due_not_before_asked",
        ),
        CheckConstraint(
            "(removed_at IS NULL) = (removed_by_user_id IS NULL)",
            name="ck_client_payment_removed_pair",
        ),
        Index("ix_client_payment_job_created", "job_id", "created_at"),
    )


class ClientPaymentReceipt(Base):
    """Money the builder says has arrived for one payment."""

    __tablename__ = "client_payment_receipts"

    receipt_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, server_default=_TENANT_DEFAULT
    )

    client_payment_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("client_payments.client_payment_id"),
        nullable=False,
    )

    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)

    # The day the money arrived (DEC-TIME-001); ``created_at`` below is the
    # moment it was entered.
    received_on: Mapped[date] = mapped_column(Date, nullable=False)

    recorded_by_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.user_id"), nullable=False
    )

    # Device-generated idempotency key, as on the payment.
    create_client_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=text("clock_timestamp()"),
        nullable=False,
    )

    taken_back_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    taken_back_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.user_id"), nullable=True
    )

    __table_args__ = (
        UniqueConstraint(
            "tenant_id",
            "recorded_by_user_id",
            "create_client_id",
            name="uq_client_payment_receipt_create_client",
        ),
        CheckConstraint("amount > 0", name="ck_client_payment_receipt_amount_positive"),
        CheckConstraint(
            "(taken_back_at IS NULL) = (taken_back_by_user_id IS NULL)",
            name="ck_client_payment_receipt_taken_back_pair",
        ),
        Index("ix_client_payment_receipt_payment", "client_payment_id"),
    )


class ClientPaymentAuditLog(Base):
    """Append-only history. Never updated, never deleted."""

    __tablename__ = "client_payment_audit_log"

    audit_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, server_default=_TENANT_DEFAULT
    )

    client_payment_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("client_payments.client_payment_id"),
        nullable=False,
    )

    actor_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.user_id"), nullable=False
    )

    # Application-validated against ClientPaymentAuditAction.
    action: Mapped[str] = mapped_column(String(32), nullable=False)

    changed_fields: Mapped[dict] = mapped_column(JSONB, nullable=False)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=text("clock_timestamp()"),
        nullable=False,
    )

    __table_args__ = (
        Index(
            "ix_client_payment_audit_payment_created", "client_payment_id", "created_at"
        ),
    )
