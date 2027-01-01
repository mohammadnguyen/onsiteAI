"""Pay day (DEC-PAYDAY-001): when wages are paid, and changing that.

Switching it on, off and on again, two people with the same settings in front
of them, days that cannot be a pay day, monthly on the 31st, from which day
attendance is counted, and that no change of the settings leaves a day of
attendance out or pays it twice. Made-up people only.
"""

from __future__ import annotations

from collections import Counter
from datetime import date, timedelta

import pytest
from sqlalchemy import select

from app.models import PayDayAuditLog, WorkerPaymentDay
from tests.support.pay_day import FRIDAY, Api, Site, dates, lines, refused, set_clock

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


async def test_on_changed_off_and_on_again(api, site, clock, db_session, seeded_admin):
    ana = await site.worker("Ana")
    await site.days(ana, "2026-12-28", "2027-01-05", "2027-02-03")
    await api.settings()
    # The same again is no change, whatever version it was sent with.
    same = await api.settings()
    assert same["settings"]["version"] == 1
    shown = await api.settings(version=1, up_to="pay_day")
    assert (shown["settings"]["version"], shown["settings"]["up_to"]) == (2, "pay_day")
    await api.pay(shown)

    off = await api.send("POST", "/settings/turn-off", {"expected_version": 2}, expect=200)
    assert (off["settings"]["is_on"], off["settings"]["version"]) == (False, 3)
    assert (off["list"], off["coming"]) == (None, [])
    assert off["left_out"] == []
    # What was paid stays readable.
    assert off["before"] == {"pay_day": FRIDAY, "people": 1, "amount": "800.00"}
    assert len((await api.get("/payments"))["payments"]) == 1
    again = await api.send("POST", "/settings/turn-off", {"expected_version": 2}, expect=200)
    assert again == off

    clock("2027-02-04")
    r = await api.settings(version=3, next_pay_day=None, expect=None)
    assert refused(r) == (422, "pay_day_missing")
    on = await api.settings(version=3, next_pay_day="2027-02-12")
    # A new start: from the first day of the first period.
    assert (on["settings"]["is_on"], on["settings"]["counted_from"]) == (True, "2027-02-01")
    assert dates(lines(on)["Ana"]) == ["2027-02-03"]

    rows = (
        await db_session.execute(select(PayDayAuditLog).order_by(PayDayAuditLog.created_at))
    ).scalars().all()
    assert [r.action for r in rows] == [
        "settings_changed", "settings_changed", "paid", "turned_off", "settings_changed",
    ]
    assert {r.actor_user_id for r in rows} == {seeded_admin.user_id}
    values = {
        "off_since": None, "frequency": "weekly", "first_pay_day": FRIDAY, "up_to": "before",
        "counted_from": "2026-12-28", "counted_from_chosen": False,
    }
    assert rows[0].changed_fields == {"from": {}, "to": values}
    assert rows[1].changed_fields == {"from": values, "to": {**values, "up_to": "pay_day"}}
    assert rows[3].changed_fields == {"from": {"off_since": None}, "to": {"off_since": FRIDAY}}


@pytest.mark.parametrize(
    ("day", "next_pay_day", "counted_from"),
    [
        # Until a pay day has gone by without a list, what was open stays open.
        ("2027-01-08", "2027-01-08", "2026-12-28"),
        ("2027-01-15", "2027-01-15", "2026-12-28"),
        # How that one was settled, the app does not know.
        ("2027-01-16", "2027-01-22", "2027-01-11"),
    ],
)
async def test_off_and_on_again(api, site, clock, day, next_pay_day, counted_from):
    ana = await site.worker("Ana")
    await site.day(ana, "2026-12-28")
    await api.settings()
    await api.send("POST", "/settings/turn-off", {"expected_version": 1}, expect=200)
    clock(day)
    on = await api.settings(version=2, next_pay_day=next_pay_day)
    assert on["settings"]["counted_from"] == counted_from
    assert ("Ana" in lines(on)) is (counted_from == "2026-12-28")


async def test_somebody_else_changed_them(api):
    await api.settings()
    await api.settings(version=1, frequency="fortnightly")
    r = await api.settings(version=1, up_to="pay_day", expect=None)
    assert refused(r) == (409, "settings_changed")
    r = await api.send("POST", "/settings/turn-off", {"expected_version": 1})
    assert refused(r) == (409, "settings_changed")
    now = (await api.get())["settings"]
    assert (now["version"], now["frequency"], now["up_to"]) == (2, "fortnightly", "before")


