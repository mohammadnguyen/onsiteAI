"""Pay day: two requests at the same moment, on a real database.

The rollback harness shares one connection, so it cannot show one request
waiting for another. As in the client payment concurrency tests, these build
their own scratch database and hold the first request at a controlled point:
its change written, not yet committed, its locks still held.

* The same request twice, or two people marking the same worker: one payment.
* Attendance changed or deleted while it is being paid: either the change
  comes first and the payment is refused, or the payment comes first and says
  afterwards that its attendance was changed. Never paid as something it was
  not.
* Pay day switched off while somebody is being marked as paid.

Made-up rows only; the database is dropped afterwards.
"""

from __future__ import annotations

import asyncio
import contextlib
import os
import subprocess
import sys
import uuid
from datetime import timedelta
from decimal import Decimal
from pathlib import Path

import asyncpg
import pytest
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.security import hash_password
from app.core.sydney import sydney_today
from app.models import Job, JobStatus, LabourEntry, PayDayAuditLog, Worker, WorkerPayment
from app.models.pay_day import PayFrequency, PayUpTo
from app.models.user import LanguageCode, User, UserRole
from app.schemas.labour import LabourBatchItem
from app.services import labour as labour_svc
from app.services import pay_day as pay_day_svc

pytestmark = pytest.mark.asyncio

BACKEND_DIR = Path(__file__).resolve().parent.parent
PG_HOST, PG_PORT = "localhost", 5433
PG_USER = PG_PASS = "sitetracker"
SCRATCH_DB = "sitetracker_pay_day_concurrency_test"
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


class Scene:
    """Two admins, and Ana, who worked yesterday, and on two Jobs the day
    before. Pay day is today, for everything up to today."""

    def __init__(self, factory):
        self.factory = factory
        self.today = sydney_today()

    async def build(self):
        tag = uuid.uuid4().hex[:8]
        self.one, self.two = (
            User(
                user_id=uuid.uuid4(), full_name=f"admin-{n}", email=f"admin-{n}-{tag}@example.com",
                password_hash=hash_password("x"), role=UserRole.admin,
                language_preference=LanguageCode.en, is_active=True,
            )
            for n in (1, 2)
        )
        async with self.factory() as s:
            # Pay day has one row of settings, so what the last test left goes.
            await s.execute(text(
                "TRUNCATE pay_day_audit_log, worker_payment_days, worker_payments, "
                "pay_day_workers, pay_day_settings, labour_entries"
            ))
            s.add_all([self.one, self.two])
            await s.flush()
            self.job, self.other_job = (
                Job(
                    job_id=uuid.uuid4(), job_name=f"Job {n} {tag}", status=JobStatus.active,
                    created_by=self.one.user_id,
                )
                for n in (1, 2)
            )
            self.ana = Worker(
                worker_id=uuid.uuid4(), display_name="Ana", hourly_rate=Decimal("50"),
                is_active=True, created_by=self.one.user_id,
            )
            s.add_all([self.job, self.other_job, self.ana])
            await s.flush()
            await self.attendance(1, "8")(s)
            for job in (self.job, self.other_job):
                await self.attendance(2, "4", part="0.5", job=job)(s)
            await pay_day_svc.save_settings(
                s, user=self.one, expected_version=0, frequency=PayFrequency.weekly,
                next_pay_day=self.today, up_to=PayUpTo.pay_day, counted_from=None,
            )
            self.line = (await pay_day_svc.overview(s)).list.open[0]
        return self

    def attendance(self, days_ago, hours, *, part="1.0", job=None):
        async def save(db):
            await labour_svc.batch_upsert_entries(
                db, current_user=self.one, job_id=(job or self.job).job_id,
                work_date=self.today - timedelta(days=days_ago),
                items=[LabourBatchItem(
                    worker_id=self.ana.worker_id, day_fraction=part, hours=hours
                )],
            )
            await db.commit()

        return save

    async def delete_a_day(self, db):
        await labour_svc.delete_entry(
            db, current_user=self.one, entry_id=self.line.records[-1].entry_id
        )
        await db.commit()

    def pay(self, user, key=None):
        item = pay_day_svc.Paid(
            create_client_id=key or uuid.uuid4(), worker_id=self.ana.worker_id,
            seen=self.line.seen, amount=Decimal("800"),
        )
        return lambda db: pay_day_svc.record_payments(
            db, user=user, pay_day=self.today, paid_on=self.today, items=[item]
        )

    async def turn_off(self, db):
        await pay_day_svc.turn_off(db, user=self.two, expected_version=1)

    async def count(self, model) -> int:
        async with self.factory() as s:
            return (await s.execute(select(func.count()).select_from(model))).scalar_one()

    async def now(self) -> pay_day_svc.Overview:
        async with self.factory() as s:
            return await pay_day_svc.overview(s)


