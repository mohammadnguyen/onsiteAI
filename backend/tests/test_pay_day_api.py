"""Pay day (DEC-PAYDAY-001): the list, marking somebody as paid, and who may.

Days, hours and cost of a line and what they are made of, compared with the
labour summary; one worker or several as paid, the same request twice, a list
that changed in the meantime, a day recorded late, a pay day nobody marked, a
mistake taken back, attendance changed or deleted afterwards, who is not paid
through the list, the history, and that nobody but the builder sees any of it.
Made-up people only.
"""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import func, select

from app.core.security import create_access_token, hash_password
from app.models import (
    Expense,
    LabourEntry,
    PayDayAuditLog,
    WorkerPayment,
    WorkerPaymentDay,
)
from app.models.user import LanguageCode, User, UserRole
from app.services.pay_day import common, settings, views
from tests.support.pay_day import FRIDAY, Api, Site, auth, dates, lines, paid

pytestmark = pytest.mark.asyncio

LINE_KEYS = {
    "worker", "days", "hours", "cost", "without_rate", "without_hours", "over_a_day",
    "earlier", "records", "seen",
}
PAYMENT_KEYS = {
    "worker_payment_id", "worker", "pay_day", "amount", "paid_on", "attendance_cost",
    "days", "hours", "changed", "recorded_by", "created_at", "taken_back_at",
    "taken_back_by",
}


@pytest.fixture(autouse=True)
def clock(monkeypatch):
    """The day it is in Sydney; call it to move on."""
    now = [FRIDAY]
    for module in (common, settings, views):
        monkeypatch.setattr(module, "sydney_today", lambda: date.fromisoformat(now[0]))

    def to(day):
        now[0] = day

    return to


@pytest.fixture
def api(client, admin_token):
    return Api(client, admin_token)


@pytest.fixture
def site(db_session, seeded_admin):
    return Site(db_session, seeded_admin)


@pytest.fixture
async def crew(site):
    """Ana worked two days in the week that is paid, Ben one and a half."""
    ana, ben = await site.worker("Ana", hourly_rate=50), await site.worker("ben")
    await site.days(ana, "2026-12-29", "2026-12-28")
    await site.day(ben, "2026-12-28", rate="40")
    await site.day(ben, "2026-12-30", rate="40", fraction="0.5", hours=None)
    return ana, ben


async def _count(db, model, *where) -> int:
    return (await db.execute(select(func.count()).select_from(model).where(*where))).scalar_one()


async def _default_day(client, token, hours) -> None:
    r = await client.patch(
        "/org-settings", json={"default_day_hours": hours}, headers=auth(token)
    )
    assert r.status_code == 200, r.text


async def _history(db) -> list[tuple[str, dict]]:
    q = select(PayDayAuditLog).order_by(PayDayAuditLog.created_at)
    return [(r.action, r.changed_fields) for r in (await db.execute(q)).scalars()]


# --- the list -----------------------------------------------------------------


async def test_before_it_is_set_up_there_is_nothing(api, crew):
    assert await api.get() == {
        "settings": None, "list": None, "coming": [], "before": None, "left_out": [],
    }
    assert await api.get("/payments") == {"payments": [], "more": False}


