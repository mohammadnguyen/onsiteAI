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

from .common import audit_row, check_near, one_at_a_time, settle_before
from .errors import PayDayWorkerNotFound
from .settings import load_settings, start_for

logger = logging.getLogger("app.services.pay_day")


async def _find(db: AsyncSession, worker_id: uuid.UUID) -> PayDayWorker | None:
    if await db.get(Worker, worker_id) is None:
        raise PayDayWorkerNotFound()
    return await db.get(PayDayWorker, worker_id, populate_existing=True)


async def _save(
    db: AsyncSession, user: User, row: PayDayWorker, action: PayDayAuditAction, detail: dict
) -> None:
    row.updated_by_user_id = user.user_id
    db.add(audit_row(user, action, detail, worker_id=row.worker_id))
    await db.commit()
    logger.info(
        "pay day worker changed worker_id=%s action=%s", row.worker_id, action.value
    )


async def leave_out(db: AsyncSession, *, user: User, worker_id: uuid.UUID) -> None:
    """Off the list until put back. Payments recorded before stay."""
    await one_at_a_time(db)
    row = await _find(db, worker_id)
    if row is None:
        row = PayDayWorker(worker_id=worker_id, tenant_id=TENANT_ID)
        db.add(row)
    elif row.left_out:
        return
    row.left_out_since = sydney_today()
    await _save(db, user, row, PayDayAuditAction.worker_left_out, {})


async def put_back(
    db: AsyncSession, *, user: User, worker_id: uuid.UUID, counted_from: date
) -> None:
    """On the list again, with the attendance from ``counted_from`` on: what
    was worked while they were left out was settled in another way. With the day
    that counts for them anyway they are on it as if they had never been off."""
    await one_at_a_time(db)
    row = await _find(db, worker_id)
    if row is None or not row.left_out:
        return
    settings = await load_settings(db)
    if settings is None or counted_from != start_for(settings, row.counted_from):
        check_near(counted_from)
        await settle_before(db, counted_from, worker_id=worker_id)
        row.counted_from = counted_from
    row.left_out_since = None
    detail = {"counted_from": counted_from.isoformat()}
    await _save(db, user, row, PayDayAuditAction.worker_put_back, detail)
