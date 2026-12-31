"""Which days are pay days, and which attendance each one pays. Pure: no
database, no clock.

A pay day pays all attendance up to its last day that no earlier payment
covers. The first day of its period is only used to start with (the first list
does not reach back for ever) and to name days that are older than that.
"""

from __future__ import annotations

from calendar import monthrange
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import date, timedelta
from itertools import count, islice

from app.models.pay_day import PayFrequency, PayUpTo

_STEP = {PayFrequency.weekly: 7, PayFrequency.fortnightly: 14}


def over_from(pay_day: date, last_day: date) -> date:
    """From this day on the days a pay day pays are over, or it is pay day
    itself: whoever is paid then is paid for all of them."""
    return min(pay_day, last_day + timedelta(days=1))


def _in_month(year: int, month: int, day: int) -> date:
    """That day of the month, or its last one when the month is shorter."""
    return date(year, month, min(day, monthrange(year, month)[1]))


@dataclass(frozen=True)
class Schedule:
    frequency: PayFrequency
    # The first pay day; the others are counted from it.
    first: date
    up_to: PayUpTo

    def pay_day(self, n: int) -> date:
        """The n-th pay day after the first one (0 is the first; -1, for a
        period's start, the one before it)."""
        if self.frequency in _STEP:
            return self.first + timedelta(days=_STEP[self.frequency] * n)
        months = self.first.year * 12 + self.first.month - 1 + n
        return _in_month(months // 12, months % 12 + 1, self.first.day)

    def _from(self, day: date) -> int:
        """The number of the first pay day on or after ``day``."""
        if day <= self.first:
            return 0
        if self.frequency in _STEP:
            step = _STEP[self.frequency]
            return -(-(day - self.first).days // step)
        n = (day.year - self.first.year) * 12 + day.month - self.first.month
        return n if self.pay_day(n) >= day else n + 1

    def coming(self, day: date) -> Iterator[date]:
        """Every pay day on or after ``day``, without end."""
        return (self.pay_day(n) for n in count(self._from(day)))

    def next_after(self, day: date) -> date:
        return next(self.coming(day + timedelta(days=1)))

    def latest(self, day: date) -> date | None:
        """The latest pay day not after ``day``; None before the first one."""
        n = self._from(day + timedelta(days=1)) - 1
        return self.pay_day(n) if n >= 0 else None

    def went_by(self, since: date, today: date) -> bool:
        """A pay day came after ``since`` and is over."""
        return self.next_after(since) < today

    def last_day(self, pay_day: date) -> date:
        """The last day of attendance this pay day pays."""
        if self.up_to is PayUpTo.pay_day:
            return pay_day
        if self.frequency is PayFrequency.monthly:
            return pay_day.replace(day=1) - timedelta(days=1)
        # The Sunday before it; on a Sunday, the one a week earlier.
        return pay_day - timedelta(days=pay_day.isoweekday())

    def first_day(self, pay_day: date) -> date:
        """The first day of the period this pay day is for."""
        last = self.last_day(pay_day)
        if self.frequency in _STEP:
            return last - timedelta(days=_STEP[self.frequency] - 1)
        if self.up_to is PayUpTo.before:
            return last.replace(day=1)
        return self.pay_day(self._from(pay_day) - 1) + timedelta(days=1)

    def next_few(self, day: date, how_many: int) -> list[date]:
        return list(islice(self.coming(day), how_many))
