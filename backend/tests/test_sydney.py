"""The builder's own day (``app.core.sydney``)."""

from __future__ import annotations

from datetime import UTC, date, datetime
from zoneinfo import ZoneInfoNotFoundError

import pytest

from app.core import sydney
from app.core.sydney import sydney_today


@pytest.mark.parametrize(
    ("utc", "in_sydney"),
    [
        # Five past seven in the morning on New Year's Day: still the old year
        # by the server's clock.
        ("2026-12-31T20:05:00", date(2027, 1, 1)),
        ("2026-12-31T12:59:59", date(2026, 12, 31)),
        ("2026-12-31T13:00:00", date(2027, 1, 1)),
        # Winter: ten hours ahead instead of eleven.
        ("2026-07-01T13:59:59", date(2026, 7, 1)),
        ("2026-07-01T14:00:00", date(2026, 7, 2)),
    ],
)
def test_the_day_is_the_one_in_sydney(utc, in_sydney):
    assert sydney_today(datetime.fromisoformat(utc).replace(tzinfo=UTC)) == in_sydney


def test_without_a_tz_database_today_is_never_the_future(monkeypatch):
    def missing(_name):
        raise ZoneInfoNotFoundError

    monkeypatch.setattr(sydney, "ZoneInfo", missing)
    morning = datetime(2026, 12, 31, 20, 5, tzinfo=UTC)
    assert sydney_today(morning) == date(2027, 1, 1)
    assert sydney_today(datetime(2026, 12, 31, 2, 0, tzinfo=UTC)) == date(2026, 12, 31)
