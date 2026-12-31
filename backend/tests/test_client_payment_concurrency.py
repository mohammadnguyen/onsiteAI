"""Client payments: two requests at the same moment, on a real database.

The rollback harness shares one connection, so it cannot show one request
waiting for another. As in the Task concurrency tests, these build their own
scratch database and hold the first request at a controlled point: its change
written, not yet committed, its locks still held.

* The same "add" twice makes one payment, whatever becomes of the first one.
* Two people recording the money they both see in the bank: the second one is
  told that the payment was changed or, when they put it on another line of the
  Job, that this amount is there already, and the money counts once.

Made-up rows only; the database is dropped afterwards.
"""

from __future__ import annotations

import asyncio
import contextlib
import os
import subprocess
import sys
import uuid
from decimal import Decimal
from pathlib import Path

import asyncpg
import pytest
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.security import hash_password
from app.core.sydney import sydney_today
from app.models import ClientPayment, ClientPaymentAuditLog, ClientPaymentReceipt, Job
from app.models.user import LanguageCode, User, UserRole
from app.services import client_payments as payment_svc

pytestmark = pytest.mark.asyncio

BACKEND_DIR = Path(__file__).resolve().parent.parent
PG_HOST, PG_PORT = "localhost", 5433
PG_USER = PG_PASS = "sitetracker"
SCRATCH_DB = "sitetracker_client_payment_concurrency_test"
SCRATCH_URL = f"postgresql+asyncpg://{PG_USER}:{PG_PASS}@{PG_HOST}:{PG_PORT}/{SCRATCH_DB}"


async def _admin_conn():
    # Only used to create and drop the scratch database itself.
    return await asyncpg.connect(
        host=PG_HOST, port=PG_PORT, user=PG_USER, password=PG_PASS, database="sitetracker_test"
    )


@pytest.fixture(scope="module")
async def engine():
    conn = await _admin_conn()
    try:
        await conn.execute(f'DROP DATABASE IF EXISTS "{SCRATCH_DB}"')
        await conn.execute(f'CREATE DATABASE "{SCRATCH_DB}"')
    finally:
        await conn.close()
    env = {**os.environ, "DATABASE_URL": SCRATCH_URL}
    env.pop("ENVIRONMENT", None)
    env.setdefault("APP_ENV", "test")
    up = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=BACKEND_DIR, env=env, capture_output=True, text=True, timeout=300,
    )
    assert up.returncode == 0, f"upgrade failed:\n{up.stdout}\n{up.stderr}"
    eng = create_async_engine(SCRATCH_URL, pool_size=6, max_overflow=4)
    yield eng
    await eng.dispose()
    conn = await _admin_conn()
    try:
        await conn.execute(f'DROP DATABASE IF EXISTS "{SCRATCH_DB}"')
    finally:
        await conn.close()


@pytest.fixture
def factory(engine):
    return async_sessionmaker(engine, expire_on_commit=False)


@pytest.fixture
async def scene(factory):
    """Two admins and a Job, committed, so every connection sees them."""
    tag = uuid.uuid4().hex[:8]
    first, second = (
        User(
            user_id=uuid.uuid4(), full_name=f"admin-{n}", email=f"admin-{n}-{tag}@example.com",
            password_hash=hash_password("x"), role=UserRole.admin,
            language_preference=LanguageCode.en, is_active=True,
        )
        for n in (1, 2)
    )
    async with factory() as s:
        s.add_all([first, second])
        await s.flush()
        job = Job(job_id=uuid.uuid4(), job_name=f"Job {tag}", created_by=first.user_id)
        s.add(job)
        await s.commit()
    return first, second, job.job_id


class _HeldSession(AsyncSession):
    """The first request's session: its commit stops at a gate. Released, it
    commits, or with ``fail`` rolls back as a request that dies would."""

    def __init__(self, *a, fail: bool = False, **k):
        super().__init__(*a, **k)
        self.fail = fail
        self.reached = asyncio.Event()
        self.release = asyncio.Event()

    async def commit(self):
        self.reached.set()
        await self.release.wait()
        if self.fail:
            await super().rollback()
            raise ConnectionResetError("the request died before committing")
        await super().commit()


@contextlib.asynccontextmanager
async def _connection(engine):
    async with engine.connect() as conn:
        pid = (await conn.execute(text("select pg_backend_pid()"))).scalar_one()
        await conn.commit()
        yield conn, pid


@contextlib.asynccontextmanager
async def _held(task: asyncio.Task, session: _HeldSession):
    """Never strand the held request: a failed assertion would leave it on a
    checked-out connection, and the database could not be dropped."""
    try:
        yield
    finally:
        session.release.set()
        if not task.done():
            with contextlib.suppress(Exception):
                await asyncio.wait_for(task, timeout=30)


