"""Pay day (DEC-PAYDAY-001): which days are pay days, and what each one pays.

Pure date arithmetic: no database, no clock. 2027-01-01 is a Friday.
"""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from app.models.pay_day import PayFrequency, PayUpTo
from app.services.pay_day.calendar import Schedule

WEEKLY, FORTNIGHTLY, MONTHLY = PayFrequency
BEFORE, PAY_DAY = PayUpTo


def d(iso: str) -> date:
    return date.fromisoformat(iso)


def days(*isos: str) -> list[date]:
    return [d(i) for i in isos]


@pytest.mark.parametrize(
    ("frequency", "first", "expected"),
    [
        (WEEKLY, "2027-01-08", days("2027-01-08", "2027-01-15", "2027-01-22", "2027-01-29")),
        (FORTNIGHTLY, "2026-12-25", days("2026-12-25", "2027-01-08", "2027-01-22", "2027-02-05")),
        # The 31st is the last day of a shorter month and comes back after it.
        (MONTHLY, "2027-01-31", days("2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30")),
        (MONTHLY, "2027-11-30", days("2027-11-30", "2027-12-30", "2028-01-30", "2028-02-29")),
        (MONTHLY, "2027-12-15", days("2027-12-15", "2028-01-15", "2028-02-15", "2028-03-15")),
    ],
)
def test_the_pay_days_that_follow_the_first(frequency, first, expected):
    schedule = Schedule(frequency, d(first), BEFORE)
    assert schedule.next_few(d(first), 4) == expected
    # From long before the first one: the same, there is none earlier.
    assert schedule.next_few(d(first) - timedelta(days=400), 4) == expected
    for one, following in zip(expected, expected[1:], strict=False):
        assert schedule.next_after(one) == following
        assert schedule.next_after(following - timedelta(days=1)) == following
        assert schedule.latest(one) == schedule.latest(following - timedelta(days=1)) == one
    assert schedule.latest(expected[0] - timedelta(days=1)) is None


@pytest.mark.parametrize(
    ("frequency", "up_to", "pay_day", "first_day", "last_day"),
    [
        # Friday: the week from Monday to Sunday before it.
        (WEEKLY, BEFORE, "2027-01-08", "2026-12-28", "2027-01-03"),
        # Monday: the week that ended yesterday. Sunday: not the week it ends.
        (WEEKLY, BEFORE, "2027-01-04", "2026-12-28", "2027-01-03"),
        (WEEKLY, BEFORE, "2027-01-10", "2026-12-28", "2027-01-03"),
        (WEEKLY, PAY_DAY, "2027-01-08", "2027-01-02", "2027-01-08"),
        (FORTNIGHTLY, BEFORE, "2027-01-08", "2026-12-21", "2027-01-03"),
        (FORTNIGHTLY, PAY_DAY, "2027-01-08", "2026-12-26", "2027-01-08"),
        (MONTHLY, BEFORE, "2027-03-15", "2027-02-01", "2027-02-28"),
        (MONTHLY, BEFORE, "2027-01-31", "2026-12-01", "2026-12-31"),
        (MONTHLY, PAY_DAY, "2027-03-15", "2027-02-16", "2027-03-15"),
        (MONTHLY, PAY_DAY, "2027-03-31", "2027-03-01", "2027-03-31"),
    ],
)
def test_the_days_a_first_pay_day_pays(frequency, up_to, pay_day, first_day, last_day):
    schedule = Schedule(frequency, d(pay_day), up_to)
    assert schedule.first_day(d(pay_day)) == d(first_day)
    assert schedule.last_day(d(pay_day)) == d(last_day)


@pytest.mark.parametrize("up_to", list(PayUpTo))
@pytest.mark.parametrize("frequency", list(PayFrequency))
@pytest.mark.parametrize("first", ["2027-01-03", "2027-01-04", "2027-01-31", "2028-02-29"])
def test_one_period_begins_where_the_last_one_ended(frequency, up_to, first):
    """No day between two pay days, and none in both, for three years."""
    schedule = Schedule(frequency, d(first), up_to)
    pay_days = schedule.next_few(d(first), 160 if frequency is WEEKLY else 40)
    for one, following in zip(pay_days, pay_days[1:], strict=False):
        assert schedule.last_day(one) + timedelta(days=1) == schedule.first_day(following)
        assert schedule.first_day(one) <= schedule.last_day(one) <= one < following
