"""Pydantic schemas for pay day (DEC-PAYDAY-001). Amounts, days and hours are
Decimals, strings in transit like every other amount."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

from app.models.pay_day import PayFrequency, PayUpTo

# What the column holds.
Amount = Annotated[Decimal, Field(gt=0, max_digits=12, decimal_places=2)]


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PayDaySettingsIn(_In):
    # The version the person was looking at; 0 when pay day was never set up.
    expected_version: int = Field(ge=0)
    frequency: PayFrequency
    # Left out: it goes on as it is.
    next_pay_day: date | None = None
    up_to: PayUpTo
    counted_from: date | None = None


class PayDayTurnOffIn(_In):
    expected_version: int = Field(ge=1)


class WorkerPaidIn(_In):
    create_client_id: uuid.UUID
    worker_id: uuid.UUID
    # The mark of the line the person was looking at. If its attendance or a
    # rate was changed in the meantime, nothing is written (409).
    seen: str = Field(min_length=1, max_length=64)
    amount: Amount


class WorkersPaidIn(_In):
    pay_day: date
    paid_on: date
    items: list[WorkerPaidIn] = Field(min_length=1, max_length=200)


class PayDayPutBackIn(_In):
    # Attendance from this day on is on the list again.
    counted_from: date


class PayDayUserOut(BaseModel):
    user_id: uuid.UUID
    full_name: str


class PayDayWorkerOut(BaseModel):
    worker_id: uuid.UUID
    display_name: str
    note: str | None
    is_active: bool


class LeftOutWorkerOut(PayDayWorkerOut):
    # What putting them back starts with; the builder can choose another day.
    back_from: date


class PayDaySettingsOut(BaseModel):
    is_on: bool
    frequency: PayFrequency
    up_to: PayUpTo
    counted_from: date
    version: int


class AttendanceOut(BaseModel):
    work_date: date
    job_name: str
    day_fraction: Decimal
    # None: not recorded; it counts with its part of the default day.
    hours: Decimal | None
    rate: Decimal | None


class OpenLineOut(BaseModel):
    worker: PayDayWorkerOut
    days: Decimal
    hours: Decimal
    # What the attendance costs; None when a day has no rate.
    cost: Decimal | None
    without_rate: int
    without_hours: int
    # Dates with more than one day on them.
    over_a_day: list[date]
    # Dates from before this period.
    earlier: list[date]
    # Dates on which a payment covers attendance of this worker already.
    paid_before: list[date]
    records: list[AttendanceOut]
    seen: str


class WorkerPaymentOut(BaseModel):
    worker_payment_id: uuid.UUID
    worker: PayDayWorkerOut
    pay_day: date
    # What the builder says the worker got, and the day.
    amount: Decimal
    paid_on: date
    # What the attendance came to then; None when a day had no rate.
    attendance_cost: Decimal | None
    days: Decimal
    hours: Decimal
    # The attendance it covered was changed or deleted since.
    changed: bool
    recorded_by: PayDayUserOut | None
    created_at: datetime
    # Set: recorded by mistake and taken back; it no longer counts.
    taken_back_at: datetime | None
    taken_back_by: PayDayUserOut | None


class AttendanceNowOut(BaseModel):
    day_fraction: Decimal
    hours: Decimal | None


class CoveredDayOut(AttendanceOut):
    """A day as it was when the payment was recorded."""

    changed: bool
    # What stands there now; None when it was deleted.
    now: AttendanceNowOut | None


class WorkerPaymentDetailOut(WorkerPaymentOut):
    last_day: date
    default_day_hours: Decimal
    covered: list[CoveredDayOut]


class PayListOut(BaseModel):
    pay_day: date
    # The period this pay day is for. Older open days are on it as well.
    first_day: date
    last_day: date
    default_day_hours: Decimal
    open: list[OpenLineOut]
    paid: list[WorkerPaymentOut]
    # Of the open lines that have a cost.
    open_cost: Decimal
    paid_amount: Decimal


class PaidBeforeOut(BaseModel):
    pay_day: date
    people: int
    amount: Decimal


class PayDayOut(BaseModel):
    # None: never set up.
    settings: PayDaySettingsOut | None
    # None while pay day is off.
    list: PayListOut | None
    coming: list[date]
    before: PaidBeforeOut | None
    left_out: list[LeftOutWorkerOut]


class WorkerPaymentsOut(BaseModel):
    payments: list[WorkerPaymentOut]
    # There are pay days before the oldest one here.
    more: bool
