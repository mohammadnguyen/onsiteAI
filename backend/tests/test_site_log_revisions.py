"""Correcting and withdrawing a saved Site Log entry.

Either is a new version; nothing that was saved before changes. Covered here:
who may do it and in which order a request is refused, what everybody who may
read the entry sees afterwards, which lists leave a withdrawn entry out, what
later records point at, and that audit and logs hold no words of it. Requests
that really overlap are in ``test_site_log_concurrency.py``. Synthetic text
only.
"""

from __future__ import annotations

import io
import json
import uuid

import pytest
from sqlalchemy import func, select

from app.config import get_settings
from app.core.security import create_access_token, hash_password
from app.models import (
    Job,
    JobStatus,
    SiteLogEvent,
    SiteLogEventAuditLog,
    SiteLogEventRevision,
)
from app.models.user import LanguageCode, User, UserRole

pytestmark = [
    pytest.mark.asyncio,
    pytest.mark.usefixtures("site_log_session_factory"),
]

AS_CAPTURED = "Leak in room 3\nPlumber told"
CORRECTED = "Leak in room 2\nPlumber told"
PLACE_AND_TIME = {"internal_location": "Level 2", "occurred_at": "2026-12-01T07:00:00Z"}

EVENT_KEYS = {
    "site_log_event_id", "capture_client_id", "author_user_id", "job_id",
    "job_state", "capture_status", "created_at", "revision", "attachments",
}
REVISION_KEYS = {
    "revision_no", "body_text", "internal_location", "occurred_at", "withdrawn", "created_at",
}

CHANGED = "The entry has changed"
WITHDRAWN = "The entry is withdrawn"
NOT_FOUND = "Site log event not found"


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
async def other_user(db_session):
    user = User(
        user_id=uuid.uuid4(), full_name="Other Contributor", email="other@example.com",
        password_hash=hash_password("x"), role=UserRole.contributor,
        language_preference=LanguageCode.en, is_active=True,
    )
    db_session.add(user)
    await db_session.flush()
    return user


@pytest.fixture
def other_token(other_user):
    return create_access_token({"sub": str(other_user.user_id)})


@pytest.fixture
async def job(db_session, seeded_admin):
    job = Job(
        job_id=uuid.uuid4(), job_name="Job", status=JobStatus.active,
        created_by=seeded_admin.user_id,
    )
    db_session.add(job)
    await db_session.flush()
    return job


async def _capture(client, token, **body) -> dict:
    payload = {"capture_client_id": str(uuid.uuid4()), "body_text": AS_CAPTURED, **body}
    r = await client.post("/site-log-events", json=payload, headers=_auth(token))
    assert r.status_code == 201, r.text
    return r.json()


def _url(entry) -> str:
    return f"/site-log-events/{entry['site_log_event_id']}"


async def _change(client, token, entry, no, **body):
    payload = {"expected_revision_no": no, "reason": "synthetic reason", **body}
    return await client.post(f"{_url(entry)}/revisions", json=payload, headers=_auth(token))


async def _correct(client, token, entry, no, text=CORRECTED, **body):
    return await _change(client, token, entry, no, body_text=text, **body)


async def _withdraw(client, token, entry, no, **body):
    return await _change(client, token, entry, no, withdrawn=True, **body)


async def _get(client, token, url):
    r = await client.get(url, headers=_auth(token))
    assert r.status_code == 200, r.text
    return r.json()


async def _versions(client, token, entry) -> list[dict]:
    return await _get(client, token, f"{_url(entry)}/revisions")


async def _written(db) -> tuple[int, int]:
    """How many versions and audit rows there are."""
    return tuple(
        [
            (await db.execute(select(func.count()).select_from(model))).scalar_one()
            for model in (SiteLogEventRevision, SiteLogEventAuditLog)
        ]
    )


# ------------------------------------------------------------ a correction


