"""The builder's own day.

The server's clock is UTC, up to eleven hours behind Sydney: until late in the
morning its day is still yesterday for the person holding the phone. Whatever
has to be compared with "today" is compared with the day in Sydney.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def sydney_today(now: datetime | None = None) -> date:
    """The day it is in Sydney at ``now`` (with a timezone; default: this
    moment)."""
    moment = now or datetime.now(UTC)
    try:
        return moment.astimezone(ZoneInfo("Australia/Sydney")).date()
    except ZoneInfoNotFoundError:
        # A host without the tz database. Sydney is never more than eleven
        # hours ahead, so the builder's own day is never taken for the future.
        return (moment.astimezone(UTC) + timedelta(hours=11)).date()
