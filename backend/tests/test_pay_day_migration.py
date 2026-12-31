"""Pay day: Alembic round trip for ``d7e8f9a0b1c2``.

Runs against its own scratch database, like the client payment migration test:

    upgrade d7e8f9a0b1c2 → the five tables, checks and foreign keys are there →
    downgrade c6d7e8f9a0b1 → gone, everything else intact →
    upgrade d7e8f9a0b1c2 → there again

The downgrade is exercised here, on a disposable database, because it must
work. It is NOT a rollback step: on a real database it deletes every recorded
wage payment (see the migration's docstring).
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import asyncpg
import pytest
import pytest_asyncio

BACKEND_DIR = Path(__file__).resolve().parent.parent
PG_HOST, PG_PORT = "localhost", 5433
PG_USER = PG_PASS = "sitetracker"
SCRATCH_DB = "sitetracker_pay_day_migration_test"
SCRATCH_URL = f"postgresql+asyncpg://{PG_USER}:{PG_PASS}@{PG_HOST}:{PG_PORT}/{SCRATCH_DB}"
REVISION = "d7e8f9a0b1c2"
PREVIOUS_REVISION = "c6d7e8f9a0b1"
TABLES = [
    "pay_day_settings", "pay_day_workers", "worker_payments", "worker_payment_days",
    "pay_day_audit_log",
]


def _alembic(*args: str) -> subprocess.CompletedProcess:
    env = dict(os.environ)
    env["DATABASE_URL"] = SCRATCH_URL
    env.pop("ENVIRONMENT", None)
    env.setdefault("APP_ENV", "test")
    return subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=BACKEND_DIR, env=env, capture_output=True, text=True, timeout=300,
    )


async def _admin_conn() -> asyncpg.Connection:
    # Only used to create and drop the scratch database itself.
    return await asyncpg.connect(
        host=PG_HOST, port=PG_PORT, user=PG_USER, password=PG_PASS, database="sitetracker_test"
    )


@pytest_asyncio.fixture
async def scratch_db():
    conn = await _admin_conn()
    try:
        await conn.execute(f'DROP DATABASE IF EXISTS "{SCRATCH_DB}"')
        await conn.execute(f'CREATE DATABASE "{SCRATCH_DB}"')
    finally:
        await conn.close()
    yield
    conn = await _admin_conn()
    try:
        await conn.execute(f'DROP DATABASE IF EXISTS "{SCRATCH_DB}"')
    finally:
        await conn.close()


async def _query(sql: str, *args):
    conn = await asyncpg.connect(
        host=PG_HOST, port=PG_PORT, user=PG_USER, password=PG_PASS, database=SCRATCH_DB
    )
    try:
        return await conn.fetch(sql, *args)
    finally:
        await conn.close()


async def _tables() -> set[str]:
    rows = await _query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")
    return {r["tablename"] for r in rows}


async def _version() -> str:
    [row] = await _query("SELECT version_num FROM alembic_version")
    return row["version_num"]


async def _constraints(kind: str) -> set[str]:
    rows = await _query(
        "SELECT conname FROM pg_constraint "
        "WHERE contype = $1::\"char\" AND conrelid::regclass::text = ANY($2::text[])",
        kind.encode(), TABLES,
    )
    return {r["conname"] for r in rows}


async def _assert_schema() -> None:
    assert set(TABLES) <= await _tables()
    assert await _constraints("u") == {"uq_worker_payment_create_client"}
    assert {
        "ck_pay_day_settings_frequency", "ck_pay_day_settings_up_to",
        "ck_pay_day_settings_version_ge_1", "ck_worker_payment_amount_positive",
        "ck_worker_payment_taken_back_pair",
    } <= await _constraints("c")

    rows = await _query(
        "SELECT indexname, indexdef FROM pg_indexes WHERE tablename = ANY($1::text[])", TABLES
    )
    indexes = {r["indexname"]: r["indexdef"] for r in rows}
    assert {
        "ix_worker_payment_pay_day", "ix_worker_payment_day_payment",
        "ix_pay_day_audit_created", "ix_pay_day_audit_payment",
    } <= set(indexes)
    # One payment per worker and pay day, one payment per attendance record;
    # what was taken back does not stand in the way.
    one_each = indexes["uq_worker_payment_worker_pay_day"]
    assert "UNIQUE" in one_each and one_each.endswith("WHERE (taken_back_at IS NULL)")
    one_record = indexes["uq_worker_payment_day_entry"]
    assert "UNIQUE" in one_record and one_record.endswith("WHERE counts")

    # NO ACTION everywhere, so nothing paid is cascaded away. Only the link to
    # the attendance is emptied: deleting attendance works as before.
    fk_rows = await _query(
        "SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent, "
        "       confdeltype::text "
        "FROM pg_constraint "
        "WHERE contype = 'f' AND conrelid::regclass::text = ANY($1::text[])",
        TABLES,
    )
    assert sorted((r["child"], r["parent"], r["confdeltype"]) for r in fk_rows) == sorted([
        ("pay_day_settings", "users", "a"),
        ("pay_day_workers", "workers", "a"),
        ("pay_day_workers", "users", "a"),
        ("worker_payments", "workers", "a"),
        ("worker_payments", "users", "a"),  # recorded by
        ("worker_payments", "users", "a"),  # taken back by
        ("worker_payment_days", "worker_payments", "a"),
        ("worker_payment_days", "labour_entries", "n"),
        ("pay_day_audit_log", "users", "a"),
        ("pay_day_audit_log", "workers", "a"),
        ("pay_day_audit_log", "worker_payments", "a"),
    ])

    defaults = await _query(
        "SELECT table_name, column_default FROM information_schema.columns "
        "WHERE column_name = 'tenant_id' AND table_name = ANY($1::text[])",
        TABLES,
    )
    assert {r["table_name"] for r in defaults} == set(TABLES) - {"worker_payment_days"}
    assert all("00000000-0000-0000-0000-000000000001" in r["column_default"] for r in defaults)


@pytest.mark.asyncio
async def test_pay_day_migration_round_trip(scratch_db):
    up = _alembic("upgrade", REVISION)
    assert up.returncode == 0, f"upgrade failed:\n{up.stdout}\n{up.stderr}"
    assert await _version() == REVISION
    await _assert_schema()

    down = _alembic("downgrade", PREVIOUS_REVISION)
    assert down.returncode == 0, f"downgrade failed:\n{down.stdout}\n{down.stderr}"
    assert await _version() == PREVIOUS_REVISION
    tables = await _tables()
    assert not set(TABLES) & tables
    assert {"workers", "labour_entries", "users", "client_payments", "expenses"} <= tables

    again = _alembic("upgrade", REVISION)
    assert again.returncode == 0, f"re-upgrade failed:\n{again.stdout}\n{again.stderr}"
    assert await _version() == REVISION
    await _assert_schema()
