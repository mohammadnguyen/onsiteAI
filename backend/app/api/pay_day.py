"""Pay day endpoints (DEC-PAYDAY-001). Builder (admin) only.

* ``GET  /pay-day`` — the settings, the list that is up now, the pay days
  ahead, the one before, and who is not on the list.
* ``PATCH /pay-day/settings`` — switch it on or change it.
* ``POST /pay-day/settings/turn-off``.
* ``POST /pay-day/payments`` — these workers were paid (201) or replay (200).
* ``GET  /pay-day/payments`` — what was paid, by pay day, newest first.
* ``GET  /pay-day/payments/{payment_id}`` — one, with the days it covered.
* ``POST /pay-day/payments/{payment_id}/take-back``.
* ``POST /pay-day/workers/{worker_id}/leave-out`` and ``…/put-back``.

Every change answers with what ``GET /pay-day`` would say after it, so that
the phone shows the new list without asking again.

Routes map domain exceptions to status codes and hold no business or
transaction logic.
"""

from __future__ import annotations

import uuid
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.deps import require_admin
from app.models.labour import Worker
from app.models.user import User
from app.schemas.pay_day import (
    AttendanceNowOut,
    AttendanceOut,
    CoveredDayOut,
    LeftOutWorkerOut,
    OpenLineOut,
    PaidBeforeOut,
    PayDayOut,
    PayDayPutBackIn,
    PayDaySettingsIn,
    PayDaySettingsOut,
    PayDayTurnOffIn,
    PayDayUserOut,
    PayDayWorkerOut,
    PayListOut,
    WorkerPaymentDetailOut,
    WorkerPaymentOut,
    WorkerPaymentsOut,
    WorkersPaidIn,
)
from app.services import pay_day as pay_day_svc

router = APIRouter(tags=["pay-day"])


def _user_out(user: User | None) -> PayDayUserOut | None:
    if user is None:
        return None
    return PayDayUserOut(user_id=user.user_id, full_name=user.full_name)


def _worker_fields(worker: Worker) -> dict:
    return dict(
        worker_id=worker.worker_id,
        display_name=worker.display_name,
        note=worker.note,
        is_active=worker.is_active,
    )


def _worker_out(worker: Worker) -> PayDayWorkerOut:
    return PayDayWorkerOut(**_worker_fields(worker))


def _line_out(line: pay_day_svc.Line) -> OpenLineOut:
    return OpenLineOut(
        worker=_worker_out(line.worker),
        days=line.days,
        hours=line.hours,
        cost=line.cost,
        without_rate=line.without_rate,
        without_hours=line.without_hours,
        over_a_day=line.over_a_day,
        earlier=line.earlier,
        paid_before=line.paid_before,
        records=[
            AttendanceOut(
                work_date=r.work_date,
                job_name=r.job_name,
                day_fraction=r.day_fraction,
                hours=r.hours,
                rate=r.rate,
            )
            for r in line.records
        ],
        seen=line.seen,
    )


def _payment_fields(view: pay_day_svc.PaymentView) -> dict:
    p = view.payment
    return dict(
        worker_payment_id=p.worker_payment_id,
        worker=_worker_out(view.worker),
        pay_day=p.pay_day,
        amount=p.amount,
        paid_on=p.paid_on,
        attendance_cost=p.attendance_cost,
        days=view.days,
        hours=view.hours,
        changed=view.changed,
        recorded_by=_user_out(view.recorded_by),
        created_at=p.created_at,
        taken_back_at=p.taken_back_at,
        taken_back_by=_user_out(view.taken_back_by),
    )


def _covered_out(day: pay_day_svc.CoveredDay) -> CoveredDayOut:
    then, now = day.then, day.now
    return CoveredDayOut(
        work_date=then.work_date,
        job_name=then.job_name,
        day_fraction=then.day_fraction,
        hours=then.hours,
        rate=then.rate,
        changed=day.changed,
        now=AttendanceNowOut(day_fraction=now.day_fraction, hours=now.hours) if now else None,
    )


def _list_out(shown: pay_day_svc.PayList) -> PayListOut:
    return PayListOut(
        pay_day=shown.pay_day,
        first_day=shown.first_day,
        last_day=shown.last_day,
        default_day_hours=shown.default_day_hours,
        open=[_line_out(line) for line in shown.open],
        paid=[WorkerPaymentOut(**_payment_fields(v)) for v in shown.paid],
        open_cost=shown.open_cost,
        paid_amount=shown.paid_amount,
    )


async def _now(db: AsyncSession) -> PayDayOut:
    found = await pay_day_svc.overview(db)
    row, before = found.settings, found.before
    return PayDayOut(
        settings=PayDaySettingsOut(
            is_on=row.is_on,
            frequency=row.frequency,
            up_to=row.up_to,
            counted_from=row.counted_from,
            version=row.version,
        )
        if row
        else None,
        list=_list_out(found.list) if found.list else None,
        coming=found.coming,
        before=PaidBeforeOut(
            pay_day=before.pay_day, people=before.people, amount=before.amount
        )
        if before
        else None,
        left_out=[
            LeftOutWorkerOut(**_worker_fields(x.worker), back_from=x.back_from)
            for x in found.left_out
        ],
    )


