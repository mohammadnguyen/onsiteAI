"""AI suggestions when things happen at the same moment, on a real database.

The rollback harness shares one connection, so it can neither show one
request waiting for another nor whether a request holds a connection. These
tests build their own scratch database (``alembic upgrade head``, like the
Task and flag concurrency tests) and run real sessions side by side:

* two taps, one call;
* no database connection held while the model answers, and the server goes on
  answering others meanwhile;
* an answer that comes after its reading was given up;
* an entry corrected or withdrawn at the moment it is read;
* two "Add" for one suggestion, and "Add" together with "No".

Synthetic rows only; the database is dropped afterwards.
"""

from __future__ import annotations

import asyncio
import contextlib
import os
import subprocess
import sys
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

import asyncpg
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app import database
from app.api.suggestions import get_reader
from app.main import app
from app.models import (
    AiCandidate,
    AiReading,
    CaptureEligibilityTransition,
    Task,
    TaskAuditLog,
)
from app.services import site_log as site_log_svc
from app.services import suggestions as suggestion_svc
from app.services import tasks as task_svc
from tests.support.suggestions import TASK, StandIn, auth, mk_entry, mk_user, reply, switch

pytestmark = pytest.mark.asyncio

BACKEND_DIR = Path(__file__).resolve().parent.parent
PG_HOST, PG_PORT = "localhost", 5433
PG_USER = PG_PASS = "sitetracker"
SCRATCH_DB = "sitetracker_ai_concurrency_test"
SCRATCH_URL = f"postgresql+asyncpg://{PG_USER}:{PG_PASS}@{PG_HOST}:{PG_PORT}/{SCRATCH_DB}"


async def _recreate(create: bool) -> None:
    # sitetracker_test is only used to create and drop the scratch database.
    conn = await asyncpg.connect(
        host=PG_HOST, port=PG_PORT, user=PG_USER, password=PG_PASS, database="sitetracker_test"
    )
    try:
        await conn.execute(f'DROP DATABASE IF EXISTS "{SCRATCH_DB}"')
        if create:
            await conn.execute(f'CREATE DATABASE "{SCRATCH_DB}"')
    finally:
        await conn.close()


@pytest.fixture(scope="module")
async def engine():
    await _recreate(True)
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
    await _recreate(False)


@pytest.fixture
def factory(engine):
    return async_sessionmaker(engine, expire_on_commit=False)


@pytest.fixture(autouse=True)
def trial_on(monkeypatch):
    switch(monkeypatch)


@pytest.fixture
async def scene(factory):
    """A contributor and an entry they wrote, committed."""
    async with factory() as s:
        author = await mk_user(s)
        entry = await mk_entry(s, author)
        await s.commit()
    return author, entry.site_log_event_id


@pytest.fixture
async def http(factory, monkeypatch):
    """The app as it runs: its own sessions, on the scratch database."""
    monkeypatch.setattr(database, "get_sessionmaker", lambda: factory)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client
    app.dependency_overrides.pop(get_reader, None)


class Gate:
    """A point where something stops until the test lets it go on."""

    def __init__(self) -> None:
        self.reached = asyncio.Event()
        self.open = asyncio.Event()

    async def __call__(self) -> None:
        self.reached.set()
        await self.open.wait()

    async def is_reached(self) -> None:
        await asyncio.wait_for(self.reached.wait(), timeout=10)


class HeldSession(AsyncSession):
    """A request held just before its first commit: everything written,
    nothing visible, every lock taken. With ``fail`` it then rolls back, as a
    request that dies before committing would."""

    def __init__(self, *args, gate: Gate, fail: bool = False, **kwargs):
        super().__init__(*args, **kwargs)
        self.gate, self.fail = gate, fail

    async def commit(self):
        gate, self.gate = self.gate, None
        if gate is not None:
            await gate()
            if self.fail:
                await super().rollback()
                raise ConnectionResetError("the request died before committing")
        await super().commit()


async def _until_one_waits_for_a_lock(engine) -> None:
    q = text(
        "select count(*) from pg_stat_activity where datname = :db and wait_event_type = 'Lock'"
    )
    for _ in range(100):
        async with engine.connect() as conn:
            if (await conn.execute(q, {"db": SCRATCH_DB})).scalar_one() > 0:
                return
        await asyncio.sleep(0.05)
    raise AssertionError("nobody ever waited for a lock")