async def test_a_correction_is_a_new_version_and_the_first_one_stays(
    client, seeded_admin, admin_token, seeded_contributor, contributor_token, job
):
    entry = await _capture(client, contributor_token, job_id=str(job.job_id), **PLACE_AND_TIME)
    [text_file] = entry["attachments"]
    download = f"/evidence/{text_file['evidence_id']}/download"

    r = await _correct(client, contributor_token, entry, 1, reason="  wrong room ")
    assert r.status_code == 201, r.text
    after = r.json()
    assert set(after) == EVENT_KEYS and set(after["revision"]) == REVISION_KEYS
    # A new text and a new number; place and time as they were.
    newer = {"revision_no": 2, "body_text": CORRECTED}
    assert after["revision"] == {
        **entry["revision"], **newer, "created_at": after["revision"]["created_at"],
    }
    assert {**after, "revision": entry["revision"]} == entry
    assert (await _get(client, admin_token, _url(entry)))["revision"] == after["revision"]

    # The first version and the file that holds its words are untouched.
    author = {"user_id": str(seeded_contributor.user_id), "full_name": "Seed Contributor"}
    assert await _versions(client, contributor_token, entry) == [
        {**entry["revision"], "reason": None, "actor": author},
        {**after["revision"], "reason": "wrong room", "actor": author},
    ]
    kept = await client.get(download, headers=_auth(contributor_token))
    assert kept.status_code == 200 and kept.content == AS_CAPTURED.encode()

    # An admin corrects it further: the next number, under the admin's name.
    r = await _correct(client, admin_token, entry, 2, text="Leak in room 2, north wall")
    assert r.status_code == 201 and r.json()["revision"]["revision_no"] == 3
    assert r.json()["author_user_id"] == str(seeded_contributor.user_id)
    last = (await _versions(client, contributor_token, entry))[-1]
    assert last["actor"] == {"user_id": str(seeded_admin.user_id), "full_name": "Seed Admin"}


async def test_the_text_is_stored_as_it_was_sent(client, contributor_token):
    entry = await _capture(client, contributor_token)
    text = "  3 号房漏水 \n\n\t已通知 Dave 👷 \n"
    r = await _correct(client, contributor_token, entry, 1, text=text)
    assert r.status_code == 201 and r.json()["revision"]["body_text"] == text
    # Another space is another text; the very same one is not.
    assert (await _correct(client, contributor_token, entry, 2, text=text)).status_code == 422
    assert (await _correct(client, contributor_token, entry, 2, text=text + " ")).status_code == 201


async def test_an_entry_with_files_only_can_be_given_a_text_or_withdrawn(
    client, contributor_token
):
    photo = {"attachment_client_id": str(uuid.uuid4()), "declared_media_type": "image"}
    corrected, withdrawn = [
        await _capture(client, contributor_token, body_text=None, attachments=[photo])
        for _ in range(2)
    ]
    r = await _correct(client, contributor_token, corrected, 1, text="Crack above the door")
    assert r.status_code == 201, r.text
    assert r.json()["revision"]["body_text"] == "Crack above the door"
    # The words are the version's alone: no file is made of them.
    assert r.json()["attachments"] == corrected["attachments"]
    # No text before and none after: that is not "the same text again".
    r = await _withdraw(client, contributor_token, withdrawn, 1)
    assert r.status_code == 201, r.text
    assert r.json()["revision"]["withdrawn"] and r.json()["revision"]["body_text"] is None


async def test_a_text_may_be_as_long_as_a_captured_one(client, contributor_token, monkeypatch):
    entry = await _capture(client, contributor_token)
    monkeypatch.setattr(get_settings(), "evidence_max_upload_bytes", 6)
    # Two characters, six bytes.
    assert (await _correct(client, contributor_token, entry, 1, text="漏水")).status_code == 201
    r = await _correct(client, contributor_token, entry, 2, text="漏水!")
    assert (r.status_code, r.json()["detail"]) == (422, "The text is too long")


async def test_a_completed_job_and_unfinished_files_are_no_obstacle(
    client, db_session, contributor_token, job
):
    voice = {"attachment_client_id": str(uuid.uuid4()), "declared_media_type": "audio"}
    corrected, withdrawn = [
        await _capture(client, contributor_token, job_id=str(job.job_id), attachments=[voice])
        for _ in range(2)
    ]
    job.status = JobStatus.completed
    await db_session.flush()
    assert (await _correct(client, contributor_token, corrected, 1)).status_code == 201
    assert (await _withdraw(client, contributor_token, withdrawn, 1)).status_code == 201

    # A file that was still on its way arrives all the same.
    for entry in (corrected, withdrawn):
        up = await client.put(
            f"{_url(entry)}/attachments/{voice['attachment_client_id']}",
            files={"file": ("memo.m4a", io.BytesIO(b"synthetic audio"), "audio/m4a")},
            headers=_auth(contributor_token),
        )
        assert up.status_code == 201, up.text
        done = await client.post(f"{_url(entry)}/finalize", headers=_auth(contributor_token))
        assert done.status_code == 200 and done.json()["capture_status"] == "complete"
        assert done.json()["revision"]["revision_no"] == 2