async def test_the_list_of_a_pay_day(api, site, crew):
    ana, ben = crew
    # Too early for the first list, and too late for this one.
    await site.days(ana, "2026-12-27", "2027-01-04")

    shown = await api.settings()

    assert shown == await api.get()
    assert shown["settings"] == {
        "is_on": True, "frequency": "weekly", "up_to": "before",
        "counted_from": "2026-12-28", "version": 1,
    }
    assert shown["coming"][:3] == ["2027-01-08", "2027-01-15", "2027-01-22"]
    assert len(shown["coming"]) == 8
    assert (shown["before"], shown["left_out"]) == (None, [])
    listed = shown["list"]
    assert {k: v for k, v in listed.items() if k != "open"} == {
        "pay_day": "2027-01-08", "first_day": "2026-12-28", "last_day": "2027-01-03",
        "default_day_hours": "10.00", "paid": [], "open_cost": "1320.00", "paid_amount": "0",
    }
    # By name, whatever the case.
    assert [line["worker"]["display_name"] for line in listed["open"]] == ["Ana", "ben"]
    first, second = listed["open"]
    assert set(first) == set(second) == LINE_KEYS
    assert first["worker"] == {
        "worker_id": str(ana.worker_id), "display_name": "Ana", "note": None, "is_active": True,
    }
    assert (first["days"], first["hours"], first["cost"]) == ("2.0", "16.00", "800.00")
    assert dates(first) == ["2026-12-28", "2026-12-29"]
    assert first["records"][0] == {
        "work_date": "2026-12-28", "job_name": "House", "day_fraction": "1.0",
        "hours": "8.00", "rate": "50.00",
    }
    # Half a day without hours: half of the company's default day of ten.
    assert Decimal(second["days"]) == Decimal("1.5")
    assert Decimal(second["hours"]) == 13
    assert (second["cost"], second["without_hours"], second["without_rate"]) == ("520.00", 1, 0)
    assert second["over_a_day"] == second["earlier"] == []


async def test_up_to_the_pay_day_itself(api, site, crew):
    ana, _ = crew
    await site.days(ana, "2027-01-01", "2027-01-02", "2027-01-08", "2027-01-09")

    shown = await api.settings(up_to="pay_day")

    assert (shown["list"]["first_day"], shown["list"]["last_day"]) == ("2027-01-02", "2027-01-08")
    assert {n: dates(line) for n, line in lines(shown).items()} == {
        "Ana": ["2027-01-02", "2027-01-08"]
    }


async def test_a_line_costs_what_the_labour_summary_says(client, admin_token, api, site):
    """Odd hours and rates, days without hours, two Jobs on one day."""
    ana, ben = await site.worker("Ana"), await site.worker("Ben")
    other = await site.job("Garage")
    await _default_day(client, admin_token, "7.6")
    await site.day(ana, "2026-12-28", hours="7.33", rate="41.37")
    await site.day(ana, "2026-12-29", hours="6.67", rate="38.95", fraction="0.5")
    await site.day(ana, "2026-12-29", hours=None, rate="38.95", fraction="0.5", job=other)
    await site.day(ben, "2026-12-31", hours=None, rate="33.33")
    await site.day(ben, "2027-01-02", hours="0.25", rate="61.11", fraction="0.5")

    shown = await api.settings()
    r = await client.get(
        "/labour-summary?from=2026-12-28&to=2027-01-03", headers=auth(admin_token)
    )

    summary = {w["display_name"]: w for w in r.json()["workers"]}
    assert set(summary) == set(lines(shown)) == {"Ana", "Ben"}
    for name, line in lines(shown).items():
        exact = Decimal(summary[name]["labour_cost"])
        assert abs(Decimal(line["cost"]) - exact) <= Decimal("0.005"), name
        assert Decimal(line["days"]) == Decimal(summary[name]["total_days"])
    assert Decimal(lines(shown)["Ben"]["hours"]) == Decimal("7.85")


async def test_a_line_says_what_it_is_made_of(api, site):
    ana, ben = await site.worker("Ana"), await site.worker("Ben", note="concreter")
    other = await site.job("Garage")
    await site.day(ana, "2026-12-28")
    # One day typed in on two Jobs, one day without a rate.
    await site.day(ana, "2026-12-29")
    await site.day(ana, "2026-12-29", job=other)
    await site.day(ana, "2026-12-30", rate=None)
    # A rate of nothing is a rate.
    await site.day(ben, "2026-12-28", rate="0")

    shown = await api.settings()

    first, second = shown["list"]["open"]
    # No partial sum: it would look like the amount to pay.
    assert (first["cost"], first["without_rate"]) == (None, 1)
    assert (first["days"], first["over_a_day"]) == ("4.0", ["2026-12-29"])
    assert {r["job_name"] for r in first["records"]} == {"House", "Garage"}
    assert (second["cost"], second["without_rate"]) == ("0.00", 0)
    assert second["worker"]["note"] == "concreter"
    # Only the lines that have a cost.
    assert shown["list"]["open_cost"] == "0.00"


