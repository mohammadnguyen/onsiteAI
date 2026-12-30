"""A Job shows its Site Log entries (DEC-SITELOG-JOB-001), and the entries
that have none yet are found ("Entries without a Job", DEC-JOB-ATTR-001).

Three reads: the entries of one Job, paged, the newest entry of each active
Job, and the entries without one, paged. Who sees which entries, their order,
withdrawn entries, the writer's name, and that nothing changed for the routes
that save. Rows are inserted directly, because the moment they were recorded
matters here and inside one test transaction the database clock stands still.
What correcting and withdrawing through the server does is in
``test_site_log_revisions.py``. Synthetic text only.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import event as sa_event
from sqlalchemy import func, select, update

from app.core.security import create_access_token, hash_password
from app.models import (
    AttachmentState,
    CaptureStatus,
    Job,
    JobStatus,
    SiteLogEvent,
    SiteLogEventAttachment,
    SiteLogEventRevision,
)
from app.models.user import LanguageCode, User, UserRole
from app.services import site_log as svc

pytestmark = pytest.mark.asyncio

T0 = datetime(2026, 12, 1, 7, 0, tzinfo=UTC)

EVENT_KEYS = {
    "site_log_event_id", "capture_client_id", "author_user_id", "job_id",
    "job_state", "capture_status", "created_at", "revision", "attachments",
}
WITH_AUTHOR = EVENT_KEYS | {"author"}
LATEST = "/site-log-events/latest-per-job"
WITHOUT_JOB = "/site-log-events/unassigned"


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


def _url(job):
    return f"/jobs/{job.job_id}/site-log-events"


async def _mk_job(db, admin, *, status=JobStatus.active, name="Job"):
    job = Job(job_id=uuid.uuid4(), job_name=name, status=status, created_by=admin.user_id)
    db.add(job)
    await db.flush()
    return job


async def _mk_entry(
    db, author, job, *, minutes=0, text="note", withdrawn=False, media=(),
    status=CaptureStatus.complete,
):
    """One saved entry, recorded ``minutes`` after T0."""
    entry = SiteLogEvent(
        site_log_event_id=uuid.uuid4(),
        author_user_id=author.user_id,
        job_id=job.job_id if job is not None else None,
        capture_client_id=uuid.uuid4(),
        capture_status=status,
        created_at=T0 + timedelta(minutes=minutes),
    )
    db.add(entry)
    await db.flush()
    await _revise(db, entry, author, 1, text)
    if withdrawn:
        await _revise(db, entry, author, 2, text, withdrawn=True)
    for kind in media:
        db.add(SiteLogEventAttachment(
            attachment_id=uuid.uuid4(),
            site_log_event_id=entry.site_log_event_id,
            attachment_client_id=uuid.uuid4(),
            declared_media_type=kind,
            state=AttachmentState.awaiting_upload,
        ))
    await db.flush()
    return entry


async def _revise(db, entry, actor, number, text, *, withdrawn=False):
    db.add(SiteLogEventRevision(
        revision_id=uuid.uuid4(),
        site_log_event_id=entry.site_log_event_id,
        revision_no=number,
        body_text=text,
        withdrawn=withdrawn,
        reason=None if number == 1 else "synthetic reason",
        actor_user_id=actor.user_id,
    ))
    await db.flush()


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


def _ids(views):
    return [v.event.site_log_event_id for v in views]


def _texts(response):
    assert response.status_code == 200, response.text
    return [e["revision"]["body_text"] for e in response.json()]


# ------------------------------------------------------- the entries of a Job


async def test_admin_lists_everybodys_entries_others_only_their_own(
    client, db_session, seeded_admin, admin_token, seeded_contributor, contributor_token,
    other_user, other_token,
):
    job = await _mk_job(db_session, seeded_admin)
    elsewhere = await _mk_job(db_session, seeded_admin, name="Elsewhere")
    await _mk_entry(db_session, seeded_contributor, job, minutes=1, text="first")
    await _mk_entry(db_session, other_user, job, minutes=2, text="second")
    await _mk_entry(db_session, seeded_admin, job, minutes=3, text="third")
    await _mk_entry(db_session, seeded_contributor, elsewhere, minutes=4, text="other job")
    await _mk_entry(db_session, seeded_contributor, None, minutes=5, text="no job")

    seen = await client.get(_url(job), headers=_auth(admin_token))
    assert _texts(seen) == ["third", "second", "first"]  # newest first
    assert [e["author"]["full_name"] for e in seen.json()] == [
        "Seed Admin", "Other Contributor", "Seed Contributor",
    ]
    assert _texts(await client.get(_url(job), headers=_auth(contributor_token))) == ["first"]
    assert _texts(await client.get(_url(job), headers=_auth(other_token))) == ["second"]


async def test_opening_one_entry_keeps_its_wider_rule(
    client, db_session, seeded_admin, seeded_contributor, other_token
):
    """Not listed is not hidden: whoever may read the Job still opens an entry
    on it by id, as before (a task's link to its source, for example)."""
    job = await _mk_job(db_session, seeded_admin)
    entry = await _mk_entry(db_session, seeded_contributor, job, text="theirs")
    assert _texts(await client.get(_url(job), headers=_auth(other_token))) == []
    one = await client.get(
        f"/site-log-events/{entry.site_log_event_id}", headers=_auth(other_token)
    )
    assert one.status_code == 200
    assert one.json()["author"] == {
        "user_id": str(seeded_contributor.user_id), "full_name": "Seed Contributor",
    }


async def test_a_completed_job_still_lists_its_entries(
    client, db_session, seeded_admin, admin_token
):
    done = await _mk_job(db_session, seeded_admin, status=JobStatus.completed)
    await _mk_entry(db_session, seeded_admin, done, text="kept")
    assert _texts(await client.get(_url(done), headers=_auth(admin_token))) == ["kept"]


async def test_pages_neither_repeat_nor_skip_entries_of_the_same_moment(
    db_session, seeded_admin
):
    job = await _mk_job(db_session, seeded_admin)
    made = {
        (await _mk_entry(db_session, seeded_admin, job, text=f"entry {i}")).site_log_event_id
        for i in range(7)
    }
    seen = []
    for offset in (0, 3, 6, 9):
        page = await svc.list_job_events(
            db_session, seeded_admin, job.job_id, limit=3, offset=offset
        )
        seen.extend(_ids(page))
    assert len(seen) == 7 and set(seen) == made


async def test_withdrawn_entries_do_not_shorten_a_page(db_session, seeded_admin):
    job = await _mk_job(db_session, seeded_admin)
    kept = []
    for i in range(6):
        entry = await _mk_entry(
            db_session, seeded_admin, job, minutes=i, text=f"entry {i}", withdrawn=i in (3, 5)
        )
        if i not in (3, 5):
            kept.insert(0, entry.site_log_event_id)
    first = await svc.list_job_events(db_session, seeded_admin, job.job_id, limit=2)
    second = await svc.list_job_events(db_session, seeded_admin, job.job_id, limit=2, offset=2)
    assert _ids(first) == kept[:2]
    assert _ids(second) == kept[2:]


async def test_a_corrected_entry_is_listed_once_with_its_current_text(
    db_session, seeded_admin, seeded_contributor
):
    job = await _mk_job(db_session, seeded_admin)
    entry = await _mk_entry(db_session, seeded_contributor, job, text="as captured")
    await _revise(db_session, entry, seeded_contributor, 2, "corrected")
    # Eleven versions: the newest is the highest number, not the highest text.
    for number in range(3, 12):
        await _revise(db_session, entry, seeded_contributor, number, f"corrected {number}")
    for views in (
        await svc.list_job_events(db_session, seeded_admin, job.job_id),
        await svc.latest_per_job(db_session, seeded_admin),
    ):
        assert _ids(views) == [entry.site_log_event_id]
        assert views[0].revision.revision_no == 11
        assert views[0].revision.body_text == "corrected 11"


async def test_each_entry_carries_its_own_attachments(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin)
    await _mk_entry(db_session, seeded_admin, job, minutes=1, media=("image", "image"))
    await _mk_entry(db_session, seeded_admin, job, minutes=2, media=("audio",))
    await _mk_entry(db_session, seeded_admin, job, minutes=3)
    listed = (await client.get(_url(job), headers=_auth(admin_token))).json()
    assert [[a["declared_media_type"] for a in e["attachments"]] for e in listed] == [
        [], ["audio"], ["image", "image"],
    ]
    # The same rows in the same order as the entry itself answers.
    for e in listed:
        one = await client.get(
            f"/site-log-events/{e['site_log_event_id']}", headers=_auth(admin_token)
        )
        assert one.json() == e


async def test_the_page_size_is_capped(client, db_session, seeded_admin, admin_token):
    job = await _mk_job(db_session, seeded_admin)
    for i in range(svc.JOB_PAGE_MAX + 3):
        await _mk_entry(db_session, seeded_admin, job, minutes=i, text=f"entry {i}")
    # The service clamps, the route refuses, and without a number it is 20.
    views = await svc.list_job_events(db_session, seeded_admin, job.job_id, limit=10_000)
    assert len(views) == svc.JOB_PAGE_MAX
    for query in ("limit=51", "limit=0", "offset=-1"):
        r = await client.get(f"{_url(job)}?{query}", headers=_auth(admin_token))
        assert r.status_code == 422, query
    r = await client.get(_url(job), headers=_auth(admin_token))
    assert len(r.json()) == svc.JOB_PAGE_DEFAULT == 20


async def test_a_page_costs_the_same_however_many_entries_it_has(
    db_session, seeded_admin
):
    """The entries come with their version and writer, and the attachments in
    one more query - never one round trip per entry."""
    few = await _mk_job(db_session, seeded_admin, name="Few")
    many = await _mk_job(db_session, seeded_admin, name="Many")
    await _mk_entry(db_session, seeded_admin, few, media=("image",))
    for i in range(12):
        await _mk_entry(db_session, seeded_admin, many, minutes=i, media=("image", "audio"))

    async def statements(run):
        seen = []
        conn = db_session.bind.sync_connection

        def count(_conn, _cursor, statement, *_rest):
            if statement.lstrip().upper().startswith("SELECT"):
                seen.append(statement)

        sa_event.listen(conn, "before_cursor_execute", count)
        try:
            await run()
        finally:
            sa_event.remove(conn, "before_cursor_execute", count)
        return len(seen)

    one = await statements(
        lambda: svc.list_job_events(db_session, seeded_admin, few.job_id)
    )
    twelve = await statements(
        lambda: svc.list_job_events(db_session, seeded_admin, many.job_id)
    )
    assert one == twelve > 0
    assert await statements(lambda: svc.latest_per_job(db_session, seeded_admin)) == 2


async def test_an_unknown_job_is_404_and_a_token_is_needed(client, admin_token):
    r = await client.get(f"/jobs/{uuid.uuid4()}/site-log-events", headers=_auth(admin_token))
    assert r.status_code == 404
    assert (await client.get(f"/jobs/{uuid.uuid4()}/site-log-events")).status_code == 401
    assert (await client.get(LATEST)).status_code == 401


# --------------------------------------------------- the newest entry per Job


async def test_latest_is_one_entry_per_active_job(
    client, db_session, seeded_admin, admin_token, seeded_contributor, contributor_token,
    other_user, other_token,
):
    kitchen = await _mk_job(db_session, seeded_admin, name="Kitchen")
    garage = await _mk_job(db_session, seeded_admin, name="Garage")
    done = await _mk_job(db_session, seeded_admin, name="Done", status=JobStatus.completed)
    await _mk_job(db_session, seeded_admin, name="Nothing recorded")
    await _mk_entry(db_session, seeded_contributor, kitchen, minutes=1, text="kitchen, mine")
    await _mk_entry(db_session, other_user, kitchen, minutes=2, text="kitchen, theirs")
    await _mk_entry(db_session, seeded_contributor, garage, minutes=3, text="garage, old")
    await _mk_entry(db_session, seeded_contributor, garage, minutes=4, text="garage, new")
    await _mk_entry(db_session, seeded_contributor, done, minutes=5, text="completed job")
    await _mk_entry(db_session, seeded_contributor, None, minutes=6, text="no job")

    async def by_job(token):
        r = await client.get(LATEST, headers=_auth(token))
        assert r.status_code == 200, r.text
        assert len({e["job_id"] for e in r.json()}) == len(r.json())
        return {
            e["job_id"]: (e["revision"]["body_text"], e["author"]["full_name"])
            for e in r.json()
        }

    k, g = str(kitchen.job_id), str(garage.job_id)
    assert await by_job(admin_token) == {
        k: ("kitchen, theirs", "Other Contributor"),
        g: ("garage, new", "Seed Contributor"),
    }
    assert await by_job(contributor_token) == {
        k: ("kitchen, mine", "Seed Contributor"),
        g: ("garage, new", "Seed Contributor"),
    }
    assert await by_job(other_token) == {k: ("kitchen, theirs", "Other Contributor")}


async def test_latest_passes_over_a_withdrawn_entry(db_session, seeded_admin):
    job = await _mk_job(db_session, seeded_admin)
    empty = await _mk_job(db_session, seeded_admin, name="Only a withdrawn one")
    kept = await _mk_entry(db_session, seeded_admin, job, minutes=1)
    await _mk_entry(db_session, seeded_admin, job, minutes=2, withdrawn=True)
    await _mk_entry(db_session, seeded_admin, empty, minutes=3, withdrawn=True)
    views = await svc.latest_per_job(db_session, seeded_admin)
    assert _ids(views) == [kept.site_log_event_id]


async def test_latest_is_the_entry_the_job_puts_first(db_session, seeded_admin):
    """Two entries of the same moment: the Jobs list and the Job agree."""
    jobs = [await _mk_job(db_session, seeded_admin, name=f"Job {n}") for n in range(4)]
    for job in jobs:
        for i in range(3):
            await _mk_entry(db_session, seeded_admin, job, text=f"entry {i}")
    latest = {
        v.event.job_id: v.event.site_log_event_id
        for v in await svc.latest_per_job(db_session, seeded_admin)
    }
    assert set(latest) == {j.job_id for j in jobs}
    for job in jobs:
        first = await svc.list_job_events(db_session, seeded_admin, job.job_id, limit=1)
        assert _ids(first) == [latest[job.job_id]]


async def test_another_tenants_entries_are_in_none_of_the_reads(db_session, seeded_admin):
    job = await _mk_job(db_session, seeded_admin)
    moved = [
        (await _mk_entry(db_session, seeded_admin, where)).site_log_event_id
        for where in (job, None)
    ]
    # The whole entry, version included: with only half of it moved, the join
    # between the two would hide it and the tenant filter would go untested.
    for model in (SiteLogEvent, SiteLogEventRevision):
        await db_session.execute(
            update(model)
            .where(model.site_log_event_id.in_(moved))
            .values(tenant_id=uuid.UUID("00000000-0000-0000-0000-00000000dead"))
        )
    assert await svc.list_job_events(db_session, seeded_admin, job.job_id) == []
    assert await svc.latest_per_job(db_session, seeded_admin) == []
    assert await svc.list_unassigned(db_session, seeded_admin) == []


# ------------------------------------------------------ entries without a Job


async def test_the_admin_finds_everybodys_entries_without_a_job_others_their_own(
    client, db_session, seeded_admin, admin_token, seeded_contributor, contributor_token,
    other_user, other_token,
):
    partner = User(
        user_id=uuid.uuid4(), full_name="Second Admin", email="partner@example.com",
        password_hash=hash_password("x"), role=UserRole.admin,
        language_preference=LanguageCode.en, is_active=True,
    )
    db_session.add(partner)
    await db_session.flush()
    job = await _mk_job(db_session, seeded_admin, status=JobStatus.completed)
    first = await _mk_entry(db_session, seeded_contributor, None, minutes=1, text="first")
    await _mk_entry(db_session, other_user, None, minutes=2, text="second")
    await _mk_entry(db_session, seeded_admin, None, minutes=3, text="third")
    await _mk_entry(db_session, seeded_contributor, job, minutes=4, text="on a job")
    await _mk_entry(db_session, other_user, None, minutes=5, text="gone", withdrawn=True)
    # Another admin's: a voice note only, and its file has not arrived yet.
    await _mk_entry(
        db_session, partner, None, minutes=6, text=None, media=("audio",),
        status=CaptureStatus.pending_upload,
    )
    # Corrected after all of them, and it keeps the place of its day.
    await _revise(db_session, first, seeded_contributor, 2, "first, corrected")

    seen = await client.get(WITHOUT_JOB, headers=_auth(admin_token))
    assert _texts(seen) == [None, "third", "second", "first, corrected"]  # newest first
    assert [e["author"]["full_name"] for e in seen.json()] == [
        "Second Admin", "Seed Admin", "Other Contributor", "Seed Contributor",
    ]
    assert [len(e["attachments"]) for e in seen.json()] == [1, 0, 0, 0]
    own = await client.get(WITHOUT_JOB, headers=_auth(contributor_token))
    assert _texts(own) == ["first, corrected"]
    assert _texts(await client.get(WITHOUT_JOB, headers=_auth(other_token))) == ["second"]
    assert (await client.get(WITHOUT_JOB)).status_code == 401


async def test_the_entries_without_a_job_come_in_parts(
    client, db_session, seeded_admin, admin_token
):
    """All recorded at the same moment: no entry comes twice, none is missed."""
    made = {
        str((await _mk_entry(db_session, seeded_admin, None)).site_log_event_id)
        for _ in range(svc.JOB_PAGE_DEFAULT + 3)
    }
    # Left out before the parts are cut: a part that comes up short is the last.
    await _mk_entry(db_session, seeded_admin, None, minutes=1, withdrawn=True)

    async def part(query):
        r = await client.get(f"{WITHOUT_JOB}?{query}", headers=_auth(admin_token))
        assert r.status_code == 200, r.text
        return [e["site_log_event_id"] for e in r.json()]

    first, rest = await part(""), await part("offset=20")
    assert (len(first), len(rest)) == (20, 3)
    assert set(first) | set(rest) == made
    assert await part("limit=2&offset=1") == first[1:3]
    for query in ("limit=51", "limit=0", "offset=-1"):
        r = await client.get(f"{WITHOUT_JOB}?{query}", headers=_auth(admin_token))
        assert r.status_code == 422, query


async def test_an_entry_outlives_its_writers_account_and_the_admin_gives_it_a_job(
    client, db_session, seeded_admin, admin_token, other_user
):
    job = await _mk_job(db_session, seeded_admin)
    entry = await _mk_entry(db_session, other_user, None, text="left behind")
    other_user.is_active = False
    await db_session.flush()
    waiting = await client.get(WITHOUT_JOB, headers=_auth(admin_token))
    assert _texts(waiting) == ["left behind"]
    assert waiting.json()[0]["author"]["full_name"] == "Other Contributor"

    given = await client.post(
        f"/site-log-events/{entry.site_log_event_id}/assign-job",
        json={"job_id": str(job.job_id)}, headers=_auth(admin_token),
    )
    assert given.status_code == 200, given.text
    assert _texts(await client.get(WITHOUT_JOB, headers=_auth(admin_token))) == []
    on_job = await client.get(_url(job), headers=_auth(admin_token))
    assert _texts(on_job) == ["left behind"]
    # It is still that person's entry.
    assert on_job.json()[0]["author"]["full_name"] == "Other Contributor"


# ------------------------------------------------ giving an entry its Job


async def test_an_entry_shows_on_the_job_it_is_given_and_moves_with_it(
    client, db_session, seeded_admin, admin_token, contributor_token,
    site_log_session_factory,
):
    """Saved without a Job, given one by its author, moved by the admin: each
    time the three reads follow, with nothing else to do."""
    first = await _mk_job(db_session, seeded_admin, name="First")
    second = await _mk_job(db_session, seeded_admin, name="Second")
    saved = await client.post(
        "/site-log-events",
        json={"capture_client_id": str(uuid.uuid4()), "body_text": "frame is up"},
        headers=_auth(contributor_token),
    )
    assert saved.status_code == 201, saved.text
    url = f"/site-log-events/{saved.json()['site_log_event_id']}"

    async def where():
        r = await client.get(LATEST, headers=_auth(contributor_token))
        on = [e["job_id"] for e in r.json()]
        for job in (first, second):
            listed = _texts(await client.get(_url(job), headers=_auth(contributor_token)))
            assert listed == (["frame is up"] if str(job.job_id) in on else [])
        waiting = _texts(await client.get(WITHOUT_JOB, headers=_auth(admin_token)))
        assert waiting == ([] if on else ["frame is up"])
        return on

    assert await where() == []
    given = await client.post(f"{url}/assign-job", json={"job_id": str(first.job_id)},
                              headers=_auth(contributor_token))
    assert given.status_code == 200, given.text
    assert await where() == [str(first.job_id)]
    moved = await client.post(
        f"{url}/relink-job", json={"job_id": str(second.job_id), "reason": "wrong job"},
        headers=_auth(admin_token),
    )
    assert moved.status_code == 200, moved.text
    assert await where() == [str(second.job_id)]
    # The routes that save answer what they always answered.
    for answer in (saved, given, moved):
        assert set(answer.json()) == EVENT_KEYS


async def test_only_the_reads_that_name_the_writer_do(
    client, db_session, seeded_admin, admin_token
):
    job = await _mk_job(db_session, seeded_admin)
    entry = await _mk_entry(db_session, seeded_admin, job)
    await _mk_entry(db_session, seeded_admin, None)
    h = _auth(admin_token)
    one = await client.get(f"/site-log-events/{entry.site_log_event_id}", headers=h)
    assert set(one.json()) == WITH_AUTHOR
    for url, keys in (
        (_url(job), WITH_AUTHOR),
        (LATEST, WITH_AUTHOR),
        ("/site-log-events/mine", EVENT_KEYS),
        (WITHOUT_JOB, WITH_AUTHOR),
    ):
        rows = (await client.get(url, headers=h)).json()
        assert rows and all(set(e) == keys for e in rows), url
        assert all(set(e.get("author", {})) <= {"user_id", "full_name"} for e in rows)


# ------------------------------------------------------------ deleting a Job


async def test_a_job_with_entries_is_archived_not_deleted(
    client, db_session, seeded_admin, admin_token, seeded_contributor
):
    job = await _mk_job(db_session, seeded_admin, name="Only entries")
    await _mk_entry(db_session, seeded_contributor, job, minutes=1)

    async def refused():
        r = await client.delete(f"/jobs/{job.job_id}", headers=_auth(admin_token))
        assert r.status_code == 409, r.text
        return r.json()["detail"]

    assert await refused() == (
        "Job has 1 site log entry and cannot be deleted. Archive it instead."
    )
    # A withdrawn entry stays on record, so it counts.
    await _mk_entry(db_session, seeded_contributor, job, minutes=2, withdrawn=True)
    assert await refused() == (
        "Job has 2 site log entries and cannot be deleted. Archive it instead."
    )
    still = await db_session.scalar(
        select(func.count()).select_from(Job).where(Job.job_id == job.job_id)
    )
    assert still == 1

    empty = await _mk_job(db_session, seeded_admin, name="Nothing on it")
    r = await client.delete(f"/jobs/{empty.job_id}", headers=_auth(admin_token))
    assert r.status_code == 204, r.text