async def test_a_resent_capture_finds_its_entry_and_restores_nothing(
    client, db_session, contributor_token
):
    """The phone that lost the first answer sends the captured text again."""
    cid = str(uuid.uuid4())
    entry = await _capture(client, contributor_token, capture_client_id=cid)
    for no, change in ((1, _correct), (2, _withdraw)):
        now = (await change(client, contributor_token, entry, no)).json()
        before = await _written(db_session)
        again = await client.post(
            "/site-log-events",
            json={"capture_client_id": cid, "body_text": AS_CAPTURED},
            headers=_auth(contributor_token),
        )
        assert again.status_code == 200 and again.json() == now
        assert await _written(db_session) == before


# ------------------------------------------------------------ a withdrawal


async def test_a_withdrawn_entry_keeps_everything_and_takes_nothing_more(
    client, db_session, admin_token, contributor_token, other_token, job
):
    entry = await _capture(client, contributor_token, job_id=str(job.job_id), **PLACE_AND_TIME)
    await _correct(client, contributor_token, entry, 1)
    r = await _withdraw(client, contributor_token, entry, 2, reason="recorded twice")
    assert r.status_code == 201, r.text
    after = r.json()
    # Text, place, time, files and Job are all still there ...
    assert after["revision"] == {
        **entry["revision"], "revision_no": 3, "body_text": CORRECTED, "withdrawn": True,
        "created_at": after["revision"]["created_at"],
    }
    assert {**after, "revision": entry["revision"]} == entry
    # ... for everybody who could open it before.
    for token in (contributor_token, admin_token, other_token):
        assert (await _get(client, token, _url(entry)))["revision"] == after["revision"]
        history = await _versions(client, token, entry)
        assert [(v["body_text"], v["withdrawn"], v["reason"]) for v in history] == [
            (AS_CAPTURED, False, None),
            (CORRECTED, False, "synthetic reason"),
            (CORRECTED, True, "recorded twice"),
        ]

    # Final, for an admin too: no correction, no second withdrawal.
    before = await _written(db_session)
    for token in (contributor_token, admin_token):
        for change in (_correct, _withdraw):
            r = await change(client, token, entry, 3)
            assert (r.status_code, r.json()["detail"]) == (409, WITHDRAWN)
    assert await _written(db_session) == before


# ----------------------------------------------------------- what is refused


async def test_in_which_order_a_change_is_refused(
    client, db_session, contributor_token, other_token, job
):
    """Every request here also fails whatever is checked after it."""
    on_job = await _capture(client, contributor_token, job_id=str(job.job_id))
    private = await _capture(client, contributor_token)
    gone = await _capture(client, contributor_token, job_id=str(job.job_id))
    for entry in (on_job, private, gone):
        assert (await _correct(client, contributor_token, entry, 1)).status_code == 201
    assert (await _withdraw(client, contributor_token, gone, 2)).status_code == 201
    unknown = {"site_log_event_id": str(uuid.uuid4())}
    before = await _written(db_session)

    for token, entry, no, reason, expected in (
        (other_token, unknown, 1, " ", (422, "A non-empty reason is required")),
        (other_token, unknown, 1, "why", (404, NOT_FOUND)),
        (other_token, private, 1, "why", (404, NOT_FOUND)),
        (other_token, gone, 1, "why", (403, "Only its author or an admin can change an entry")),
        (contributor_token, gone, 1, "why", (409, WITHDRAWN)),
        (contributor_token, on_job, 1, "why", (409, CHANGED)),
        (contributor_token, on_job, 3, "why", (409, CHANGED)),
        (contributor_token, on_job, 2, "why", (422, "The text is the same as before")),
    ):
        r = await _correct(client, token, entry, no, reason=reason)
        assert (r.status_code, r.json()["detail"]) == expected

    # A withdrawal goes the same way, but has no text to compare.
    for token, entry, no, code in (
        (other_token, private, 2, 404),
        (other_token, on_job, 2, 403),
        (contributor_token, on_job, 1, 409),
    ):
        assert (await _withdraw(client, token, entry, no)).status_code == code
    assert await _written(db_session) == before


VALID = {"expected_revision_no": 1, "reason": "why", "body_text": CORRECTED}