async def test_somebody_who_left_is_still_listed(api, site):
    gone = await site.worker("Gone", is_active=False)
    await site.day(gone, "2026-12-28")
    [line] = (await api.settings())["list"]["open"]
    assert (line["worker"]["display_name"], line["worker"]["is_active"]) == ("Gone", False)


# --- marking somebody as paid ---------------------------------------------------


async def test_one_worker_is_marked_as_paid(api, crew, db_session, seeded_admin):
    ana, _ = crew
    shown = await api.settings()

    after = await api.pay(shown, "Ana", amounts={"Ana": "780.50"}, paid_on="2027-01-07")

    assert after == await api.get()
    assert list(lines(after)) == ["ben"]
    assert (after["list"]["open_cost"], after["list"]["paid_amount"]) == ("520.00", "780.50")
    # Somebody is open still, so today's reminder stands.
    assert after["coming"][0] == FRIDAY
    payment = paid(after)["Ana"]
    assert set(payment) == PAYMENT_KEYS
    assert (payment["amount"], payment["attendance_cost"]) == ("780.50", "800.00")
    assert (payment["paid_on"], payment["pay_day"]) == ("2027-01-07", FRIDAY)
    assert (payment["days"], payment["hours"], payment["changed"]) == ("2.0", "16.00", False)
    assert payment["recorded_by"] == {
        "user_id": str(seeded_admin.user_id), "full_name": seeded_admin.full_name,
    }
    assert payment["taken_back_at"] is payment["taken_back_by"] is None

    detail = await api.get(f"/payments/{payment['worker_payment_id']}")
    assert set(detail) == PAYMENT_KEYS | {"last_day", "default_day_hours", "covered"}
    assert (detail["last_day"], detail["default_day_hours"]) == ("2027-01-03", "10.00")
    assert detail["covered"] == [
        {
            "work_date": day, "job_name": "House", "day_fraction": "1.0", "hours": "8.00",
            "rate": "50.00", "changed": False, "now": {"day_fraction": "1.0", "hours": "8.00"},
        }
        for day in ("2026-12-28", "2026-12-29")
    ]
    assert (await _history(db_session))[-1] == ("paid", {
        "pay_day": FRIDAY, "amount": "780.50", "paid_on": "2027-01-07",
        "attendance_cost": "800.00", "days": "2.0",
    })


async def test_paying_writes_no_expense_and_leaves_attendance_alone(api, crew, db_session):
    def rows():
        return select(LabourEntry.entry_id, LabourEntry.updated_at).order_by(LabourEntry.entry_id)

    before = (await db_session.execute(rows())).all()
    await api.pay(await api.settings())
    assert await _count(db_session, Expense) == 0
    assert (await db_session.execute(rows())).all() == before


async def test_everybody_at_once_then_the_next_pay_day(api, site, crew):
    ana, _ = crew
    shown = await api.settings()

    after = await api.pay(shown)

    # Nobody is open: the page is about the next pay day, the last one is under
    # "before", and today's reminder is off.
    assert after["list"]["pay_day"] == "2027-01-15"
    assert (after["list"]["first_day"], after["list"]["last_day"]) == ("2027-01-04", "2027-01-10")
    assert after["list"]["open"] == after["list"]["paid"] == []
    assert after["before"] == {"pay_day": FRIDAY, "people": 2, "amount": "1320.00"}
    assert after["coming"][0] == "2027-01-15"

    await site.day(ana, "2027-01-05")
    assert list(lines(await api.get())) == ["Ana"]


async def test_together_or_not_at_all(api, crew, db_session):
    _, ben = crew
    shown = await api.settings()
    [entry] = (
        await db_session.execute(
            select(LabourEntry).where(
                LabourEntry.worker_id == ben.worker_id, LabourEntry.hours.is_not(None)
            )
        )
    ).scalars()
    entry.hours = Decimal("6")
    await db_session.flush()

    r = await api.pay(shown, expect=None)

    assert (r.status_code, r.json()["detail"].split(":")[0]) == (409, "list_changed")
    for model in (WorkerPayment, WorkerPaymentDay):
        assert await _count(db_session, model) == 0
    # They look again, and it is saved.
    after = await api.pay(await api.get())
    assert after["before"]["amount"] == "1240.00"


