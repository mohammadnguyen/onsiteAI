"""Reading pay day: the list that is up now, the pay days ahead, and who is not
on the list. Builder only; the API enforces that.

A worker is on the list with the attendance that no payment covers.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from sqlalchemy import Date, func, literal, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.sydney import sydney_today
from app.models.job import Job
from app.models.labour import LabourEntry, Worker
from app.models.pay_day import (
    PayDaySettings,
    PayDayWorker,
    WorkerPayment,
    WorkerPaymentDay,
)
from app.services.org_settings import get_default_day_hours

from .calendar import Schedule, over_from
from .lines import ZERO, Line, Record, line_of
from .recorded import PaidBefore, PaymentView, by_name, paid_before, paid_for
from .settings import load_settings, schedule_of

COMING = 8


@dataclass(frozen=True)
class PayList:
    pay_day: date
    first_day: date
    last_day: date
    default_day_hours: Decimal
    open: list[Line]
    paid: list[PaymentView]

    @property
    def open_cost(self) -> Decimal:
        """Of the open lines that have a cost; the others are not guessed."""
        return sum((line.cost for line in self.open if line.cost is not None), ZERO)

    @property
    def paid_amount(self) -> Decimal:
        return sum((v.payment.amount for v in self.paid), ZERO)

    @property
    def done(self) -> bool:
        return bool(self.paid) and not self.open


@dataclass(frozen=True)
class LeftOut:
    worker: Worker
    # From this day on putting them back loses nothing.
    back_from: date


@dataclass(frozen=True)
class Overview:
    settings: PayDaySettings | None
    list: PayList | None
    # The pay days still ahead, without one whose list is done.
    coming: list[date]
    before: PaidBefore | None
    left_out: list[LeftOut]


async def _uncovered(
    db: AsyncSession,
    settings: PayDaySettings,
    last_day: date,
    *,
    left_out: bool = False,
    for_writing: bool = False,
) -> dict[uuid.UUID, tuple[Worker, list[Record]]]:
    """Attendance up to ``last_day`` that no payment covers, by worker: of
    those on the list, or of those ``left_out`` of it. ``for_writing``: nobody
    can change or delete it until this request is done."""
    copies = select(WorkerPaymentDay.worker_payment_day_id).where(
        WorkerPaymentDay.labour_entry_id == LabourEntry.entry_id
    )
    paid_dates = (
        select(WorkerPayment.worker_id, WorkerPaymentDay.work_date)
        .join(
            WorkerPaymentDay,
            WorkerPaymentDay.worker_payment_id == WorkerPayment.worker_payment_id,
        )
        .where(WorkerPaymentDay.counts)
    )
    since = PayDayWorker.left_out_since
    q = (
        select(
            LabourEntry,
            Worker,
            Job.job_name,
            copies.exists(),
            tuple_(LabourEntry.worker_id, LabourEntry.work_date).in_(paid_dates),
        )
        .join(Worker, Worker.worker_id == LabourEntry.worker_id)
        .join(Job, Job.job_id == LabourEntry.job_id)
        .outerjoin(PayDayWorker, PayDayWorker.worker_id == LabourEntry.worker_id)
        .where(
            LabourEntry.work_date <= last_day,
            # GREATEST leaves out the null of a worker without a day of their own.
            LabourEntry.work_date
            >= func.greatest(literal(settings.counted_from, Date), PayDayWorker.counted_from),
            since.is_not(None) if left_out else since.is_(None),
            ~copies.where(WorkerPaymentDay.counts).exists(),
        )
        # Workers in this order, as saving attendance locks them.
        .order_by(LabourEntry.worker_id, LabourEntry.work_date, LabourEntry.entry_id)
        .execution_options(populate_existing=True)
    )
    if for_writing:
        q = q.with_for_update(read=True, of=LabourEntry)
    found: dict[uuid.UUID, tuple[Worker, list[Record]]] = {}
    for entry, worker, job_name, freed, was_paid in (await db.execute(q)).all():
        _, records = found.setdefault(worker.worker_id, (worker, []))
        records.append(
            Record(
                entry_id=entry.entry_id,
                work_date=entry.work_date,
                job_name=job_name,
                day_fraction=entry.day_fraction,
                hours=entry.hours,
                rate=entry.rate_snapshot,
                freed=freed,
                paid_before=was_paid,
            )
        )
    return found


def _is_for_the_next(record: Record, payments: Sequence[WorkerPayment]) -> bool:
    """Recorded after the worker was paid for this pay day: on the next list.

    Not when they were paid early, while its days were still running: the rest
    of them is on this one. And not when a payment that covered it was taken
    back: then it is open at once."""
    return not record.freed and any(
        record.work_date <= p.last_day
        and p.recorded_on >= over_from(p.pay_day, p.last_day)
        for p in payments
    )


async def _list_for(
    db: AsyncSession,
    settings: PayDaySettings,
    schedule: Schedule,
    pay_day: date,
    *,
    for_writing: bool,
) -> PayList:
    first_day, last_day = schedule.first_day(pay_day), schedule.last_day(pay_day)
    paid = await paid_for(db, pay_day)
    payments: dict[uuid.UUID, list[WorkerPayment]] = defaultdict(list)
    for v in paid:
        payments[v.worker.worker_id].append(v.payment)
    default_day_hours = await get_default_day_hours(db)
    uncovered = await _uncovered(db, settings, last_day, for_writing=for_writing)
    lines = []
    for worker_id, (worker, records) in uncovered.items():
        listed = [r for r in records if not _is_for_the_next(r, payments[worker_id])]
        if listed:
            lines.append(
                line_of(
                    worker, listed, default_day_hours=default_day_hours, first_day=first_day
                )
            )
    return PayList(
        pay_day=pay_day,
        first_day=first_day,
        last_day=last_day,
        default_day_hours=default_day_hours,
        open=sorted(lines, key=lambda line: by_name(line.worker)),
        paid=paid,
    )


async def current_list(
    db: AsyncSession, settings: PayDaySettings, *, for_writing: bool = False
) -> PayList:
    """The list of the latest pay day: on that day itself, while somebody on it
    is open, and for the rest of the day on which the last of them was marked.
    Then the next one, so that a worker can be paid early.

    The two often have the same people and nearly the same amounts. If the
    next one came up at once, it would look as if nothing had been saved, and
    a second tap would mark a week as paid that nobody paid."""
    schedule, today = schedule_of(settings), sydney_today()
    due = schedule.latest(today)
    if due is not None:
        found = await _list_for(db, settings, schedule, due, for_writing=for_writing)
        marked_today = any(v.payment.recorded_on == today for v in found.paid)
        if found.open or due == today or marked_today:
            return found
    ahead = schedule.first if due is None else schedule.next_after(due)
    return await _list_for(db, settings, schedule, ahead, for_writing=for_writing)


async def _left_out(
    db: AsyncSession, settings: PayDaySettings, shown: PayList
) -> list[LeftOut]:
    """Who is not on the list. Putting them back starts with the first day of
    the list that is up. Until a pay day has gone by without them it can undo a
    slip: then with their oldest open day, if that is older."""
    q = (
        select(Worker, PayDayWorker.left_out_since)
        .join(PayDayWorker, PayDayWorker.worker_id == Worker.worker_id)
        .where(PayDayWorker.left_out_since.is_not(None))
    )
    rows = (await db.execute(q)).all()
    if not rows:
        return []
    schedule, today = schedule_of(settings), sydney_today()
    uncovered = await _uncovered(db, settings, shown.last_day, left_out=True)
    found = []
    for worker, since in rows:
        back_from = shown.first_day
        if worker.worker_id in uncovered and not schedule.went_by(since, today):
            _, records = uncovered[worker.worker_id]
            back_from = min(back_from, records[0].work_date)
        found.append(LeftOut(worker=worker, back_from=back_from))
    return sorted(found, key=lambda x: by_name(x.worker))


async def overview(db: AsyncSession) -> Overview:
    settings = await load_settings(db)
    if settings is None or not settings.is_on:
        return Overview(
            settings=settings,
            list=None,
            coming=[],
            before=await paid_before(db, None),
            left_out=[],
        )
    today = sydney_today()
    shown = await current_list(db, settings)
    ahead = schedule_of(settings).next_few(today, COMING + 1)
    # Done, and no more of its days to come: nothing to remind anybody of.
    is_over = shown.done and today >= over_from(shown.pay_day, shown.last_day)
    return Overview(
        settings=settings,
        list=shown,
        coming=[d for d in ahead if not (is_over and d == shown.pay_day)][:COMING],
        before=await paid_before(db, shown.pay_day),
        left_out=await _left_out(db, settings, shown),
    )
