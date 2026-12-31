"""What was recorded as paid, next to the attendance it covered.

Whether a payment still fits its attendance is shown as days and hours, never
as money: nobody is owed anything here.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.labour import LabourEntry, Worker
from app.models.pay_day import WorkerPayment, WorkerPaymentDay
from app.models.user import User
from app.services.site_log_access import TENANT_ID

from .errors import PayDayPaymentNotFound
from .lines import ZERO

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
class PaidBefore:
    """The latest pay day somebody was paid for, apart from the one the list is
    for. It can be a later one: paid early, and then pay day was moved."""

    pay_day: date
    people: int
    amount: Decimal


def by_name(worker: Worker) -> tuple:
    return worker.display_name.casefold(), worker.note or "", worker.worker_id.hex


def _in_order(view: PaymentView) -> tuple:
    return by_name(view.worker), view.payment.created_at


def _standing(query):
    """Payments that were not taken back."""
    return query.where(
        WorkerPayment.tenant_id == TENANT_ID, WorkerPayment.taken_back_at.is_(None)
    )


async def _views(db: AsyncSession, payments: Sequence[WorkerPayment]) -> list[PaymentView]:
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


async def paid_for(db: AsyncSession, pay_day: date) -> list[PaymentView]:
    """By name; two for one worker as they were entered."""
    q = _standing(select(WorkerPayment)).where(WorkerPayment.pay_day == pay_day)
    views = await _views(db, (await db.execute(q)).scalars().all())
    return sorted(views, key=_in_order)


async def paid_before(db: AsyncSession, pay_day: date | None) -> PaidBefore | None:
    q = (
        _standing(
            select(
                WorkerPayment.pay_day,
                func.count(WorkerPayment.worker_id.distinct()),
                func.sum(WorkerPayment.amount),
            )
        )
        .group_by(WorkerPayment.pay_day)
        .order_by(WorkerPayment.pay_day.desc())
        .limit(1)
    )
    if pay_day is not None:
        q = q.where(WorkerPayment.pay_day != pay_day)
    row = (await db.execute(q)).first()
    return PaidBefore(pay_day=row[0], people=row[1], amount=row[2]) if row else None


async def get_payment(db: AsyncSession, payment_id: uuid.UUID) -> PaymentView:
    payment = await db.get(WorkerPayment, payment_id, populate_existing=True)
    if payment is None or payment.tenant_id != TENANT_ID:
        raise PayDayPaymentNotFound()
    return (await _views(db, [payment]))[0]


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
    views = await _views(db, (await db.execute(q)).scalars().all())
    views.sort(key=_in_order)
    views.sort(key=lambda v: v.payment.pay_day, reverse=True)
    return views, more