async def test_a_change_that_touches_only_somebody_else_does_not_stand_in_the_way(
    api, site, crew
):
    ana, ben = crew
    shown = await api.settings()
    await site.day(ben, "2026-12-31")
    after = await api.pay(shown, "Ana")
    assert (list(paid(after)), lines(after)["ben"]["days"]) == (["Ana"], "2.5")


async def test_the_default_day_only_matters_where_hours_are_missing(
    client, admin_token, api, crew
):
    shown = await api.settings()
    await _default_day(client, admin_token, "8")
    now = await api.get()
    assert lines(now)["Ana"] == lines(shown)["Ana"]
    assert lines(now)["ben"]["cost"] == "480.00"
    assert (await api.pay(shown, "ben", expect=None)).status_code == 409
    # What was paid keeps the day it was worked out with.
    after = await api.pay(now, "ben")
    await _default_day(client, admin_token, "9")
    assert paid(await api.get()) == paid(after)
    assert Decimal(paid(after)["ben"]["hours"]) == 12


async def test_a_lost_answer_asked_for_again(api, crew, db_session):
    shown = await api.settings()
    keys = {"Ana": uuid.uuid4(), "ben": uuid.uuid4()}
    first = await api.pay(shown, keys=keys)
    assert await api.pay(shown, keys=keys, expect=200) == first
    assert await _count(db_session, WorkerPayment) == 2

    # The same keys for something else: another amount, day or worker.
    cost = {name: line["cost"] for name, line in lines(shown).items()}
    crossed = {
        "keys": {"Ana": keys["ben"], "ben": keys["Ana"]},
        "amounts": {"Ana": cost["ben"], "ben": cost["Ana"]},
    }
    for change in ({"amounts": {"Ana": "1.00"}}, {"paid_on": "2027-01-07"}, crossed):
        r = await api.pay(shown, expect=None, **{"keys": keys, **change})
        assert (r.status_code, r.json()["detail"].split(":")[0]) == (409, "key_reused")
    # One of the two was taken back since: they have to hear that.
    payment = next(p for p in (await api.get("/payments"))["payments"])
    await api.send("POST", f"/payments/{payment['worker_payment_id']}/take-back", expect=200)
    assert (await api.pay(shown, keys=keys, expect=None)).status_code == 404


async def test_somebody_else_was_faster(client, api, crew, db_session, seeded_admin):
    uid = uuid.uuid4()
    db_session.add(User(
        user_id=uid, full_name="Second Admin", email=f"{uid}@example.com",
        password_hash=hash_password("x"), role=UserRole.admin,
        language_preference=LanguageCode.en, is_active=True,
    ))
    await db_session.flush()
    other = Api(client, create_access_token({"sub": str(uid)}))
    shown = await api.settings()
    # Even with the same key: a key is one person's.
    keys = {"Ana": uuid.uuid4()}
    await other.pay(shown, "Ana", keys=keys)

    r = await api.pay(shown, "Ana", keys=keys, expect=None)
    assert (r.status_code, r.json()["detail"].split(":")[0]) == (409, "list_changed")
    # Looking again says who it was.
    payment = paid(await api.get())["Ana"]
    assert payment["recorded_by"]["full_name"] == "Second Admin"
    assert await _count(db_session, WorkerPayment) == 1
    # And who took it back, when that was not the same person.
    path = f"/payments/{payment['worker_payment_id']}"
    await api.send("POST", f"{path}/take-back", expect=200)
    kept = await api.get(path)
    assert (kept["recorded_by"]["full_name"], kept["taken_back_by"]["user_id"]) == (
        "Second Admin", str(seeded_admin.user_id),
    )


