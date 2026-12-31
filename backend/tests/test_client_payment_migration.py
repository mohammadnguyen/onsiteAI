"""Client payments: Alembic round trip for ``c6d7e8f9a0b1``.

Runs against its own scratch database, like the Task migration test:

    upgrade c6d7e8f9a0b1 → the three tables, checks and foreign keys are there →
    downgrade a4c5d6e7f8b9 → gone, everything else intact →
    upgrade c6d7e8f9a0b1 → there again

The downgrade is exercised here, on a disposable database, because it must
work. It is NOT a rollback step: on a real database it deletes every client
payment (see the migration's docstring).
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
SCRATCH_DB = "sitetracker_client_payment_migration_test"
SCRATCH_URL = f"postgresql+asyncpg://{PG_USER}:{PG_PASS}@{PG_HOST}:{PG_PORT}/{SCRATCH_DB}"
REVISION = "c6d7e8f9a0b1"
PREVIOUS_REVISION = "a4c5d6e7f8b9"
TABLES = ["client_payments", "client_payment_receipts", "client_payment_audit_log"]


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
    assert await _constraints("u") == {
        "uq_client_payment_create_client", "uq_client_payment_receipt_create_client",
    }
    assert {
        "ck_client_payment_name_not_blank", "ck_client_payment_amount_positive",
        "ck_client_payment_version_ge_1", "ck_client_payment_asked_pair",
        "ck_client_payment_due_not_before_asked", "ck_client_payment_removed_pair",
        "ck_client_payment_receipt_amount_positive",
        "ck_client_payment_receipt_taken_back_pair",
    } <= await _constraints("c")

    indexes = await _query(
        "SELECT indexname FROM pg_indexes WHERE tablename = ANY($1::text[])", TABLES
    )
    assert {
        "ix_client_payment_job_created", "ix_client_payment_receipt_payment",
        "ix_client_payment_audit_payment_created",
    } <= {r["indexname"] for r in indexes}

    # Every foreign key is NO ACTION: money and its history are never cascaded
    # away, and a Job or person a payment refers to cannot be hard-deleted.
    fk_rows = await _query(
        "SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent, "
        "       confdeltype::text "
        "FROM pg_constraint "
        "WHERE contype = 'f' AND conrelid::regclass::text = ANY($1::text[])",
        TABLES,
    )
    assert sorted((r["child"], r["parent"], r["confdeltype"]) for r in fk_rows) == sorted([
        ("client_payments", "jobs", "a"),
        ("client_payments", "users", "a"),  # created by
        ("client_payments", "users", "a"),  # removed by
        ("client_payment_receipts", "client_payments", "a"),
        ("client_payment_receipts", "users", "a"),  # recorded by
        ("client_payment_receipts", "users", "a"),  # taken back by
        ("client_payment_audit_log", "client_payments", "a"),
        ("client_payment_audit_log", "users", "a"),
    ])

    defaults = await _query(
        "SELECT table_name, column_default FROM information_schema.columns "
        "WHERE column_name = 'tenant_id' AND table_name = ANY($1::text[])",
        TABLES,
    )
    assert {r["table_name"] for r in defaults} == set(TABLES)
    assert all("00000000-0000-0000-0000-000000000001" in r["column_default"] for r in defaults)


@pytest.mark.asyncio
async def test_client_payment_migration_round_trip(scratch_db):
    up = _alembic("upgrade", REVISION)
    assert up.returncode == 0, f"upgrade failed:\n{up.stdout}\n{up.stderr}"
    assert await _version() == REVISION
    await _assert_schema()

    down = _alembic("downgrade", PREVIOUS_REVISION)
    assert down.returncode == 0, f"downgrade failed:\n{down.stdout}\n{down.stderr}"
    assert await _version() == PREVIOUS_REVISION
    tables = await _tables()
    assert not set(TABLES) & tables
    assert {"jobs", "users", "tasks", "potential_variations", "site_log_events"} <= tables

    again = _alembic("upgrade", REVISION)
    assert again.returncode == 0, f"re-upgrade failed:\n{again.stdout}\n{again.stderr}"
    assert await _version() == REVISION
    await _assert_schema()
