"""Client payment endpoints (DEC-CLIENT-PAY-001). Builder (admin) only.

Routes (absolute paths, included unprefixed like Tasks, because the list of a
Job lives under ``/jobs``):

* ``GET  /jobs/{job_id}/client-payments`` — the Job's list with its sums.
* ``POST /jobs/{job_id}/client-payments`` — add (201) or replay (200).
* ``GET  /client-payments`` — every open one over all Jobs, and the Jobs that
  have a contract price but no payments.
* ``GET  /client-payments/{payment_id}``.
* ``PATCH /client-payments/{payment_id}`` — name, amount, expected day.
* ``POST /client-payments/{payment_id}/ask`` and ``…/ask/take-back``.
* ``POST /client-payments/{payment_id}/receipts`` — record (201) or replay (200).
* ``POST /client-payments/{payment_id}/receipts/{receipt_id}/take-back``.
* ``POST /client-payments/{payment_id}/remove`` — off the list, kept on record.

Routes map domain exceptions to status codes and hold no business or
transaction logic.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.deps import require_admin
from app.models.job import Job
from app.models.user import User
from app.schemas.client_payment import (
    ClientPaymentAskIn,
    ClientPaymentCreateIn,
    ClientPaymentEditIn,
    ClientPaymentJobOut,
    ClientPaymentOut,
    ClientPaymentReceiptIn,
    ClientPaymentReceiptOut,
    ClientPaymentTakeBackIn,
    ClientPaymentUserOut,
    JobClientPaymentsOut,
    OpenClientPaymentsOut,
)
from app.services import client_payments as payment_svc

router = APIRouter(tags=["client-payments"])


def _user_out(user: User | None) -> ClientPaymentUserOut | None:
    if user is None:
        return None
    return ClientPaymentUserOut(user_id=user.user_id, full_name=user.full_name)


def _job_out(job: Job) -> ClientPaymentJobOut:
    return ClientPaymentJobOut(
        job_id=job.job_id, job_name=job.job_name, job_code=job.job_code, status=job.status
    )


def _receipt_out(view: payment_svc.ReceiptView) -> ClientPaymentReceiptOut:
    r = view.receipt
    return ClientPaymentReceiptOut(
        receipt_id=r.receipt_id,
        amount=r.amount,
        received_on=r.received_on,
        recorded_by=_user_out(view.recorded_by),
        created_at=r.created_at,
        taken_back_at=r.taken_back_at,
        taken_back_by=_user_out(view.taken_back_by),
    )


def _out(view: payment_svc.PaymentView) -> ClientPaymentOut:
    p = view.payment
    return ClientPaymentOut(
        client_payment_id=p.client_payment_id,
        version=p.version,
        job=_job_out(view.job),
        name=p.name,
        amount=p.amount,
        expected_on=p.expected_on,
        asked_on=p.asked_on,
        due_on=p.due_on,
        received=view.received,
        outstanding=view.outstanding,
        last_received_on=view.last_received_on,
        receipts=[_receipt_out(r) for r in view.receipts],
        created_by=_user_out(view.created_by),
        created_at=p.created_at,
        updated_at=p.updated_at,
    )


_STATUS = {
    payment_svc.ClientPaymentNotFound: 404,
    payment_svc.ClientPaymentReceiptNotFound: 404,
    payment_svc.ClientPaymentJobNotFound: 404,
    payment_svc.ClientPaymentChanged: 409,
    payment_svc.ClientPaymentKeyReused: 409,
    payment_svc.ClientPaymentLooksRecorded: 409,
    payment_svc.ClientPaymentHasMoney: 409,
    payment_svc.ClientPaymentReceivedInFull: 409,
    payment_svc.ClientPaymentBelowReceived: 422,
    payment_svc.ClientPaymentAboveOutstanding: 422,
    payment_svc.ClientPaymentValidationError: 422,
}


def _map(exc: payment_svc.ClientPaymentError) -> HTTPException:
    for cls, code in _STATUS.items():
        if isinstance(exc, cls):
            return HTTPException(status_code=code, detail=exc.message)
    return HTTPException(status_code=500, detail="Client payment error")


@router.get("/jobs/{job_id}/client-payments", response_model=JobClientPaymentsOut)
async def list_job_payments(
    job_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _user: User = Depends(require_admin),
):
    try:
        found = await payment_svc.list_for_job(db, job_id)
    except payment_svc.ClientPaymentError as exc:
        raise _map(exc) from exc
    return JobClientPaymentsOut(
        payments=[_out(v) for v in found.payments],
        planned=found.planned,
        received=found.received,
        waiting=found.waiting,
        not_asked=found.not_asked,
    )


@router.post("/jobs/{job_id}/client-payments", response_model=ClientPaymentOut)
async def create_payment(
    job_id: uuid.UUID,
    payload: ClientPaymentCreateIn,
    response: Response,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_admin),
):
    try:
        result = await payment_svc.create_payment(
            db,
            user=user,
            job_id=job_id,
            create_client_id=payload.create_client_id,
            name=payload.name,
            amount=payload.amount,
            expected_on=payload.expected_on,
        )
    except payment_svc.ClientPaymentError as exc:
        raise _map(exc) from exc
    response.status_code = status.HTTP_201_CREATED if result.created else status.HTTP_200_OK
    return _out(result.view)


@router.get("/client-payments", response_model=OpenClientPaymentsOut)
async def list_open_payments(
    db: AsyncSession = Depends(get_db),
    _user: User = Depends(require_admin),
):
    found = await payment_svc.list_open(db)
    return OpenClientPaymentsOut(
        payments=[_out(v) for v in found.payments],
        jobs_without_payments=[_job_out(j) for j in found.jobs_without_payments],
    )


@router.get("/client-payments/{payment_id}", response_model=ClientPaymentOut)
async def get_payment(
    payment_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _user: User = Depends(require_admin),
):
    try:
        return _out(await payment_svc.get_payment(db, payment_id))
    except payment_svc.ClientPaymentError as exc:
        raise _map(exc) from exc


@router.patch("/client-payments/{payment_id}", response_model=ClientPaymentOut)
async def edit_payment(
    payment_id: uuid.UUID,
    payload: ClientPaymentEditIn,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_admin),
):
    changes = {
        f: getattr(payload, f)
        for f in payload.model_fields_set
        if f in payment_svc.EDITABLE_FIELDS
    }
    try:
        view = await payment_svc.edit_payment(
            db,
            user=user,
            payment_id=payment_id,
            expected_version=payload.expected_version,
            changes=changes,
        )
    except payment_svc.ClientPaymentError as exc:
        raise _map(exc) from exc
    return _out(view)


@router.post("/client-payments/{payment_id}/ask", response_model=ClientPaymentOut)
async def ask(
    payment_id: uuid.UUID,
    payload: ClientPaymentAskIn,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_admin),
):
    try:
        view = await payment_svc.ask(
            db,
            user=user,
            payment_id=payment_id,
            expected_version=payload.expected_version,
            amount=payload.amount,
            asked_on=payload.asked_on,
            due_on=payload.due_on,
        )
    except payment_svc.ClientPaymentError as exc:
        raise _map(exc) from exc
    return _out(view)


@router.post("/client-payments/{payment_id}/ask/take-back", response_model=ClientPaymentOut)
async def take_back_ask(
    payment_id: uuid.UUID,
    payload: ClientPaymentTakeBackIn,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_admin),
):
    try:
        view = await payment_svc.take_back_ask(
            db, user=user, payment_id=payment_id, expected_version=payload.expected_version
        )
    except payment_svc.ClientPaymentError as exc:
        raise _map(exc) from exc
    return _out(view)


@router.post("/client-payments/{payment_id}/receipts", response_model=ClientPaymentOut)
async def record_receipt(
    payment_id: uuid.UUID,
    payload: ClientPaymentReceiptIn,
    response: Response,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_admin),
):
    try:
        result = await payment_svc.record_receipt(
            db,
            user=user,
            payment_id=payment_id,
            create_client_id=payload.create_client_id,
            expected_version=payload.expected_version,
            amount=payload.amount,
            received_on=payload.received_on,
            other_money=payload.other_money,
        )
    except payment_svc.ClientPaymentError as exc:
        raise _map(exc) from exc
    response.status_code = status.HTTP_201_CREATED if result.created else status.HTTP_200_OK
    return _out(result.view)


@router.post(
    "/client-payments/{payment_id}/receipts/{receipt_id}/take-back",
    response_model=ClientPaymentOut,
)
async def take_back_receipt(
    payment_id: uuid.UUID,
    receipt_id: uuid.UUID,
    payload: ClientPaymentTakeBackIn,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_admin),
):
    try:
        view = await payment_svc.take_back_receipt(
            db,
            user=user,
            payment_id=payment_id,
            receipt_id=receipt_id,
            expected_version=payload.expected_version,
        )
    except payment_svc.ClientPaymentError as exc:
        raise _map(exc) from exc
    return _out(view)


@router.post(
    "/client-payments/{payment_id}/remove", status_code=status.HTTP_204_NO_CONTENT
)
async def remove_payment(
    payment_id: uuid.UUID,
    payload: ClientPaymentTakeBackIn,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_admin),
) -> None:
    try:
        await payment_svc.remove_payment(
            db, user=user, payment_id=payment_id, expected_version=payload.expected_version
        )
    except payment_svc.ClientPaymentError as exc:
        raise _map(exc) from exc
