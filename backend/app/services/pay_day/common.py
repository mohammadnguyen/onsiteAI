"""What every change to pay day shares: one lock, one history row, usable days."""

from __future__ import annotations

import hashlib
import uuid
from datetime import date, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.sydney import sydney_today
from app.models.pay_day import PayDayAuditAction, PayDayAuditLog
from app.models.user import User
from app.services.site_log_access import TENANT_ID

from .errors import PayDayValidationError

# A day further away than this is a slip of the finger, not a pay day.
MAX_DAYS_AWAY = 366

_LOCK = int.from_bytes(
    hashlib.blake2b(f"pay-day:{TENANT_ID}".encode(), digest_size=8).digest(),
    "big",
    signed=True,
)


async def one_at_a_time(db: AsyncSession) -> None:
    """Changes to pay day happen one after the other (a transaction-scoped
    advisory lock, the labour day-lock pattern): whoever comes second sees
    what the first one did."""
    await db.execute(select(func.pg_advisory_xact_lock(_LOCK)))


def check_near(day: date, *, happened: bool = False) -> None:
    """A usable day; ``happened``: one that cannot lie in the future."""
    today = sydney_today()
    if happened and day > today:
        raise PayDayValidationError("date_in_future: this day is in the future")
    if abs(day - today) > timedelta(days=MAX_DAYS_AWAY):
        raise PayDayValidationError("date_too_far: more than a year away")


def audit_row(
    user: User,
    action: PayDayAuditAction,
    changed_fields: dict,
    *,
    worker_id: uuid.UUID | None = None,
    payment_id: uuid.UUID | None = None,
) -> PayDayAuditLog:
    return PayDayAuditLog(
        audit_id=uuid.uuid4(),
        tenant_id=TENANT_ID,
        actor_user_id=user.user_id,
        action=action.value,
        worker_id=worker_id,
        worker_payment_id=payment_id,
        changed_fields=changed_fields,
    )