_STATUS = {
    pay_day_svc.PayDayPaymentNotFound: 404,
    pay_day_svc.PayDayWorkerNotFound: 404,
    pay_day_svc.PayDaySettingsChanged: 409,
    pay_day_svc.PayDayListChanged: 409,
    pay_day_svc.PayDayKeyReused: 409,
    pay_day_svc.PayDayTakenBack: 409,
    pay_day_svc.PayDayValidationError: 422,
}


def _map(exc: pay_day_svc.PayDayError) -> HTTPException:
    for cls, code in _STATUS.items():
        if isinstance(exc, cls):
            return HTTPException(status_code=code, detail=exc.message)
    return HTTPException(status_code=500, detail="Pay day error")


@router.get("", response_model=PayDayOut)
async def get_pay_day(
    db: AsyncSession = Depends(get_db), _user: User = Depends(require_admin)
):
    return await _now(db)


@router.patch("/settings", response_model=PayDayOut)
async def save_settings(
    payload: PayDaySettingsIn,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_admin),
):
    try:
        await pay_day_svc.save_settings(
            db,
            user=user,
            expected_version=payload.expected_version,
            frequency=payload.frequency,
            next_pay_day=payload.next_pay_day,
            up_to=payload.up_to,
            counted_from=payload.counted_from,
        )
    except pay_day_svc.PayDayError as exc:
        raise _map(exc) from exc
    return await _now(db)


@router.post("/settings/turn-off", response_model=PayDayOut)
async def turn_off(
    payload: PayDayTurnOffIn,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_admin),
):
    try:
        await pay_day_svc.turn_off(db, user=user, expected_version=payload.expected_version)
    except pay_day_svc.PayDayError as exc:
        raise _map(exc) from exc
    return await _now(db)


@router.post("/payments", response_model=PayDayOut)
async def record_payments(
    payload: WorkersPaidIn,
    response: Response,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_admin),
):
    try:
        recorded_now = await pay_day_svc.record_payments(
            db,
            user=user,
            pay_day=payload.pay_day,
            paid_on=payload.paid_on,
            items=[
                pay_day_svc.Paid(
                    create_client_id=i.create_client_id,
                    worker_id=i.worker_id,
                    seen=i.seen,
                    amount=i.amount,
                )
                for i in payload.items
            ],
        )
    except pay_day_svc.PayDayError as exc:
        raise _map(exc) from exc
    response.status_code = status.HTTP_201_CREATED if recorded_now else status.HTTP_200_OK
    return await _now(db)


@router.get("/payments", response_model=WorkerPaymentsOut)
async def list_payments(
    before: date | None = None,
    db: AsyncSession = Depends(get_db),
    _user: User = Depends(require_admin),
):
    """``before``: only pay days before this one, for the next part."""
    views, more = await pay_day_svc.history(db, before=before)
    return WorkerPaymentsOut(
        payments=[WorkerPaymentOut(**_payment_fields(v)) for v in views], more=more
    )


@router.get("/payments/{payment_id}", response_model=WorkerPaymentDetailOut)
async def get_payment(
    payment_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _user: User = Depends(require_admin),
):
    try:
        view = await pay_day_svc.get_payment(db, payment_id)
    except pay_day_svc.PayDayError as exc:
        raise _map(exc) from exc
    return WorkerPaymentDetailOut(
        **_payment_fields(view),
        last_day=view.payment.last_day,
        default_day_hours=view.payment.default_day_hours,
        covered=[_covered_out(c) for c in view.covered],
    )


@router.post("/payments/{payment_id}/take-back", response_model=PayDayOut)
async def take_back_payment(
    payment_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_admin),
):
    try:
        await pay_day_svc.take_back_payment(db, user=user, payment_id=payment_id)
    except pay_day_svc.PayDayError as exc:
        raise _map(exc) from exc
    return await _now(db)


@router.post("/workers/{worker_id}/leave-out", response_model=PayDayOut)
async def leave_out(
    worker_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_admin),
):
    try:
        await pay_day_svc.leave_out(db, user=user, worker_id=worker_id)
    except pay_day_svc.PayDayError as exc:
        raise _map(exc) from exc
    return await _now(db)


@router.post("/workers/{worker_id}/put-back", response_model=PayDayOut)
async def put_back(
    worker_id: uuid.UUID,
    payload: PayDayPutBackIn,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_admin),
):
    try:
        await pay_day_svc.put_back(
            db, user=user, worker_id=worker_id, counted_from=payload.counted_from
        )
    except pay_day_svc.PayDayError as exc:
        raise _map(exc) from exc
    return await _now(db)
