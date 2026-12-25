"""AI suggestions (DEC-AI-SUGGEST-001): the migration ``a4c5d6e7f8b9`` on a
database that already holds records, and the way back.

Runs against its own scratch database, like the other migration tests:

    upgrade f3b4c5d6e7a8, one task and one flag by hand →
    upgrade a4c5d6e7f8b9 → both untouched, new tables and constraints there →
    records made from suggestions → the documented statements for going back
    to the previous image → downgrade → new tables gone, records still there →
    upgrade a4c5d6e7f8b9 → present again
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
import uuid
from pathlib import Path

import asyncpg
import pytest
import pytest_asyncio

BACKEND_DIR = Path(__file__).resolve().parent.parent
MIGRATION = BACKEND_DIR / "alembic" / "versions" / "a4c5d6e7f8b9_add_ai_suggestions.py"
PG_HOST, PG_PORT = "localhost", 5433
PG_USER = PG_PASS = "sitetracker"
SCRATCH_DB = "sitetracker_ai_migration_test"
SCRATCH_URL = f"postgresql+asyncpg://{PG_USER}:{PG_PASS}@{PG_HOST}:{PG_PORT}/{SCRATCH_DB}"
AI_REVISION = "a4c5d6e7f8b9"
PREVIOUS_REVISION = "f3b4c5d6e7a8"
AI_TABLES = {"ai_readings", "ai_candidates"}
AI_ENUMS = {"ai_reading_status", "ai_candidate_kind", "ai_candidate_status"}
RECORDS = {"tasks": "task_origin", "potential_variations": "pv_origin"}


def _alembic(*args: str) -> None:
    env = dict(os.environ)
    env["DATABASE_URL"] = SCRATCH_URL
    env.pop("ENVIRONMENT", None)
    env.setdefault("APP_ENV", "test")
    done = subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=BACKEND_DIR, env=env, capture_output=True, text=True, timeout=300,
    )
    assert done.returncode == 0, f"alembic {args} failed:\n{done.stdout}\n{done.stderr}"


async def _connect(database: str) -> asyncpg.Connection:
    return await asyncpg.connect(
        host=PG_HOST, port=PG_PORT, user=PG_USER, password=PG_PASS, database=database
    )


@pytest_asyncio.fixture
async def scratch_db():
    # sitetracker_test is only used to create and drop the scratch database.
    async def recreate(create: bool):
        admin = await _connect("sitetracker_test")
        try:
            await admin.execute(f'DROP DATABASE IF EXISTS "{SCRATCH_DB}"')
            if create:
                await admin.execute(f'CREATE DATABASE "{SCRATCH_DB}"')
        finally:
            await admin.close()

    await recreate(True)
    yield
    await recreate(False)


async def _run(sql: str, *args):
    conn = await _connect(SCRATCH_DB)
    try:
        return await conn.fetch(sql, *args)
    finally:
        await conn.close()


async def _names(sql: str) -> set[str]:
    return {r[0] for r in await _run(sql)}


async def _labels(enum_name: str) -> list[str]:
    rows = await _run(
        "SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid "
        "WHERE t.typname = $1 ORDER BY e.enumsortorder",
        enum_name,
    )
    return [r[0] for r in rows]


async def _columns(table: str) -> set[str]:
    rows = await _run(
        "SELECT column_name FROM information_schema.columns WHERE table_name = $1", table
    )
    return {r[0] for r in rows}


async def _seed() -> tuple[uuid.UUID, uuid.UUID]:
    """A user with one entry, written with the columns of the old schema."""
    user_id, event_id = uuid.uuid4(), uuid.uuid4()
    await _run(
        "INSERT INTO users (user_id, full_name, email, password_hash, role, "
        "language_preference, is_active) VALUES ($1, 'Migration', $2, 'x', 'admin', 'en', true)",
        user_id, f"{user_id}@example.com",
    )
    await _run(
        "INSERT INTO site_log_events (site_log_event_id, author_user_id, capture_client_id, "
        "capture_status) VALUES ($1, $2, $3, 'complete')",
        event_id, user_id, uuid.uuid4(),
    )
    await _run(
        "INSERT INTO site_log_event_revisions (revision_id, site_log_event_id, revision_no, "
        "body_text, actor_user_id) VALUES ($1, $2, 1, 'Synthetic', $3)",
        uuid.uuid4(), event_id, user_id,
    )
    return user_id, event_id


async def _add_record(table: str, user_id, event_id, **extra) -> uuid.UUID:
    """As the previous image writes it, plus what is named in ``extra``."""
    key = {"tasks": "task_id", "potential_variations": "potential_variation_id"}[table]
    record_id = uuid.uuid4()
    values = {
        key: record_id,
        "source_site_log_event_id": event_id,
        "source_revision_no": 1,
        "title": "Synthetic",
        "created_by_user_id": user_id,
        "create_client_id": uuid.uuid4(),
        **extra,
    }
    marks = ", ".join(f"${i}" for i in range(1, len(values) + 1))
    await _run(f"INSERT INTO {table} ({', '.join(values)}) VALUES ({marks})", *values.values())
    return record_id


async def _accepted_suggestion(user_id, event_id, kind: str, position: int, reading_id):
    candidate_id = uuid.uuid4()
    await _run(
        "INSERT INTO ai_candidates (candidate_id, reading_id, position, kind, item, wording, "
        "status, decided_at, accepted_by_user_id, final_wording) VALUES "
        "($1, $2, $3, $4, '{}', 'Synthetic', 'accepted', now(), $5, 'Synthetic')",
        candidate_id, reading_id, position, kind, user_id,
    )
    return candidate_id


async def _rows(table: str) -> list[tuple]:
    rows = await _run(f"SELECT title, origin::text AS origin, ai_candidate_id FROM {table}")
    return [tuple(r) for r in rows]


async def _assert_ai_schema() -> None:
    assert await _names("SELECT tablename FROM pg_tables WHERE schemaname='public'") >= AI_TABLES
    assert await _labels("ai_reading_status") == ["reading", "done", "failed"]
    assert await _labels("ai_candidate_kind") == ["site_log_fact", "task", "potential_variation"]
    assert await _labels("ai_candidate_status") == ["open", "accepted", "dismissed"]
    constraints = await _names("SELECT conname FROM pg_constraint")
    assert {
        "fk_ai_reading_revision", "ck_ai_reading_failed_has_reason", "ck_ai_reading_finished_at",
        "uq_ai_candidate_position", "uq_ai_candidate_accepted_by",
        "ck_ai_candidate_fact_undecided", "ck_ai_candidate_accepted_whole",
        "ck_ai_candidate_decided_at", "ck_ai_candidate_wording_not_blank",
        "ck_ai_candidate_position_ge_1",
        "uq_task_ai_candidate", "ck_task_origin_suggestion", "fk_task_accepted_suggestion",
        "uq_pv_ai_candidate", "ck_pv_origin_suggestion", "fk_pv_accepted_suggestion",
    } <= constraints
    [live] = await _run(
        "SELECT indexdef FROM pg_indexes WHERE indexname = 'uq_ai_reading_live'"
    )
    assert "UNIQUE" in live[0] and "WHERE" in live[0] and "failed" not in live[0]
    # No foreign key here deletes anything along with something else.
    assert {
        r[0].decode() if isinstance(r[0], bytes) else r[0]
        for r in await _run(
            "SELECT confdeltype::text FROM pg_constraint WHERE contype = 'f' AND "
            "conrelid::regclass::text IN ('ai_readings', 'ai_candidates') "
            "OR conname IN ('fk_task_accepted_suggestion', 'fk_pv_accepted_suggestion')"
        )
    } == {"a"}
    # Neither new table has a place for an amount or an approval.
    for table in AI_TABLES:
        for word in ("amount", "price", "cost", "approv", "sign", "authoris", "invoice"):
            assert not any(word in c for c in await _columns(table)), (table, word)


def _going_back() -> list[str]:
    """The statements as the migration's own text gives them."""
    text = MIGRATION.read_text(encoding="utf-8").split('"""')[1]
    return re.findall(r"UPDATE [^;]+;", text)


