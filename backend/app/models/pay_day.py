"""Pay day: when wages are paid, and what the builder says was paid
(DEC-PAYDAY-001).

Five tables, all additive:

* ``pay_day_settings`` — one row: how often, the next pay day, up to which day
  a pay day pays, and from which day attendance is counted.
* ``pay_day_workers`` — only for a worker who is not paid through this list, or
  whose attendance is counted from a later day than everybody else's.
* ``worker_payments`` — the builder's statement that a worker was paid: the
  amount, the day, and for which pay day.
* ``worker_payment_days`` — the attendance records one payment covered, as
  they were when it was recorded.
* ``pay_day_audit_log`` — append-only history of every change.

Boundary notes:

* This is a record and a reminder, not payroll. Nothing here says what a
  worker is owed, takes off tax, adds super or leave, or carries a difference
  into another pay day, and no expense is written.
* An attendance record belongs to one payment at most; the partial unique
  index on ``worker_payment_days`` is the backstop. Who is still open follows
  from that and is worked out on read, never stored.
* ``attendance_cost`` is what the app's own calculation gave at that moment;
  ``amount`` is what the builder says the worker got. They are two figures.
* Nothing is erased. A payment is taken back by recording who and when, and
  its attendance is free again. Attendance itself is never changed from here:
  when a record is deleted, the copy stays and only the link is emptied.
"""

from __future__ import annotations

import enum
import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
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


class PayFrequency(str, enum.Enum):
    weekly = "weekly"
    fortnightly = "fortnightly"
    monthly = "monthly"


class PayUpTo(str, enum.Enum):
    """Up to which day a pay day pays."""

    # The last full week (Monday to Sunday) before it; monthly: the month before.
    before = "before"
    # The pay day itself.
    pay_day = "pay_day"


class PayDayAuditAction(str, enum.Enum):
    """Application-validated audit vocabulary (String column, like the other
    audit logs)."""

    settings_changed = "settings_changed"
    turned_off = "turned_off"
    paid = "paid"
    payment_taken_back = "payment_taken_back"
    worker_left_out = "worker_left_out"
    worker_put_back = "worker_put_back"


class PayDaySettings(Base):
    """When wages are paid. One row per tenant."""

    __tablename__ = "pay_day_settings"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=_TENANT_DEFAULT
    )

    # The day in Sydney it was switched off; empty while it is on.
    off_since: Mapped[date | None] = mapped_column(Date, nullable=True)

    frequency: Mapped[str] = mapped_column(String(16), nullable=False)

    # The pay day the others are counted from. Monthly keeps its day of the
    # month here, so the 31st comes back after February.
    first_pay_day: Mapped[date] = mapped_column(Date, nullable=False)

    up_to: Mapped[str] = mapped_column(String(16), nullable=False)

    # The last pay day that was over when the pay days were changed: whether
    # one has gone by since some day must not depend on the ones there are now.
    last_before_change: Mapped[date | None] = mapped_column(Date, nullable=True)

    # Attendance from before this day is not on a list, unless a payment that
    # covered it was taken back after the day was set (``open_again``).
    counted_from: Mapped[date] = mapped_column(Date, nullable=False)
    # The builder said so themself: then it does not follow the first pay day.
    counted_from_chosen: Mapped[bool] = mapped_column(Boolean, nullable=False)

    version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )

    updated_by_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.user_id"), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    __table_args__ = (
        CheckConstraint(
            "frequency IN ('weekly', 'fortnightly', 'monthly')",
            name="ck_pay_day_settings_frequency",
        ),
        CheckConstraint("up_to IN ('before', 'pay_day')", name="ck_pay_day_settings_up_to"),
        CheckConstraint("version >= 1", name="ck_pay_day_settings_version_ge_1"),
    )

    @property
    def is_on(self) -> bool:
        return self.off_since is None


class PayDayWorker(Base):
    """What is different for one worker. No row: listed like everybody."""

    __tablename__ = "pay_day_workers"

    worker_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("workers.worker_id"), primary_key=True
    )

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, server_default=_TENANT_DEFAULT
    )

    # Not paid through this list, for instance because they send a bill: since
    # this day in Sydney. Empty: on it again.
    left_out_since: Mapped[date | None] = mapped_column(Date, nullable=True)

    # Set when put back from another day than the one that counted for them:
    # attendance from while they were left out is not listed.
    counted_from: Mapped[date | None] = mapped_column(Date, nullable=True)

    updated_by_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.user_id"), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    @property
    def left_out(self) -> bool:
        return self.left_out_since is not None