@pytest.mark.parametrize(
    "changes",
    [
        {"expected_revision_no": None},
        {"expected_revision_no": 0},
        {"reason": None},
        {"reason": " \n"},
        {"reason": "x" * 501},
        {"reason": "nul \x00"},
        {"reason": "half an emoji \ud83d"},
        {"body_text": None},
        {"body_text": None, "withdrawn": False},
        {"body_text": CORRECTED, "withdrawn": True},
        {"body_text": " \n"},
        {"body_text": "nul \x00"},
        {"body_text": "half an emoji \ud83d"},
        # What cannot be corrected is refused, not quietly left out.
        {"internal_location": "Level 3"},
        {"occurred_at": "2026-12-02T07:00:00Z"},
        {"job_id": str(uuid.uuid4())},
    ],
    ids=lambda c: "-".join(c),
)
async def test_a_request_that_makes_no_sense_is_refused(
    client, db_session, contributor_token, changes
):
    entry = await _capture(client, contributor_token)
    before = await _written(db_session)
    body = {k: v for k, v in {**VALID, **changes}.items() if v is not None}
    r = await client.post(
        f"{_url(entry)}/revisions",
        content=json.dumps(body),  # escapes what UTF-8 has no bytes for
        headers={**_auth(contributor_token), "Content-Type": "application/json"},
    )
    assert r.status_code == 422, r.text
    assert await _written(db_session) == before


async def test_the_longest_reason_and_nobody_signed_in(client, contributor_token):
    entry = await _capture(client, contributor_token)
    assert (await client.post(f"{_url(entry)}/revisions", json=VALID)).status_code == 401
    assert (await client.get(f"{_url(entry)}/revisions")).status_code == 401
    r = await _correct(client, contributor_token, entry, 1, reason="x" * 500)
    assert r.status_code == 201, r.text


# --------------------------------------------------------- earlier versions


async def test_whoever_may_read_an_entry_reads_its_versions(
    client, admin_token, contributor_token, other_token, job
):
    on_job = await _capture(client, contributor_token, job_id=str(job.job_id))
    private = await _capture(client, contributor_token)
    for entry in (on_job, private):
        await _correct(client, contributor_token, entry, 1)
    history = await _versions(client, contributor_token, on_job)
    assert [v["revision_no"] for v in history] == [1, 2]
    assert all(set(v) == REVISION_KEYS | {"reason", "actor"} for v in history)
    for token in (admin_token, other_token):
        assert await _versions(client, token, on_job) == history
    # The same rule as the entry itself: without a Job it is its author's.
    assert len(await _versions(client, admin_token, private)) == 2
    for hidden in (_url(private), f"/site-log-events/{uuid.uuid4()}"):
        r = await client.get(f"{hidden}/revisions", headers=_auth(other_token))
        assert (r.status_code, r.json()["detail"]) == (404, NOT_FOUND)


async def test_versions_come_in_the_order_of_their_numbers(client, contributor_token):
    entry = await _capture(client, contributor_token)
    for no in range(1, 11):
        assert (
            await _correct(client, contributor_token, entry, no, text=f"text {no + 1}")
        ).status_code == 201
    history = await _versions(client, contributor_token, entry)
    assert [v["revision_no"] for v in history] == list(range(1, 12))
    assert [v["body_text"] for v in history[1:]] == [f"text {n}" for n in range(2, 12)]


# -------------------------------------------------------------------- lists


async def test_lists_show_the_corrected_text_and_leave_a_withdrawn_entry_out(
    client, admin_token, contributor_token, job
):
    on_job = await _capture(client, contributor_token, job_id=str(job.job_id))
    no_job = await _capture(client, contributor_token)
    job_lists = [f"/jobs/{job.job_id}/site-log-events", "/site-log-events/latest-per-job"]
    without_job, mine = "/site-log-events/unassigned", "/site-log-events/mine"

    async def texts(url, token=contributor_token):
        return [e["revision"]["body_text"] for e in await _get(client, token, url)]

    for entry in (on_job, no_job):
        await _correct(client, contributor_token, entry, 1)
    for token in (admin_token, contributor_token):
        for url in (*job_lists, without_job):
            assert await texts(url, token) == [CORRECTED], url
    assert await texts(mine) == [CORRECTED, CORRECTED]

    for entry in (on_job, no_job):
        await _withdraw(client, contributor_token, entry, 2)
    for token in (admin_token, contributor_token):
        for url in (*job_lists, without_job):
            assert await texts(url, token) == [], url
    assert await texts(mine) == []

    # Its author finds it again by asking for it, or by the capture's own id.
    asked = await _get(client, contributor_token, f"{mine}?include_withdrawn=true")
    assert len(asked) == 2 and all(e["revision"]["withdrawn"] for e in asked)
    assert all(set(e) == EVENT_KEYS for e in asked)
    [found] = await _get(
        client, contributor_token, f"{mine}?capture_client_id={on_job['capture_client_id']}"
    )
    assert found["site_log_event_id"] == on_job["site_log_event_id"]
    assert found["revision"]["withdrawn"] is True


