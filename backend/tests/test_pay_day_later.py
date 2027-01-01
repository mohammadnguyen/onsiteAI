"""Pay day (DEC-PAYDAY-001): what comes after the list, and after a payment.

A day recorded late, a pay day nobody marked or without anything recorded,
workers paid early and then for the rest, a mistake taken back, attendance
changed, deleted or recorded again afterwards, and who is not paid through the
list. Made-up people only.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.models import LabourEntry
from tests.support.pay_day import (
    FRIDAY,
    Api,
    Site,
    auth,
    dates,
    history,
    lines,
    paid,
    set_clock,
)

pytestmark = pytest.mark.asyncio


@pytest.fixture(autouse=True)
def clock(monkeypatch):
    return set_clock(monkeypatch)


@pytest.fixture
def api(client, admin_token):
    return Api(client, admin_token)


@pytest.fixture
def site(db_session, seeded_admin):
    return Site(db_session, seeded_admin)


@pytest.fixture
async def crew(site):
    return await site.crew()


async def _attendance(db, worker) -> list[LabourEntry]:
    q = select(LabourEntry).where(LabourEntry.worker_id == worker.worker_id)
    return list((await db.execute(q.order_by(LabourEntry.work_date))).scalars())


async def _delete(client, token, entry) -> None:
    r = await client.delete(f"/labour-entries/{entry.entry_id}", headers=auth(token))
    assert r.status_code == 204, r.text


def _path(shown, name) -> str:
    return f"/payments/{paid(shown)[name]['worker_payment_id']}"


async def _take_back(api, path) -> dict:
    return await api.send("POST", f"{path}/take-back", expect=200)


async def _leave_out(api, worker) -> dict:
    return await api.send("POST", f"/workers/{worker.worker_id}/leave-out", expect=200)


async def _put_back(api, worker, day) -> dict:
    path = f"/workers/{worker.worker_id}/put-back"
    return await api.send("POST", path, {"counted_from": day}, expect=200)


async def _back_from(api) -> str:
    [left] = (await api.get())["left_out"]
    return left["back_from"]


# --- which list is up -------------------------------------------------------------


async def test_a_pay_day_nobody_marked_is_on_the_next_list(api, site, crew, clock):
    ana, _ = crew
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


async def test_a_pay_day_before_anything_is_recorded(api, site, clock):
    """Attendance is often written down on pay day itself, so the reminder of
    that day has to stay."""
    shown = await api.settings()
    assert shown["list"]["pay_day"] == shown["coming"][0] == FRIDAY
    assert shown["list"]["open"] == shown["list"]["paid"] == []
    clock("2027-01-09")
    assert (await api.get())["list"]["pay_day"] == "2027-01-15"
    # Written down later still: it was for that pay day.
    await site.day(await site.worker("Ana"), "2026-12-28")
    shown = await api.get()
    assert (shown["list"]["pay_day"], list(lines(shown))) == (FRIDAY, ["Ana"])


async def test_the_list_stays_for_the_day_on_which_the_last_one_is_marked(api, crew, clock):
    await api.settings()
    clock("2027-01-11")
    after = await api.pay(await api.get(), paid_on=FRIDAY)
    assert (after["list"]["pay_day"], after["list"]["open"]) == (FRIDAY, [])
    assert set(paid(after)) == {"Ana", "ben"}
    clock("2027-01-12")
    assert (await api.get())["list"]["pay_day"] == "2027-01-15"


# --- days that come late, workers paid early -----------------------------------------


async def test_a_day_recorded_after_the_payment(api, site, crew, clock):
    """Written down by pay day it is on the same list, later on the next one."""
    ana, _ = crew
    await api.pay(await api.settings(), "Ana")
    await site.day(ana, "2026-12-31")
    shown = await api.get()
    assert (shown["list"]["pay_day"], list(lines(shown))) == (FRIDAY, ["Ana", "ben"])
    assert dates(lines(shown)["Ana"]) == ["2026-12-31"]
    # Not a date she was paid for.
    assert lines(shown)["Ana"]["paid_before"] == []
    after = await api.pay(shown, "Ana")

    # Saturday morning, while it is Friday still in London. Ben is open, so
    # that list is still up; Ana was paid for this pay day already.
    clock("2027-01-09")
    await site.day(ana, "2027-01-02", at=datetime(2027, 1, 8, 20, tzinfo=UTC))
    shown = await api.get()
    assert (shown["list"], list(lines(shown))) == (after["list"], ["ben"])
    await api.pay(shown)
    clock("2027-01-10")
    shown = await api.get()
    assert shown["list"]["pay_day"] == "2027-01-15"
    late = lines(shown)["Ana"]
    assert dates(late) == late["earlier"] == ["2027-01-02"]


async def test_a_forgotten_day_between_paying_and_pay_day(api, site, crew, clock):
    """Everybody was paid on Monday for Friday. A day of the week they were paid
    for turns up on Tuesday: it is for Friday too, and not a week late."""
    ana, _ = crew
    clock("2027-01-04")
    after = await api.pay(await api.settings(), paid_on="2027-01-04")
    assert (after["list"]["open"], after["coming"][0]) == ([], "2027-01-15")
    clock("2027-01-05")
    await site.day(ana, "2026-12-31")
    shown = await api.get()
    assert (shown["list"]["pay_day"], dates(lines(shown)["Ana"])) == (FRIDAY, ["2026-12-31"])
    # And there is a reminder on Friday again.
    assert shown["coming"][0] == FRIDAY


async def test_everybody_paid_before_pay_day(api, crew, clock):
    clock("2027-01-06")
    shown = await api.settings()
    assert (shown["list"]["pay_day"], shown["coming"][0]) == (FRIDAY, FRIDAY)

    after = await api.pay(shown, paid_on="2027-01-06")

    # All done, and its reminder is off.
    assert (after["list"]["pay_day"], after["list"]["open"]) == (FRIDAY, [])
    assert after["coming"][0] == "2027-01-15"
    clock(FRIDAY)
    assert await api.get() == after
    clock("2027-01-09")
    shown = await api.get()
    assert (shown["list"]["pay_day"], shown["coming"][0]) == ("2027-01-15", "2027-01-15")
    assert shown["before"] == {"pay_day": FRIDAY, "people": 2, "amount": "1320.00"}


async def test_everybody_paid_early_and_then_pay_day_comes_forward(api, crew, clock):
    """Paid on Tuesday for Friday, and then pay day is Thursday. Nobody is open
    for that one; who was paid stays in sight."""
    clock("2027-01-05")
    await api.pay(await api.settings(), paid_on="2027-01-05")
    shown = await api.settings(version=1, next_pay_day="2027-01-07")
    assert (shown["list"]["pay_day"], shown["list"]["open"]) == ("2027-01-07", [])
    assert shown["list"]["paid"] == []
    assert shown["before"] == {"pay_day": FRIDAY, "people": 2, "amount": "1320.00"}


async def test_paid_early_and_then_for_the_rest(api, site, crew, clock):
    """Ana is paid in the middle of the week. What she works in the rest of it
    is on the list of the same pay day."""
    ana, _ = crew
    clock("2026-12-30")
    early = await api.pay(await api.settings(), "Ana", paid_on="2026-12-30")
    assert list(lines(early)) == ["ben"]
    await site.day(ana, "2027-01-02")

    clock(FRIDAY)
    shown = await api.get()
    rest = lines(shown)["Ana"]
    assert (dates(rest), rest["earlier"], rest["paid_before"]) == (["2027-01-02"], [], [])
    after = await api.pay(shown)
    assert [(p["worker"]["display_name"], p["days"]) for p in after["list"]["paid"]] == [
        ("Ana", "2.0"), ("Ana", "1.0"), ("ben", "1.5"),
    ]
    clock("2027-01-09")
    # Three payments to two people.
    assert (await api.get())["before"] == {
        "pay_day": FRIDAY, "people": 2, "amount": "1720.00",
    }


async def test_paid_early_and_the_rest_written_down_late(api, site, crew, clock):
    """On Saturday Ana was still paid only for the days up to the 30th, so the
    rest of that week does not wait for the next pay day."""
    ana, _ = crew
    clock("2026-12-30")
    await api.pay(await api.settings(), "Ana", paid_on="2026-12-30")
    clock("2027-01-09")
    await site.day(ana, "2027-01-02")
    shown = await api.get()
    assert (shown["list"]["pay_day"], dates(lines(shown)["Ana"])) == (FRIDAY, ["2027-01-02"])


async def test_everybody_paid_while_the_days_still_run(api, crew, clock):
    clock("2026-12-30")
    after = await api.pay(await api.settings(), paid_on="2026-12-30")
    assert after["list"]["open"] == []
    # There are more days to come, so the reminder stays until they are over.
    assert after["coming"][0] == FRIDAY
    clock("2027-01-03")
    assert (await api.get())["coming"][0] == FRIDAY
    clock("2027-01-04")
    assert (await api.get())["coming"][0] == "2027-01-15"


async def test_paid_up_to_the_pay_day_itself(api, site, clock):
    """The day itself is one of those that are paid: from then on the list is
    settled, before it more may come."""
    ana = await site.worker("Ana")
    await site.day(ana, "2027-01-06")
    clock("2027-01-07")
    await api.pay(await api.settings(up_to="pay_day"), paid_on="2027-01-07")
    await site.day(ana, "2027-01-07")
    shown = await api.get()
    assert (shown["list"]["pay_day"], dates(lines(shown)["Ana"])) == (FRIDAY, ["2027-01-07"])
    clock(FRIDAY)
    await site.day(ana, FRIDAY)
    shown = await api.get()
    assert dates(lines(shown)["Ana"]) == ["2027-01-07", FRIDAY]
    await api.pay(shown)
    # Paid in the afternoon, and then there was an evening.
    await site.day(ana, FRIDAY, job=await site.job("Garage"))
    assert lines(await api.get()) == {}
    clock("2027-01-09")
    shown = await api.get()
    assert (shown["list"]["pay_day"], dates(lines(shown)["Ana"])) == ("2027-01-15", [FRIDAY])


async def test_a_pay_day_that_pays_more_days_than_before(api, site, clock):
    """Ana was paid for the week before. Then the same pay day is to pay up to
    the day itself: what that adds was in no payment, so it is on this list. A
    day of the week she was paid for, written down too late, waits for the next
    one."""
    ana = await site.worker("Ana")
    await site.days(ana, "2026-12-28", "2027-01-05")
    await api.pay(await api.settings())
    clock("2027-01-09")
    await site.days(ana, "2026-12-30", "2027-01-07")
    shown = await api.settings(version=1, next_pay_day=None, up_to="pay_day")
    assert shown["list"]["pay_day"] == FRIDAY
    assert dates(lines(shown)["Ana"]) == ["2027-01-05", "2027-01-07"]


# --- a mistake ----------------------------------------------------------------------


async def test_a_payment_taken_back(api, crew, db_session, seeded_admin):
    shown = await api.settings()
    path = _path(await api.pay(shown), "Ana")

    back = await api.send("POST", f"{path}/take-back", expect=200)

    # Open again, on the list it was on, as if it had never been recorded.
    assert (back["list"]["pay_day"], list(paid(back))) == (FRIDAY, ["ben"])
    assert lines(back) == {"Ana": lines(shown)["Ana"]}
    again = await api.send("POST", f"{path}/take-back", expect=200)
    assert again == back
    kept = await api.get(path)
    assert kept["taken_back_by"]["user_id"] == str(seeded_admin.user_id)
    assert kept["taken_back_at"] and len(kept["covered"]) == 2 and not kept["changed"]
    assert [action for action, _ in await history(db_session)] == [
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


async def test_the_first_of_two_payments_taken_back(api, site):
    """Paid up to Friday itself, and once more for a day that was forgotten. All
    the days of the first one are open on this list, the Friday too."""
    ana = await site.worker("Ana")
    await site.days(ana, "2027-01-07", FRIDAY)
    first = _path(await api.pay(await api.settings(up_to="pay_day")), "Ana")
    await site.day(ana, "2027-01-06")
    await api.pay(await api.get())

    back = await _take_back(api, first)

    assert back["list"]["pay_day"] == FRIDAY
    assert dates(lines(back)["Ana"]) == ["2027-01-07", FRIDAY]


async def test_an_older_payment_taken_back(api, site, crew, clock):
    """Ana was paid for the next pay day as well when the first payment turns
    out to be a mistake. Its days are open at once, not a pay day later."""
    ana, _ = crew
    path = _path(await api.pay(await api.settings()), "Ana")
    await site.day(ana, "2027-01-05")
    clock("2027-01-15")
    await api.pay(await api.get())
    clock("2027-01-18")
    assert (await api.get())["list"]["pay_day"] == "2027-01-22"

    back = await api.send("POST", f"{path}/take-back", expect=200)

    assert (back["list"]["pay_day"], list(paid(back))) == ("2027-01-15", ["Ana"])
    line = lines(back)["Ana"]
    assert dates(line) == line["earlier"] == ["2026-12-28", "2026-12-29"]


@pytest.mark.parametrize("how", ["a later start", "off and on again", "only for ben"])
async def test_a_payment_from_before_the_start_taken_back(api, crew, clock, how):
    """By now attendance counts from a later day. The days of that payment were
    settled by it and by nothing else, so they are on the list again."""
    _, ben = crew
    path = _path(await api.pay(await api.settings()), "ben")
    if how == "a later start":
        clock("2027-01-20")
        await api.settings(version=1, next_pay_day=None, counted_from="2027-01-11")
    elif how == "off and on again":
        await api.send("POST", "/settings/turn-off", {"expected_version": 1}, expect=200)
        clock("2027-01-20")
        on = await api.settings(version=2, next_pay_day="2027-01-22")
        assert on["settings"]["counted_from"] == "2027-01-11"
    else:
        await _leave_out(api, ben)
        clock("2027-01-20")
        await _put_back(api, ben, "2027-01-11")
    assert (await api.get())["list"]["open"] == []

    back = await _take_back(api, path)

    assert list(lines(back)) == ["ben"]
    line = lines(back)["ben"]
    assert dates(line) == line["earlier"] == ["2026-12-28", "2026-12-30"]
    clock("2027-01-29")
    assert dates(lines(await api.get())["ben"]) == ["2026-12-28", "2026-12-30"]

    # A later start once more, by somebody who sees them on the list: they
    # were settled in another way.
    version = back["settings"]["version"]
    shown = await api.settings(version=version, next_pay_day=None, counted_from="2027-01-12")
    assert shown["list"]["open"] == []
    # An earlier one lists them like any other day.
    shown = await api.settings(version=version + 1, next_pay_day=None, counted_from="2026-12-28")
    assert ("ben" in lines(shown)) is (how != "only for ben")


# --- attendance that changes afterwards -------------------------------------------------


async def test_attendance_changed_after_the_payment(client, admin_token, api, crew, db_session):
    ana, _ = crew
    path = _path(await api.pay(await api.settings(), "Ana"), "Ana")
    first, second = await _attendance(db_session, ana)

    first.hours = Decimal("6.50")
    await db_session.flush()
    await _delete(client, admin_token, second)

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


async def test_a_paid_day_deleted_and_recorded_again(
    client, admin_token, api, site, crew, clock, db_session
):
    """It was on the wrong Job. Whether this is the same day of work, the app
    cannot know; it says that the date was paid before."""
    ana, ben = crew
    path = _path(await api.pay(await api.settings()), "Ana")
    first, _ = await _attendance(db_session, ana)
    await _delete(client, admin_token, first)
    garage = await site.job("Garage")
    await site.days(ana, "2026-12-28", "2026-12-31", job=garage)
    # A date on which only Ana was paid.
    await site.day(ben, "2026-12-29", job=garage)

    clock("2027-01-09")
    shown = await api.get()
    assert dates(lines(shown)["Ana"]) == ["2026-12-28", "2026-12-31"]
    assert lines(shown)["Ana"]["paid_before"] == ["2026-12-28"]
    assert lines(shown)["ben"]["paid_before"] == []

    # With the payment taken back, none of it is paid any more.
    back = await api.send("POST", f"{path}/take-back", expect=200)
    assert dates(lines(back)["Ana"]) == ["2026-12-28", "2026-12-29", "2026-12-31"]
    assert lines(back)["Ana"]["paid_before"] == []


async def test_a_line_that_names_a_payment_which_is_taken_back(
    client, admin_token, api, site, clock
):
    """The date was paid before, so the builder is about to enter only the
    difference. Without that payment they have to look again."""
    ana = await site.worker("Ana")
    entry = await site.day(ana, "2026-12-28")
    path = _path(await api.pay(await api.settings()), "Ana")
    await _delete(client, admin_token, entry)
    await site.day(ana, "2026-12-28", job=await site.job("Garage"))
    clock("2027-01-09")
    then = lines(await api.get())["Ana"]
    assert then["paid_before"] == ["2026-12-28"]

    now = lines(await api.send("POST", f"{path}/take-back", expect=200))["Ana"]
    assert (now["records"], now["paid_before"]) == (then["records"], [])
    assert now["seen"] != then["seen"]


async def test_a_job_can_be_deleted_once_its_attendance_is(client, admin_token, api, site):
    ana, job = await site.worker("Ana"), await site.job("Short one")
    entry = await site.day(ana, "2026-12-28", job=job)
    path = _path(await api.pay(await api.settings()), "Ana")
    await _delete(client, admin_token, entry)
    r = await client.delete(f"/jobs/{job.job_id}", headers=auth(admin_token))
    assert r.status_code == 204, r.text
    assert [c["job_name"] for c in (await api.get(path))["covered"]] == ["Short one"]


# --- who is on the list ----------------------------------------------------------------


async def test_a_worker_who_is_not_paid_through_the_list(api, crew, db_session):
    _, ben = crew
    await api.settings()
    path = f"/workers/{ben.worker_id}"

    shown = await api.send("POST", f"{path}/leave-out", expect=200)
    assert list(lines(shown)) == ["Ana"]
    assert shown["left_out"] == [{
        "worker_id": str(ben.worker_id), "display_name": "ben", "note": None,
        "is_active": True, "back_from": "2026-12-28",
    }]
    assert await api.send("POST", f"{path}/leave-out", expect=200) == shown

    # Back from the 30th on: what was before that was settled another way.
    body = {"counted_from": "2026-12-30"}
    shown = await api.send("POST", f"{path}/put-back", body, expect=200)
    assert (dates(lines(shown)["ben"]), shown["left_out"]) == (["2026-12-30"], [])
    # Putting back somebody who is on it changes nothing.
    body = {"counted_from": "2026-12-28"}
    assert await api.send("POST", f"{path}/put-back", body, expect=200) == shown
    assert [h for h in await history(db_session) if h[0].startswith("worker")] == [
        ("worker_left_out", {}), ("worker_put_back", {"counted_from": "2026-12-30"}),
    ]
    unknown = f"/workers/{uuid.uuid4()}"
    assert (await api.send("POST", f"{unknown}/leave-out")).status_code == 404
    assert (await api.send("POST", f"{unknown}/put-back", body)).status_code == 404


async def test_from_which_day_somebody_is_put_back(api, site, crew, clock):
    """Until a pay day has gone by without them it may have been a slip: they
    are back with everything that was open."""
    _, ben = crew
    await api.settings()
    await site.day(ben, "2027-01-05")
    clock("2027-01-14")
    await _leave_out(api, ben)
    assert await _back_from(api) == "2026-12-28"
    clock("2027-01-15")
    assert (await api.get())["list"]["first_day"] == "2027-01-04"
    assert await _back_from(api) == "2026-12-28"
    clock("2027-01-16")
    # They were paid in another way by then.
    assert await _back_from(api) == "2027-01-04"
    clock("2027-01-15")
    shown = await _put_back(api, ben, await _back_from(api))
    assert dates(lines(shown)["ben"]) == ["2026-12-28", "2026-12-30", "2027-01-05"]


async def test_left_off_by_a_slip_on_pay_day_itself(api, crew, clock):
    """Everybody else was paid that day. On Saturday it turns out that Ben is
    missing: he is back on that list with the days he was not paid for."""
    _, ben = crew
    await api.settings()
    await api.pay(await _leave_out(api, ben))
    clock("2027-01-09")
    assert await _back_from(api) == "2026-12-28"
    shown = await _put_back(api, ben, "2026-12-28")
    assert (shown["list"]["pay_day"], list(lines(shown))) == (FRIDAY, ["ben"])


async def test_put_back_no_earlier_than_attendance_counts(api, crew, clock):
    _, ben = crew
    await api.settings()
    await _leave_out(api, ben)
    clock("2027-01-20")
    shown = await api.settings(version=1, next_pay_day=None, counted_from="2027-01-13")
    assert shown["list"]["first_day"] == "2027-01-11"
    assert await _back_from(api) == "2027-01-13"


async def test_a_slip_undone_keeps_a_start_day_of_their_own(api, crew):
    _, ben = crew
    await api.settings()
    await _leave_out(api, ben)
    shown = await _put_back(api, ben, "2026-12-30")
    await _leave_out(api, ben)
    assert await _back_from(api) == "2026-12-30"
    assert await _put_back(api, ben, "2026-12-30") == shown


async def test_left_out_for_long_when_the_pay_days_change(api, site, crew, clock):
    """Ben has been sending bills since January. That pay day is on Thursdays
    from March on does not make it look like a slip of yesterday."""
    _, ben = crew
    await api.pay(await api.settings(), "Ana")
    await _leave_out(api, ben)
    await site.day(ben, "2027-02-10")
    clock("2027-03-06")
    await api.settings(version=1, next_pay_day="2027-03-11")
    assert (await api.get())["list"]["first_day"] == "2027-03-01"
    assert await _back_from(api) == "2027-03-01"
    # And changed once more before the first of those has come.
    await api.settings(version=2, next_pay_day="2027-03-10")
    assert await _back_from(api) == "2027-03-01"
    assert (await _put_back(api, ben, "2027-03-01"))["list"]["open"] == []


async def test_a_pay_day_that_was_moved_away_has_not_gone_by(api, crew, clock):
    _, ben = crew
    clock("2027-01-07")
    await api.settings()
    await _leave_out(api, ben)
    clock(FRIDAY)
    await api.settings(version=1, next_pay_day="2027-01-12")
    clock("2027-01-12")
    assert await _back_from(api) == "2026-12-28"
    clock("2027-01-13")
    assert await _back_from(api) == "2027-01-04"


async def test_a_slip_undone_leaves_nothing_behind(api, site, crew, clock):
    """Taken off the list and put back from the day the app offers."""
    _, ben = crew
    await site.day(ben, "2026-12-22")
    path = _path(await api.pay(await api.settings()), "ben")
    await api.settings(version=1, counted_from="2027-01-04")
    # Days from before the start, open again.
    shown = await _take_back(api, path)
    assert dates(lines(shown)["ben"]) == ["2026-12-28", "2026-12-30"]

    await _leave_out(api, ben)
    assert await _put_back(api, ben, await _back_from(api)) == shown

    # Later on as well: attendance is to count from an earlier day, and he has
    # no start day of his own that would keep his 22nd off the list.
    shown = await api.settings(version=2, counted_from="2026-12-21")
    assert dates(lines(shown)["ben"]) == ["2026-12-22", "2026-12-28", "2026-12-30"]


async def test_a_start_day_of_one_worker_settles_only_theirs(api, crew):
    _, ben = crew
    after = await api.pay(await api.settings())
    await api.settings(version=1, counted_from="2027-01-04")
    for name in ("Ana", "ben"):
        shown = await _take_back(api, _path(after, name))
    assert list(lines(shown)) == ["Ana", "ben"]
    await _leave_out(api, ben)
    shown = await _put_back(api, ben, "2027-01-05")
    assert list(lines(shown)) == ["Ana"]