@contextlib.asynccontextmanager
async def _running(coroutine, *gates: Gate):
    """Never leave a held request behind, whatever the test does."""
    task = asyncio.create_task(coroutine)
    try:
        yield task
    finally:
        for gate in gates:
            gate.open.set()
        if not task.done():
            with contextlib.suppress(Exception):
                await asyncio.wait_for(task, timeout=30)


async def _ask(factory, user, event_id, model):
    async with factory() as s:
        return await suggestion_svc.ask(s, user=user, event_id=event_id, read=model)


async def _all(factory, model, *where):
    async with factory() as s:
        return list((await s.execute(select(model).where(*where))).scalars().all())


async def _count(factory, model, *where) -> int:
    async with factory() as s:
        q = select(func.count()).select_from(model).where(*where)
        return (await s.execute(q)).scalar_one()


async def _make_old(factory, event_id) -> None:
    async with factory() as s:
        await s.execute(
            update(AiReading)
            .where(AiReading.site_log_event_id == event_id, AiReading.status == "reading")
            .values(asked_at=datetime.now(UTC) - timedelta(minutes=3))
        )
        await s.commit()


# --------------------------------------------------------------- reading


async def test_two_taps_at_the_same_moment_are_one_call(engine, factory, scene):
    author, event_id = scene
    model, claiming, calling = StandIn(), Gate(), Gate()
    model.meanwhile = calling

    async def first_tap():
        async with HeldSession(bind=engine, expire_on_commit=False, gate=claiming) as s:
            return await suggestion_svc.ask(s, user=author, event_id=event_id, read=model)

    async with _running(first_tap(), claiming, calling) as first:
        # Held with its reading written but not committed.
        await claiming.is_reached()
        async with _running(_ask(factory, author, event_id, model), claiming, calling) as second:
            await _until_one_waits_for_a_lock(engine)
            assert not second.done()
            claiming.open.set()
            await calling.is_reached()
            # The second finds the first one's reading and does not wait.
            view = await asyncio.wait_for(second, timeout=10)
            assert view.state is suggestion_svc.ReadingState.reading
            assert not first.done()
        calling.open.set()
        view = await asyncio.wait_for(first, timeout=10)
        assert view.state is suggestion_svc.ReadingState.read and len(view.suggestions) == 3
    assert len(model.sent) == 1
    assert await _count(factory, AiReading, AiReading.site_log_event_id == event_id) == 1


async def test_two_people_at_the_same_moment_mark_the_entry_once(engine, factory, scene):
    author, event_id = scene
    async with factory() as s:
        admin = await mk_user(s, role="admin")
        await s.commit()
    model = StandIn()
    views = await asyncio.gather(
        *(_ask(factory, user, event_id, model) for user in (author, admin))
    )
    assert [v.state.value for v in views] == ["read", "read"] and len(model.sent) == 2
    moved = await _all(
        factory, CaptureEligibilityTransition,
        CaptureEligibilityTransition.site_log_event_id == event_id,
    )
    assert sorted(t.transition_no for t in moved) == [1, 2]


async def test_while_the_model_answers_the_server_is_free(engine, factory, scene, http):
    """Through the app itself, the sign-in included."""
    author, event_id = scene
    model, calling = StandIn(), Gate()
    model.meanwhile = calling
    app.dependency_overrides[get_reader] = lambda: model
    url = f"/site-log-events/{event_id}/suggestions"
    async with _running(http.post(url, headers=auth(author)), calling) as asking:
        await calling.is_reached()
        assert engine.pool.checkedout() == 0
        assert (await http.get("/healthz")).status_code == 200
        r = await http.get(url, headers=auth(author))
        assert r.status_code == 200 and r.json()["state"] == "reading"
        assert engine.pool.checkedout() == 0
        assert not asking.done()
        calling.open.set()
        r = await asyncio.wait_for(asking, timeout=10)
    assert r.status_code == 200 and r.json()["state"] == "read"
    assert engine.pool.checkedout() == 0


