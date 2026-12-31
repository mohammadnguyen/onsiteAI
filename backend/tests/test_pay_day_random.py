"""Pay day (DEC-PAYDAY-001): whatever happens, in whatever order.

Months of a small made-up company, by chance but the same every time. Days are
recorded, changed, deleted and recorded again; workers are paid early, on the
day, late or not at all; payments are taken back; the rhythm changes, and from
which day attendance counts; pay day is switched off and on; somebody is left
out and put back, on purpose or by a slip.

After every step the list is compared with a slow and simple reckoning in
plain Python, and no day may drop off by itself. At the end everybody is paid,
and every day that counts was paid once.

``PAY_DAY_SEEDS=200`` runs that many of them.
"""

from __future__ import annotations

import os
import random
import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal
from typing import NamedTuple

import pytest
from sqlalchemy import select

from app.models import LabourEntry, WorkerPayment
from app.models.pay_day import PayFrequency, PayUpTo
from app.services import pay_day as svc
from app.services.pay_day.settings import load_settings, schedule_of
from tests.support.pay_day import Site, set_clock

pytestmark = pytest.mark.asyncio

STEPS = 90


class Worked(NamedTuple):
    worker: uuid.UUID
    day: date
    job: uuid.UUID
    written_down: date


class Settled(NamedTuple):
    """The builder said, or it follows from a long time off: what was worked
    before this day was settled in another way."""

    step: int
    before: date
    # None: of everybody.
    worker: uuid.UUID | None


@dataclass
class Payment:
    row: WorkerPayment
    entries: set[uuid.UUID]
    dates: set[date]
    # The step at which it was taken back.
    back: int | None = None


