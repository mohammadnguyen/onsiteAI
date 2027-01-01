"""When wages are paid: switching pay day on, changing it, switching it off."""

from __future__ import annotations

import logging
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.sydney import sydney_today
from app.models.pay_day import (
    PayDayAuditAction,
    PayDaySettings,
    PayFrequency,
    PayUpTo,
    WorkerPayment,
)
from app.models.user import User
from app.services.site_log_access import TENANT_ID

from .calendar import Schedule
from .common import audit_row, check_near, one_at_a_time, settle_before
from .errors import PayDaySettingsChanged, PayDayValidationError

logger = logging.getLogger("app.services.pay_day")


async def load_settings(db: AsyncSession) -> PayDaySettings | None:
    return await db.get(PayDaySettings, TENANT_ID, populate_existing=True)


def schedule_of(row: PayDaySettings) -> Schedule:
    return Schedule(
        frequency=PayFrequency(row.frequency),
        first=row.first_pay_day,
        up_to=PayUpTo(row.up_to),
    )


def _last_over(row: PayDaySettings, today: date) -> date | None:
    """The latest pay day that is over. While there was none yet since they were
    changed: the last one before that."""
    return schedule_of(row).latest(today - timedelta(days=1)) or row.last_before_change


def went_by(row: PayDaySettings, since: date, today: date) -> bool:
    """A pay day came after ``since`` and is over, whichever they were then."""
    last = _last_over(row, today)
    return last is not None and last > since


def start_for(row: PayDaySettings, own: date | None) -> date:
    """From which day a worker's attendance counts; ``own``: set for them."""
    return row.counted_from if own is None else max(row.counted_from, own)


def _as_written(values: dict) -> dict:
    return {k: v.isoformat() if isinstance(v, date) else v for k, v in values.items()}


async def _write(
    db: AsyncSession,
    row: PayDaySettings | None,
    user: User,
    action: PayDayAuditAction,
    values: dict,
) -> None:
    before = {k: getattr(row, k) for k in values} if row is not None else {}
    if row is None:
        row = PayDaySettings(tenant_id=TENANT_ID, version=0)
        db.add(row)
    for field, value in values.items():
        setattr(row, field, value)
    row.version += 1
    row.updated_by_user_id = user.user_id
    db.add(
        audit_row(user, action, {"from": _as_written(before), "to": _as_written(values)})
    )
    await db.commit()
    logger.info("pay day settings changed action=%s version=%d", action.value, row.version)


def _check_version(row: PayDaySettings | None, expected_version: int) -> None:
    if (row.version if row is not None else 0) != expected_version:
        raise PayDaySettingsChanged()


async def _start_day(
    db: AsyncSession, row: PayDaySettings | None, schedule: Schedule, today: date
) -> date:
    """From which day attendance is counted when the builder does not say: from
    the first day of the first period. After that it stays, so that nothing
    open is lost, also not by switching pay day off and on again. Only when a
    pay day has gone by without a list does it start anew: how that one was
    settled is not known here.

    Until the first pay day is over or somebody was paid for it, pay day is
    still being set up. A pay day put a week too late and then corrected, or
    the other choice of days, would leave the days in between on no list; so
    the start moves back with it, unless the builder chose it themself.
    """
    first_day = schedule.first_day(schedule.first)
    if row is None:
        return first_day
    if row.off_since is not None and went_by(row, row.off_since, today):
        return first_day
    if today > row.first_pay_day or row.counted_from_chosen:
        return row.counted_from
    paid = select(WorkerPayment.worker_payment_id).where(
        WorkerPayment.tenant_id == TENANT_ID, WorkerPayment.pay_day == row.first_pay_day
    )
    if (await db.execute(paid.limit(1))).first() is not None:
        return row.counted_from
    return min(row.counted_from, first_day)


async def save_settings(
    db: AsyncSession,
    *,
    user: User,
    expected_version: int,
    frequency: PayFrequency,
    next_pay_day: date | None,
    up_to: PayUpTo,
    counted_from: date | None,
) -> None:
    """Switch pay day on, or change it. The same values again write nothing.

    Without a ``next_pay_day`` the running series goes on as it is: monthly on
    the 31st stays that after February, and a pay day that is still open is not
    lost because something else was changed. Without a ``counted_from``:
    ``_start_day``.
    """
    await one_at_a_time(db)
    row = await load_settings(db)
    today = sydney_today()
    running = schedule_of(row) if row is not None and row.is_on else None
    first = next_pay_day
    if (
        running is not None
        and running.frequency is frequency
        and next_pay_day in (None, next(running.coming(today)))
    ):
        first = running.first
    if first is None:
        raise PayDayValidationError("pay_day_missing: the next pay day is needed")
    schedule = Schedule(frequency=frequency, first=first, up_to=up_to)
    start = counted_from or await _start_day(db, row, schedule, today)
    is_as_it_was = row is not None and start == row.counted_from
    values = {
        "off_since": None,
        "frequency": frequency.value,
        "first_pay_day": schedule.first,
        "up_to": up_to.value,
        "counted_from": start,
        "counted_from_chosen": counted_from is not None
        or (is_as_it_was and row.counted_from_chosen),
    }
    if row is not None and all(getattr(row, k) == v for k, v in values.items()):
        return
    _check_version(row, expected_version)
    if next_pay_day is not None and next_pay_day < today:
        raise PayDayValidationError("pay_day_in_past: the next pay day is in the past")
    coming = next(schedule.coming(today))
    check_near(coming)
    if not is_as_it_was:
        # The one it has been running with may be years back.
        check_near(start)
    if start > coming:
        raise PayDayValidationError(
            "counted_from_too_late: attendance has to count from before the next pay day"
        )
    if row is not None:
        if start > row.counted_from:
            await settle_before(db, start)
        if (row.frequency, row.first_pay_day) != (frequency.value, schedule.first):
            row.last_before_change = _last_over(row, today)
    await _write(db, row, user, PayDayAuditAction.settings_changed, values)


async def turn_off(db: AsyncSession, *, user: User, expected_version: int) -> None:
    """No list and no reminder any more. What was recorded stays readable."""
    await one_at_a_time(db)
    row = await load_settings(db)
    if row is None or not row.is_on:
        return
    _check_version(row, expected_version)
    await _write(
        db, row, user, PayDayAuditAction.turned_off, {"off_since": sydney_today()}
    )
