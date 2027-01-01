"""One worker's line on the list. Pure: no database.

The cost follows the labour summary (``services/labour.summarize``): recorded
hours, or the day's part of the company's default hours, times the rate that
was kept with the record. A test compares the two. Where a record has no rate
there is no cost: the app does not guess one.
"""

from __future__ import annotations

import hashlib
import uuid
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

from app.models.labour import Worker

ZERO = Decimal("0")
_CENT = Decimal("0.01")


@dataclass(frozen=True)
class Record:
    """One attendance record: a worker on a Job on a day."""

    entry_id: uuid.UUID
    work_date: date
    # The day in Sydney it was written down.
    entered_on: date
    job_name: str
    day_fraction: Decimal
    hours: Decimal | None
    rate: Decimal | None
    # A payment covered it and was taken back.
    freed: bool
    # A payment covers other attendance of this worker on that date.
    paid_before: bool


@dataclass(frozen=True)
class Line:
    worker: Worker
    # Oldest first.
    records: Sequence[Record]
    days: Decimal
    # A record without hours counts with its part of the default day.
    hours: Decimal
    # None when a record has no rate.
    cost: Decimal | None
    without_rate: int
    without_hours: int
    # Dates with more than one day on them: easily one day typed in twice.
    over_a_day: list[date]
    # Dates from before this pay day's own period.
    earlier: list[date]
    # Dates that were paid before: easily a paid day that was deleted and
    # recorded again, for the right Job or with a rate.
    paid_before: list[date]
    # Names exactly these records, as they are now.
    seen: str


def hours_of(record: Record, default_day_hours: Decimal) -> Decimal:
    if record.hours is not None:
        return record.hours
    return record.day_fraction * default_day_hours


def _seen(records: Sequence[Record], default_day_hours: Decimal) -> str:
    parts = sorted(
        f"{r.entry_id},{r.work_date},{r.day_fraction},{r.hours},{r.rate},{r.paid_before}"
        for r in records
    )
    if any(r.hours is None for r in records):
        parts.append(str(default_day_hours))
    mark = "|".join(parts)
    return hashlib.blake2b(mark.encode(), digest_size=12).hexdigest()


def line_of(
    worker: Worker,
    records: Sequence[Record],
    *,
    default_day_hours: Decimal,
    first_day: date,
) -> Line:
    on_date: dict[date, Decimal] = defaultdict(Decimal)
    for r in records:
        on_date[r.work_date] += r.day_fraction
    without_rate = sum(r.rate is None for r in records)
    cost = None
    if not without_rate:
        exact = sum((hours_of(r, default_day_hours) * r.rate for r in records), ZERO)
        cost = exact.quantize(_CENT, ROUND_HALF_UP)
    return Line(
        worker=worker,
        records=records,
        days=sum(on_date.values(), ZERO),
        hours=sum((hours_of(r, default_day_hours) for r in records), ZERO),
        cost=cost,
        without_rate=without_rate,
        without_hours=sum(r.hours is None for r in records),
        over_a_day=sorted(d for d, days in on_date.items() if days > 1),
        earlier=sorted(d for d in on_date if d < first_day),
        paid_before=sorted({r.work_date for r in records if r.paid_before}),
        seen=_seen(records, default_day_hours),
    )