@dataclass
class Company:
    db: object
    admin: object
    clock: object
    chance: random.Random
    today: date = date(2027, 1, 8)
    workers: list = field(default_factory=list)
    step: int = 0
    # What was worked and still stands.
    records: dict[uuid.UUID, Worked] = field(default_factory=dict)
    payments: list[Payment] = field(default_factory=list)
    settled: list[Settled] = field(default_factory=list)
    # The pay days that came and are over, whatever they are now.
    over: list[date] = field(default_factory=list)
    left_out: dict[uuid.UUID, date] = field(default_factory=dict)
    # Of a worker who was put back from another day than the one that counted.
    own_start: dict[uuid.UUID, date] = field(default_factory=dict)

    async def build(self):
        self.site = Site(self.db, self.admin)
        self.workers = [await self.site.worker(name) for name in ("Ana", "Ben", "Cal")]
        self.jobs = [await self.site.job(name) for name in ("House", "Garage")]
        await self.move(0)
        await self.settings()
        return self

    async def move(self, days):
        """Day by day: a pay day that nobody moved away until its end is over."""
        row = await load_settings(self.db)
        for _ in range(days):
            if schedule_of(row).latest(self.today) == self.today:
                self.over.append(self.today)
            self.today += timedelta(days=1)
        self.clock(self.today.isoformat())

    # --- the simple reckoning ----------------------------------------------------

    def went_by(self, since) -> bool:
        return any(day > since for day in self.over)

    def standing(self) -> list[Payment]:
        return [p for p in self.payments if p.back is None]

    def start_of(self, worker, start) -> date:
        return max(start, self.own_start.get(worker, start))

    def opened_again(self, entry) -> bool:
        """By a payment taken back, and nobody said since then that it was
        settled in another way."""
        worker, day, *_ = self.records[entry]
        return any(
            entry in p.entries
            and not any(
                s.step > p.back and s.worker in (None, worker) and day < s.before
                for s in self.settled
            )
            for p in self.payments
            if p.back is not None
        )

    def counted(self, start) -> dict[uuid.UUID, Worked]:
        """What is to be paid through the list at some time, paid or not."""
        return {
            entry: r
            for entry, r in self.records.items()
            if r.worker not in self.left_out
            and (r.day >= self.start_of(r.worker, start) or self.opened_again(entry))
        }

    def open_for(self, pay_day, schedule, start) -> dict[uuid.UUID, set]:
        covered = {e for p in self.standing() for e in p.entries}
        freed = {e for p in self.payments if p.back is not None for e in p.entries}
        found = defaultdict(set)
        for entry, r in self.counted(start).items():
            if entry in covered or r.day > schedule.last_day(pay_day):
                continue
            too_late = (r.written_down > pay_day or r.day == pay_day) and any(
                p.row.worker_id == r.worker
                and p.row.pay_day == pay_day
                and r.day <= p.row.last_day
                and (p.row.recorded_on >= pay_day or p.row.recorded_on > p.row.last_day)
                for p in self.standing()
            )
            if entry in freed or not too_late:
                found[r.worker].add(entry)
        return dict(found)

    async def check(self):
        now = await svc.overview(self.db)
        if not now.settings.is_on:
            assert (now.list, now.coming, now.left_out) == (None, [], [])
            return now
        schedule, start = schedule_of(now.settings), now.settings.counted_from
        due = schedule.latest(self.today)
        pay_day = due or schedule.first
        if due and not (
            due == self.today
            or self.open_for(due, schedule, start)
            or any(
                p.row.pay_day == due and p.row.recorded_on == self.today for p in self.standing()
            )
        ):
            pay_day = schedule.next_after(due)
        assert now.list.pay_day == pay_day
        shown = {
            line.worker.worker_id: {r.entry_id for r in line.records} for line in now.list.open
        }
        assert shown == self.open_for(pay_day, schedule, start)
        for line in now.list.open:
            before = {
                day for p in self.standing() if p.row.worker_id == line.worker.worker_id
                for day in p.dates
            }
            assert line.paid_before == sorted(before & {r.work_date for r in line.records})
        assert {v.payment.worker_payment_id for v in now.list.paid} == {
            p.row.worker_payment_id for p in self.standing() if p.row.pay_day == pay_day
        }
        assert {x.worker.worker_id for x in now.left_out} == set(self.left_out)
        return now

    # --- what can happen -------------------------------------------------------------

    async def time_goes_by(self):
        await self.move(self.chance.randint(1, 5))

    async def a_day_is_recorded(self, worker=None, day=None):
        worker = worker or self.chance.choice(self.workers)
        day = day or self.today - timedelta(days=self.chance.randint(0, 12))
        job = self.chance.choice(self.jobs)
        record = Worked(worker.worker_id, day, job.job_id, self.today)
        if any(r[:3] == record[:3] for r in self.records.values()):
            return
        entry = await self.site.day(
            worker, day.isoformat(), job=job, hours=self.chance.choice([None, "8", "6.5"]),
            rate=self.chance.choice(["50", "42.35", None]),
        )
        self.records[entry.entry_id] = record

    async def a_day_is_deleted(self, again=False):
        if not self.records:
            return
        entry_id = self.chance.choice(list(self.records))
        worker_id, day, *_ = self.records.pop(entry_id)
        await self.db.delete(await self.db.get(LabourEntry, entry_id))
        await self.db.flush()
        for p in self.payments:
            p.entries.discard(entry_id)
        if again:
            worker = next(w for w in self.workers if w.worker_id == worker_id)
            await self.a_day_is_recorded(worker, day)

    async def a_day_is_corrected(self):
        await self.a_day_is_deleted(again=True)

    async def hours_are_changed(self):
        if self.records:
            entry = await self.db.get(LabourEntry, self.chance.choice(list(self.records)))
            entry.hours = Decimal(self.chance.choice(["4", "7", "9.25"]))
            await self.db.flush()

    async def some_are_paid(self, everybody=False):
        now = await svc.overview(self.db)
        if now.list is None or not now.list.open:
            return
        share = 1 if everybody else self.chance.choice([0.5, 1])
        chosen = [x for x in now.list.open if self.chance.random() <= share]
        if not chosen:
            return
        items = {uuid.uuid4(): line for line in chosen}
        assert await svc.record_payments(
            self.db, user=self.admin, pay_day=now.list.pay_day, paid_on=self.today,
            items=[
                svc.Paid(
                    create_client_id=key, worker_id=line.worker.worker_id, seen=line.seen,
                    amount=line.cost or Decimal("1.00"),
                )
                for key, line in items.items()
            ],
        )
        q = select(WorkerPayment).where(WorkerPayment.create_client_id.in_(items))
        for row in (await self.db.execute(q)).scalars():
            records = items[row.create_client_id].records
            self.payments.append(Payment(
                row, {r.entry_id for r in records}, {r.work_date for r in records}
            ))

    async def a_payment_is_taken_back(self):
        if not self.standing():
            return
        payment = self.chance.choice(self.standing())
        payment.back = self.step
        await svc.take_back_payment(
            self.db, user=self.admin, payment_id=payment.row.worker_payment_id
        )
        now = await svc.overview(self.db)
        if now.list is None or payment.row.worker_id in self.left_out:
            return
        shown = {r.entry_id for line in now.list.open for r in line.records}
        for entry in payment.entries:
            assert entry in shown or self.records[entry].day > now.list.last_day, "not open again"

    async def settings(self):
        """Another rhythm, or on again. From which day attendance counts, the
        app works out, or the builder says it, also a later one than before."""
        row = await load_settings(self.db)
        was = row and (row.version, row.off_since, row.counted_from)
        next_pay_day = self.today + timedelta(days=self.chance.randint(0, 9))
        if next_pay_day.day > 28:
            next_pay_day += timedelta(days=4)
        chosen = None
        if self.chance.random() < 0.3:
            chosen = self.today - timedelta(days=self.chance.randint(0, 40))
        await svc.save_settings(
            self.db, user=self.admin, expected_version=was[0] if was else 0,
            frequency=self.chance.choice(list(PayFrequency)), next_pay_day=next_pay_day,
            up_to=self.chance.choice(list(PayUpTo)), counted_from=chosen,
        )
        if was:
            _, off_since, start = was
            now = (await load_settings(self.db)).counted_from
            if chosen is None and (off_since is None or not self.went_by(off_since)):
                assert now <= start, "days dropped off by themselves"
            if now > start:
                self.settled.append(Settled(self.step, now, None))

    async def it_is_switched_off(self):
        row = await load_settings(self.db)
        await svc.turn_off(self.db, user=self.admin, expected_version=row.version)

    async def somebody_is_left_out(self):
        worker = self.chance.choice(self.workers)
        self.left_out.setdefault(worker.worker_id, self.today)
        await svc.leave_out(self.db, user=self.admin, worker_id=worker.worker_id)

    async def somebody_is_put_back(self):
        """From the day the app offers, or from another one."""
        now = await svc.overview(self.db)
        if not now.left_out:
            return
        back = self.chance.choice(now.left_out)
        worker_id = back.worker.worker_id
        since = self.left_out.pop(worker_id)
        as_before = self.start_of(worker_id, now.settings.counted_from)
        if self.went_by(since):
            assert back.back_from == max(now.settings.counted_from, now.list.first_day)
        else:
            assert back.back_from == as_before, "a slip that cannot be undone"
        day = back.back_from
        if self.chance.random() < 0.3:
            day += timedelta(days=self.chance.randint(-10, 10))
        if day != as_before:
            self.own_start[worker_id] = day
            self.settled.append(Settled(self.step, day, worker_id))
        await svc.put_back(self.db, user=self.admin, worker_id=worker_id, counted_from=day)

    async def a_slip(self):
        """Taken off and put back at once: as if nothing had happened."""
        worker_id = self.chance.choice(self.workers).worker_id
        before = await svc.overview(self.db)
        if before.list is None or worker_id in self.left_out:
            return
        await svc.leave_out(self.db, user=self.admin, worker_id=worker_id)
        [day] = [
            x.back_from for x in (await svc.overview(self.db)).left_out
            if x.worker.worker_id == worker_id
        ]
        await svc.put_back(self.db, user=self.admin, worker_id=worker_id, counted_from=day)
        assert await svc.overview(self.db) == before

    async def everybody_is_paid(self):
        """List after list, until nobody is on one any more."""
        self.step += 1
        if not (await load_settings(self.db)).is_on:
            await self.settings()
        await self.move(40)
        for _ in range(8):
            await self.some_are_paid(everybody=True)
            await self.check()
            await self.move(1)


