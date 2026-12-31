"""Changing a payment: its values, asking for it, taking that back, and taking
the payment off the list.

Every change locks the payment's row, so changes to one payment happen one
after the other, and names the version the person was looking at. A change that
would leave the payment as it is writes nothing and is always accepted: that is
what a resend after a lost answer looks like.
"""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.client_payment import ClientPayment, ClientPaymentAuditAction
from app.models.user import User
from app.services.site_log_access import TENANT_ID

from .errors import (
    ClientPaymentBelowReceived,
    ClientPaymentChanged,
    ClientPaymentHasMoney,
    ClientPaymentNotFound,
    ClientPaymentReceivedInFull,
)
from .rules import (
    audit_row,
    check_asked,
    check_day,
    clean_amount,
    clean_name,
    iso_or_none,
)
from .views import PaymentView, received_so_far, view_of

logger = logging.getLogger("app.services.client_payments")

EDITABLE_FIELDS = frozenset({"name", "amount", "expected_on"})


async def locked_payment(
    db: AsyncSession, payment_id: uuid.UUID, *, removed_too: bool = False
) -> ClientPayment:
    """The payment, locked until this request commits or rolls back."""
    q = (
        select(ClientPayment)
        .where(
            ClientPayment.tenant_id == TENANT_ID,
            ClientPayment.client_payment_id == payment_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    payment = (await db.execute(q)).scalar_one_or_none()
    if payment is None or (payment.removed_at is not None and not removed_too):
        raise ClientPaymentNotFound()
    return payment


def check_version(payment: ClientPayment, expected_version: int) -> None:
    if payment.version != expected_version:
        raise ClientPaymentChanged()


async def save(
    db: AsyncSession,
    payment: ClientPayment,
    user: User,
    changes: list[tuple[ClientPaymentAuditAction, dict]],
) -> None:
    """One history row per change, one step of the version, one commit."""
    for action, detail in changes:
        db.add(audit_row(payment.client_payment_id, user.user_id, action, detail))
    payment.version += 1
    await db.commit()
    await db.refresh(payment)
    logger.info(
        "client payment changed payment_id=%s version=%d actions=%s",
        payment.client_payment_id,
        payment.version,
        ",".join(action.value for action, _ in changes),
    )


def _amount_row(payment: ClientPayment, to: Decimal) -> tuple[ClientPaymentAuditAction, dict]:
    return (
        ClientPaymentAuditAction.amount_changed,
        {"from": str(payment.amount), "to": str(to)},
    )


def _asked_for(amount: Decimal, asked_on: date | None, due_on: date | None) -> dict:
    return {
        "amount": str(amount),
        "asked_on": iso_or_none(asked_on),
        "due_on": iso_or_none(due_on),
    }


def _asked_row(
    payment: ClientPayment, amount: Decimal, asked_on: date, due_on: date
) -> tuple[ClientPaymentAuditAction, dict]:
    """Asked for the first time, or something else than was recorded before."""
    to = _asked_for(amount, asked_on, due_on)
    if payment.asked_on is None:
        return ClientPaymentAuditAction.asked, to
    before = _asked_for(payment.amount, payment.asked_on, payment.due_on)
    return ClientPaymentAuditAction.asked_changed, {"from": before, "to": to}


async def edit_payment(
    db: AsyncSession,
    *,
    user: User,
    payment_id: uuid.UUID,
    expected_version: int,
    changes: dict[str, Any],
) -> PaymentView:
    """Change the name, the amount or the expected day; only the fields sent.
    The amount of a payment that was asked for is the amount asked for, so the
    history says for both that it changed."""
    unknown = set(changes) - EDITABLE_FIELDS
    if unknown:
        raise ValueError(f"not an editable field: {sorted(unknown)}")
    wanted = dict(changes)
    if "name" in wanted:
        wanted["name"] = clean_name(wanted["name"])
    if "amount" in wanted:
        wanted["amount"] = clean_amount(wanted["amount"])

    payment = await locked_payment(db, payment_id)
    diff = {f: v for f, v in wanted.items() if v != getattr(payment, f)}
    if not diff:
        return await view_of(db, payment)
    check_version(payment, expected_version)

    rows = []
    if "name" in diff:
        rows.append(
            (
                ClientPaymentAuditAction.name_changed,
                {"from": payment.name, "to": diff["name"]},
            )
        )
    if "amount" in diff:
        if diff["amount"] < await received_so_far(db, payment_id):
            raise ClientPaymentBelowReceived()
        rows.append(_amount_row(payment, diff["amount"]))
        if payment.asked_on is not None:
            rows.append(
                _asked_row(payment, diff["amount"], payment.asked_on, payment.due_on)
            )
    if "expected_on" in diff:
        if diff["expected_on"] is not None:
            check_day(diff["expected_on"])
        rows.append(
            (
                ClientPaymentAuditAction.expected_on_changed,
                {
                    "from": iso_or_none(payment.expected_on),
                    "to": iso_or_none(diff["expected_on"]),
                },
            )
        )
    for field, value in diff.items():
        setattr(payment, field, value)
    await save(db, payment, user, rows)
    return await view_of(db, payment)


async def ask(
    db: AsyncSession,
    *,
    user: User,
    payment_id: uuid.UUID,
    expected_version: int,
    amount: Decimal,
    asked_on: date,
    due_on: date,
) -> PaymentView:
    """Record that the builder asked the client for this payment, outside
    Forey, or correct what was recorded before. ``amount`` is the whole
    payment as asked for; from then on it is the payment's amount."""
    amount = clean_amount(amount)
    payment = await locked_payment(db, payment_id)
    if (payment.amount, payment.asked_on, payment.due_on) == (amount, asked_on, due_on):
        return await view_of(db, payment)
    check_version(payment, expected_version)
    received = await received_so_far(db, payment_id)
    if amount < received:
        raise ClientPaymentBelowReceived()
    if amount == received:
        raise ClientPaymentReceivedInFull()
    check_asked(asked_on, due_on)

    rows = []
    if amount != payment.amount:
        rows.append(_amount_row(payment, amount))
    rows.append(_asked_row(payment, amount, asked_on, due_on))
    payment.amount, payment.asked_on, payment.due_on = amount, asked_on, due_on
    await save(db, payment, user, rows)
    return await view_of(db, payment)


async def take_back_ask(
    db: AsyncSession, *, user: User, payment_id: uuid.UUID, expected_version: int
) -> PaymentView:
    """It was not asked for after all. Money recorded on it stays."""
    payment = await locked_payment(db, payment_id)
    if payment.asked_on is None:
        return await view_of(db, payment)
    check_version(payment, expected_version)
    row = (
        ClientPaymentAuditAction.ask_taken_back,
        _asked_for(payment.amount, payment.asked_on, payment.due_on),
    )
    payment.asked_on = payment.due_on = None
    await save(db, payment, user, [row])
    return await view_of(db, payment)


async def remove_payment(
    db: AsyncSession, *, user: User, payment_id: uuid.UUID, expected_version: int
) -> None:
    """Take a payment off the list. It stays on record. One that has money on
    it is refused: that money would vanish from the Job's sums."""
    payment = await locked_payment(db, payment_id, removed_too=True)
    if payment.removed_at is not None:
        return
    check_version(payment, expected_version)
    if await received_so_far(db, payment_id) > 0:
        raise ClientPaymentHasMoney()
    payment.removed_at = datetime.now(UTC)
    payment.removed_by_user_id = user.user_id
    await save(db, payment, user, [(ClientPaymentAuditAction.removed, {})])
