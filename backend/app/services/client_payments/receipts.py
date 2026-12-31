"""Recording money on a payment, and taking that back.

The amount and the day are the builder's own statement of what reached their
account; Forey does not look at the account. Part payments are several
receipts on one payment. More than what is still open is refused: the person
raises the amount of the payment, or records the rest on the next one.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.client_payment import ClientPaymentAuditAction, ClientPaymentReceipt
from app.models.user import User
from app.services.site_log_access import TENANT_ID

from .changes import check_version, locked_payment, save
from .errors import (
    ClientPaymentAboveOutstanding,
    ClientPaymentKeyReused,
    ClientPaymentReceiptNotFound,
    ClientPaymentReceivedInFull,
)
from .rules import check_day, clean_amount
from .views import PaymentView, received_so_far, view_of


@dataclass(frozen=True)
class ReceiptResult:
    view: PaymentView
    created: bool


async def record_receipt(
    db: AsyncSession,
    *,
    user: User,
    payment_id: uuid.UUID,
    create_client_id: uuid.UUID,
    expected_version: int,
    amount: Decimal,
    received_on: date,
) -> ReceiptResult:
    """Record money that arrived. A resend with the same key is answered with
    what the first one recorded, before anything else is checked."""
    amount = clean_amount(amount)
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
        return ReceiptResult(view=await view_of(db, payment), created=False)

    check_version(payment, expected_version)
    outstanding = payment.amount - await received_so_far(db, payment_id)
    if outstanding <= 0:
        raise ClientPaymentReceivedInFull()
    if amount > outstanding:
        raise ClientPaymentAboveOutstanding()
    check_day(received_on, happened=True)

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
