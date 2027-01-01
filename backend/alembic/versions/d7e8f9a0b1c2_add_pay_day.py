"""pay day: when wages are paid, and what the builder says was paid (DEC-PAYDAY-001)

Five new tables, purely additive. No existing table, column or type is
modified, so the previous backend image runs unchanged against this schema.

* ``pay_day_settings`` — one row: how often, the next pay day, up to which day
  a pay day pays, and from which day attendance is counted.
* ``pay_day_workers`` — only for a worker who is not paid through the list, or
  whose attendance is counted from a later day.
* ``worker_payments`` — the builder says a worker was paid: amount, day, for
  which pay day; a mistake is marked as taken back.
* ``worker_payment_days`` — the attendance one payment covered, copied. A
  record belongs to one payment at most. When it is deleted, the copy stays
  and only the link is emptied, so deleting attendance works as before.
* ``pay_day_audit_log`` — append-only history.

Rollback:

* The NORMAL rollback is the previous backend image with these tables and
  their data KEPT. The old backend ignores them, and its startup schema-head
  check only logs a mismatch. While rolled back there is no pay day.
* ``downgrade()`` below drops the five tables: it DELETES EVERY RECORDED WAGE
  PAYMENT and its history. It is not a rollback step. Running it is a separate
  destructive operation that needs its own approval and a backup first.

Revision ID: d7e8f9a0b1c2
Revises: c6d7e8f9a0b1
Create Date: 2027-01-01
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

# revision identifiers, used by Alembic.
revision: str = "d7e8f9a0b1c2"
down_revision: Union[str, Sequence[str], None] = "c6d7e8f9a0b1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TENANT_DEFAULT = sa.text("'00000000-0000-0000-0000-000000000001'::uuid")


def _tenant(**kwargs) -> sa.Column:
    return sa.Column(
        "tenant_id", UUID(as_uuid=True), nullable=False, server_default=TENANT_DEFAULT, **kwargs
    )


def _person(name: str, *, nullable: bool = False) -> sa.Column:
    return sa.Column(
        name, UUID(as_uuid=True), sa.ForeignKey("users.user_id"), nullable=nullable
    )


def _moment(name: str, default: sa.sql.elements.ClauseElement) -> sa.Column:
    return sa.Column(
        name, sa.DateTime(timezone=True), server_default=default, nullable=False
    )


def upgrade() -> None:
    op.create_table(
        "pay_day_settings",
        _tenant(primary_key=True),
        sa.Column("off_since", sa.Date(), nullable=True),
        sa.Column("frequency", sa.String(16), nullable=False),
        sa.Column("first_pay_day", sa.Date(), nullable=False),
        sa.Column("up_to", sa.String(16), nullable=False),
        sa.Column("last_before_change", sa.Date(), nullable=True),
        sa.Column("counted_from", sa.Date(), nullable=False),
        sa.Column("counted_from_chosen", sa.Boolean(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        _person("updated_by_user_id"),
        _moment("updated_at", sa.func.now()),
        sa.CheckConstraint(
            "frequency IN ('weekly', 'fortnightly', 'monthly')",
            name="ck_pay_day_settings_frequency",
        ),
        sa.CheckConstraint(
            "up_to IN ('before', 'pay_day')", name="ck_pay_day_settings_up_to"
        ),
        sa.CheckConstraint("version >= 1", name="ck_pay_day_settings_version_ge_1"),
    )

    op.create_table(
        "pay_day_workers",
        sa.Column(
            "worker_id",
            UUID(as_uuid=True),
            sa.ForeignKey("workers.worker_id"),
            primary_key=True,
        ),
        _tenant(),
        sa.Column("left_out_since", sa.Date(), nullable=True),
        sa.Column("counted_from", sa.Date(), nullable=True),
        _person("updated_by_user_id"),
        _moment("updated_at", sa.func.now()),
    )

    op.create_table(
        "worker_payments",
        sa.Column("worker_payment_id", UUID(as_uuid=True), primary_key=True),
        _tenant(),
        sa.Column(
            "worker_id",
            UUID(as_uuid=True),
            sa.ForeignKey("workers.worker_id"),
            nullable=False,
        ),
        sa.Column("pay_day", sa.Date(), nullable=False),
        sa.Column("last_day", sa.Date(), nullable=False),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("paid_on", sa.Date(), nullable=False),
        sa.Column("recorded_on", sa.Date(), nullable=False),
        sa.Column("attendance_cost", sa.Numeric(12, 2), nullable=True),
        sa.Column("default_day_hours", sa.Numeric(4, 2), nullable=False),
        _person("recorded_by_user_id"),
        sa.Column("create_client_id", UUID(as_uuid=True), nullable=False),
        _moment("created_at", sa.text("clock_timestamp()")),
        sa.Column("taken_back_at", sa.DateTime(timezone=True), nullable=True),
        _person("taken_back_by_user_id", nullable=True),
        sa.UniqueConstraint(
            "tenant_id",
            "recorded_by_user_id",
            "create_client_id",
            name="uq_worker_payment_create_client",
        ),
        sa.CheckConstraint("amount > 0", name="ck_worker_payment_amount_positive"),
        sa.CheckConstraint(
            "(taken_back_at IS NULL) = (taken_back_by_user_id IS NULL)",
            name="ck_worker_payment_taken_back_pair",
        ),
    )
    op.create_index("ix_worker_payment_pay_day", "worker_payments", ["pay_day"])

    op.create_table(
        "worker_payment_days",
        sa.Column("worker_payment_day_id", UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "worker_payment_id",
            UUID(as_uuid=True),
            sa.ForeignKey("worker_payments.worker_payment_id"),
            nullable=False,
        ),
        sa.Column(
            "labour_entry_id",
            UUID(as_uuid=True),
            sa.ForeignKey("labour_entries.entry_id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("work_date", sa.Date(), nullable=False),
        sa.Column("job_name", sa.String(255), nullable=False),
        sa.Column("day_fraction", sa.Numeric(2, 1), nullable=False),
        sa.Column("hours", sa.Numeric(4, 2), nullable=True),
        sa.Column("rate", sa.Numeric(8, 2), nullable=True),
        sa.Column("counts", sa.Boolean(), nullable=False, server_default="true"),
        sa.Column("open_again", sa.Boolean(), nullable=False, server_default="false"),
        sa.CheckConstraint(
            "NOT (counts AND open_again)", name="ck_worker_payment_day_counts_or_open"
        ),
    )
    op.create_index(
        "uq_worker_payment_day_entry",
        "worker_payment_days",
        ["labour_entry_id"],
        unique=True,
        postgresql_where=sa.text("counts"),
    )
    op.create_index(
        "ix_worker_payment_day_payment", "worker_payment_days", ["worker_payment_id"]
    )

    op.create_table(
        "pay_day_audit_log",
        sa.Column("audit_id", UUID(as_uuid=True), primary_key=True),
        _tenant(),
        _person("actor_user_id"),
        sa.Column("action", sa.String(32), nullable=False),
        sa.Column(
            "worker_id",
            UUID(as_uuid=True),
            sa.ForeignKey("workers.worker_id"),
            nullable=True,
        ),
        sa.Column(
            "worker_payment_id",
            UUID(as_uuid=True),
            sa.ForeignKey("worker_payments.worker_payment_id"),
            nullable=True,
        ),
        sa.Column("changed_fields", JSONB(), nullable=False),
        _moment("created_at", sa.text("clock_timestamp()")),
    )
    op.create_index("ix_pay_day_audit_created", "pay_day_audit_log", ["created_at"])
    op.create_index("ix_pay_day_audit_payment", "pay_day_audit_log", ["worker_payment_id"])


def downgrade() -> None:
    # DESTRUCTIVE: deletes every recorded wage payment and its history. Not a
    # rollback step — see the module docstring. Indexes go with their tables.
    op.drop_table("pay_day_audit_log")
    op.drop_table("worker_payment_days")
    op.drop_table("worker_payments")
    op.drop_table("pay_day_workers")
    op.drop_table("pay_day_settings")
