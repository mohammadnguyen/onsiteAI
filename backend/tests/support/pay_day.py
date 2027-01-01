"""What the pay day tests share: made-up people, attendance and requests.

In these tests it is Friday 8 January 2027 in Sydney until a test moves the
clock. The weeks run from Monday to Sunday: 28 December to 3 January is the
week before that Friday's.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import select

from app.core.sydney import sydney_today
from app.models import Job, JobStatus, LabourEntry, PayDayAuditLog, Worker
from app.services.pay_day import common, payments, settings, views, workers

FRIDAY = "2027-01-08"

_now = [FRIDAY]


def set_clock(monkeypatch):
    """The day it is in Sydney for every part of pay day, and for attendance that
    is written down. Call what comes back to move on."""

    def today(moment=None):
        return sydney_today(moment) if moment else date.fromisoformat(_now[0])

    def to(day):
        _now[0] = day

    to(FRIDAY)
    for module in (common, payments, settings, views, workers):
        monkeypatch.setattr(module, "sydney_today", today)
    return to


def auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def refused(r) -> tuple[int, str]:
    """The status and the word a refusal starts with."""
    return r.status_code, r.json()["detail"].split(":")[0]


async def history(db) -> list[tuple[str, dict]]:
    q = select(PayDayAuditLog).order_by(PayDayAuditLog.created_at)
    return [(r.action, r.changed_fields) for r in (await db.execute(q)).scalars()]


class Site:
    """The builder's roster, Jobs and attendance."""

    def __init__(self, db, admin):
        self.db, self.admin, self._job = db, admin, None

    async def _add(self, row):
        self.db.add(row)
        await self.db.flush()
        return row

    async def job(self, name="House") -> Job:
        return await self._add(Job(
            job_id=uuid.uuid4(), job_name=name, status=JobStatus.active,
            created_by=self.admin.user_id,
        ))

    async def worker(self, name, **values) -> Worker:
        return await self._add(Worker(
            worker_id=uuid.uuid4(), display_name=name, created_by=self.admin.user_id,
            **{"is_active": True, **values},
        ))

    async def day(
        self, worker, day, *, hours="8", rate="50", fraction="1.0", job=None, at=None
    ) -> LabourEntry:
        """One attendance record; ``hours`` and ``rate`` may be None. Written down
        ``at`` that moment, or in the middle of the day it is."""
        self._job = self._job or await self.job()
        return await self._add(LabourEntry(
            entry_id=uuid.uuid4(), worker_id=worker.worker_id,
            job_id=(job or self._job).job_id, work_date=date.fromisoformat(day),
            day_fraction=Decimal(fraction),
            hours=None if hours is None else Decimal(hours),
            rate_snapshot=None if rate is None else Decimal(rate),
            recorded_by_user_id=self.admin.user_id,
            created_at=at or datetime.fromisoformat(f"{_now[0]}T01:00:00+00:00"),
        ))

    async def days(self, worker, *days, **values) -> list[LabourEntry]:
        return [await self.day(worker, day, **values) for day in days]

    async def crew(self) -> tuple[Worker, Worker]:
        """Ana worked two days in the week that is paid, Ben one and a half."""
        ana, ben = await self.worker("Ana", hourly_rate=50), await self.worker("ben")
        await self.days(ana, "2026-12-29", "2026-12-28")
        await self.day(ben, "2026-12-28", rate="40")
        await self.day(ben, "2026-12-30", rate="40", fraction="0.5", hours=None)
        return ana, ben


class Api:
    """The pay day endpoints, as one person uses them."""

    def __init__(self, client, token):
        self.client, self.token = client, token

    async def send(self, method, path="", body=None, *, expect=None):
        r = await self.client.request(
            method, f"/pay-day{path}", json=body, headers=auth(self.token)
        )
        if expect is None:
            return r
        assert r.status_code == expect, r.text
        return r.json()

    async def get(self, path="") -> dict:
        return await self.send("GET", path, expect=200)

    async def settings(self, *, version=0, expect=200, **values):
        body = {
            "expected_version": version, "frequency": "weekly",
            "next_pay_day": FRIDAY, "up_to": "before", **values,
        }
        return await self.send("PATCH", "/settings", body, expect=expect)

    async def pay(
        self, shown, *names, amounts=None, paid_on=None, keys=None, expect=201
    ):
        """These workers, or everybody on the list as ``shown``."""
        amounts, keys = amounts or {}, keys or {}
        items = [
            {
                "create_client_id": str(keys.get(name) or uuid.uuid4()),
                "worker_id": line["worker"]["worker_id"], "seen": line["seen"],
                "amount": amounts.get(name, line["cost"]),
            }
            for line in shown["list"]["open"]
            if not names or line["worker"]["display_name"] in names
            for name in [line["worker"]["display_name"]]
        ]
        pay_day = shown["list"]["pay_day"]
        body = {"pay_day": pay_day, "paid_on": paid_on or pay_day, "items": items}
        return await self.send("POST", "/payments", body, expect=expect)


def lines(shown) -> dict:
    return {line["worker"]["display_name"]: line for line in shown["list"]["open"]}


def paid(shown) -> dict:
    return {p["worker"]["display_name"]: p for p in shown["list"]["paid"]}


def dates(line) -> list[str]:
    return [r["work_date"] for r in line["records"]]
