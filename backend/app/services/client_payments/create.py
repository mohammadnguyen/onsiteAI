"""Adding a payment to a Job's list.

One explicit human action writes one payment and its ``created`` history row.
The phone makes the key (``create_client_id``) and sends the same one again
when an answer got lost, so a resend returns the payment instead of adding a
second one. The same key with other values is refused.

Requests for one key are handled one at a time (a transaction-scoped advisory
lock, the labour day-lock pattern): whoever comes second finds the first one's
payment. The unique key in the database is the backstop.
"""

from __future__ import annotations

import hashlib
import logging
import uuid
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.client_payment import (
    ClientPayment,
    ClientPaymentAuditAction,
    ClientPaymentAuditLog,
)
from app.models.user import User
from app.services.site_log_access import TENANT_ID

from .errors import ClientPaymentKeyReused, ClientPaymentNotFound
from .rules import audit_row, check_day, clean_amount, clean_name, iso_or_none
from .views import PaymentView, load_job, view_of

logger = logging.getLogger("app.services.client_payments")


@dataclass(frozen=True)
class CreateResult:
    view: PaymentView
    created: bool


def _create_lock_key(creator_id: uuid.UUID, create_client_id: uuid.UUID) -> int:
    """Stable signed 64-bit key: Postgres advisory-lock keys are bigints."""
    digest = hashlib.blake2b(
        f"client-payment-create:{TENANT_ID}:{creator_id}:{create_client_id}".encode(),
        digest_size=8,
    ).digest()
    return int.from_bytes(digest, "big", signed=True)


async def _replay(db: AsyncSession, existing: ClientPayment, values: dict) -> CreateResult:
    """The payment this key made, if it was asked for with these values. They
    are compared with the history: the payment may have been changed since."""
    first = select(ClientPaymentAuditLog.changed_fields).where(
        ClientPaymentAuditLog.client_payment_id == existing.client_payment_id,
        ClientPaymentAuditLog.action == ClientPaymentAuditAction.created.value,
    )
    if (await db.execute(first)).scalar_one() != values:
        raise ClientPaymentKeyReused()
    if existing.removed_at is not None:
        raise ClientPaymentNotFound()
    return CreateResult(view=await view_of(db, existing), created=False)


async def create_payment(
    db: AsyncSession,
    *,
    user: User,
    job_id: uuid.UUID,
    create_client_id: uuid.UUID,
    name: str,
    amount: Decimal,
    expected_on: date | None,
) -> CreateResult:
    final_name = clean_name(name)
    final_amount = clean_amount(amount)
    values = {
        "job_id": str(job_id),
        "name": final_name,
        "amount": str(final_amount),
        "expected_on": iso_or_none(expected_on),
    }
    await db.execute(
        select(func.pg_advisory_xact_lock(_create_lock_key(user.user_id, create_client_id)))
    )
    same_key = select(ClientPayment).where(
        ClientPayment.tenant_id == TENANT_ID,
        ClientPayment.created_by_user_id == user.user_id,
        ClientPayment.create_client_id == create_client_id,
    )
    existing = (await db.execute(same_key)).scalar_one_or_none()
    if existing is not None:
        return await _replay(db, existing, values)

    if expected_on is not None:
        check_day(expected_on)
    job = await load_job(db, job_id)

    payment = ClientPayment(
        client_payment_id=uuid.uuid4(),
        tenant_id=TENANT_ID,
        job_id=job.job_id,
        name=final_name,
        amount=final_amount,
        expected_on=expected_on,
        created_by_user_id=user.user_id,
        create_client_id=create_client_id,
    )
    db.add(payment)
    await db.flush()
    db.add(
        audit_row(
            payment.client_payment_id,
            user.user_id,
            ClientPaymentAuditAction.created,
            values,
        )
    )
    await db.commit()
    await db.refresh(payment)
    logger.info(
        "client payment created payment_id=%s job_id=%s has_expected_day=%s",
        payment.client_payment_id,
        job.job_id,
        expected_on is not None,
    )
    return CreateResult(view=await view_of(db, payment), created=True)