EVENTS = {
    Company.a_day_is_recorded: 40,
    Company.time_goes_by: 20,
    Company.some_are_paid: 18,
    Company.a_payment_is_taken_back: 6,
    Company.a_day_is_corrected: 4,
    Company.a_day_is_deleted: 2,
    Company.hours_are_changed: 3,
    Company.settings: 3,
    Company.it_is_switched_off: 2,
    Company.somebody_is_left_out: 2,
    Company.somebody_is_put_back: 3,
    Company.a_slip: 1,
}


@pytest.mark.parametrize("seed", range(int(os.environ.get("PAY_DAY_SEEDS", "4"))))
async def test_every_day_is_paid_once(db_session, seeded_admin, monkeypatch, seed):
    company = await Company(
        db_session, seeded_admin, set_clock(monkeypatch), random.Random(seed)
    ).build()
    events = company.chance.choices(list(EVENTS), list(EVENTS.values()), k=STEPS)
    for company.step, event in enumerate(events, start=1):
        await event(company)
        await company.check()

    await company.everybody_is_paid()

    counts = [e for p in company.standing() for e in p.entries]
    assert len(counts) == len(set(counts)), "paid twice"
    start = (await load_settings(db_session)).counted_from
    assert set(company.counted(start)) <= set(counts), "never paid"