@pytest.mark.parametrize(
    ("change", "word"),
    [
        ({"paid_on": "2027-01-09"}, "date_in_future"),
        ({"paid_on": "2025-12-31"}, "date_too_far"),
        ({"amounts": {"Ana": "0"}}, None),
        ({"amounts": {"Ana": "-5"}}, None),
        ({"amounts": {"Ana": "10.005"}}, None),
        ({"amounts": {"Ana": "12345678901.00"}}, None),
        ({"amounts": {"Ana": None}}, None),
    ],
)
async def test_what_cannot_be_an_amount_or_a_day(api, crew, db_session, change, word):
    shown = await api.settings()
    r = await api.pay(shown, "Ana", expect=None, **change)
    assert r.status_code == 422, r.text
    if word:
        assert r.json()["detail"].startswith(f"{word}:")
    assert await _count(db_session, WorkerPayment) == 0


async def test_a_worker_is_in_a_request_once(api, crew):
    shown = await api.settings()
    twice = {**shown, "list": {**shown["list"], "open": shown["list"]["open"][:1] * 2}}
    r = await api.pay(twice, expect=None)
    assert (r.status_code, r.json()["detail"].split(":")[0]) == (422, "worker_twice")
    body = {"pay_day": FRIDAY, "paid_on": FRIDAY, "items": []}
    assert (await api.send("POST", "/payments", body)).status_code == 422


async def test_a_list_that_is_not_up_any_more(api, crew, clock):
    shown = await api.settings()
    clock("2027-01-15")
    # It is the next pay day's list now, with the same people on it.
    r = await api.pay(shown, paid_on="2027-01-15", expect=None)
    assert (r.status_code, r.json()["detail"].split(":")[0]) == (409, "list_changed")
    await api.send("POST", "/settings/turn-off", {"expected_version": 1}, expect=200)
    assert (await api.pay(shown, expect=None)).status_code == 409


async def test_a_worker_without_a_rate_gets_the_amount_that_was_typed(api, site):
    ana = await site.worker("Ana")
    await site.day(ana, "2026-12-28", rate=None)
    shown = await api.settings()
    after = await api.pay(shown, amounts={"Ana": "400.00"})
    payment = (await api.get("/payments"))["payments"][0]
    assert (payment["amount"], payment["attendance_cost"]) == ("400.00", None)
    assert after["before"]["amount"] == "400.00"


# --- days that come late, or were not marked -----------------------------------


async def test_a_day_recorded_after_the_payment_is_on_the_next_list(api, site, crew):
    ana, _ = crew
    after = await api.pay(await api.settings(), "Ana")
    await site.day(ana, "2026-12-31")

    # Ben is open still; Ana was paid for this pay day already.
    shown = await api.get()
    assert (shown["list"]["pay_day"], list(lines(shown))) == (FRIDAY, ["ben"])
    assert list(paid(shown)) == list(paid(after)) == ["Ana"]
    await api.pay(shown)
    shown = await api.get()
    assert shown["list"]["pay_day"] == "2027-01-15"
    late = lines(shown)["Ana"]
    assert dates(late) == late["earlier"] == ["2026-12-31"]


async def test_a_pay_day_nobody_marked_is_on_the_next_list(api, site, crew, clock):
    ana, ben = crew
    await api.settings()
    await site.day(ana, "2027-01-05")
    clock("2027-01-14")
    assert (await api.get())["list"]["pay_day"] == FRIDAY
    clock("2027-01-15")
    shown = await api.get()
    assert shown["list"]["pay_day"] == "2027-01-15"
    assert lines(shown)["Ana"]["earlier"] == ["2026-12-28", "2026-12-29"]
    assert dates(lines(shown)["Ana"]) == ["2026-12-28", "2026-12-29", "2027-01-05"]
    assert dates(lines(shown)["ben"]) == ["2026-12-28", "2026-12-30"]


async def test_paying_before_pay_day(api, site, crew, clock):
    ana, _ = crew
    clock("2027-01-06")
    shown = await api.settings()
    assert (shown["list"]["pay_day"], shown["coming"][0]) == (FRIDAY, FRIDAY)

    after = await api.pay(shown, paid_on="2027-01-06")

    # The list stays on this pay day, all done; its reminder is off.
    assert (after["list"]["pay_day"], after["list"]["open"]) == (FRIDAY, [])
    assert set(paid(after)) == {"Ana", "ben"}
    assert after["coming"][0] == "2027-01-15"
    clock("2027-01-08")
    shown = await api.get()
    assert (shown["list"]["pay_day"], shown["coming"][0]) == ("2027-01-15", "2027-01-15")
    assert shown["before"] == {"pay_day": FRIDAY, "people": 2, "amount": "1320.00"}


