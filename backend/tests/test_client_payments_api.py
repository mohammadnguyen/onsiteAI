"""Client payments (DEC-CLIENT-PAY-001): the HTTP surface and its rules.

Adding a payment (and the same request twice), the sums of a Job, editing,
asking for it and taking that back, money in one part or several, more than
is open, two people recording the same money, the same amount on two lines, a
mistake taken back, taking a payment off the list, the list over all Jobs, a
Job with payments refusing deletion, the history and who made it, and that
nobody but the builder sees any of it. Made-up Jobs and amounts only.
"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import func, select

from app.core.security import create_access_token, hash_password
from app.core.sydney import sydney_today
from app.models import (
    ClientPayment,
    ClientPaymentAuditLog,
    ClientPaymentReceipt,
    Job,
    JobStatus,
)
from app.models.user import LanguageCode, User, UserRole

pytestmark = pytest.mark.asyncio

PAYMENT_KEYS = {
    "client_payment_id", "version", "job", "name", "amount", "expected_on",
    "asked_on", "due_on", "received", "outstanding", "last_received_on",
    "receipts", "created_by", "created_at", "updated_at",
}
RECEIPT_KEYS = {
    "receipt_id", "amount", "received_on", "recorded_by", "created_at",
    "taken_back_at", "taken_back_by",
}
TODAY = sydney_today()


def _day(offset: int) -> str:
    return (TODAY + timedelta(days=offset)).isoformat()


def _auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


async def _mk_job(db, admin, *, name="Job", status=JobStatus.active, contract=None) -> Job:
    job = Job(
        job_id=uuid.uuid4(), job_name=name, status=status, created_by=admin.user_id,
        contract_value_ex_gst=contract,
    )
    db.add(job)
    await db.flush()
    return job


async def _second_admin(db):
    uid = uuid.uuid4()
    user = User(
        user_id=uid, full_name="Second Admin", email=f"{uid}@example.com",
        password_hash=hash_password("x"), role=UserRole.admin,
        language_preference=LanguageCode.en, is_active=True,
    )
    db.add(user)
    await db.flush()
    return user, create_access_token({"sub": str(uid)})


async def _add(client, token, job, **body):
    payload = {
        "create_client_id": str(uuid.uuid4()), "name": "Frame", "amount": "27500.00", **body,
    }
    return await client.post(
        f"/jobs/{job.job_id}/client-payments", json=payload, headers=_auth(token)
    )


async def _added(client, token, job, **body) -> dict:
    r = await _add(client, token, job, **body)
    assert r.status_code == 201, r.text
    return r.json()


async def _post(client, token, payment, path, **body):
    """A change to ``payment`` as last seen, unless ``expected_version`` says."""
    payload = {"expected_version": payment["version"], **body}
    return await client.post(
        f"/client-payments/{payment['client_payment_id']}/{path}",
        json=payload, headers=_auth(token),
    )


async def _ask(client, token, payment, *, asked=-14, due=-7, amount=None):
    return await _post(
        client, token, payment, "ask", amount=amount or payment["amount"],
        asked_on=_day(asked), due_on=_day(due),
    )


async def _asked(client, token, payment, **kw) -> dict:
    r = await _ask(client, token, payment, **kw)
    assert r.status_code == 200, r.text
    return r.json()


async def _receive(client, token, payment, amount, *, on=0, key=None, **body):
    return await _post(
        client, token, payment, "receipts",
        create_client_id=str(key or uuid.uuid4()), amount=amount, received_on=_day(on), **body,
    )


async def _received(client, token, payment, amount, **kw) -> dict:
    r = await _receive(client, token, payment, amount, **kw)
    assert r.status_code == 201, r.text
    return r.json()


async def _job_list(client, token, job) -> dict:
    r = await client.get(f"/jobs/{job.job_id}/client-payments", headers=_auth(token))
    assert r.status_code == 200, r.text
    return r.json()


async def _open(client, token) -> dict:
    r = await client.get("/client-payments", headers=_auth(token))
    assert r.status_code == 200, r.text
    assert set(r.json()) == {"payments", "jobs_without_payments"}
    return r.json()


async def _open_ids(client, token) -> list[str]:
    return [p["client_payment_id"] for p in (await _open(client, token))["payments"]]


async def _history(db, payment) -> list[tuple[str, dict]]:
    q = (
        select(ClientPaymentAuditLog)
        .where(
            ClientPaymentAuditLog.client_payment_id == uuid.UUID(payment["client_payment_id"])
        )
        .order_by(ClientPaymentAuditLog.created_at)
    )
    return [(r.action, r.changed_fields) for r in (await db.execute(q)).scalars()]


async def _count(db, model) -> int:
    return (await db.execute(select(func.count()).select_from(model))).scalar_one()


# ---------------------------------------------------------------- adding


async def test_a_payment_is_added_as_typed(client, db_session, seeded_admin, admin_token):
    job = await _mk_job(db_session, seeded_admin, name="Smith St")
    body = await _added(
        client, admin_token, job, name="  Frame  ", amount="27500.5", expected_on=_day(20)
    )
    assert set(body) == PAYMENT_KEYS
    assert body["name"] == "Frame" and body["amount"] == "27500.50"
    assert body["expected_on"] == _day(20)
    assert body["asked_on"] is None and body["due_on"] is None
    assert body["received"] == "0.00" and body["outstanding"] == "27500.50"
    assert body["last_received_on"] is None and body["receipts"] == []
    assert body["version"] == 1
    assert body["job"] == {
        "job_id": str(job.job_id), "job_name": "Smith St", "job_code": None, "status": "active",
    }
    assert body["created_by"]["user_id"] == str(seeded_admin.user_id)
    assert await _history(db_session, body) == [
        (
            "created",
            {
                "job_id": str(job.job_id), "name": "Frame", "amount": "27500.50",
                "expected_on": _day(20),
            },
        )
    ]


async def test_the_same_request_twice_adds_one_payment(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin)
    key = str(uuid.uuid4())
    first = await _added(client, admin_token, job, create_client_id=key)
    # Changed since: the resend still names the values it was made with.
    r = await client.patch(
        f"/client-payments/{first['client_payment_id']}",
        json={"expected_version": 1, "name": "Frame stage"}, headers=_auth(admin_token),
    )
    assert r.status_code == 200, r.text

    again = await _add(client, admin_token, job, create_client_id=key)
    assert again.status_code == 200
    assert again.json()["client_payment_id"] == first["client_payment_id"]
    assert again.json()["name"] == "Frame stage"
    assert await _count(db_session, ClientPayment) == 1

    other_values = await _add(client, admin_token, job, create_client_id=key, amount="1.00")
    assert other_values.status_code == 409
    assert other_values.json()["detail"].startswith("key_reused:")
    other_job = await _mk_job(db_session, seeded_admin, name="Other")
    elsewhere = await _add(client, admin_token, other_job, create_client_id=key)
    assert elsewhere.status_code == 409
    assert elsewhere.json()["detail"].startswith("key_reused:")
    assert await _count(db_session, ClientPayment) == 1


@pytest.mark.parametrize(
    ("body", "word"),
    [
        ({"name": "   "}, "name_missing:"),
        ({"name": "x" * 121}, "name_too_long:"),
        ({"expected_on": _day(365 * 6)}, "date_too_far:"),
    ],
)
async def test_an_unusable_payment_is_refused(
    client, db_session, seeded_admin, admin_token, body, word
):
    job = await _mk_job(db_session, seeded_admin)
    r = await _add(client, admin_token, job, **body)
    assert r.status_code == 422
    assert r.json()["detail"].startswith(word)
    assert await _count(db_session, ClientPayment) == 0


@pytest.mark.parametrize("amount", ["0", "-5", "10.005", "10000000000.00", "abc", None])
async def test_an_unusable_amount_is_refused(
    client, db_session, seeded_admin, admin_token, amount
):
    job = await _mk_job(db_session, seeded_admin)
    assert (await _add(client, admin_token, job, amount=amount)).status_code == 422
    assert await _count(db_session, ClientPayment) == 0


async def test_an_unknown_job_is_not_found(client, admin_token):
    missing = Job(job_id=uuid.uuid4())
    r = await _add(client, admin_token, missing)
    assert r.status_code == 404
    r = await client.get(
        f"/jobs/{missing.job_id}/client-payments", headers=_auth(admin_token)
    )
    assert r.status_code == 404


# ------------------------------------------------------ the list of a Job


async def test_the_list_keeps_the_order_typed_in_and_adds_up(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin)
    other = await _mk_job(db_session, seeded_admin, name="Other")
    await _added(client, admin_token, other, name="Not this Job", amount="999.00")

    deposit = await _added(client, admin_token, job, name="Deposit", amount="11000.00")
    frame = await _added(client, admin_token, job, name="Frame", amount="27500.00")
    # Expected earlier than the others, typed in last: it stays last.
    await _added(client, admin_token, job, name="Extra work", amount="1500.00",
                 expected_on=_day(-30))

    # A deposit can arrive without ever having been asked for.
    await _received(client, admin_token, deposit, "11000.00", on=-20)
    frame = await _asked(client, admin_token, frame)
    await _received(client, admin_token, frame, "5000.00")
    # Nor does a part of one.
    fence = await _added(client, admin_token, job, name="Fence", amount="1000.00")
    await _received(client, admin_token, fence, "400.00")

    body = await _job_list(client, admin_token, job)
    assert set(body) == {"payments", "planned", "received", "waiting", "not_asked"}
    assert [p["name"] for p in body["payments"]] == [
        "Deposit", "Frame", "Extra work", "Fence",
    ]
    assert body["planned"] == "41000.00"
    assert body["received"] == "16400.00"
    assert body["waiting"] == "22500.00"
    assert body["not_asked"] == "2100.00"


async def test_an_empty_list_has_zero_sums(client, db_session, seeded_admin, admin_token):
    job = await _mk_job(db_session, seeded_admin)
    assert await _job_list(client, admin_token, job) == {
        "payments": [], "planned": "0.00", "received": "0.00", "waiting": "0.00",
        "not_asked": "0.00",
    }


async def test_a_completed_job_still_takes_payments(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin, status=JobStatus.completed)
    final = await _added(client, admin_token, job, name="Completion", amount="5000.00")
    final = await _asked(client, admin_token, final)
    assert final["job"]["status"] == "completed"
    assert final["client_payment_id"] in await _open_ids(client, admin_token)


# --------------------------------------------------------------- editing


async def test_editing_changes_only_what_was_sent(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin)
    p = await _added(client, admin_token, job, expected_on=_day(10))
    url = f"/client-payments/{p['client_payment_id']}"

    r = await client.patch(
        url, json={"expected_version": 1, "amount": "30000.00", "expected_on": None},
        headers=_auth(admin_token),
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["name"], body["amount"], body["expected_on"]) == ("Frame", "30000.00", None)
    assert body["version"] == 2
    history = await _history(db_session, p)
    assert history[1:] == [
        ("amount_changed", {"from": "27500.00", "to": "30000.00"}),
        ("expected_on_changed", {"from": _day(10), "to": None}),
    ]

    # The same values again, even from an old page: nothing changes.
    r = await client.patch(
        url, json={"expected_version": 1, "amount": "30000", "name": " Frame "},
        headers=_auth(admin_token),
    )
    assert r.status_code == 200 and r.json()["version"] == 2
    assert len(await _history(db_session, p)) == 3


@pytest.mark.parametrize("body", [{"name": None}, {"name": " "}, {"amount": None}])
async def test_the_name_and_the_amount_cannot_be_cleared(
    client, db_session, seeded_admin, admin_token, body
):
    job = await _mk_job(db_session, seeded_admin)
    p = await _added(client, admin_token, job)
    r = await client.patch(
        f"/client-payments/{p['client_payment_id']}",
        json={"expected_version": 1, **body}, headers=_auth(admin_token),
    )
    assert r.status_code == 422
    assert (await _job_list(client, admin_token, job))["payments"][0]["version"] == 1


async def test_the_amount_cannot_go_below_what_was_received(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin)
    p = await _added(client, admin_token, job)
    p = await _received(client, admin_token, p, "5000.00")
    url = f"/client-payments/{p['client_payment_id']}"
    r = await client.patch(
        url, json={"expected_version": p["version"], "amount": "4999.99"},
        headers=_auth(admin_token),
    )
    assert r.status_code == 422
    assert r.json()["detail"].startswith("below_received:")
    # Down to what arrived: the client paid less and that is the end of it.
    r = await client.patch(
        url, json={"expected_version": p["version"], "amount": "5000.00"},
        headers=_auth(admin_token),
    )
    assert r.status_code == 200
    assert r.json()["outstanding"] == "0.00"


async def test_another_amount_later_is_also_another_amount_asked_for(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin)
    p = await _asked(client, admin_token, await _added(client, admin_token, job))
    r = await client.patch(
        f"/client-payments/{p['client_payment_id']}",
        json={"expected_version": p["version"], "amount": "28000.00", "name": "Frame stage"},
        headers=_auth(admin_token),
    )
    assert r.status_code == 200, r.text
    days = {"asked_on": _day(-14), "due_on": _day(-7)}
    assert (r.json()["asked_on"], r.json()["due_on"]) == (_day(-14), _day(-7))
    assert (await _history(db_session, p))[2:] == [
        ("name_changed", {"from": "Frame", "to": "Frame stage"}),
        ("amount_changed", {"from": "27500.00", "to": "28000.00"}),
        (
            "asked_changed",
            {"from": {"amount": "27500.00", **days}, "to": {"amount": "28000.00", **days}},
        ),
    ]


# ------------------------------------------------------- asking for it


async def test_asking_records_amount_and_days_and_can_be_corrected(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin)
    p = await _added(client, admin_token, job)
    p = await _asked(client, admin_token, p, asked=-2, due=5)
    assert (p["asked_on"], p["due_on"], p["version"]) == (_day(-2), _day(5), 2)

    p2 = await _asked(client, admin_token, p, asked=-1, due=6)
    assert (p2["asked_on"], p2["due_on"], p2["version"]) == (_day(-1), _day(6), 3)
    # The answer got lost and the phone sends it again.
    again = await _asked(client, admin_token, p, asked=-1, due=6)
    assert again["version"] == 3

    r = await _post(client, admin_token, p2, "ask/take-back")
    assert r.status_code == 200
    assert (r.json()["asked_on"], r.json()["due_on"]) == (None, None)
    r = await _post(client, admin_token, p2, "ask/take-back")
    assert r.status_code == 200 and r.json()["version"] == 4

    first = {"amount": "27500.00", "asked_on": _day(-2), "due_on": _day(5)}
    second = {"amount": "27500.00", "asked_on": _day(-1), "due_on": _day(6)}
    assert (await _history(db_session, p))[1:] == [
        ("asked", first),
        ("asked_changed", {"from": first, "to": second}),
        ("ask_taken_back", second),
    ]


@pytest.mark.parametrize(
    ("asked", "due", "word"),
    [
        (1, 9, "date_in_future:"),
        (-1, -2, "due_before_asked:"),
        (-1, 365 * 6, "date_too_far:"),
    ],
)
async def test_impossible_days_are_refused(
    client, db_session, seeded_admin, admin_token, asked, due, word
):
    job = await _mk_job(db_session, seeded_admin)
    p = await _added(client, admin_token, job)
    r = await _ask(client, admin_token, p, asked=asked, due=due)
    assert r.status_code == 422
    assert r.json()["detail"].startswith(word)


async def test_another_amount_than_planned_is_asked_for(
    client, db_session, seeded_admin, admin_token
):
    """From then on it is the amount of the payment, and the old one is in the
    history."""
    job = await _mk_job(db_session, seeded_admin)
    p = await _added(client, admin_token, job)
    p = await _asked(client, admin_token, p, asked=-1, due=6, amount="26000.00")
    assert (p["amount"], p["outstanding"], p["version"]) == ("26000.00", "26000.00", 2)
    asked_for = {"amount": "26000.00", "asked_on": _day(-1), "due_on": _day(6)}
    assert (await _history(db_session, p))[1:] == [
        ("amount_changed", {"from": "27500.00", "to": "26000.00"}),
        ("asked", asked_for),
    ]

    # Only the amount was wrong.
    p = await _asked(client, admin_token, p, asked=-1, due=6, amount="26500.00")
    assert (await _history(db_session, p))[-1] == (
        "asked_changed", {"from": asked_for, "to": {**asked_for, "amount": "26500.00"}},
    )

    p = await _received(client, admin_token, p, "5000.00")
    r = await _ask(client, admin_token, p, asked=-1, due=6, amount="4999.99")
    assert r.status_code == 422 and r.json()["detail"].startswith("below_received:")
    r = await _ask(client, admin_token, p, asked=-1, due=6, amount="5000.00")
    assert r.status_code == 409 and r.json()["detail"].startswith("received_in_full:")


async def test_a_payment_received_in_full_is_not_asked_for(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin)
    p = await _added(client, admin_token, job, amount="100.00")
    p = await _received(client, admin_token, p, "100.00")
    r = await _ask(client, admin_token, p, asked=0, due=7)
    assert r.status_code == 409
    assert r.json()["detail"].startswith("received_in_full:")


# --------------------------------------------------------------- money


async def test_money_arrives_in_parts(client, db_session, seeded_admin, admin_token):
    job = await _mk_job(db_session, seeded_admin)
    p = await _added(client, admin_token, job, amount="13200.00")
    p = await _asked(client, admin_token, p)
    # Typed in out of order: shown by the day it arrived.
    p = await _received(client, admin_token, p, "200.10", on=-1)
    p = await _received(client, admin_token, p, "5000.00", on=-3)
    assert p["received"] == "5200.10" and p["outstanding"] == "7999.90"
    assert p["last_received_on"] == _day(-1)
    assert [r["received_on"] for r in p["receipts"]] == [_day(-3), _day(-1)]
    assert set(p["receipts"][0]) == RECEIPT_KEYS
    assert p["receipts"][0]["recorded_by"]["user_id"] == str(seeded_admin.user_id)
    assert p["client_payment_id"] in await _open_ids(client, admin_token)

    p = await _received(client, admin_token, p, "7999.90")
    assert p["outstanding"] == "0.00"
    assert p["client_payment_id"] not in await _open_ids(client, admin_token)
    assert [a for a, _ in await _history(db_session, p)] == [
        "created", "asked", "received", "received", "received",
    ]


async def test_more_than_is_open_is_refused(client, db_session, seeded_admin, admin_token):
    job = await _mk_job(db_session, seeded_admin)
    p = await _added(client, admin_token, job, amount="100.00")
    r = await _receive(client, admin_token, p, "100.01")
    assert r.status_code == 422 and r.json()["detail"].startswith("above_outstanding:")
    p = await _received(client, admin_token, p, "100.00")
    r = await _receive(client, admin_token, p, "0.01")
    assert r.status_code == 409 and r.json()["detail"].startswith("received_in_full:")
    assert await _count(db_session, ClientPaymentReceipt) == 1


async def test_money_cannot_arrive_in_the_future(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin)
    p = await _added(client, admin_token, job)
    r = await _receive(client, admin_token, p, "1.00", on=1)
    assert r.status_code == 422 and r.json()["detail"].startswith("date_in_future:")
    assert await _count(db_session, ClientPaymentReceipt) == 0


async def test_today_is_the_day_in_sydney(
    client, db_session, seeded_admin, admin_token, monkeypatch
):
    """Not the day of the server's own clock, which is yesterday's all morning."""
    monkeypatch.setattr(
        "app.services.client_payments.rules.sydney_today", lambda: date(2031, 3, 1)
    )
    job = await _mk_job(db_session, seeded_admin)
    p = await _added(client, admin_token, job)
    money = {"create_client_id": str(uuid.uuid4()), "amount": "1.00"}
    r = await _post(client, admin_token, p, "receipts", **money, received_on="2031-03-02")
    assert r.status_code == 422 and r.json()["detail"].startswith("date_in_future:")
    r = await _post(client, admin_token, p, "receipts", **money, received_on="2025-03-01")
    assert r.status_code == 422 and r.json()["detail"].startswith("date_too_far:")
    r = await _post(client, admin_token, p, "receipts", **money, received_on="2031-03-01")
    assert r.status_code == 201, r.text


async def test_the_same_receipt_twice_counts_once(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin)
    p = await _added(client, admin_token, job)
    key = uuid.uuid4()
    first = await _received(client, admin_token, p, "5000.00", key=key)
    # The phone did not get the answer: same key, and the version it knew.
    again = await _receive(client, admin_token, p, "5000.00", key=key)
    assert again.status_code == 200
    assert again.json()["received"] == "5000.00"
    assert again.json()["version"] == first["version"]
    assert await _count(db_session, ClientPaymentReceipt) == 1

    second = await _added(client, admin_token, job, name="Lock-up")
    for payment, amount, on in ((first, "5000.01", 0), (first, "5000.00", -1),
                                (second, "5000.00", 0)):
        other = await _receive(client, admin_token, payment, amount, on=on, key=key)
        assert other.status_code == 409
        assert other.json()["detail"].startswith("key_reused:")
    assert await _count(db_session, ClientPaymentReceipt) == 1


async def test_a_receipt_taken_back_meanwhile_is_not_answered_as_recorded(
    client, db_session, seeded_admin, admin_token
):
    """Its answer was lost, somebody took it back, and the phone sends it again:
    the money does not count, so it must not hear that all is well."""
    job = await _mk_job(db_session, seeded_admin)
    p = await _added(client, admin_token, job)
    key = uuid.uuid4()
    saved = await _received(client, admin_token, p, "5000.00", key=key)
    path = f"receipts/{saved['receipts'][0]['receipt_id']}/take-back"
    assert (await _post(client, admin_token, saved, path)).status_code == 200

    again = await _receive(client, admin_token, p, "5000.00", key=key)
    assert again.status_code == 404
    assert again.json()["detail"].startswith("receipt_not_found:")
    assert (await _job_list(client, admin_token, job))["received"] == "0.00"


async def test_the_same_amount_on_another_line_is_asked_about(
    client, db_session, seeded_admin, admin_token
):
    """One transfer is easily put on two lines of a Job. The app asks from the
    list it has; the server makes sure when that list is an old one."""
    _, second_token = await _second_admin(db_session)
    job = await _mk_job(db_session, seeded_admin)
    frame = await _added(client, admin_token, job)
    extra = await _added(client, admin_token, job, name="Extra work", amount="5000.00")
    frame = await _received(client, admin_token, frame, "5000.00", on=-1)

    r = await _receive(client, second_token, extra, "5000.00")
    assert r.status_code == 409
    assert r.json()["detail"].startswith("looks_recorded:")
    assert (await _job_list(client, admin_token, job))["received"] == "5000.00"
    # It is other money, they say. Sent again it is still recorded once.
    key = uuid.uuid4()
    for expected in (201, 200):
        r = await _receive(client, second_token, extra, "5000.00", key=key, other_money=True)
        assert r.status_code == expected, r.text
    assert (await _job_list(client, admin_token, job))["received"] == "10000.00"


async def test_what_does_not_look_like_the_same_money(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin)
    one = await _added(client, admin_token, job)
    two = await _added(client, admin_token, job, name="Lock-up")
    one = await _received(client, admin_token, one, "5000.00", on=-1)
    # Another amount, or another Job.
    two = await _received(client, admin_token, two, "5000.01")
    elsewhere = await _mk_job(db_session, seeded_admin, name="Other")
    there = await _added(client, admin_token, elsewhere)
    await _received(client, admin_token, there, "5000.00")
    # Days apart, but typed in a moment ago: it is asked about.
    r = await _receive(client, admin_token, two, "5000.00", on=-9)
    assert r.status_code == 409 and r.json()["detail"].startswith("looks_recorded:")

    # Typed in last week, it is only its day that counts.
    receipt = await db_session.get(
        ClientPaymentReceipt, uuid.UUID(one["receipts"][0]["receipt_id"])
    )
    receipt.created_at = datetime.now(UTC) - timedelta(days=7)
    await db_session.flush()
    for on in (0, -1, -2):
        r = await _receive(client, admin_token, two, "5000.00", on=on)
        assert r.status_code == 409, on
    two = await _received(client, admin_token, two, "5000.00", on=-3)

    # Taken back, it is not there.
    [_, last] = sorted(two["receipts"], key=lambda r: r["amount"], reverse=True)
    two = (await _post(
        client, admin_token, two, f"receipts/{last['receipt_id']}/take-back"
    )).json()
    await _received(client, admin_token, two, last["amount"], on=-3)


async def test_two_people_cannot_record_the_same_money_unnoticed(
    client, db_session, seeded_admin, admin_token
):
    _, second_token = await _second_admin(db_session)
    job = await _mk_job(db_session, seeded_admin)
    seen_by_both = await _added(client, admin_token, job)
    await _received(client, admin_token, seen_by_both, "5000.00")

    r = await _receive(client, second_token, seen_by_both, "5000.00")
    assert r.status_code == 409
    assert r.json()["detail"].startswith("payment_changed:")
    assert (await _job_list(client, admin_token, job))["received"] == "5000.00"


@pytest.mark.parametrize("path", ["ask", "ask/take-back", "remove"])
async def test_a_change_from_an_old_page_is_refused(
    client, db_session, seeded_admin, admin_token, path
):
    job = await _mk_job(db_session, seeded_admin)
    old = await _added(client, admin_token, job)
    now = await _asked(client, admin_token, old, asked=-3, due=4)
    asked = {"amount": "27500.00", "asked_on": _day(0), "due_on": _day(7)}
    r = await _post(client, admin_token, old, path, **(asked if path == "ask" else {}))
    assert r.status_code == 409 and r.json()["detail"].startswith("payment_changed:")
    r = await client.patch(
        f"/client-payments/{old['client_payment_id']}",
        json={"expected_version": old["version"], "name": "Other"}, headers=_auth(admin_token),
    )
    assert r.status_code == 409
    [kept] = (await _job_list(client, admin_token, job))["payments"]
    assert kept == now


async def test_money_is_not_taken_back_from_an_old_page(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin)
    old = await _added(client, admin_token, job)
    old = await _received(client, admin_token, old, "5000.00")
    now = await _received(client, admin_token, old, "100.00")
    path = f"receipts/{old['receipts'][0]['receipt_id']}/take-back"
    r = await _post(client, admin_token, old, path)
    assert r.status_code == 409 and r.json()["detail"].startswith("payment_changed:")
    [kept] = (await _job_list(client, admin_token, job))["payments"]
    assert kept == now


async def test_a_receipt_taken_back_stays_visible_and_no_longer_counts(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin)
    p = await _added(client, admin_token, job, amount="100.00")
    p = await _asked(client, admin_token, p)
    p = await _received(client, admin_token, p, "100.00")
    [receipt] = p["receipts"]
    path = f"receipts/{receipt['receipt_id']}/take-back"

    r = await _post(client, admin_token, p, path)
    assert r.status_code == 200, r.text
    after = r.json()
    assert after["received"] == "0.00" and after["outstanding"] == "100.00"
    assert after["last_received_on"] is None
    [kept] = after["receipts"]
    assert kept["receipt_id"] == receipt["receipt_id"] and kept["amount"] == "100.00"
    assert kept["taken_back_at"] is not None
    assert kept["taken_back_by"]["user_id"] == str(seeded_admin.user_id)
    assert after["client_payment_id"] in await _open_ids(client, admin_token)

    # Sent again after a lost answer: still taken back, nothing new written.
    r = await _post(client, admin_token, p, path)
    assert r.status_code == 200 and r.json()["version"] == after["version"]
    assert (await _history(db_session, p))[-1] == (
        "receipt_taken_back",
        {"receipt_id": receipt["receipt_id"], "amount": "100.00", "received_on": _day(0)},
    )


async def test_a_receipt_belongs_to_its_payment(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin)
    one = await _added(client, admin_token, job)
    other = await _added(client, admin_token, job)
    one = await _received(client, admin_token, one, "10.00")
    r = await _post(
        client, admin_token, other,
        f"receipts/{one['receipts'][0]['receipt_id']}/take-back",
    )
    assert r.status_code == 404
    assert (await _job_list(client, admin_token, job))["received"] == "10.00"


# ------------------------------------------------- taking it off the list


async def test_a_removed_payment_leaves_the_lists_and_stays_on_record(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin)
    key = str(uuid.uuid4())
    p = await _added(client, admin_token, job, expected_on=_day(-1), create_client_id=key)
    assert (await _post(client, admin_token, p, "remove")).status_code == 204
    # Sent again after a lost answer.
    assert (await _post(client, admin_token, p, "remove")).status_code == 204

    assert (await _job_list(client, admin_token, job))["payments"] == []
    assert await _open(client, admin_token) == {"payments": [], "jobs_without_payments": []}
    url = f"/client-payments/{p['client_payment_id']}"
    assert (await client.get(url, headers=_auth(admin_token))).status_code == 404
    r = await client.patch(
        url, json={"expected_version": 2, "name": "x"}, headers=_auth(admin_token)
    )
    assert r.status_code == 404
    assert (await _receive(client, admin_token, p, "1.00")).status_code == 404
    # The request that made it does not bring it back.
    r = await _add(
        client, admin_token, job, expected_on=_day(-1), create_client_id=key
    )
    assert r.status_code == 404

    row = await db_session.get(ClientPayment, uuid.UUID(p["client_payment_id"]))
    assert row.removed_by_user_id == seeded_admin.user_id and row.removed_at is not None
    assert [a for a, _ in await _history(db_session, p)] == ["created", "removed"]


async def test_a_payment_with_money_on_it_is_not_removed(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin)
    p = await _added(client, admin_token, job)
    p = await _received(client, admin_token, p, "10.00")
    r = await _post(client, admin_token, p, "remove")
    assert r.status_code == 409 and r.json()["detail"].startswith("payment_has_money:")

    r = await _post(
        client, admin_token, p, f"receipts/{p['receipts'][0]['receipt_id']}/take-back"
    )
    assert (await _post(client, admin_token, r.json(), "remove")).status_code == 204


async def test_a_job_with_payments_cannot_be_deleted(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin)
    p = await _added(client, admin_token, job)
    r = await client.delete(f"/jobs/{job.job_id}", headers=_auth(admin_token))
    assert r.status_code == 409
    assert r.json()["detail"] == (
        "Job has 1 client payment and cannot be deleted. Archive it instead."
    )
    # Taken off the list, it is still on record.
    assert (await _post(client, admin_token, p, "remove")).status_code == 204
    await _added(client, admin_token, job)
    r = await client.delete(f"/jobs/{job.job_id}", headers=_auth(admin_token))
    assert r.status_code == 409
    assert r.json()["detail"].startswith("Job has 2 client payments and cannot")


# ------------------------------------------------------------ who did it


async def test_every_change_names_who_made_it(client, db_session, seeded_admin, admin_token):
    second, second_token = await _second_admin(db_session)
    job = await _mk_job(db_session, seeded_admin)
    p = await _added(client, admin_token, job, expected_on=_day(1))
    p = await _asked(client, second_token, p)
    p = await _received(client, second_token, p, "10.00")
    [receipt] = p["receipts"]
    assert p["created_by"]["user_id"] == str(seeded_admin.user_id)
    assert receipt["recorded_by"] == {
        "user_id": str(second.user_id), "full_name": "Second Admin",
    }

    # Recorded by one, taken back by the other.
    path = f"receipts/{receipt['receipt_id']}/take-back"
    p = (await _post(client, admin_token, p, path)).json()
    [receipt] = p["receipts"]
    assert receipt["recorded_by"]["user_id"] == str(second.user_id)
    assert receipt["taken_back_by"]["user_id"] == str(seeded_admin.user_id)

    r = await client.patch(
        f"/client-payments/{p['client_payment_id']}",
        json={"expected_version": p["version"], "name": "Frame stage"},
        headers=_auth(second_token),
    )
    p = (await _post(client, admin_token, r.json(), "ask/take-back")).json()
    assert (await _post(client, second_token, p, "remove")).status_code == 204
    row = await db_session.get(ClientPayment, uuid.UUID(p["client_payment_id"]))
    assert row.removed_by_user_id == second.user_id

    q = (
        select(ClientPaymentAuditLog.action, ClientPaymentAuditLog.actor_user_id)
        .where(ClientPaymentAuditLog.client_payment_id == row.client_payment_id)
        .order_by(ClientPaymentAuditLog.created_at)
    )
    first = seeded_admin.user_id
    assert [tuple(r) for r in await db_session.execute(q)] == [
        ("created", first),
        ("asked", second.user_id),
        ("received", second.user_id),
        ("receipt_taken_back", first),
        ("name_changed", second.user_id),
        ("ask_taken_back", first),
        ("removed", second.user_id),
    ]


# -------------------------------------------------- the list over all Jobs


async def test_the_list_over_all_jobs(client, db_session, seeded_admin, admin_token):
    one = await _mk_job(db_session, seeded_admin, name="One")
    two = await _mk_job(db_session, seeded_admin, name="Two")

    async def add(job, name, *, expected=None, asked=None, due=None, got=None):
        p = await _added(
            client, admin_token, job, name=name, amount="100.00",
            expected_on=_day(expected) if expected is not None else None,
        )
        if asked is not None:
            p = await _asked(client, admin_token, p, asked=asked, due=due)
        if got is not None:
            await _received(client, admin_token, p, got)

    await add(one, "later", expected=30)
    await add(one, "no day")
    await add(one, "in full", expected=-5, asked=-5, due=-1, got="100.00")
    await add(two, "overdue", expected=20, asked=-9, due=-2)
    await add(two, "part", expected=-20, asked=-9, due=3, got="40.00")
    await add(one, "expected today", expected=0)

    body = (await _open(client, admin_token))["payments"]
    assert all(set(p) == PAYMENT_KEYS for p in body)
    # By the day to watch: due once asked for, expected before that. Those
    # without a day are not left out, they come last.
    assert [(p["job"]["job_name"], p["name"], p["outstanding"]) for p in body] == [
        ("Two", "overdue", "100.00"),
        ("One", "expected today", "100.00"),
        ("Two", "part", "60.00"),
        ("One", "later", "100.00"),
        ("One", "no day", "100.00"),
    ]


async def test_a_job_with_a_contract_price_and_no_payments_is_named(
    client, db_session, seeded_admin, admin_token
):
    """An empty list would otherwise read as nothing to do."""
    await _mk_job(db_session, seeded_admin, name="No price")
    await _mk_job(db_session, seeded_admin, name="Zero", contract=Decimal("0"))
    await _mk_job(
        db_session, seeded_admin, name="Finished", contract=Decimal("1000"),
        status=JobStatus.completed,
    )
    await _mk_job(db_session, seeded_admin, name="Beta", contract=Decimal("1000"))
    alpha = await _mk_job(db_session, seeded_admin, name="Alpha", contract=Decimal("1000"))

    async def names():
        return [j["job_name"] for j in (await _open(client, admin_token))["jobs_without_payments"]]

    assert await names() == ["Alpha", "Beta"]
    p = await _added(client, admin_token, alpha, amount="100.00")
    assert await names() == ["Beta"]
    # Received in full, it still has a list.
    p = await _received(client, admin_token, p, "100.00")
    assert await names() == ["Beta"]
    # Its only payment taken off again.
    p = (await _post(
        client, admin_token, p, f"receipts/{p['receipts'][0]['receipt_id']}/take-back"
    )).json()
    assert (await _post(client, admin_token, p, "remove")).status_code == 204
    [first, _] = (await _open(client, admin_token))["jobs_without_payments"]
    assert first == {
        "job_id": str(alpha.job_id), "job_name": "Alpha", "job_code": None, "status": "active",
    }


# ------------------------------------------------------------ builder only


async def test_nobody_but_the_builder(
    client, db_session, seeded_admin, admin_token, seeded_contributor, contributor_token
):
    job = await _mk_job(db_session, seeded_admin)
    p = await _added(client, admin_token, job)
    p = await _received(client, admin_token, p, "10.00")
    base = f"/client-payments/{p['client_payment_id']}"
    receipt = p["receipts"][0]["receipt_id"]
    version = {"expected_version": p["version"]}
    money = {"create_client_id": str(uuid.uuid4()), "amount": "1.00"}
    calls = [
        ("GET", f"/jobs/{job.job_id}/client-payments", None),
        ("POST", f"/jobs/{job.job_id}/client-payments", {**money, "name": "x"}),
        ("GET", "/client-payments", None),
        ("GET", base, None),
        ("PATCH", base, {**version, "name": "x"}),
        (
            "POST", f"{base}/ask",
            {**version, "amount": "2.00", "asked_on": _day(0), "due_on": _day(7)},
        ),
        ("POST", f"{base}/ask/take-back", version),
        ("POST", f"{base}/receipts", {**version, **money, "received_on": _day(0)}),
        ("POST", f"{base}/receipts/{receipt}/take-back", version),
        ("POST", f"{base}/remove", version),
    ]
    for method, url, body in calls:
        kwargs = {"json": body} if body is not None else {}
        r = await client.request(method, url, headers=_auth(contributor_token), **kwargs)
        assert r.status_code == 403, (method, url, r.text)
        assert r.json() == {"detail": "Admin only"}
        r = await client.request(method, url, **kwargs)
        assert r.status_code == 401, (method, url)
    # Every route of this feature is in the list above.
    from app.api.client_payments import router

    assert len(calls) == sum(len(route.methods) for route in router.routes)
    [kept] = (await _job_list(client, admin_token, job))["payments"]
    assert kept == p


async def test_the_database_refuses_impossible_rows(db_session, seeded_admin):
    """What a bug in the service could not get past. That no more is received
    than the amount is up to the service alone."""
    from sqlalchemy.exc import IntegrityError

    job = await _mk_job(db_session, seeded_admin)

    def payment(**kw):
        return ClientPayment(**{
            "job_id": job.job_id, "name": "Frame", "amount": Decimal("1.00"),
            "created_by_user_id": seeded_admin.user_id, "create_client_id": uuid.uuid4(), **kw,
        })

    for bad in (
        {"name": " "},
        {"amount": Decimal("0")},
        {"asked_on": TODAY},
        {"asked_on": TODAY, "due_on": TODAY - timedelta(days=1)},
        {"removed_by_user_id": seeded_admin.user_id},
    ):
        with pytest.raises(IntegrityError):
            async with db_session.begin_nested():
                db_session.add(payment(**bad))
                await db_session.flush()
    good = payment()
    db_session.add(good)
    await db_session.flush()
    with pytest.raises(IntegrityError):
        async with db_session.begin_nested():
            db_session.add(ClientPaymentReceipt(
                client_payment_id=good.client_payment_id, amount=Decimal("-1"),
                received_on=TODAY, recorded_by_user_id=seeded_admin.user_id,
                create_client_id=uuid.uuid4(),
            ))
            await db_session.flush()
