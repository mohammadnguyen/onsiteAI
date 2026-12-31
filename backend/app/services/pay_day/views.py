"""Reading pay day: the list that is up now, and what was paid. Builder only;
the API enforces that.

Nobody is owed anything here. A worker is on the list with the attendance that
no payment covers; whether a payment still fits the attendance it covered is
shown as days and hours, never as money.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import Date, func, literal, select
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
from app.models.user import User
from app.services.org_settings import get_default_day_hours
from app.services.site_log_access import TENANT_ID

from .calendar import Schedule
from .errors import PayDayPaymentNotFound
from .lines import ZERO, Line, Record, line_of
from .settings import load_settings, schedule_of

COMING = 8
PAY_DAYS_PER_PAGE = 12


@dataclass(frozen=True)
class CoveredDay:
    # As it was when the payment was recorded.
    then: WorkerPaymentDay
    # The attendance record now; None when it was deleted.
    now: LabourEntry | None

    @property
    def changed(self) -> bool:
        return self.now is None or (
            (self.now.day_fraction, self.now.hours)
            != (self.then.day_fraction, self.then.hours)
        )


@dataclass(frozen=True)
class PaymentView:
    payment: WorkerPayment
    worker: Worker
    recorded_by: User | None
    taken_back_by: User | None
    # Oldest first.
    covered: list[CoveredDay]

    @property
    def days(self) -> Decimal:
        return sum((c.then.day_fraction for c in self.covered), ZERO)

    @property
    def hours(self) -> Decimal:
        day = self.payment.default_day_hours
        return sum(
            (
                c.then.day_fraction * day if c.then.hours is None else c.then.hours
                for c in self.covered
            ),
            ZERO,
        )

    @property
    def changed(self) -> bool:
        """The attendance it covered is not what it was. One that was taken
        back covers nothing."""
        return self.payment.taken_back_at is None and any(c.changed for c in self.covered)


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
class PaidBefore:
    """The pay day before the one the list is for."""

    pay_day: date
    people: int
    amount: Decimal


@dataclass(frozen=True)
class Overview:
    settings: PayDaySettings | None
    list: PayList | None
    # The pay days still ahead, without those whose list is done.
    coming: list[date]
    before: PaidBefore | None
    left_out: list[Worker]


def _standing(query):
    """Payments that were not taken back."""
    return query.where(
        WorkerPayment.tenant_id == TENANT_ID, WorkerPayment.taken_back_at.is_(None)
    )


async def _uncovered(
    db: AsyncSession, settings: PayDaySettings, last_day: date, *, for_writing: bool
) -> dict[uuid.UUID, tuple[Worker, list[Record]]]:
    """Attendance up to ``last_day`` that no payment covers, by worker.
    ``for_writing``: nobody can change or delete it until this request is
    done."""
    covered = select(WorkerPaymentDay.worker_payment_day_id).where(
        WorkerPaymentDay.labour_entry_id == LabourEntry.entry_id, WorkerPaymentDay.counts
    )
    q = (
        select(LabourEntry, Worker, Job.job_name)
        .join(Worker, Worker.worker_id == LabourEntry.worker_id)
        .join(Job, Job.job_id == LabourEntry.job_id)
        .outerjoin(PayDayWorker, PayDayWorker.worker_id == LabourEntry.worker_id)
        .where(
            LabourEntry.work_date <= last_day,
            # GREATEST leaves out the null of a worker without a day of their own.
            LabourEntry.work_date
            >= func.greatest(literal(settings.counted_from, Date), PayDayWorker.counted_from),
            PayDayWorker.left_out.is_not(True),
            ~covered.exists(),
        )
        # Workers in this order, as saving attendance locks them.
        .order_by(LabourEntry.worker_id, LabourEntry.work_date, LabourEntry.entry_id)
        .execution_options(populate_existing=True)
    )
    if for_writing:
        q = q.with_for_update(read=True, of=LabourEntry)
    found: dict[uuid.UUID, tuple[Worker, list[Record]]] = {}
    for entry, worker, job_name in (await db.execute(q)).all():
        _, records = found.setdefault(worker.worker_id, (worker, []))
        records.append(
            Record(
                entry_id=entry.entry_id,
                work_date=entry.work_date,
                job_name=job_name,
                day_fraction=entry.day_fraction,
                hours=entry.hours,
                rate=entry.rate_snapshot,
            )
        )
    return found


def _by_name(worker: Worker) -> tuple:
    return worker.display_name.casefold(), worker.note or "", worker.worker_id.hex


async def _list_for(
    db: AsyncSession,
    settings: PayDaySettings,
    schedule: Schedule,
    pay_day: date,
    *,
    for_writing: bool,
) -> PayList:
    first_day, last_day = schedule.first_day(pay_day), schedule.last_day(pay_day)
    paid = await payment_views(
        db,
        (
            await db.execute(
                _standing(select(WorkerPayment)).where(WorkerPayment.pay_day == pay_day)
            )
        )
        .scalars()
        .all(),
    )
    done = {v.worker.worker_id for v in paid}
    default_day_hours = await get_default_day_hours(db)
    uncovered = await _uncovered(db, settings, last_day, for_writing=for_writing)
    lines = [
        line_of(
            worker, records, default_day_hours=default_day_hours, first_day=first_day
        )
        for worker_id, (worker, records) in uncovered.items()
        # Recorded after they were paid for this pay day: on the next list.
        if worker_id not in done
    ]
    return PayList(
        pay_day=pay_day,
        first_day=first_day,
        last_day=last_day,
        default_day_hours=default_day_hours,
        open=sorted(lines, key=lambda line: _by_name(line.worker)),
        paid=sorted(paid, key=lambda v: _by_name(v.worker)),
    )


async def current_list(
    db: AsyncSession, settings: PayDaySettings, *, for_writing: bool = False
) -> PayList:
    """The list of the latest pay day while somebody on it is open; then the
    next one, so that a worker can be paid early."""
    schedule = schedule_of(settings)
    due = schedule.latest(sydney_today())
    if due is None:
        return await _list_for(
            db, settings, schedule, schedule.first, for_writing=for_writing
        )
    found = await _list_for(db, settings, schedule, due, for_writing=for_writing)
    if found.open:
        return found
    return await _list_for(
        db, settings, schedule, schedule.next_after(due), for_writing=for_writing
    )


async def payment_views(
    db: AsyncSession, payments: Sequence[WorkerPayment]
) -> list[PaymentView]:
    covered: dict[uuid.UUID, list[CoveredDay]] = defaultdict(list)
    q = (
        select(WorkerPaymentDay, LabourEntry)
        .outerjoin(LabourEntry, LabourEntry.entry_id == WorkerPaymentDay.labour_entry_id)
        .where(
            WorkerPaymentDay.worker_payment_id.in_([p.worker_payment_id for p in payments])
        )
        .order_by(WorkerPaymentDay.work_date, WorkerPaymentDay.worker_payment_day_id)
        .execution_options(populate_existing=True)
    )
    for then, now in (await db.execute(q)).all():
        covered[then.worker_payment_id].append(CoveredDay(then=then, now=now))
    worker_ids = {p.worker_id for p in payments}
    user_ids = {p.recorded_by_user_id for p in payments} | {
        p.taken_back_by_user_id for p in payments
    }
    workers = await db.execute(select(Worker).where(Worker.worker_id.in_(worker_ids)))
    users = await db.execute(select(User).where(User.user_id.in_(user_ids - {None})))
    worker_of = {w.worker_id: w for w in workers.scalars()}
    user_of = {u.user_id: u for u in users.scalars()}
    return [
        PaymentView(
            payment=p,
            worker=worker_of[p.worker_id],
            recorded_by=user_of.get(p.recorded_by_user_id),
            taken_back_by=user_of.get(p.taken_back_by_user_id),
            covered=covered[p.worker_payment_id],
        )
        for p in payments
    ]


async def _paid_before(db: AsyncSession, pay_day: date | None) -> PaidBefore | None:
    q = (
        _standing(
            select(
                WorkerPayment.pay_day,
                func.count(WorkerPayment.worker_payment_id),
                func.sum(WorkerPayment.amount),
            )
        )
        .group_by(WorkerPayment.pay_day)
        .order_by(WorkerPayment.pay_day.desc())
        .limit(1)
    )
    if pay_day is not None:
        q = q.where(WorkerPayment.pay_day < pay_day)
    row = (await db.execute(q)).first()
    return PaidBefore(pay_day=row[0], people=row[1], amount=row[2]) if row else None


async def overview(db: AsyncSession) -> Overview:
    settings = await load_settings(db)
    shown, coming = None, []
    if settings is not None and settings.is_on:
        shown = await current_list(db, settings)
        today = sydney_today()
        # When the next list is up already, nothing is left of today's.
        start = today if shown.pay_day <= today else today + timedelta(days=1)
        ahead = schedule_of(settings).next_few(start, COMING + 1)
        coming = [d for d in ahead if not (shown.done and d == shown.pay_day)][:COMING]
    left_out = await db.execute(
        select(Worker)
        .join(PayDayWorker, PayDayWorker.worker_id == Worker.worker_id)
        .where(PayDayWorker.left_out)
    )
    return Overview(
        settings=settings,
        list=shown,
        coming=coming,
        before=await _paid_before(db, shown.pay_day if shown else None),
        left_out=sorted(left_out.scalars(), key=_by_name),
    )


async def get_payment(db: AsyncSession, payment_id: uuid.UUID) -> PaymentView:
    payment = await db.get(WorkerPayment, payment_id, populate_existing=True)
    if payment is None or payment.tenant_id != TENANT_ID:
        raise PayDayPaymentNotFound()
    return (await payment_views(db, [payment]))[0]


async def history(
    db: AsyncSession, *, before: date | None
) -> tuple[list[PaymentView], bool]:
    """What was paid, the newest pay day first, the payments taken back
    included; and whether there is more before that."""
    days = select(WorkerPayment.pay_day).where(WorkerPayment.tenant_id == TENANT_ID)
    if before is not None:
        days = days.where(WorkerPayment.pay_day < before)
    days = days.distinct().order_by(WorkerPayment.pay_day.desc()).limit(PAY_DAYS_PER_PAGE + 1)
    found = list((await db.execute(days)).scalars())
    more = len(found) > PAY_DAYS_PER_PAGE
    q = select(WorkerPayment).where(
        WorkerPayment.tenant_id == TENANT_ID,
        WorkerPayment.pay_day.in_(found[:PAY_DAYS_PER_PAGE]),
    )
    views = await payment_views(db, (await db.execute(q)).scalars().all())
    views.sort(key=lambda v: (_by_name(v.worker), v.payment.created_at))
    views.sort(key=lambda v: v.payment.pay_day, reverse=True)
    return views, more
