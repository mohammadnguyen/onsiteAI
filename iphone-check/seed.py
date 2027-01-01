"""Made-up jobs, workers, attendance and payments, through the project's own API.

Today is pay day, and one client payment is expected today: the reminders of
both kinds have something to say.
"""

import asyncio
import os
import uuid
from datetime import timedelta
from decimal import Decimal

import httpx


async def main() -> None:
    from app.core.security import hash_password
    from app.core.sydney import sydney_today
    from app.database import get_sessionmaker
    from app.main import app
    from app.models.job import Job
    from app.models.user import User, UserRole

    word = os.environ["DEMO_WORD"]
    async with get_sessionmaker()() as db:
        boss = User(
            user_id=uuid.uuid4(),
            full_name="Sam Demo",
            email="boss@example.com",
            password_hash=hash_password(word),
            role=UserRole.admin,
        )
        db.add(boss)
        await db.flush()
        job = Job(
            job_id=uuid.uuid4(),
            job_name="示例：两层新房",
            created_by=boss.user_id,
            contract_value_ex_gst=Decimal("100000"),
            gst_mode="inclusive",
        )
        db.add(job)
        await db.commit()
        house = str(job.job_id)

    today = sydney_today()

    def day(n: int) -> str:
        return (today + timedelta(days=n)).isoformat()

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://demo"
    ) as api:
        r = await api.post("/auth/login", json={"email": "boss@example.com", "password": word})
        assert r.status_code == 200, r.status_code
        head = {"Authorization": "Bearer " + r.json()["access_token"]}

        async def call(method: str, path: str, **body):
            r = await api.request(method, path, headers=head, json=body or None)
            assert r.status_code < 300, (method, path, r.status_code, r.text[:300])
            return r.json() if r.content else None

        workers = []
        for name, rate in (
            ("示例 小李", "52.50"),
            ("示例 小王", "45"),
            ("示例 老陈", "48"),
            ("示例 阿杰", None),
        ):
            w = await call("POST", "/workers", display_name=name, hourly_rate=rate)
            workers.append(w["worker_id"])

        monday = today - timedelta(days=today.weekday())
        for week in (2, 1):
            for n in range(5):
                date = monday - timedelta(days=7 * week) + timedelta(days=n)
                entries = [
                    {"worker_id": w, "day_fraction": "1.0", "hours": "8"} for w in workers[: 4 - n % 2]
                ]
                await call(
                    "POST",
                    "/labour-entries/batch",
                    job_id=house,
                    work_date=date.isoformat(),
                    entries=entries,
                )

        now = await call(
            "PATCH",
            "/pay-day/settings",
            expected_version=0,
            frequency="weekly",
            next_pay_day=today.isoformat(),
            up_to="before",
            counted_from=(monday - timedelta(days=7)).isoformat(),
        )
        print("pay days ahead:", now["coming"], "open:", len(now["list"]["open"]))

        for name, amount, expected in (
            ("框架", "27500", None),
            ("封顶", "27500", day(0)),
            ("内装", "33000", day(40)),
        ):
            p = await call(
                "POST",
                f"/jobs/{house}/client-payments",
                create_client_id=str(uuid.uuid4()),
                name=name,
                amount=amount,
                expected_on=expected,
            )
            if name == "框架":
                await call(
                    "POST",
                    f"/client-payments/{p['client_payment_id']}/ask",
                    expected_version=p["version"],
                    amount=amount,
                    asked_on=day(-16),
                    due_on=day(-9),
                )
        print("client payments:", len((await call("GET", "/client-payments"))["payments"]))


if __name__ == "__main__":
    asyncio.run(main())