async def test_an_answer_after_its_reading_was_given_up(factory, scene):
    author, event_id = scene
    slow, calling, quick = StandIn(), Gate(), StandIn()
    slow.meanwhile = calling
    quick.answers = reply({**TASK, "summary": "From the second reading"})
    async with _running(_ask(factory, author, event_id, slow), calling) as first:
        await calling.is_reached()
        await _make_old(factory, event_id)
        second = await _ask(factory, author, event_id, quick)
        assert [s.candidate.wording for s in second.suggestions] == ["From the second reading"]
        calling.open.set()
        late = await asyncio.wait_for(first, timeout=10)
    # The first request answers with what counts, not with what it got.
    assert [s.candidate.wording for s in late.suggestions] == ["From the second reading"]
    readings = await _all(factory, AiReading, AiReading.site_log_event_id == event_id)
    assert sorted((r.status.value, r.failure_reason) for r in readings) == [
        ("done", None), ("failed", "given_up"),
    ]
    ids = [r.reading_id for r in readings]
    assert await _count(factory, AiCandidate, AiCandidate.reading_id.in_(ids)) == 1


async def test_an_answer_just_being_stored_is_waited_for(engine, factory, scene):
    """The reading looks given up, but its answer is there and on its way
    into the database: no second call."""
    author, event_id = scene
    first_model, second_model = StandIn(), StandIn()
    calling, storing = Gate(), Gate()
    first_model.meanwhile = calling

    async def slow():
        async with factory() as s:
            async def hold_the_next_commit():
                await calling()
                original = s.commit

                async def held():
                    s.commit = original
                    await storing()
                    await original()

                s.commit = held

            first_model.meanwhile = hold_the_next_commit
            return await suggestion_svc.ask(
                s, user=author, event_id=event_id, read=first_model
            )

    async with _running(slow(), calling, storing) as first:
        await calling.is_reached()
        await _make_old(factory, event_id)
        calling.open.set()
        await storing.is_reached()
        async with _running(
            _ask(factory, author, event_id, second_model), calling, storing
        ) as second:
            await _until_one_waits_for_a_lock(engine)
            storing.open.set()
            view = await asyncio.wait_for(second, timeout=10)
        await asyncio.wait_for(first, timeout=10)
    assert view.state is suggestion_svc.ReadingState.read and len(view.suggestions) == 3
    assert second_model.sent == []


# ------------------------------------------- read and changed at once


async def _change(session: AsyncSession, user, event_id, text: str | None):
    """Correct the entry, or withdraw it (no text)."""
    async with session as s:
        return await site_log_svc.add_revision(
            s, user=user, event_id=event_id, expected_revision_no=1, reason="race",
            body_text=text, withdrawn=text is None, max_bytes=10_000,
        )


@pytest.mark.parametrize("corrected", ["Slab not poured after all", None])
async def test_a_change_just_being_saved_is_waited_for(engine, factory, scene, corrected):
    """The old text never leaves once a newer version is on its way."""
    author, event_id = scene
    model, saving = StandIn(), Gate()
    held = HeldSession(bind=engine, expire_on_commit=False, gate=saving)
    async with _running(_change(held, author, event_id, corrected), saving):
        await saving.is_reached()
        async with _running(_ask(factory, author, event_id, model), saving) as asking:
            await _until_one_waits_for_a_lock(engine)
            saving.open.set()
            if corrected is None:
                with pytest.raises(site_log_svc.SiteLogWithdrawn):
                    await asyncio.wait_for(asking, timeout=10)
            else:
                await asyncio.wait_for(asking, timeout=10)
    readings = await _all(factory, AiReading, AiReading.site_log_event_id == event_id)
    if corrected is None:
        assert model.sent == [] and readings == []
    else:
        assert [r.revision_no for r in readings] == [2]
        [message] = model.sent
        assert corrected in message and "power point" not in message


