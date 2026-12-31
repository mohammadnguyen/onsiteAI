"""The rules of client payments (DEC-CLIENT-PAY-001). Pure: no database.

What is overdue, and whether a payment can be asked for yet, depends on the
reader's own day, so the phone works that out from the dates, as it does for a
Task's due date. The server keeps the statements and does the money."""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from decimal import Decimal

from app.core.sydney import sydney_today
from app.models.client_payment import (
    NAME_MAX_CHARS,
    ClientPaymentAuditAction,
    ClientPaymentAuditLog,
)
from app.services.site_log_access import TENANT_ID

from .errors import ClientPaymentValidationError

# A day further away than this is a slip of the finger, not a plan.
MAX_YEARS_AWAY = 5


def clean_name(name: str | None) -> str:
    cleaned = (name or "").strip()
    if not cleaned:
        raise ClientPaymentValidationError("name_missing: the payment needs a name")
    if len(cleaned) > NAME_MAX_CHARS:
        raise ClientPaymentValidationError(
            f"name_too_long: at most {NAME_MAX_CHARS} characters"
        )
    return cleaned


def clean_amount(amount: Decimal | None) -> Decimal:
    if amount is None:
        raise ClientPaymentValidationError("amount_missing: the payment needs an amount")
    return amount.quantize(Decimal("0.01"))


def check_day(day: date, *, happened: bool = False) -> None:
    """A usable day; ``happened``: one that cannot lie in the future."""
    today = sydney_today()
    if happened and day > today:
        raise ClientPaymentValidationError("date_in_future: this day is in the future")
    if abs(day - today) > timedelta(days=365 * MAX_YEARS_AWAY):
        raise ClientPaymentValidationError(
            f"date_too_far: more than {MAX_YEARS_AWAY} years away"
        )


def check_asked(asked_on: date, due_on: date) -> None:
    check_day(asked_on, happened=True)
    check_day(due_on)
    if due_on < asked_on:
        raise ClientPaymentValidationError("due_before_asked: due before it was asked for")


def iso_or_none(day: date | None) -> str | None:
    return day.isoformat() if day is not None else None


def audit_row(
    payment_id: uuid.UUID,
    actor_id: uuid.UUID,
    action: ClientPaymentAuditAction,
    changed_fields: dict,
) -> ClientPaymentAuditLog:
    return ClientPaymentAuditLog(
        audit_id=uuid.uuid4(),
        tenant_id=TENANT_ID,
        client_payment_id=payment_id,
        actor_user_id=actor_id,
        action=action.value,
        changed_fields=changed_fields,
    )