# --- a mistake, and attendance that changes afterwards --------------------------


async def test_a_payment_taken_back(api, crew, db_session, seeded_admin):
    after = await api.pay(await api.settings())
    payment = next(
        p for p in (await api.get("/payments"))["payments"]
        if p["worker"]["display_name"] == "Ana"
    )
    path = f"/payments/{payment['worker_payment_id']}"
    assert after["list"]["pay_day"] == "2027-01-15"

    back = await api.send("POST", f"{path}/take-back", expect=200)

    # Open again, on the list it was on.
    assert (back["list"]["pay_day"], list(lines(back)), list(paid(back))) == (
        FRIDAY, ["Ana"], ["ben"],
    )
    again = await api.send("POST", f"{path}/take-back", expect=200)
    assert again == back
    kept = await api.get(path)
    assert kept["taken_back_by"]["user_id"] == str(seeded_admin.user_id)
    assert kept["taken_back_at"] and len(kept["covered"]) == 2 and not kept["changed"]
    assert [a for a, _ in await _history(db_session)] == [
        "settings_changed", "paid", "paid", "payment_taken_back",
    ]
    # And paid once more, with the right amount. Both are in the history.
    await api.pay(back, amounts={"Ana": "750.00"})
    found = [
        (p["amount"], p["taken_back_at"] is not None)
        for p in (await api.get("/payments"))["payments"]
        if p["worker"]["display_name"] == "Ana"
    ]
    assert found == [("800.00", True), ("750.00", False)]
    assert (await api.send("POST", f"/payments/{uuid.uuid4()}/take-back")).status_code == 404
    assert (await api.send("GET", f"/payments/{uuid.uuid4()}")).status_code == 404


async def test_attendance_changed_after_the_payment(client, admin_token, api, crew, db_session):
    ana, _ = crew
    await api.pay(await api.settings(), "Ana")
    path = f"/payments/{paid(await api.get())['Ana']['worker_payment_id']}"
    first, second = (
        await db_session.execute(
            select(LabourEntry)
            .where(LabourEntry.worker_id == ana.worker_id)
            .order_by(LabourEntry.work_date)
        )
    ).scalars()

    first.hours = Decimal("6.50")
    await db_session.flush()
    r = await client.delete(f"/labour-entries/{second.entry_id}", headers=auth(admin_token))
    assert r.status_code == 204, r.text

    detail = await api.get(path)
    assert [(c["changed"], c["now"]) for c in detail["covered"]] == [
        (True, {"day_fraction": "1.0", "hours": "6.50"}), (True, None),
    ]
    # What was paid stays as it was, and nobody is told that anything is owed.
    assert (detail["changed"], detail["amount"], detail["hours"]) == (True, "800.00", "16.00")
    shown = await api.get()
    assert paid(shown)["Ana"]["changed"] is True
    assert "Ana" not in lines(shown)
    # Taken back it covers nothing, so there is nothing to look at any more.
    await api.send("POST", f"{path}/take-back", expect=200)
    assert (await api.get(path))["changed"] is False


async def test_a_job_can_be_deleted_once_its_attendance_is(
    client, admin_token, api, site, db_session
):
    ana, job = await site.worker("Ana"), await site.job("Short one")
    entry = await site.day(ana, "2026-12-28", job=job)
    await api.pay(await api.settings())
    await client.delete(f"/labour-entries/{entry.entry_id}", headers=auth(admin_token))
    r = await client.delete(f"/jobs/{job.job_id}", headers=auth(admin_token))
    assert r.status_code == 204, r.text
    payment = (await api.get("/payments"))["payments"][0]
    detail = await api.get(f"/payments/{payment['worker_payment_id']}")
    assert [c["job_name"] for c in detail["covered"]] == ["Short one"]


# --- who is on the list ----------------------------------------------------------