@pytest.mark.parametrize(
    ("values", "word"),
    [
        ({"next_pay_day": None}, "pay_day_missing"),
        ({"next_pay_day": "2027-01-07"}, "pay_day_in_past"),
        ({"next_pay_day": "2028-01-10"}, "date_too_far"),
        ({"counted_from": "2026-01-06"}, "date_too_far"),
        ({"counted_from": "2027-01-09"}, "counted_from_too_late"),
    ],
)
async def test_days_that_cannot_be(api, values, word):
    assert refused(await api.settings(expect=None, **values)) == (422, word)
    assert (await api.get())["settings"] is None


@pytest.mark.parametrize(
    "values", [{"frequency": "daily"}, {"up_to": "today"}, {"version": -1}, {"tax": True}]
)
async def test_nothing_unknown_is_taken(api, values):
    assert (await api.settings(expect=None, **values)).status_code == 422


async def test_monthly_on_the_31st_stays_that(api, clock):
    clock("2027-01-31")
    await api.settings(frequency="monthly", next_pay_day="2027-01-31")
    # Something else is changed, with the next pay day left out or sent as it is.
    changes = [
        ("2027-01-31", {"next_pay_day": "2027-01-31", "up_to": "pay_day"}),
        ("2027-02-10", {"next_pay_day": None}),
        ("2027-02-10", {"next_pay_day": "2027-02-28", "up_to": "pay_day"}),
    ]
    for version, (day, values) in enumerate(changes, start=1):
        clock(day)
        shown = await api.settings(version=version, frequency="monthly", **values)
        assert shown["settings"]["version"] == version + 1
        coming = [d for d in shown["coming"] if d > day]
        assert coming[:3] == ["2027-02-28", "2027-03-31", "2027-04-30"]
    # Another day is another day.
    shown = await api.settings(version=4, frequency="monthly", next_pay_day="2027-02-27")
    assert shown["coming"][:2] == ["2027-02-27", "2027-03-27"]


async def test_a_pay_day_that_is_skipped(api, site):
    """It is pay day, Ana is open, and the builder chooses the Friday after it:
    today is no pay day any more, and her days are on that list."""
    await site.day(await site.worker("Ana"), "2026-12-28")
    await api.settings()
    shown = await api.settings(version=1, next_pay_day="2027-01-15")
    assert (shown["list"]["pay_day"], shown["coming"][0]) == ("2027-01-15", "2027-01-15")
    assert dates(lines(shown)["Ana"]) == ["2026-12-28"]


async def test_another_rhythm_starts_on_the_day_they_say(api, clock):
    """Weekly for three weeks, then a fortnight from the next pay day on, and
    not from the first pay day there ever was."""
    await api.settings()
    clock("2027-01-27")
    values = {"version": 1, "frequency": "fortnightly"}
    r = await api.settings(**values, next_pay_day=None, expect=None)
    assert refused(r) == (422, "pay_day_missing")
    shown = await api.settings(**values, next_pay_day="2027-01-29")
    assert shown["coming"][:2] == ["2027-01-29", "2027-02-12"]


async def test_an_open_pay_day_survives_another_change(api, site, clock):
    ana = await site.worker("Ana")
    await site.day(ana, "2026-12-28")
    await api.settings()
    clock("2027-01-10")
    shown = await api.settings(version=1, next_pay_day=None, up_to="pay_day")
    assert (shown["list"]["pay_day"], dates(lines(shown)["Ana"])) == (FRIDAY, ["2026-12-28"])
    # Paid on Mondays from now on: the same day of attendance, on that list.
    shown = await api.settings(version=2, next_pay_day="2027-01-11", up_to="before")
    assert (shown["list"]["pay_day"], shown["coming"][0]) == ("2027-01-11", "2027-01-11")
    assert lines(shown)["Ana"]["earlier"] == ["2026-12-28"]


# --- from which day attendance is counted ------------------------------------------


@pytest.mark.parametrize(
    ("choices", "counted_from"),
    [
        # A week too late at first, then corrected; or one thing after the other.
        ([{"next_pay_day": "2027-01-15"}, {}], "2026-12-28"),
        ([{"next_pay_day": "2027-01-15"}, {"next_pay_day": "2027-01-15", "up_to": "pay_day"}, {}],
         "2026-12-28"),
        # The other choice of days at first.
        ([{"up_to": "pay_day"}, {}], "2026-12-28"),
        ([{}, {"frequency": "monthly", "next_pay_day": "2027-01-31"}], "2026-12-01"),
        # Moved to a later day: what was on the list stays on it.
        ([{}, {"next_pay_day": "2027-01-11"}], "2026-12-28"),
        # The builder's own choice stays, whatever else is changed.
        ([{"counted_from": "2027-01-03"}, {"up_to": "pay_day"}, {}], "2027-01-03"),
        ([{}, {"counted_from": "2027-01-01"}], "2027-01-01"),
    ],
)
async def test_while_it_is_being_set_up(api, choices, counted_from):
    for version, choice in enumerate(choices):
        shown = await api.settings(version=version, **choice)
    assert shown["settings"]["counted_from"] == counted_from


