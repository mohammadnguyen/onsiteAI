"""client payments: what the client is to pay on a Job (DEC-CLIENT-PAY-001)

Three new tables, purely additive. No existing table, column or type is
modified, so the previous backend image runs unchanged against this schema.

* ``client_payments`` — one payment the client is to make on a Job, typed in
  by the builder: name, amount, the day it is expected and, once asked for,
  the day asked and the day due. ``version`` counts its changes.
  ``create_client_id`` is the device idempotency key, unique per tenant and
  creator.
* ``client_payment_receipts`` — money the builder says has arrived for one
  payment, in one part or several; a mistake is marked as taken back.
* ``client_payment_audit_log`` — append-only history.

Rollback:

* The NORMAL rollback is the previous backend image with these tables and
  their data KEPT. The old backend ignores them, and its startup schema-head
  check only logs a mismatch. While rolled back there is no list of client
  payments. A Job that has payments cannot be deleted then either: the
  foreign key refuses it, without the explanation this version gives.
* ``downgrade()`` below drops the three tables: it DELETES EVERY CLIENT
  PAYMENT, all money recorded on them and their history. It is not a rollback
  step. Running it is a separate destructive operation that needs its own
  approval and a backup first.

Revision ID: c6d7e8f9a0b1
Revises: a4c5d6e7f8b9
Create Date: 2027-01-01
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

# revision identifiers, used by Alembic.
revision: str = "c6d7e8f9a0b1"
down_revision: Union[str, Sequence[str], None] = "a4c5d6e7f8b9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TENANT_DEFAULT = sa.text("'00000000-0000-0000-0000-000000000001'::uuid")


def upgrade() -> None:
    op.create_table(
        "client_payments",
        sa.Column("client_payment_id", UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "tenant_id",
            UUID(as_uuid=True),
            nullable=False,
            server_default=TENANT_DEFAULT,
        ),
        sa.Column(
            "job_id",
            UUID(as_uuid=True),
            sa.ForeignKey("jobs.job_id"),
            nullable=False,
        ),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("expected_on", sa.Date(), nullable=True),
        sa.Column("asked_on", sa.Date(), nullable=True),
        sa.Column("due_on", sa.Date(), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("removed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "removed_by_user_id",
            UUID(as_uuid=True),
            sa.ForeignKey("users.user_id"),
            nullable=True,
        ),
        sa.Column(
            "created_by_user_id",
            UUID(as_uuid=True),
            sa.ForeignKey("users.user_id"),
            nullable=False,
        ),
        sa.Column("create_client_id", UUID(as_uuid=True), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "created_by_user_id",
            "create_client_id",
            name="uq_client_payment_create_client",
        ),
        sa.CheckConstraint(
            "char_length(btrim(name)) >= 1", name="ck_client_payment_name_not_blank"
        ),
        sa.CheckConstraint("amount > 0", name="ck_client_payment_amount_positive"),
        sa.CheckConstraint("version >= 1", name="ck_client_payment_version_ge_1"),
        sa.CheckConstraint(
            "(asked_on IS NULL) = (due_on IS NULL)", name="ck_client_payment_asked_pair"
        ),
        sa.CheckConstraint(
            "due_on IS NULL OR due_on >= asked_on",
            name="ck_client_payment_due_not_before_asked",
        ),
        sa.CheckConstraint(
            "(removed_at IS NULL) = (removed_by_user_id IS NULL)",
            name="ck_client_payment_removed_pair",
        ),
    )
    op.create_index(
        "ix_client_payment_job_created", "client_payments", ["job_id", "created_at"]
    )

    op.create_table(
        "client_payment_receipts",
        sa.Column("receipt_id", UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "tenant_id",
            UUID(as_uuid=True),
            nullable=False,
            server_default=TENANT_DEFAULT,
        ),
        sa.Column(
            "client_payment_id",
            UUID(as_uuid=True),
            sa.ForeignKey("client_payments.client_payment_id"),
            nullable=False,
        ),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("received_on", sa.Date(), nullable=False),
        sa.Column(
            "recorded_by_user_id",
            UUID(as_uuid=True),
            sa.ForeignKey("users.user_id"),
            nullable=False,
        ),
        sa.Column("create_client_id", UUID(as_uuid=True), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
        sa.Column("taken_back_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "taken_back_by_user_id",
            UUID(as_uuid=True),
            sa.ForeignKey("users.user_id"),
            nullable=True,
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "recorded_by_user_id",
            "create_client_id",
            name="uq_client_payment_receipt_create_client",
        ),
        sa.CheckConstraint(
            "amount > 0", name="ck_client_payment_receipt_amount_positive"
        ),
        sa.CheckConstraint(
            "(taken_back_at IS NULL) = (taken_back_by_user_id IS NULL)",
            name="ck_client_payment_receipt_taken_back_pair",
        ),
    )
    op.create_index(
        "ix_client_payment_receipt_payment",
        "client_payment_receipts",
        ["client_payment_id"],
    )

    op.create_table(
        "client_payment_audit_log",
        sa.Column("audit_id", UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "tenant_id",
            UUID(as_uuid=True),
            nullable=False,
            server_default=TENANT_DEFAULT,
        ),
        sa.Column(
            "client_payment_id",
            UUID(as_uuid=True),
            sa.ForeignKey("client_payments.client_payment_id"),
            nullable=False,
        ),
        sa.Column(
            "actor_user_id",
            UUID(as_uuid=True),
            sa.ForeignKey("users.user_id"),
            nullable=False,
        ),
        sa.Column("action", sa.String(32), nullable=False),
        sa.Column("changed_fields", JSONB(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
    )
    op.create_index(
        "ix_client_payment_audit_payment_created",
        "client_payment_audit_log",
        ["client_payment_id", "created_at"],
    )


def downgrade() -> None:
    # DESTRUCTIVE: deletes every client payment, all money recorded on them
    # and their history. Not a rollback step — see the module docstring.
    op.drop_index(
        "ix_client_payment_audit_payment_created", table_name="client_payment_audit_log"
    )
    op.drop_table("client_payment_audit_log")
    op.drop_index(
        "ix_client_payment_receipt_payment", table_name="client_payment_receipts"
    )
    op.drop_table("client_payment_receipts")
    op.drop_index("ix_client_payment_job_created", table_name="client_payments")
    op.drop_table("client_payments")