class WorkerPayment(Base):
    """The builder says that this worker was paid. There can be several for one
    worker and pay day: paid early, and then for the days that came after."""

    __tablename__ = "worker_payments"

    worker_payment_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, server_default=_TENANT_DEFAULT
    )

    worker_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("workers.worker_id"), nullable=False
    )

    # The pay day whose list this was, and the last day that list went to.
    pay_day: Mapped[date] = mapped_column(Date, nullable=False)
    last_day: Mapped[date] = mapped_column(Date, nullable=False)

    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)

    # The day the worker got it (DEC-TIME-001); ``created_at`` below is the
    # moment it was entered.
    paid_on: Mapped[date] = mapped_column(Date, nullable=False)

    # The day in Sydney it was entered. It tells a payment made while the days
    # of its pay day were still running from one that was for all of them.
    recorded_on: Mapped[date] = mapped_column(Date, nullable=False)

    # What the attendance came to then; null when a day had no rate.
    attendance_cost: Mapped[Decimal | None] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    # What a day without hours counted as then.
    default_day_hours: Mapped[Decimal] = mapped_column(Numeric(4, 2), nullable=False)

    recorded_by_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.user_id"), nullable=False
    )

    # Device-generated idempotency key: a resend of the same request returns
    # what the first one recorded.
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
            name="uq_worker_payment_create_client",
        ),
        CheckConstraint("amount > 0", name="ck_worker_payment_amount_positive"),
        CheckConstraint(
            "(taken_back_at IS NULL) = (taken_back_by_user_id IS NULL)",
            name="ck_worker_payment_taken_back_pair",
        ),
        Index("ix_worker_payment_pay_day", "pay_day"),
    )


class WorkerPaymentDay(Base):
    """One attendance record a payment covered, as it was then."""

    __tablename__ = "worker_payment_days"

    worker_payment_day_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )

    worker_payment_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("worker_payments.worker_payment_id"),
        nullable=False,
    )

    # Emptied when the attendance record is deleted: correcting attendance
    # stays possible, and the copy below says what was paid.
    labour_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("labour_entries.entry_id", ondelete="SET NULL"),
        nullable=True,
    )

    work_date: Mapped[date] = mapped_column(Date, nullable=False)
    job_name: Mapped[str] = mapped_column(String(255), nullable=False)
    day_fraction: Mapped[Decimal] = mapped_column(Numeric(2, 1), nullable=False)
    hours: Mapped[Decimal | None] = mapped_column(Numeric(4, 2), nullable=True)
    rate: Mapped[Decimal | None] = mapped_column(Numeric(8, 2), nullable=True)

    # False once the payment was taken back: the record is free again.
    counts: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    # True from then on: the day is on the list however old it is. A start day
    # put after it later says that it was settled in another way: false again.
    open_again: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )

    __table_args__ = (
        CheckConstraint(
            "NOT (counts AND open_again)", name="ck_worker_payment_day_counts_or_open"
        ),
        # An attendance record belongs to one payment at most.
        Index(
            "uq_worker_payment_day_entry",
            "labour_entry_id",
            unique=True,
            postgresql_where=text("counts"),
        ),
        Index("ix_worker_payment_day_payment", "worker_payment_id"),
    )


class PayDayAuditLog(Base):
    """Append-only history. Never updated, never deleted."""

    __tablename__ = "pay_day_audit_log"

    audit_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, server_default=_TENANT_DEFAULT
    )

    actor_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.user_id"), nullable=False
    )

    # Application-validated against PayDayAuditAction.
    action: Mapped[str] = mapped_column(String(32), nullable=False)

    # Whom and what it was about; both empty for the settings.
    worker_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("workers.worker_id"), nullable=True
    )
    worker_payment_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("worker_payments.worker_payment_id"),
        nullable=True,
    )

    changed_fields: Mapped[dict] = mapped_column(JSONB, nullable=False)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=text("clock_timestamp()"),
        nullable=False,
    )

    __table_args__ = (
        Index("ix_pay_day_audit_created", "created_at"),
        Index("ix_pay_day_audit_payment", "worker_payment_id"),
    )