async def _until_waiting(engine, pid: int) -> None:
    for _ in range(100):
        async with engine.connect() as conn:
            waiting = (
                await conn.execute(
                    text("select count(*) from pg_locks where not granted and pid = :pid"),
                    {"pid": pid},
                )
            ).scalar_one()
        if waiting:
            return
        await asyncio.sleep(0.05)
    raise AssertionError("the second request never waited for the first one")


async def _count(factory, model, *where) -> int:
    async with factory() as s:
        q = select(func.count()).select_from(model).where(*where)
        return (await s.execute(q)).scalar_one()


@pytest.mark.parametrize("first_one_commits", [True, False])
async def test_the_same_add_twice_makes_one_payment(engine, factory, scene, first_one_commits):
    admin, _, job_id = scene
    key = uuid.uuid4()
    args = dict(
        user=admin, job_id=job_id, create_client_id=key, name="Frame",
        amount=Decimal("27500"), expected_on=None,
    )

    async with _connection(engine) as (c1, _), _connection(engine) as (c2, pid2):
        db1 = _HeldSession(bind=c1, expire_on_commit=False, fail=not first_one_commits)
        original = asyncio.create_task(payment_svc.create_payment(db1, **args))
        async with _held(original, db1):
            await asyncio.wait_for(db1.reached.wait(), timeout=10)

            async def resend():
                async with AsyncSession(bind=c2, expire_on_commit=False) as s:
                    return await payment_svc.create_payment(s, **args)

            second = asyncio.create_task(resend())
            await _until_waiting(engine, pid2)
            assert not second.done()
            db1.release.set()
            if first_one_commits:
                made = await asyncio.wait_for(original, timeout=30)
            else:
                with pytest.raises(ConnectionResetError):
                    await asyncio.wait_for(original, timeout=30)
            resent = await asyncio.wait_for(second, timeout=30)

    assert resent.created is not first_one_commits
    if first_one_commits:
        assert resent.view.payment.client_payment_id == made.view.payment.client_payment_id
    assert await _count(factory, ClientPayment, ClientPayment.create_client_id == key) == 1
    payment_id = resent.view.payment.client_payment_id
    assert await _count(
        factory, ClientPaymentAuditLog, ClientPaymentAuditLog.client_payment_id == payment_id
    ) == 1


@pytest.mark.parametrize("on_another_line", [False, True])
@pytest.mark.parametrize("first_one_commits", [True, False])
async def test_the_same_money_recorded_by_two_people_counts_once(
    engine, factory, scene, first_one_commits, on_another_line
):
    one, two, job_id = scene
    payments = []
    for name in ("Frame", "Extra work"):
        async with factory() as s:
            added = await payment_svc.create_payment(
                s, user=one, job_id=job_id, create_client_id=uuid.uuid4(), name=name,
                amount=Decimal("27500"), expected_on=None,
            )
        payments.append(added.view.payment)
    # Both have the same list in front of them and see the same transfer in the
    # bank. All of them are at the version they were made with.
    args = dict(expected_version=1, amount=Decimal("5000"), received_on=sydney_today())
    first_line = payments[0].client_payment_id
    second_line = payments[on_another_line].client_payment_id

    async with _connection(engine) as (c1, _), _connection(engine) as (c2, pid2):
        db1 = _HeldSession(bind=c1, expire_on_commit=False, fail=not first_one_commits)
        first = asyncio.create_task(
            payment_svc.record_receipt(
                db1, user=one, payment_id=first_line, create_client_id=uuid.uuid4(), **args
            )
        )
        async with _held(first, db1):
            await asyncio.wait_for(db1.reached.wait(), timeout=10)

            async def by_the_other():
                async with AsyncSession(bind=c2, expire_on_commit=False) as s:
                    return await payment_svc.record_receipt(
                        s, user=two, payment_id=second_line,
                        create_client_id=uuid.uuid4(), **args
                    )

            second = asyncio.create_task(by_the_other())
            await _until_waiting(engine, pid2)
            assert not second.done()
            db1.release.set()
            if first_one_commits:
                await asyncio.wait_for(first, timeout=30)
                with pytest.raises(
                    payment_svc.ClientPaymentLooksRecorded
                    if on_another_line else payment_svc.ClientPaymentChanged
                ):
                    await asyncio.wait_for(second, timeout=30)
            else:
                with pytest.raises(ConnectionResetError):
                    await asyncio.wait_for(first, timeout=30)
                # Nothing was recorded, so this one is the first.
                assert (await asyncio.wait_for(second, timeout=30)).created is True

    async with factory() as s:
        on_job = await payment_svc.list_for_job(s, job_id)
    assert (on_job.received, on_job.not_asked) == (Decimal("5000.00"), Decimal("50000.00"))
    recorded = first_line if first_one_commits else second_line
    versions = {v.payment.client_payment_id: v.payment.version for v in on_job.payments}
    assert versions == {
        p.client_payment_id: 2 if p.client_payment_id == recorded else 1 for p in payments
    }
    assert await _count(
        factory, ClientPaymentReceipt,
        ClientPaymentReceipt.client_payment_id.in_([p.client_payment_id for p in payments]),
    ) == 1