async def test_a_worker_who_is_not_paid_through_the_list(api, site, crew, db_session):
    ana, ben = crew
    await api.settings()
    path = f"/workers/{ben.worker_id}"

    shown = await api.send("POST", f"{path}/leave-out", expect=200)
    assert list(lines(shown)) == ["Ana"]
    assert [w["display_name"] for w in shown["left_out"]] == ["ben"]
    assert await api.send("POST", f"{path}/leave-out", expect=200) == shown

    # Back from the 30th on: what was before that was settled another way.
    body = {"counted_from": "2026-12-30"}
    shown = await api.send("POST", f"{path}/put-back", body, expect=200)
    assert (dates(lines(shown)["ben"]), shown["left_out"]) == (["2026-12-30"], [])
    # Putting back somebody who is on it changes nothing.
    body = {"counted_from": "2026-12-28"}
    assert await api.send("POST", f"{path}/put-back", body, expect=200) == shown
    assert [h for h in await _history(db_session) if h[0].startswith("worker")] == [
        ("worker_left_out", {}), ("worker_put_back", {"counted_from": "2026-12-30"}),
    ]
    unknown = f"/workers/{uuid.uuid4()}"
    assert (await api.send("POST", f"{unknown}/leave-out")).status_code == 404
    assert (await api.send("POST", f"{unknown}/put-back", body)).status_code == 404


# --- the history -----------------------------------------------------------------


async def test_the_history_in_parts(api, site, clock):
    ana = await site.worker("Ana")
    await api.settings()
    expected = []
    for n in range(14):
        pay_day = date.fromisoformat(FRIDAY) + timedelta(days=7 * n)
        clock(pay_day.isoformat())
        await site.day(ana, (pay_day - timedelta(days=9)).isoformat())
        await api.pay(await api.get(), amounts={"Ana": f"{100 + n}.00"})
        expected.insert(0, (pay_day.isoformat(), f"{100 + n}.00"))

    part = await api.get("/payments")
    assert part["more"] is True
    assert [(p["pay_day"], p["amount"]) for p in part["payments"]] == expected[:12]
    rest = await api.get(f"/payments?before={expected[11][0]}")
    assert rest["more"] is False
    assert [(p["pay_day"], p["amount"]) for p in rest["payments"]] == expected[12:]


# --- who may ------------------------------------------------------------------------


async def test_nobody_but_the_builder(client, api, crew, contributor_token):
    ana, _ = crew
    shown = await api.pay(await api.settings(), "Ana")
    payment = f"/payments/{paid(shown)['Ana']['worker_payment_id']}"
    settings_body = {"expected_version": 1, "frequency": "weekly", "up_to": "before"}
    routes = [
        ("GET", "", None), ("GET", "/payments", None), ("GET", payment, None),
        ("PUT", "/settings", settings_body),
        ("POST", "/settings/turn-off", {"expected_version": 1}),
        ("POST", "/payments", {
            "pay_day": FRIDAY, "paid_on": FRIDAY, "items": [{
                "create_client_id": str(uuid.uuid4()), "worker_id": str(ana.worker_id),
                "seen": "x", "amount": "1.00",
            }],
        }),
        ("POST", f"{payment}/take-back", None),
        ("POST", f"/workers/{ana.worker_id}/leave-out", None),
        ("POST", f"/workers/{ana.worker_id}/put-back", {"counted_from": FRIDAY}),
    ]
    from app.api.pay_day import router

    assert len(routes) == len(router.routes)
    worker = Api(client, contributor_token)
    for method, path, body in routes:
        assert (await worker.send(method, path, body)).status_code == 403, path
        r = await client.request(method, f"/pay-day{path}", json=body)
        assert r.status_code == 401, path
    assert await api.get() == shown


async def test_nothing_unknown_is_taken(api, crew):
    shown = await api.settings()
    line = shown["list"]["open"][0]
    item = {
        "create_client_id": str(uuid.uuid4()), "worker_id": line["worker"]["worker_id"],
        "seen": line["seen"], "amount": "1.00",
    }
    body = {"pay_day": FRIDAY, "paid_on": FRIDAY, "items": [item]}
    for wrong in ({**body, "tax": "1"}, {**body, "items": [{**item, "super": "1"}]}):
        assert (await api.send("POST", "/payments", wrong)).status_code == 422
