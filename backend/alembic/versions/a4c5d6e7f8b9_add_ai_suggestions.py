"""AI suggestions from a Site Log entry (DEC-AI-SUGGEST-001)

Two new tables, one new value in two existing enum types, and one nullable
column with its constraints on ``tasks`` and ``potential_variations``. No
existing row changes: every one is ``manual`` and names no suggestion, which
is exactly what the new constraints ask of it.

* ``ai_readings`` — one row per model call about one version of one entry,
  for one person. ``uq_ai_reading_live`` (partial) keeps it to one running or
  finished reading per person and version.
* ``ai_candidates`` — one row per item the model returned: the item as it
  came, the wording shown, and what the person decided.
* ``tasks`` / ``potential_variations`` — ``origin`` gains ``ai_suggestion``;
  ``ai_candidate_id`` names the suggestion. The database refuses a record
  that is not ``manual`` and does not name a suggestion accepted by the
  person who created the record (DEC-AI-BOUNDARY-001): the foreign key
  points at ``(candidate_id, accepted_by_user_id)``, and the second half is
  NULL until somebody accepts.

This is the first migration here that adds a value to an existing enum type.
Postgres does not let a transaction use a value it has just added, so
nothing below does. ``IF NOT EXISTS`` because ``downgrade()`` cannot take the
value away again.

Rollback:

* The FAST way back is the setting ``AI_SUGGESTIONS_ENABLED``: off, and the
  suggestions are gone from the app; records made from them stay ordinary
  records.
* The PREVIOUS BACKEND IMAGE does not know the origin ``ai_suggestion`` and
  would fail to load such rows. Before running it, once:

      UPDATE tasks SET origin = 'manual', ai_candidate_id = NULL
       WHERE origin <> 'manual';
      UPDATE potential_variations SET origin = 'manual', ai_candidate_id = NULL
       WHERE origin <> 'manual';

  The ``created`` audit row of each record keeps the suggestion's id. The new
  tables and columns can stay; the old image ignores them.
* ``downgrade()`` runs the same two statements, drops the new columns and then
  both tables: it DELETES EVERY READING AND SUGGESTION. It is not a rollback
  step. Running it is a separate destructive operation that needs its own
  approval and a backup first. The enum value stays and does no harm.

Revision ID: a4c5d6e7f8b9
Revises: f3b4c5d6e7a8
Create Date: 2026-12-24
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

# revision identifiers, used by Alembic.
revision: str = "a4c5d6e7f8b9"
down_revision: Union[str, Sequence[str], None] = "f3b4c5d6e7a8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TENANT_DEFAULT = sa.text("'00000000-0000-0000-0000-000000000001'::uuid")

ai_reading_status_enum = sa.Enum("reading", "done", "failed", name="ai_reading_status")
ai_candidate_kind_enum = sa.Enum(
    "site_log_fact", "task", "potential_variation", name="ai_candidate_kind"
)
ai_candidate_status_enum = sa.Enum(
    "open", "accepted", "dismissed", name="ai_candidate_status"
)

# (table, its origin type, the prefix of its constraint names)
RECORDS = (
    ("tasks", "task_origin", "task"),
    ("potential_variations", "pv_origin", "pv"),
)


def upgrade() -> None:
    op.create_table(
        "ai_readings",
        sa.Column("reading_id", UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "tenant_id",
            UUID(as_uuid=True),
            nullable=False,
            server_default=TENANT_DEFAULT,
        ),
        sa.Column("site_log_event_id", UUID(as_uuid=True), nullable=False),
        sa.Column("revision_no", sa.Integer(), nullable=False),
        sa.Column(
            "asked_by_user_id",
            UUID(as_uuid=True),
            sa.ForeignKey("users.user_id"),
            nullable=False,
        ),
        sa.Column(
            "status",
            ai_reading_status_enum,
            nullable=False,
            server_default="reading",
        ),
        sa.Column("failure_reason", sa.String(64), nullable=True),
        sa.Column("prompt_version", sa.String(32), nullable=False),
        sa.Column("prompt_sha256", sa.String(64), nullable=False),
        sa.Column("model_asked", sa.String(64), nullable=False),
        sa.Column("model_answered", sa.String(64), nullable=True),
        sa.Column("input_tokens", sa.Integer(), nullable=True),
        sa.Column("output_tokens", sa.Integer(), nullable=True),
        sa.Column("duration_ms", sa.Integer(), nullable=True),
        sa.Column(
            "asked_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["tenant_id", "site_log_event_id", "revision_no"],
            [
                "site_log_event_revisions.tenant_id",
                "site_log_event_revisions.site_log_event_id",
                "site_log_event_revisions.revision_no",
            ],
            name="fk_ai_reading_revision",
        ),
        sa.CheckConstraint(
            "(status = 'failed') = (failure_reason IS NOT NULL)",
            name="ck_ai_reading_failed_has_reason",
        ),
        sa.CheckConstraint(
            "(status = 'reading') = (finished_at IS NULL)",
            name="ck_ai_reading_finished_at",
        ),
    )
    op.create_index(
        "uq_ai_reading_live",
        "ai_readings",
        ["tenant_id", "site_log_event_id", "revision_no", "asked_by_user_id"],
        unique=True,
        postgresql_where=sa.text("status IN ('reading', 'done')"),
    )
    op.create_index(
        "ix_ai_reading_entry_asker",
        "ai_readings",
        ["site_log_event_id", "asked_by_user_id", "asked_at"],
    )

    op.create_table(
        "ai_candidates",
        sa.Column("candidate_id", UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "tenant_id",
            UUID(as_uuid=True),
            nullable=False,
            server_default=TENANT_DEFAULT,
        ),
        sa.Column(
            "reading_id",
            UUID(as_uuid=True),
            sa.ForeignKey("ai_readings.reading_id"),
            nullable=False,
        ),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("kind", ai_candidate_kind_enum, nullable=False),
        sa.Column("item", JSONB(), nullable=False),
        sa.Column("wording", sa.String(200), nullable=False),
        sa.Column(
            "status",
            ai_candidate_status_enum,
            nullable=False,
            server_default="open",
        ),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "accepted_by_user_id",
            UUID(as_uuid=True),
            sa.ForeignKey("users.user_id"),
            nullable=True,
        ),
        sa.Column("final_wording", sa.String(200), nullable=True),
        sa.UniqueConstraint("reading_id", "position", name="uq_ai_candidate_position"),
        sa.UniqueConstraint(
            "candidate_id", "accepted_by_user_id", name="uq_ai_candidate_accepted_by"
        ),
        sa.CheckConstraint(
            "kind <> 'site_log_fact' OR status = 'open'",
            name="ck_ai_candidate_fact_undecided",
        ),
        sa.CheckConstraint(
            "(status = 'accepted') = (accepted_by_user_id IS NOT NULL) "
            "AND (status = 'accepted') = (final_wording IS NOT NULL)",
            name="ck_ai_candidate_accepted_whole",
        ),
        sa.CheckConstraint(
            "(status = 'open') = (decided_at IS NULL)",
            name="ck_ai_candidate_decided_at",
        ),
        sa.CheckConstraint(
            "char_length(btrim(wording)) >= 1", name="ck_ai_candidate_wording_not_blank"
        ),
        sa.CheckConstraint("position >= 1", name="ck_ai_candidate_position_ge_1"),
    )

    for table, origin_type, prefix in RECORDS:
        op.execute(f"ALTER TYPE {origin_type} ADD VALUE IF NOT EXISTS 'ai_suggestion'")
        op.add_column(
            table, sa.Column("ai_candidate_id", UUID(as_uuid=True), nullable=True)
        )
        op.create_unique_constraint(
            f"uq_{prefix}_ai_candidate", table, ["ai_candidate_id"]
        )
        op.create_check_constraint(
            f"ck_{prefix}_origin_suggestion",
            table,
            "(origin = 'manual') = (ai_candidate_id IS NULL)",
        )
        op.create_foreign_key(
            f"fk_{prefix}_accepted_suggestion",
            table,
            "ai_candidates",
            ["ai_candidate_id", "created_by_user_id"],
            ["candidate_id", "accepted_by_user_id"],
        )


def downgrade() -> None:
    # DESTRUCTIVE: deletes every reading and suggestion. Not a rollback step —
    # see the module docstring. The records people made from suggestions stay,
    # as ordinary manual ones.
    for table, _origin_type, prefix in RECORDS:
        op.execute(
            f"UPDATE {table} SET origin = 'manual', ai_candidate_id = NULL "
            "WHERE origin <> 'manual'"
        )
        op.drop_constraint(f"fk_{prefix}_accepted_suggestion", table, type_="foreignkey")
        op.drop_constraint(f"ck_{prefix}_origin_suggestion", table, type_="check")
        op.drop_constraint(f"uq_{prefix}_ai_candidate", table, type_="unique")
        op.drop_column(table, "ai_candidate_id")

    op.drop_table("ai_candidates")
    op.drop_index("ix_ai_reading_entry_asker", table_name="ai_readings")
    op.drop_index("uq_ai_reading_live", table_name="ai_readings")
    op.drop_table("ai_readings")
    # Native enum types outlive their tables unless dropped explicitly; a
    # leftover type would make the next upgrade fail.
    ai_candidate_status_enum.drop(op.get_bind(), checkfirst=True)
    ai_candidate_kind_enum.drop(op.get_bind(), checkfirst=True)
    ai_reading_status_enum.drop(op.get_bind(), checkfirst=True)
