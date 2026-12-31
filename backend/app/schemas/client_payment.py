"""Pydantic schemas for client payments (DEC-CLIENT-PAY-001). Amounts are
Decimals, strings in transit like every other amount."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

from app.models.job import JobStatus

# What the column holds; the bound of a single expense would be too low.
Amount = Annotated[Decimal, Field(gt=0, max_digits=12, decimal_places=2)]


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class _ChangeIn(_In):
    # The version the person was looking at. If the payment was changed in the
    # meantime, nothing is written (409).
    expected_version: int = Field(ge=1)


class ClientPaymentCreateIn(_In):
    create_client_id: uuid.UUID
    # Trimmed and length-checked by the service, which answers 422 with a
    # plain message; the bound here only stops absurd payloads early.
    name: str = Field(max_length=2000)
    amount: Amount
    expected_on: date | None = None


class ClientPaymentEditIn(_ChangeIn):
    """Only the fields actually sent are changed. ``expected_on`` may be
    cleared with null; the name and the amount may not."""

    name: str | None = Field(default=None, max_length=2000)
    amount: Amount | None = None
    expected_on: date | None = None


class ClientPaymentAskIn(_ChangeIn):
    # The whole payment as asked for. It may differ from what was planned.
    amount: Amount
    asked_on: date
    due_on: date


class ClientPaymentTakeBackIn(_ChangeIn):
    """For everything that only needs the version: taking back and removing."""


class ClientPaymentReceiptIn(_ChangeIn):
    create_client_id: uuid.UUID
    amount: Amount
    received_on: date
    # The person was asked about money of the same amount on this Job, and said
    # that this is other money. Without it such a receipt is refused (409).
    other_money: bool = False


class ClientPaymentJobOut(BaseModel):
    job_id: uuid.UUID
    job_name: str
    job_code: str | None
    status: JobStatus


class ClientPaymentUserOut(BaseModel):
    user_id: uuid.UUID
    full_name: str


class ClientPaymentReceiptOut(BaseModel):
    receipt_id: uuid.UUID
    amount: Decimal
    received_on: date
    recorded_by: ClientPaymentUserOut | None
    created_at: datetime
    # Set: recorded by mistake and taken back; it no longer counts.
    taken_back_at: datetime | None
    taken_back_by: ClientPaymentUserOut | None


class ClientPaymentOut(BaseModel):
    client_payment_id: uuid.UUID
    version: int
    job: ClientPaymentJobOut
    name: str
    amount: Decimal
    expected_on: date | None
    asked_on: date | None
    due_on: date | None
    received: Decimal
    outstanding: Decimal
    last_received_on: date | None
    receipts: list[ClientPaymentReceiptOut]
    created_by: ClientPaymentUserOut | None
    created_at: datetime
    updated_at: datetime


class JobClientPaymentsOut(BaseModel):
    payments: list[ClientPaymentOut]
    planned: Decimal
    received: Decimal
    # Still open on payments that were asked for, and on those that were not.
    waiting: Decimal
    not_asked: Decimal


class OpenClientPaymentsOut(BaseModel):
    payments: list[ClientPaymentOut]
    # Active, with a contract price, and no payment on their list.
    jobs_without_payments: list[ClientPaymentJobOut]
