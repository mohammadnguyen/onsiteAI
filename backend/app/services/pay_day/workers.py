"""Who is not paid through this list, for instance because they send a bill."""

from __future__ import annotations

import logging
import uuid
from datetime import date

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.sydney import sydney_today
from app.models.labour import Worker
from app.models.pay_day import PayDayAuditAction, PayDayWorker
from app.models.user import User
from app.services.site_log_access import TENANT_ID

from .common import audit_row, check_near, one_at_a_time
from .errors import PayDayWorkerNotFound

logger = logging.getLogger("app.services.pay_day")


async def _set(
    db: AsyncSession,
    user: User,
    worker_id: uuid.UUID,
    action: PayDayAuditAction,
    *,
    left_out: bool,
    counted_from: date | None,
) -> None:
    if await db.get(Worker, worker_id) is None:
        raise PayDayWorkerNotFound()
    row = await db.get(PayDayWorker, worker_id, populate_existing=True)
    if (row is not None and row.left_out) is left_out:
        return
    if row is None:
        row = PayDayWorker(worker_id=worker_id, tenant_id=TENANT_ID)
        db.add(row)
    row.left_out_since = sydney_today() if left_out else None
    row.updated_by_user_id = user.user_id
    detail = {}
    if counted_from is not None:
        row.counted_from = counted_from
        detail["counted_from"] = counted_from.isoformat()
    db.add(audit_row(user, action, detail, worker_id=worker_id))
    await db.commit()
    logger.info("pay day worker changed worker_id=%s action=%s", worker_id, action.value)


async def leave_out(db: AsyncSession, *, user: User, worker_id: uuid.UUID) -> None:
    """Off the list until put back. Payments recorded before stay."""
    await one_at_a_time(db)
    await _set(
        db, user, worker_id, PayDayAuditAction.worker_left_out,
        left_out=True, counted_from=None,
    )


async def put_back(
    db: AsyncSession, *, user: User, worker_id: uuid.UUID, counted_from: date
) -> None:
    """On the list again, with the attendance from ``counted_from`` on: what
    was worked while they were left out was settled in another way."""
    check_near(counted_from)
    await one_at_a_time(db)
    await _set(
        db, user, worker_id, PayDayAuditAction.worker_put_back,
        left_out=False, counted_from=counted_from,
    )