@pytest.mark.parametrize("corrected", ["Slab not poured after all", None])
async def test_a_change_while_the_model_answers(engine, factory, scene, corrected):
    """It waits for the reading to be on record, not for the model. The
    answer is kept with the version it was made from and shown no more."""
    author, event_id = scene
    model, claiming, calling = StandIn(), Gate(), Gate()
    model.meanwhile = calling

    async def asks():
        async with HeldSession(bind=engine, expire_on_commit=False, gate=claiming) as s:
            return await suggestion_svc.ask(s, user=author, event_id=event_id, read=model)

    async with _running(asks(), claiming, calling) as asking:
        await claiming.is_reached()
        changing = _change(factory(), author, event_id, corrected)
        async with _running(changing, claiming) as change:
            await _until_one_waits_for_a_lock(engine)
            claiming.open.set()
            await asyncio.wait_for(change, timeout=10)
        await calling.is_reached()
        assert not asking.done()
        calling.open.set()
        view = await asyncio.wait_for(asking, timeout=10)
    assert view.suggestions == []
    assert view.state is (suggestion_svc.ReadingState.unread if corrected else None)
    [reading] = await _all(factory, AiReading, AiReading.site_log_event_id == event_id)
    assert (reading.revision_no, reading.status.value) == (1, "done")
    assert await _count(factory, AiCandidate, AiCandidate.reading_id == reading.reading_id) == 3


# ---------------------------------------------------------- "Add" and "No"


@pytest.fixture
async def suggestion(factory, scene) -> uuid.UUID:
    """The task suggested from the entry."""
    author, event_id = scene
    view = await _ask(factory, author, event_id, StandIn())
    [candidate_id] = [
        s.candidate.candidate_id for s in view.suggestions if s.candidate.kind.value == "task"
    ]
    return candidate_id


def _add(session, scene, candidate_id):
    author, event_id = scene
    return task_svc.create_task(
        session,
        user=author,
        event_id=event_id,
        create_client_id=uuid.uuid4(),  # two taps on two screens: two keys
        title="Order the cable",
        assignee_user_id=None,
        due_date=None,
        ai_candidate_id=candidate_id,
    )


async def _in_own_session(factory, action):
    async with factory() as s:
        return await action(s)


@pytest.mark.parametrize("first_commits", [True, False])
async def test_two_adds_make_one_record(engine, factory, scene, suggestion, first_commits):
    _, event_id = scene
    gate = Gate()

    async def held():
        async with HeldSession(
            bind=engine, expire_on_commit=False, gate=gate, fail=not first_commits
        ) as s:
            return await _add(s, scene, suggestion)

    async with _running(held(), gate) as first:
        await gate.is_reached()
        async with _running(
            _in_own_session(factory, lambda s: _add(s, scene, suggestion)), gate
        ) as second:
            await _until_one_waits_for_a_lock(engine)
            assert not second.done()
            gate.open.set()
            if first_commits:
                assert (await asyncio.wait_for(first, timeout=10)).created is True
                with pytest.raises(task_svc.TaskSuggestionUnusable):
                    await asyncio.wait_for(second, timeout=10)
            else:
                with pytest.raises(ConnectionResetError):
                    await asyncio.wait_for(first, timeout=10)
                assert (await asyncio.wait_for(second, timeout=10)).created is True
    [task] = await _all(factory, Task, Task.source_site_log_event_id == event_id)
    assert task.ai_candidate_id == suggestion
    assert await _count(factory, TaskAuditLog, TaskAuditLog.task_id == task.task_id) == 1


@pytest.mark.parametrize("no_comes_first", [True, False])
async def test_add_and_no_together(engine, factory, scene, suggestion, no_comes_first):
    """Whichever comes first, a record and an accepted suggestion are what is
    left: "No" never undoes an "Add"."""
    author, event_id = scene
    gate = Gate()

    def dismiss(s):
        return suggestion_svc.dismiss(s, user=author, candidate_id=suggestion)

    def add(s):
        return _add(s, scene, suggestion)

    async def held():
        async with HeldSession(bind=engine, expire_on_commit=False, gate=gate) as s:
            return await (dismiss if no_comes_first else add)(s)

    async with _running(held(), gate) as first:
        await gate.is_reached()
        async with _running(
            _in_own_session(factory, add if no_comes_first else dismiss), gate
        ) as second:
            await _until_one_waits_for_a_lock(engine)
            gate.open.set()
            await asyncio.wait_for(first, timeout=10)
            await asyncio.wait_for(second, timeout=10)
    [candidate] = await _all(factory, AiCandidate, AiCandidate.candidate_id == suggestion)
    assert candidate.status.value == "accepted"
    assert await _count(factory, Task, Task.source_site_log_event_id == event_id) == 1