@pytest.fixture
async def scene(engine):
    return await Scene(async_sessionmaker(engine, expire_on_commit=False)).build()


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


async def _race(engine, first, second, *, first_one_commits=True) -> list:
    """``first`` up to its commit, then ``second`` until it waits for it, then
    both to their end. What each returned or raised."""
    async with _connection(engine) as (c1, _), _connection(engine) as (c2, pid2):
        db1 = _HeldSession(bind=c1, expire_on_commit=False, fail=not first_one_commits)
        one = asyncio.create_task(first(db1))
        tasks = [one]
        try:
            await asyncio.wait_for(db1.reached.wait(), timeout=10)

            async def run_second():
                async with AsyncSession(bind=c2, expire_on_commit=False) as s:
                    return await second(s)

            tasks.append(asyncio.create_task(run_second()))
            await _until_waiting(engine, pid2)
            assert not tasks[1].done()
        finally:
            # Never strand a request on a checked-out connection: the database
            # could not be dropped.
            db1.release.set()
            ended = await asyncio.wait_for(
                asyncio.gather(*tasks, return_exceptions=True), timeout=30
            )
    assert isinstance(ended[0], ConnectionResetError) is not first_one_commits, ended[0]
    return ended


@pytest.mark.parametrize("first_one_commits", [True, False])
async def test_the_same_request_twice(engine, scene, first_one_commits):
    key = uuid.uuid4()
    first, resent = await _race(
        engine, scene.pay(scene.one, key), scene.pay(scene.one, key),
        first_one_commits=first_one_commits,
    )
    # True: recorded by this one.
    assert (first is True, resent) == (first_one_commits, not first_one_commits)
    assert await scene.count(WorkerPayment) == 1
    # The settings, and one payment.
    assert await scene.count(PayDayAuditLog) == 2


@pytest.mark.parametrize("first_one_commits", [True, False])
async def test_two_people_mark_the_same_worker(engine, scene, first_one_commits):
    _, second = await _race(
        engine, scene.pay(scene.one), scene.pay(scene.two), first_one_commits=first_one_commits
    )
    if first_one_commits:
        assert isinstance(second, pay_day_svc.PayDayListChanged)
    else:
        assert second is True
    assert await scene.count(WorkerPayment) == 1


@pytest.mark.parametrize("change", ["hours", "deleted"])
@pytest.mark.parametrize("first_one_commits", [True, False])
async def test_attendance_is_changed_and_then_paid(engine, scene, first_one_commits, change):
    write = scene.attendance(1, "4") if change == "hours" else scene.delete_a_day
    _, paid = await _race(
        engine, write, scene.pay(scene.one), first_one_commits=first_one_commits
    )
    if first_one_commits:
        assert isinstance(paid, pay_day_svc.PayDayListChanged)
        assert await scene.count(WorkerPayment) == 0
        [line] = (await scene.now()).list.open
        assert line.cost == (Decimal("600.00") if change == "hours" else Decimal("400.00"))
    else:
        assert paid is True


@pytest.mark.parametrize("change", ["hours", "deleted"])
async def test_attendance_is_paid_and_then_changed(engine, scene, change):
    write = scene.attendance(1, "4") if change == "hours" else scene.delete_a_day
    first, changed = await _race(engine, scene.pay(scene.one), write)
    assert (first, changed) == (True, None)
    async with scene.factory() as s:
        [view], _ = await pay_day_svc.history(s, before=None)
    assert (view.payment.attendance_cost, view.hours, view.changed) == (
        Decimal("800.00"), Decimal("16.00"), True,
    )
    assert await scene.count(LabourEntry) == (3 if change == "hours" else 2)


async def test_switched_off_while_somebody_is_marked_as_paid(engine, scene):
    _, paid = await _race(engine, scene.turn_off, scene.pay(scene.one))
    assert isinstance(paid, pay_day_svc.PayDayListChanged)
    assert await scene.count(WorkerPayment) == 0


async def test_somebody_is_marked_as_paid_while_it_is_switched_off(engine, scene):
    paid, _ = await _race(engine, scene.pay(scene.one), scene.turn_off)
    assert paid is True
    now = await scene.now()
    assert (now.list, now.before.people) == (None, 1)
