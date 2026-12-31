"""Recording money on a payment, and taking that back.

The amount and the day are the builder's own statement of what reached their
account; Forey does not look at the account. Part payments are several
receipts on one payment. More than what is still open is refused: the person
raises the amount of the payment, or records the rest on the next one.

Nothing tells one transfer from another but its amount and its day, and it is
easily put on two lines of the same Job. So an amount that is there already is
only recorded once more when the person says that it is other money.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.client_payment import (
    ClientPayment,
    ClientPaymentAuditAction,
    ClientPaymentReceipt,
)
from app.models.job import Job
from app.models.user import User
from app.services.site_log_access import TENANT_ID

from .changes import check_version, locked_payment, save
from .errors import (
    ClientPaymentAboveOutstanding,
    ClientPaymentKeyReused,
    ClientPaymentLooksRecorded,
    ClientPaymentReceiptNotFound,
    ClientPaymentReceivedInFull,
)
from .rules import check_day, clean_amount
from .views import PaymentView, received_so_far, view_of

_A_DAY = timedelta(days=1)


@dataclass(frozen=True)
class ReceiptResult:
    view: PaymentView
    created: bool


async def _lock_job_of(db: AsyncSession, payment_id: uuid.UUID) -> None:
    """Money on one Job is recorded one after the other: two people putting the
    same transfer on two of its payments at the same moment would otherwise not
    see each other. Everything else about the Job goes on meanwhile."""
    of_payment = select(ClientPayment.job_id).where(
        ClientPayment.client_payment_id == payment_id
    )
    await db.execute(
        select(Job.job_id)
        .where(Job.job_id == of_payment.scalar_subquery())
        .with_for_update(key_share=True)
    )


async def _on_the_job_already(
    db: AsyncSession, job_id: uuid.UUID, amount: Decimal, received_on: date
) -> bool:
    """Is money of this amount on any payment of the Job, arrived within a day
    of this or entered within the last day? The app asks by the same rule
    (``looksRecorded``), from the list it has."""
    q = (
        select(ClientPaymentReceipt.receipt_id)
        .join(
            ClientPayment,
            ClientPayment.client_payment_id == ClientPaymentReceipt.client_payment_id,
        )
        .where(
            ClientPayment.job_id == job_id,
            ClientPaymentReceipt.amount == amount,
            ClientPaymentReceipt.taken_back_at.is_(None),
            or_(
                ClientPaymentReceipt.received_on.between(
                    received_on - _A_DAY, received_on + _A_DAY
                ),
                ClientPaymentReceipt.created_at > datetime.now(UTC) - _A_DAY,
            ),
        )
        .limit(1)
    )
    return (await db.execute(q)).first() is not None


async def record_receipt(
    db: AsyncSession,
    *,
    user: User,
    payment_id: uuid.UUID,
    create_client_id: uuid.UUID,
    expected_version: int,
    amount: Decimal,
    received_on: date,
    other_money: bool = False,
) -> ReceiptResult:
    """Record money that arrived. A resend with the same key is answered with
    what the first one recorded, before anything else is checked."""
    amount = clean_amount(amount)
    await _lock_job_of(db, payment_id)
    payment = await locked_payment(db, payment_id)
    same_key = select(ClientPaymentReceipt).where(
        ClientPaymentReceipt.tenant_id == TENANT_ID,
        ClientPaymentReceipt.recorded_by_user_id == user.user_id,
        ClientPaymentReceipt.create_client_id == create_client_id,
    )
    existing = (await db.execute(same_key)).scalar_one_or_none()
    if existing is not None:
        if (existing.client_payment_id, existing.amount, existing.received_on) != (
            payment_id,
            amount,
            received_on,
        ):
            raise ClientPaymentKeyReused()
        if existing.taken_back_at is not None:
            # Taken back since, so it does not count: they have to hear that.
            raise ClientPaymentReceiptNotFound()
        return ReceiptResult(view=await view_of(db, payment), created=False)

    check_version(payment, expected_version)
    outstanding = payment.amount - await received_so_far(db, payment_id)
    if outstanding <= 0:
        raise ClientPaymentReceivedInFull()
    if amount > outstanding:
        raise ClientPaymentAboveOutstanding()
    check_day(received_on, happened=True)
    if not other_money and await _on_the_job_already(
        db, payment.job_id, amount, received_on
    ):
        raise ClientPaymentLooksRecorded()

    receipt = ClientPaymentReceipt(
        receipt_id=uuid.uuid4(),
        tenant_id=TENANT_ID,
        client_payment_id=payment_id,
        amount=amount,
        received_on=received_on,
        recorded_by_user_id=user.user_id,
        create_client_id=create_client_id,
    )
    db.add(receipt)
    row = (
        ClientPaymentAuditAction.received,
        {
            "receipt_id": str(receipt.receipt_id),
            "amount": str(amount),
            "received_on": received_on.isoformat(),
        },
    )
    await save(db, payment, user, [row])
    return ReceiptResult(view=await view_of(db, payment), created=True)


async def take_back_receipt(
    db: AsyncSession,
    *,
    user: User,
    payment_id: uuid.UUID,
    receipt_id: uuid.UUID,
    expected_version: int,
) -> PaymentView:
    """That money was recorded by mistake. The record stays, marked as taken
    back, and no longer counts."""
    payment = await locked_payment(db, payment_id)
    q = (
        select(ClientPaymentReceipt)
        .where(
            ClientPaymentReceipt.receipt_id == receipt_id,
            ClientPaymentReceipt.client_payment_id == payment_id,
        )
        .execution_options(populate_existing=True)
    )
    receipt = (await db.execute(q)).scalar_one_or_none()
    if receipt is None:
        raise ClientPaymentReceiptNotFound()
    if receipt.taken_back_at is not None:
        return await view_of(db, payment)
    check_version(payment, expected_version)
    receipt.taken_back_at = datetime.now(UTC)
    receipt.taken_back_by_user_id = user.user_id
    row = (
        ClientPaymentAuditAction.receipt_taken_back,
        {
            "receipt_id": str(receipt_id),
            "amount": str(receipt.amount),
            "received_on": receipt.received_on.isoformat(),
        },
    )
    await save(db, payment, user, [row])
    return await view_of(db, payment)