async def test_an_earlier_start_after_somebody_was_paid(api, site):
    """The older days were written down in time: they are on this list, not on
    the next one."""
    await site.days(await site.worker("Ana"), "2026-12-22", "2026-12-28")
    after = await api.pay(await api.settings())
    assert after["list"]["open"] == []
    shown = await api.settings(version=1, counted_from="2026-12-21")
    assert (shown["list"]["pay_day"], dates(lines(shown)["Ana"])) == (FRIDAY, ["2026-12-22"])


@pytest.mark.parametrize("how", ["somebody was paid", "the first pay day is over"])
async def test_once_it_runs_the_start_stays(api, site, clock, how):
    """December was settled before the app was used: changing to monthly must
    not list it."""
    ana, ben = await site.worker("Ana"), await site.worker("Ben")
    for worker in (ana, ben):
        await site.days(worker, "2026-12-15", "2026-12-28")
    shown = await api.settings()
    if how == "somebody was paid":
        await api.pay(shown, "Ana")
    else:
        clock("2027-01-09")
    shown = await api.settings(version=1, frequency="monthly", next_pay_day="2027-01-31")
    assert shown["settings"]["counted_from"] == "2026-12-28"
    assert dates(lines(shown)["Ben"]) == ["2026-12-28"]


async def test_after_more_than_a_year_the_settings_can_still_be_changed(api, clock):
    await api.settings()
    clock("2028-03-01")
    shown = await api.settings(version=1, next_pay_day=None, up_to="pay_day")
    assert (shown["settings"]["counted_from"], shown["settings"]["version"]) == ("2026-12-28", 2)
    # Sent as it is shown: no change either.
    shown = await api.settings(
        version=2, next_pay_day=None, up_to="before", counted_from="2026-12-28"
    )
    assert shown["settings"]["version"] == 3
    r = await api.settings(version=3, next_pay_day=None, counted_from="2026-12-29", expect=None)
    assert refused(r) == (422, "date_too_far")


# --- whatever is changed, every day is paid once -------------------------------------


@pytest.mark.parametrize(
    "changes",
    [
        # Week before, up to the pay day, and back: the switches of the review.
        {"2027-01-14": {"up_to": "pay_day"}, "2027-01-28": {"up_to": "before"}},
        {"2027-01-14": {"up_to": "pay_day", "next_pay_day": "2027-01-14"},
         "2027-01-28": {"up_to": "before", "next_pay_day": "2027-02-01"}},
        # A fortnight, moved by a week, then every month and weekly again.
        {"2027-01-12": {"frequency": "fortnightly", "next_pay_day": "2027-01-15"},
         "2027-01-20": {"frequency": "fortnightly", "next_pay_day": "2027-01-22"},
         "2027-02-10": {"frequency": "monthly", "next_pay_day": "2027-02-28"},
         "2027-03-05": {"frequency": "weekly", "next_pay_day": "2027-03-05"}},
    ],
)
async def test_no_change_leaves_a_day_out_or_pays_it_twice(api, site, clock, changes, db_session):
    """Two people work every day; the builder marks everybody every second pay
    day, and changes the settings in between."""
    workers = [await site.worker("Ana"), await site.worker("Ben")]
    version = (await api.settings())["settings"]["version"]
    worked = Counter()
    day = date(2026, 12, 28)
    while day <= date(2027, 4, 2):
        for worker in workers:
            await site.day(worker, day.isoformat())
            worked[worker.worker_id, day] += 1
        clock(max(day.isoformat(), "2027-01-08"))
        if values := changes.get(day.isoformat()):
            version = (
                await api.settings(version=version, **{"next_pay_day": None, **values})
            )["settings"]["version"]
        shown = await api.get()
        if day.day % 3 == 0 and shown["list"]["open"]:
            await api.pay(shown, paid_on=max(day.isoformat(), "2027-01-08"))
        day += timedelta(days=1)

    # To the end of what can be on a list by now, everybody is paid.
    clock("2027-06-30")
    while (shown := await api.get())["list"]["open"]:
        await api.pay(shown, paid_on="2027-06-30")

    q = select(WorkerPaymentDay.labour_entry_id, WorkerPaymentDay.work_date)
    covered = Counter((await db_session.execute(q)).all())
    assert set(covered.values()) == {1}
    assert Counter(d for _, d in covered) == Counter(d for _, d in worked.elements())
