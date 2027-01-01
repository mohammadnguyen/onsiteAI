"""Recording that workers were paid, and taking that back.

The builder pays the way they always do; this is their statement that they
did. Several workers are recorded in one go or not at all. Every line names
the attendance the person was looking at (``seen``): if any of it was changed,
or somebody else was faster, nothing is written.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.sydney import sydney_today
from app.models.pay_day import PayDayAuditAction, WorkerPayment, WorkerPaymentDay
from app.models.user import User
from app.services.site_log_access import TENANT_ID

from .common import audit_row, check_near, one_at_a_time
from .errors import (
    PayDayKeyReused,
    PayDayListChanged,
    PayDayPaymentNotFound,
    PayDayTakenBack,
    PayDayValidationError,
)
from .lines import Line
from .settings import load_settings
from .views import PayList, current_list

logger = logging.getLogger("app.services.pay_day")


@dataclass(frozen=True)
class Paid:
    """One worker as the person confirmed them."""

    create_client_id: uuid.UUID
    worker_id: uuid.UUID
    seen: str
    amount: Decimal


def _check_same(
    recorded: dict[uuid.UUID, WorkerPayment], items: Sequence[Paid], pay_day: date, paid_on: date
) -> None:
    """These keys were used before: by this very request, whose answer got
    lost, or by mistake."""
    for item in items:
        p = recorded.get(item.create_client_id)
        if p is None or (p.worker_id, p.amount, p.pay_day, p.paid_on) != (
            item.worker_id,
            item.amount,
            pay_day,
            paid_on,
        ):
            raise PayDayKeyReused()
    if any(p.taken_back_at is not None for p in recorded.values()):
        # They have to hear that not all of it stands any more.
        raise PayDayTakenBack()


def _rows(
    user: User, shown: PayList, line: Line, item: Paid, paid_on: date
) -> tuple[WorkerPayment, list]:
    """The payment, and what refers to it."""
    payment = WorkerPayment(
        worker_payment_id=uuid.uuid4(),
        tenant_id=TENANT_ID,
        worker_id=item.worker_id,
        pay_day=shown.pay_day,
        last_day=shown.last_day,
        amount=item.amount,
        paid_on=paid_on,
        recorded_on=sydney_today(),
        attendance_cost=line.cost,
        default_day_hours=shown.default_day_hours,
        recorded_by_user_id=user.user_id,
        create_client_id=item.create_client_id,
    )
    days = [
        WorkerPaymentDay(
            worker_payment_id=payment.worker_payment_id,
            labour_entry_id=r.entry_id,
            work_date=r.work_date,
            job_name=r.job_name,
            day_fraction=r.day_fraction,
            hours=r.hours,
            rate=r.rate,
        )
        for r in line.records
    ]
    audit = audit_row(
        user,
        PayDayAuditAction.paid,
        {
            "pay_day": shown.pay_day.isoformat(),
            "amount": str(item.amount),
            "paid_on": paid_on.isoformat(),
            "attendance_cost": str(line.cost) if line.cost is not None else None,
            "days": str(line.days),
        },
        worker_id=item.worker_id,
        payment_id=payment.worker_payment_id,
    )
    return payment, [*days, audit]


async def record_payments(
    db: AsyncSession,
    *,
    user: User,
    pay_day: date,
    paid_on: date,
    items: Sequence[Paid],
) -> bool:
    """Record these workers as paid; True when it was done now, False when it
    had been done before by the same request."""
    if len({i.worker_id for i in items}) != len(items):
        raise PayDayValidationError("worker_twice: a worker is in this request twice")
    if len({i.create_client_id for i in items}) != len(items):
        raise PayDayValidationError("key_twice: a key is in this request twice")
    await one_at_a_time(db)
    same_keys = select(WorkerPayment).where(
        WorkerPayment.tenant_id == TENANT_ID,
        WorkerPayment.recorded_by_user_id == user.user_id,
        WorkerPayment.create_client_id.in_([i.create_client_id for i in items]),
    )
    recorded = {p.create_client_id: p for p in (await db.execute(same_keys)).scalars()}
    if recorded:
        _check_same(recorded, items, pay_day, paid_on)
        return False

    check_near(paid_on, happened=True)
    settings = await load_settings(db)
    if settings is None or not settings.is_on:
        raise PayDayListChanged()
    shown = await current_list(db, settings, for_writing=True)
    lines = {line.worker.worker_id: line for line in shown.open}
    if shown.pay_day != pay_day or any(
        i.worker_id not in lines or lines[i.worker_id].seen != i.seen for i in items
    ):
        raise PayDayListChanged()

    made = [_rows(user, shown, lines[i.worker_id], i, paid_on) for i in items]
    db.add_all(payment for payment, _ in made)
    await db.flush()
    for _, others in made:
        db.add_all(others)
    await db.commit()
    logger.info("worker payments recorded pay_day=%s workers=%d", pay_day, len(items))
    return True


async def take_back_payment(
    db: AsyncSession, *, user: User, payment_id: uuid.UUID
) -> None:
    """That was a mistake. The record stays, marked as taken back, and the
    attendance it covered is on the list again, also from before the day
    attendance counts from by now: only this payment had settled it."""
    await one_at_a_time(db)
    payment = await db.get(WorkerPayment, payment_id, populate_existing=True)
    if payment is None or payment.tenant_id != TENANT_ID:
        raise PayDayPaymentNotFound()
    if payment.taken_back_at is not None:
        return
    payment.taken_back_at = datetime.now(UTC)
    payment.taken_back_by_user_id = user.user_id
    await db.execute(
        update(WorkerPaymentDay)
        .where(WorkerPaymentDay.worker_payment_id == payment_id)
        .values(counts=False, open_again=True)
    )
    db.add(
        audit_row(
            user,
            PayDayAuditAction.payment_taken_back,
            {
                "pay_day": payment.pay_day.isoformat(),
                "amount": str(payment.amount),
                "paid_on": payment.paid_on.isoformat(),
            },
            worker_id=payment.worker_id,
            payment_id=payment_id,
        )
    )
    await db.commit()
    logger.info("worker payment taken back payment_id=%s", payment_id)
