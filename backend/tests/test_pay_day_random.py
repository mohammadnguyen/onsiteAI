"""Pay day (DEC-PAYDAY-001): whatever happens, in whatever order.

Months of a small made-up company, by chance but the same every time. Days are
recorded, changed, deleted and recorded again; workers are paid early, on the
day, late or not at all; payments are taken back; the rhythm changes; pay day
is switched off and on; somebody is left out and put back.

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

import pytest
from sqlalchemy import select

from app.models import LabourEntry, WorkerPayment
from app.models.pay_day import PayFrequency, PayUpTo
from app.services import pay_day as svc
from app.services.pay_day.settings import load_settings, schedule_of
from tests.support.pay_day import Site, set_clock

pytestmark = pytest.mark.asyncio

STEPS = 90


@dataclass
class Payment:
    row: WorkerPayment
    entries: set[uuid.UUID]
    dates: set[date]
    stands: bool = True


@dataclass
class Company:
    db: object
    admin: object
    clock: object
    chance: random.Random
    today: date = date(2027, 1, 8)
    workers: list = field(default_factory=list)
    # What was worked and still stands: the worker, the date and the Job.
    records: dict[uuid.UUID, tuple] = field(default_factory=dict)
    payments: list[Payment] = field(default_factory=list)
    left_out: dict[uuid.UUID, date] = field(default_factory=dict)
    # Of a worker who was put back.
    own_start: dict[uuid.UUID, date] = field(default_factory=dict)

    async def build(self):
        self.site = Site(self.db, self.admin)
        self.workers = [await self.site.worker(name) for name in ("Ana", "Ben", "Cal")]
        self.jobs = [await self.site.job(name) for name in ("House", "Garage")]
        self.move(0)
        await self.settings()
        return self

    def move(self, days):
        self.today += timedelta(days=days)
        self.clock(self.today.isoformat())

    # --- the simple reckoning ----------------------------------------------------

    def standing(self) -> list[Payment]:
        return [p for p in self.payments if p.stands]

    def counted(self, start) -> dict[uuid.UUID, tuple]:
        """What is to be paid through the list at some time, paid or not."""
        return {
            entry: (worker, day)
            for entry, (worker, day, _) in self.records.items()
            if worker not in self.left_out and day >= max(start, self.own_start.get(worker, start))
        }

    def open_for(self, pay_day, schedule, start) -> dict[uuid.UUID, set]:
        covered = {e for p in self.standing() for e in p.entries}
        freed = {e for p in self.payments if not p.stands for e in p.entries}
        found = defaultdict(set)
        for entry, (worker, day) in self.counted(start).items():
            if entry in covered or day > schedule.last_day(pay_day):
                continue
            settled = any(
                p.row.worker_id == worker
                and p.row.pay_day == pay_day
                and day <= p.row.last_day
                and (p.row.recorded_on >= pay_day or p.row.recorded_on > p.row.last_day)
                for p in self.standing()
            )
            if entry in freed or not settled:
                found[worker].add(entry)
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
        self.move(self.chance.randint(1, 5))

    async def a_day_is_recorded(self, worker=None, day=None):
        worker = worker or self.chance.choice(self.workers)
        day = day or self.today - timedelta(days=self.chance.randint(0, 12))
        job = self.chance.choice(self.jobs)
        record = (worker.worker_id, day, job.job_id)
        if record in self.records.values():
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
        worker_id, day, _ = self.records.pop(entry_id)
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
        if self.standing():
            payment = self.chance.choice(self.standing())
            payment.stands = False
            await svc.take_back_payment(
                self.db, user=self.admin, payment_id=payment.row.worker_payment_id
            )

    async def settings(self):
        """Another rhythm, or on again; the app works out the first day."""
        row = await load_settings(self.db)
        was = row and (row.version, row.off_since, row.counted_from, schedule_of(row))
        next_pay_day = self.today + timedelta(days=self.chance.randint(0, 9))
        if next_pay_day.day > 28:
            next_pay_day += timedelta(days=4)
        await svc.save_settings(
            self.db, user=self.admin, expected_version=was[0] if was else 0,
            frequency=self.chance.choice(list(PayFrequency)), next_pay_day=next_pay_day,
            up_to=self.chance.choice(list(PayUpTo)), counted_from=None,
        )
        if was:
            row = await load_settings(self.db)
            _, off_since, start, schedule = was
            if off_since is None or not schedule.next_after(off_since) < self.today:
                assert row.counted_from <= start, "days dropped off by themselves"

    async def it_is_switched_off(self):
        row = await load_settings(self.db)
        await svc.turn_off(self.db, user=self.admin, expected_version=row.version)

    async def somebody_is_left_out(self):
        worker = self.chance.choice(self.workers)
        self.left_out.setdefault(worker.worker_id, self.today)
        await svc.leave_out(self.db, user=self.admin, worker_id=worker.worker_id)

    async def somebody_is_put_back(self):
        now = await svc.overview(self.db)
        if not now.left_out:
            return
        back = self.chance.choice(now.left_out)
        worker_id = back.worker.worker_id
        since = self.left_out.pop(worker_id)
        schedule, start = schedule_of(now.settings), now.settings.counted_from
        if not schedule.next_after(since) < self.today:
            was_open = self.open_for(now.list.pay_day, schedule, start).get(worker_id, ())
            for entry in was_open:
                assert back.back_from <= self.records[entry][1], "lost by a slip"
        self.own_start[worker_id] = back.back_from
        await svc.put_back(
            self.db, user=self.admin, worker_id=worker_id, counted_from=back.back_from
        )

    async def everybody_is_paid(self):
        """List after list, until nobody is on one any more."""
        if not (await load_settings(self.db)).is_on:
            await self.settings()
        self.move(40)
        for _ in range(8):
            await self.some_are_paid(everybody=True)
            await self.check()
            self.move(1)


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
}


@pytest.mark.parametrize("seed", range(int(os.environ.get("PAY_DAY_SEEDS", "4"))))
async def test_every_day_is_paid_once(db_session, seeded_admin, monkeypatch, seed):
    company = await Company(
        db_session, seeded_admin, set_clock(monkeypatch), random.Random(seed)
    ).build()
    for event in company.chance.choices(list(EVENTS), list(EVENTS.values()), k=STEPS):
        await event(company)
        await company.check()

    await company.everybody_is_paid()

    counts = [e for p in company.standing() for e in p.entries]
    assert len(counts) == len(set(counts)), "paid twice"
    start = (await load_settings(db_session)).counted_from
    assert set(company.counted(start)) <= set(counts), "never paid"