async def test_withdrawn_entries_do_not_shorten_a_page_of_ones_own(client, contributor_token):
    made = [await _capture(client, contributor_token, body_text=f"note {i}") for i in range(7)]
    everything = await _get(
        client, contributor_token, "/site-log-events/mine?include_withdrawn=true"
    )
    order = [e["site_log_event_id"] for e in everything]
    assert sorted(order) == sorted(e["site_log_event_id"] for e in made)
    gone = {order[0], order[2], order[3]}
    for event_id in gone:
        r = await _withdraw(client, contributor_token, {"site_log_event_id": event_id}, 1)
        assert r.status_code == 201

    async def pages(query=""):
        return [
            [
                e["site_log_event_id"]
                for e in await _get(
                    client, contributor_token,
                    f"/site-log-events/mine?limit=2&offset={offset}{query}",
                )
            ]
            for offset in (0, 2, 4, 6)
        ]

    left = [e for e in order if e not in gone]
    assert await pages() == [left[:2], left[2:], [], []]
    assert await pages("&include_withdrawn=true") == [order[:2], order[2:4], order[4:6], order[6:]]


# ------------------------------------------------- records made from an entry


async def test_later_records_point_at_the_version_that_was_current(
    client, contributor_token
):
    entry = await _capture(client, contributor_token)

    async def task():
        return await client.post(
            f"{_url(entry)}/tasks", headers=_auth(contributor_token),
            json={"create_client_id": str(uuid.uuid4()), "title": "Call the plumber"},
        )

    async def flag(no):
        return await client.post(
            f"{_url(entry)}/potential-variations", headers=_auth(contributor_token),
            json={
                "create_client_id": str(uuid.uuid4()), "title": "Extra pipe",
                "source_revision_no": no, "job_id": None,
            },
        )

    early_task, early_flag = await task(), await flag(1)
    await _correct(client, contributor_token, entry, 1)
    late_task = await task()
    assert (await flag(1)).status_code == 409
    late_flag = await flag(2)
    await _withdraw(client, contributor_token, entry, 2)
    assert (await task()).status_code == (await flag(3)).status_code == 409

    # Made before or after: they stay, each at its own version.
    for made, kind, no in (
        (early_task, "tasks", 1), (late_task, "tasks", 2),
        (early_flag, "potential-variations", 1), (late_flag, "potential-variations", 2),
    ):
        assert made.status_code == 201, made.text
        key = "task_id" if kind == "tasks" else "potential_variation_id"
        now = await _get(client, contributor_token, f"/{kind}/{made.json()[key]}")
        assert now["source"]["revision_no"] == no and now["title"] == made.json()["title"]
    assert now["source"]["current_revision_no"] == 3
    assert now["source"]["current_withdrawn"] is True


# ----------------------------------------------------------- audit and logs


async def test_audit_and_logs_name_the_change_and_hold_no_words(
    client, db_session, seeded_admin, admin_token, contributor_token, caplog
):
    entry = await _capture(client, contributor_token, body_text="SECRET one")
    caplog.clear()
    with caplog.at_level("DEBUG"):
        await _correct(client, admin_token, entry, 1, text="SECRET two", reason="SECRET why")
        await _withdraw(client, admin_token, entry, 2, reason="SECRET again")
    assert "SECRET" not in caplog.text
    lines = [r.getMessage() for r in caplog.records if r.name == "app.services.site_log"]
    event_id = entry["site_log_event_id"]
    assert lines == [
        f"site_log revised event_id={event_id} revision_no=2",
        f"site_log withdrawn event_id={event_id} revision_no=3",
    ]

    ids = dict(
        (
            await db_session.execute(
                select(SiteLogEventRevision.revision_no, SiteLogEventRevision.revision_id)
            )
        ).tuples().all()
    )
    rows = (
        await db_session.execute(
            select(SiteLogEventAuditLog).where(
                SiteLogEventAuditLog.action.in_(["revised", "withdrawn"])
            )
        )
    ).scalars().all()
    assert {r.action: r.changed_fields for r in rows} == {
        "revised": {"revision_id": str(ids[2]), "revision_no": 2, "changed": ["body_text"]},
        "withdrawn": {"revision_id": str(ids[3]), "revision_no": 3, "changed": ["withdrawn"]},
    }
    assert {(r.actor_user_id, str(r.site_log_event_id)) for r in rows} == {
        (seeded_admin.user_id, event_id)
    }
    event = (await db_session.execute(select(SiteLogEvent))).scalars().one()
    assert {r.tenant_id for r in rows} == {event.tenant_id}