@pytest.mark.asyncio
async def test_ai_suggestions_migration_and_the_way_back(scratch_db):
    _alembic("upgrade", PREVIOUS_REVISION)
    user_id, event_id = await _seed()
    for table in RECORDS:
        await _add_record(table, user_id, event_id)

    # To this revision, not "head": later migrations have their own tests.
    _alembic("upgrade", AI_REVISION)
    await _assert_ai_schema()
    for table, origin in RECORDS.items():
        assert await _labels(origin) == ["manual", "ai_suggestion"]
        # What was there is untouched, and the previous image can go on
        # writing without knowing the new column.
        assert await _rows(table) == [("Synthetic", "manual", None)]
        await _add_record(table, user_id, event_id)
        assert await _rows(table) == [("Synthetic", "manual", None)] * 2

    reading_id = uuid.uuid4()
    await _run(
        "INSERT INTO ai_readings (reading_id, site_log_event_id, revision_no, asked_by_user_id, "
        "status, finished_at, prompt_version, prompt_sha256, model_asked) VALUES "
        "($1, $2, 1, $3, 'done', now(), 'v', 's', 'm')",
        reading_id, event_id, user_id,
    )
    for position, (table, kind) in enumerate(
        (("tasks", "task"), ("potential_variations", "potential_variation")), start=1
    ):
        candidate = await _accepted_suggestion(user_id, event_id, kind, position, reading_id)
        await _add_record(
            table, user_id, event_id, origin="ai_suggestion", ai_candidate_id=candidate
        )

    # Back to the previous image: the two statements, and it can read every
    # record again.
    statements = _going_back()
    assert len(statements) == 2
    for statement in statements:
        await _run(statement)
    for table in RECORDS:
        assert await _rows(table) == [("Synthetic", "manual", None)] * 3
    assert len(await _run("SELECT 1 FROM ai_candidates")) == 2

    _alembic("downgrade", PREVIOUS_REVISION)
    assert not AI_TABLES & await _names(
        "SELECT tablename FROM pg_tables WHERE schemaname='public'"
    )
    assert not AI_ENUMS & await _names("SELECT typname FROM pg_type WHERE typtype = 'e'")
    for table, origin in RECORDS.items():
        assert "ai_candidate_id" not in await _columns(table)
        assert len(await _run(f"SELECT 1 FROM {table} WHERE origin = 'manual'")) == 3
        # Postgres cannot take a value out of a type; unused, it does no harm.
        assert await _labels(origin) == ["manual", "ai_suggestion"]

    _alembic("upgrade", AI_REVISION)
    await _assert_ai_schema()
    for table in RECORDS:
        assert await _rows(table) == [("Synthetic", "manual", None)] * 3


@pytest.mark.asyncio
async def test_the_downgrade_by_itself_keeps_the_records(scratch_db):
    """Without the two statements first: the downgrade does the same."""
    _alembic("upgrade", AI_REVISION)
    user_id, event_id = await _seed()
    reading_id = uuid.uuid4()
    await _run(
        "INSERT INTO ai_readings (reading_id, site_log_event_id, revision_no, asked_by_user_id, "
        "status, finished_at, prompt_version, prompt_sha256, model_asked) VALUES "
        "($1, $2, 1, $3, 'done', now(), 'v', 's', 'm')",
        reading_id, event_id, user_id,
    )
    candidate = await _accepted_suggestion(user_id, event_id, "task", 1, reading_id)
    await _add_record(
        "tasks", user_id, event_id, origin="ai_suggestion", ai_candidate_id=candidate
    )
    _alembic("downgrade", PREVIOUS_REVISION)
    rows = await _run("SELECT title, origin::text FROM tasks")
    assert [tuple(r) for r in rows] == [("Synthetic", "manual")]
