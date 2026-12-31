"""Reading client payments: one payment, the list of a Job, and every open one
over all Jobs. Builder only; the API enforces that."""

from __future__ import annotations

import uuid
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.client_payment import ClientPayment, ClientPaymentReceipt
from app.models.job import Job, JobStatus
from app.models.user import User
from app.services.site_log_access import TENANT_ID

from .errors import ClientPaymentJobNotFound, ClientPaymentNotFound

ZERO = Decimal("0.00")


@dataclass(frozen=True)
class ReceiptView:
    receipt: ClientPaymentReceipt
    recorded_by: User | None
    taken_back_by: User | None


@dataclass(frozen=True)
class PaymentView:
    payment: ClientPayment
    job: Job
    created_by: User | None
    # All of them, the ones taken back included, oldest day first.
    receipts: list[ReceiptView]
    received: Decimal
    outstanding: Decimal
    # The newest day money arrived; None when none has.
    last_received_on: date | None


@dataclass(frozen=True)
class JobPayments:
    payments: list[PaymentView]
    planned: Decimal
    received: Decimal
    # Still open on payments that were asked for, and on those that were not.
    waiting: Decimal
    not_asked: Decimal


@dataclass(frozen=True)
class OpenPayments:
    payments: list[PaymentView]
    jobs_without_payments: list[Job]


def _on_the_list(query):
    return query.where(
        ClientPayment.tenant_id == TENANT_ID, ClientPayment.removed_at.is_(None)
    )


async def load_job(db: AsyncSession, job_id: uuid.UUID) -> Job:
    job = await db.get(Job, job_id)
    if job is None:
        raise ClientPaymentJobNotFound()
    return job


async def received_so_far(db: AsyncSession, payment_id: uuid.UUID) -> Decimal:
    q = select(func.coalesce(func.sum(ClientPaymentReceipt.amount), ZERO)).where(
        ClientPaymentReceipt.client_payment_id == payment_id,
        ClientPaymentReceipt.taken_back_at.is_(None),
    )
    return (await db.execute(q)).scalar_one()


async def _receipts(
    db: AsyncSession, payment_ids: Sequence[uuid.UUID]
) -> dict[uuid.UUID, list[ClientPaymentReceipt]]:
    found: dict[uuid.UUID, list[ClientPaymentReceipt]] = defaultdict(list)
    q = (
        select(ClientPaymentReceipt)
        .where(ClientPaymentReceipt.client_payment_id.in_(payment_ids))
        .order_by(ClientPaymentReceipt.received_on, ClientPaymentReceipt.created_at)
        .execution_options(populate_existing=True)
    )
    for receipt in (await db.execute(q)).scalars():
        found[receipt.client_payment_id].append(receipt)
    return found


async def build_views(
    db: AsyncSession, rows: Sequence[tuple[ClientPayment, Job]]
) -> list[PaymentView]:
    receipts = await _receipts(db, [p.client_payment_id for p, _ in rows])
    every_receipt = [r for group in receipts.values() for r in group]
    user_ids = (
        {p.created_by_user_id for p, _ in rows}
        | {r.recorded_by_user_id for r in every_receipt}
        | {r.taken_back_by_user_id for r in every_receipt}
    )
    found = await db.execute(select(User).where(User.user_id.in_(user_ids - {None})))
    users = {u.user_id: u for u in found.scalars()}

    views = []
    for payment, job in rows:
        mine = receipts[payment.client_payment_id]
        counted = [r for r in mine if r.taken_back_at is None]
        received = sum((r.amount for r in counted), ZERO)
        views.append(
            PaymentView(
                payment=payment,
                job=job,
                created_by=users.get(payment.created_by_user_id),
                receipts=[
                    ReceiptView(
                        receipt=r,
                        recorded_by=users.get(r.recorded_by_user_id),
                        taken_back_by=users.get(r.taken_back_by_user_id),
                    )
                    for r in mine
                ],
                received=received,
                outstanding=payment.amount - received,
                last_received_on=max((r.received_on for r in counted), default=None),
            )
        )
    return views


async def view_of(db: AsyncSession, payment: ClientPayment) -> PaymentView:
    job = await load_job(db, payment.job_id)
    return (await build_views(db, [(payment, job)]))[0]


async def get_payment(db: AsyncSession, payment_id: uuid.UUID) -> PaymentView:
    q = _on_the_list(select(ClientPayment)).where(
        ClientPayment.client_payment_id == payment_id
    )
    payment = (await db.execute(q)).scalar_one_or_none()
    if payment is None:
        raise ClientPaymentNotFound()
    return await view_of(db, payment)


async def list_for_job(db: AsyncSession, job_id: uuid.UUID) -> JobPayments:
    """Every payment on the Job, in the order it was typed in, with the sums."""
    job = await load_job(db, job_id)
    q = (
        _on_the_list(select(ClientPayment))
        .where(ClientPayment.job_id == job_id)
        .order_by(ClientPayment.created_at, ClientPayment.client_payment_id)
    )
    payments = (await db.execute(q)).scalars().all()
    views = await build_views(db, [(p, job) for p in payments])
    return JobPayments(
        payments=views,
        planned=sum((v.payment.amount for v in views), ZERO),
        received=sum((v.received for v in views), ZERO),
        waiting=sum(
            (v.outstanding for v in views if v.payment.asked_on is not None), ZERO
        ),
        not_asked=sum(
            (v.outstanding for v in views if v.payment.asked_on is None), ZERO
        ),
    )


async def list_open(db: AsyncSession) -> OpenPayments:
    """Every payment not yet received in full, over all Jobs, completed ones
    included. Ordered by the day to watch: due once asked for, expected before
    that; those without a day come last. And the active Jobs that have a
    contract price and no payment on their list, so that an empty list means
    that nothing is open."""
    received = (
        select(func.coalesce(func.sum(ClientPaymentReceipt.amount), 0))
        .where(
            ClientPaymentReceipt.client_payment_id == ClientPayment.client_payment_id,
            ClientPaymentReceipt.taken_back_at.is_(None),
        )
        .correlate(ClientPayment)
        .scalar_subquery()
    )
    q = (
        _on_the_list(select(ClientPayment, Job))
        .join(Job, Job.job_id == ClientPayment.job_id)
        .where(ClientPayment.amount > received)
        .order_by(
            func.coalesce(ClientPayment.due_on, ClientPayment.expected_on).nulls_last(),
            ClientPayment.created_at,
            ClientPayment.client_payment_id,
        )
    )
    payments = await build_views(db, [(p, j) for p, j in (await db.execute(q)).all()])

    on_its_list = _on_the_list(select(ClientPayment.client_payment_id)).where(
        ClientPayment.job_id == Job.job_id
    )
    jobs = (
        select(Job)
        .where(
            Job.status == JobStatus.active,
            Job.contract_value_ex_gst > 0,
            ~on_its_list.exists(),
        )
        .order_by(Job.job_name, Job.job_id)
    )
    return OpenPayments(
        payments=payments,
        jobs_without_payments=list((await db.execute(jobs)).scalars()),
    )
