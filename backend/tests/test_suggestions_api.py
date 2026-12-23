"""AI suggestions (DEC-AI-SUGGEST-001): the HTTP surface and its rules, with a
stand-in where the model is.

Covers: what is sent and what is recorded before it is sent; one paid call
per person and version; what a person is shown; "Add" as the ordinary create
of a Task or a flag, once and only by the person who asked; "No"; each person
seeing only their own; everything that must not be read or added; failures;
a reading that never came back; the switch; and logs and audit without text.

Requests that really overlap are in ``test_suggestions_concurrency.py``.
"""

from __future__ import annotations

import json
import logging
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import func, select, update

from app.api.suggestions import get_reader
from app.main import app
from app.models import (
    AiCandidate,
    AiReading,
    CaptureEligibilityState,
    CaptureEligibilityTransition,
    PotentialVariation,
    PotentialVariationAuditLog,
    SiteLogEvent,
    SiteLogEventAuditLog,
    SiteLogEventRevision,
    Task,
    TaskAuditLog,
)
from app.models.user import UserRole
from app.services.suggestions import prompt
from tests.support.suggestions import (
    FACT,
    FLAG,
    FLAG_WORDING,
    NOTE,
    TASK,
    TASK_WORDING,
    StandIn,
    add_revision,
    auth,
    mk_entry,
    mk_job,
    mk_user,
    reply,
    switch,
)

pytestmark = pytest.mark.asyncio

BODY_KEYS = {"available", "state", "max_chars", "suggestions"}
SUGGESTION_KEYS = {
    "candidate_id", "kind", "wording", "details", "dates_counted_from", "status",
    "final_wording", "record_id",
}
DETAIL_KEYS = {"requester", "person", "trade", "location", "when", "due", "dependency"}
NOTHING = {"available": False, "state": None, "max_chars": 4000, "suggestions": []}
UNREAD = {"available": True, "state": "unread", "max_chars": 4000, "suggestions": []}

FACT_AT, FLAG_AT, TASK_AT = 0, 1, 2


@pytest.fixture(autouse=True)
def trial_on(monkeypatch):
    switch(monkeypatch)


@pytest.fixture
def model():
    stand_in = StandIn()
    app.dependency_overrides[get_reader] = lambda: stand_in
    yield stand_in
    app.dependency_overrides.pop(get_reader, None)


def _url(event) -> str:
    return f"/site-log-events/{event.site_log_event_id}/suggestions"


async def _get(client, user, event):
    return await client.get(_url(event), headers=auth(user))


async def _ask(client, user, event):
    return await client.post(_url(event), headers=auth(user))


async def _suggestions(client, user, event) -> list[dict]:
    r = await _ask(client, user, event)
    assert r.status_code == 200 and r.json()["state"] == "read", r.text
    return r.json()["suggestions"]


async def _add_task(client, user, event, suggestion, **body):
    payload = {
        "create_client_id": suggestion["candidate_id"],
        "title": suggestion["wording"],
        "ai_candidate_id": suggestion["candidate_id"],
        **body,
    }
    return await client.post(
        f"/site-log-events/{event.site_log_event_id}/tasks", json=payload, headers=auth(user)
    )


async def _add_flag(client, user, event, suggestion, **body):
    payload = {
        "create_client_id": suggestion["candidate_id"],
        "title": suggestion["wording"],
        "source_revision_no": 1,
        "job_id": str(event.job_id) if event.job_id else None,
        "ai_candidate_id": suggestion["candidate_id"],
        **body,
    }
    return await client.post(
        f"/site-log-events/{event.site_log_event_id}/potential-variations",
        json=payload,
        headers=auth(user),
    )


async def _dismiss(client, user, suggestion):
    return await client.post(
        f"/suggestions/{suggestion['candidate_id']}/dismiss", headers=auth(user)
    )


async def _rows(db, model, *where):
    q = select(model).where(*where).execution_options(populate_existing=True)
    return list((await db.execute(q)).scalars().all())


async def _count(db, model) -> int:
    return (await db.execute(select(func.count()).select_from(model))).scalar_one()


async def _put_on(db, event, job_id) -> None:
    """What relinking an entry does to it."""
    await db.execute(
        update(SiteLogEvent)
        .where(SiteLogEvent.site_log_event_id == event.site_log_event_id)
        .values(job_id=job_id)
    )


async def _transitions(db, event) -> list[CaptureEligibilityTransition]:
    q = (
        select(CaptureEligibilityTransition)
        .where(CaptureEligibilityTransition.site_log_event_id == event.site_log_event_id)
        .order_by(CaptureEligibilityTransition.transition_no)
    )
    return list((await db.execute(q)).scalars().all())


# --------------------------------------------------------------- reading


async def test_looking_costs_nothing_and_writes_nothing(
    client, db_session, seeded_contributor, model
):
    entry = await mk_entry(db_session, seeded_contributor)
    r = await _get(client, seeded_contributor, entry)
    assert r.status_code == 200 and r.json() == UNREAD
    assert model.sent == []
    assert await _count(db_session, AiReading) == 0
    assert len(await _transitions(db_session, entry)) == 1


async def test_what_is_sent_is_the_time_the_jobs_name_and_the_text(
    client, db_session, seeded_admin, seeded_contributor, model
):
    job = await mk_job(db_session, seeded_admin, name="Smith St 12")
    entry = await mk_entry(db_session, seeded_contributor, job=job)
    await _suggestions(client, seeded_contributor, entry)

    [message] = model.sent
    assert message == prompt.user_message(
        reference_time="2026-12-24T07:48:00+11:00", job_name="Smith St 12", text=NOTE
    )
    # Nobody's name, address or number goes along.
    for private in (
        seeded_contributor.full_name, seeded_contributor.email, str(seeded_contributor.user_id),
        str(entry.site_log_event_id), str(job.job_id),
    ):
        assert private not in message


async def test_without_a_job_or_a_time_of_its_own(client, db_session, seeded_contributor, model):
    entry = await mk_entry(db_session, seeded_contributor, occurred_at=None)
    await db_session.execute(
        update(SiteLogEvent)
        .where(SiteLogEvent.site_log_event_id == entry.site_log_event_id)
        .values(created_at=datetime(2026, 7, 1, 23, 30, 5, 999, tzinfo=UTC))
    )
    await db_session.refresh(entry)
    await _suggestions(client, seeded_contributor, entry)
    # The time it was recorded, in Sydney, winter time.
    assert model.sent == [
        prompt.user_message(
            reference_time="2026-07-02T09:30:05+10:00", job_name=None, text=NOTE
        )
    ]


async def test_what_a_person_is_shown(client, db_session, seeded_contributor, model):
    entry = await mk_entry(db_session, seeded_contributor)
    r = await _ask(client, seeded_contributor, entry)
    assert r.status_code == 200
    body = r.json()
    assert set(body) == BODY_KEYS
    assert body["available"] is True and body["state"] == "read"
    for s in body["suggestions"]:
        assert set(s) == SUGGESTION_KEYS and set(s["details"]) == DETAIL_KEYS
        assert s["status"] == "open" and s["final_wording"] is None and s["record_id"] is None
    fact, flag, task = body["suggestions"]
    assert (fact["kind"], fact["wording"]) == ("site_log_fact", FACT["summary"])
    # The amount is cut from the flag; the model's "status" and "change" are
    # not passed on.
    assert (flag["kind"], flag["wording"]) == ("potential_variation", FLAG_WORDING)
    assert {k: v for k, v in flag["details"].items() if v} == {"requester": "owner"}
    assert "300" not in r.text and "requested" not in r.text
    assert (task["kind"], task["wording"]) == ("task", TASK_WORDING)
    assert task["details"]["person"] == "Dave" and task["details"]["due"] == "2026-12-25"
    # "tomorrow" was counted from the day of the note.
    assert task["dates_counted_from"] == "2026-12-24"
    assert flag["dates_counted_from"] is None and fact["dates_counted_from"] is None
    # Looking again shows the same.
    assert (await _get(client, seeded_contributor, entry)).json() == body


async def test_the_item_is_kept_as_it_came_with_what_it_took(
    client, db_session, seeded_contributor, model
):
    entry = await mk_entry(db_session, seeded_contributor)
    await _suggestions(client, seeded_contributor, entry)
    [reading] = await _rows(db_session, AiReading)
    assert reading.site_log_event_id == entry.site_log_event_id and reading.revision_no == 1
    assert reading.asked_by_user_id == seeded_contributor.user_id
    assert reading.status == "done" and reading.failure_reason is None
    assert reading.prompt_version == "guided-v2" and reading.prompt_sha256 == prompt.SHA256
    assert reading.model_asked == reading.model_answered == "claude-opus-5-5"
    assert (reading.input_tokens, reading.output_tokens) == (1200, 300)
    assert reading.duration_ms >= 0 and reading.finished_at is not None
    candidates = await _rows(db_session, AiCandidate)
    assert sorted((c.position, c.item["summary"]) for c in candidates) == [
        (1, FACT["summary"]), (2, FLAG["summary"]), (3, TASK["summary"]),
    ]
    assert [c.item for c in sorted(candidates, key=lambda c: c.position)] == [FACT, FLAG, TASK]


async def test_asking_again_starts_no_second_call(client, db_session, seeded_contributor, model):
    entry = await mk_entry(db_session, seeded_contributor)
    first = (await _ask(client, seeded_contributor, entry)).json()
    again = await _ask(client, seeded_contributor, entry)
    assert again.status_code == 200 and again.json() == first
    assert len(model.sent) == 1 and await _count(db_session, AiReading) == 1


async def test_nothing_found_is_a_result(client, db_session, seeded_contributor, model):
    entry = await mk_entry(db_session, seeded_contributor)
    model.answers = reply()
    r = await _ask(client, seeded_contributor, entry)
    assert r.json() == {**UNREAD, "state": "read"}
    assert (await _ask(client, seeded_contributor, entry)).json()["state"] == "read"
    assert len(model.sent) == 1


async def test_a_corrected_entry_is_unread_again(client, db_session, seeded_contributor, model):
    entry = await mk_entry(db_session, seeded_contributor)
    [_, _, old_task] = await _suggestions(client, seeded_contributor, entry)
    await add_revision(db_session, entry, 2, body="Slab not poured after all.")
    assert (await _get(client, seeded_contributor, entry)).json() == UNREAD
    # What was read in the old version can no longer be decided.
    assert (await _dismiss(client, seeded_contributor, old_task)).status_code == 404
    r = await _add_task(client, seeded_contributor, entry, old_task)
    assert r.status_code == 409 and r.json()["detail"].startswith("suggestion_unusable:")
    await _suggestions(client, seeded_contributor, entry)
    assert "Slab not poured after all." in model.sent[1]


# ------------------------------------------- on record before it is sent


async def test_the_entry_is_marked_as_read_by_a_model_first(
    client, db_session, seeded_contributor, model
):
    entry = await mk_entry(db_session, seeded_contributor)
    seen_during_the_call = []

    async def look():
        seen_during_the_call.extend(
            (t.from_state, t.to_state, t.reason) for t in await _transitions(db_session, entry)
        )

    model.meanwhile = look
    await _suggestions(client, seeded_contributor, entry)
    pending = CaptureEligibilityState.eligibility_pending_unexposed
    used = CaptureEligibilityState.development_only
    assert seen_during_the_call == [
        (None, pending, "capture_created"),
        (pending, used, "read_by_model"),
    ]
    [row] = await _rows(
        db_session, SiteLogEventAuditLog,
        SiteLogEventAuditLog.site_log_event_id == entry.site_log_event_id,
    )
    assert row.action == "eligibility_transition"
    assert row.actor_user_id == seeded_contributor.user_id
    assert row.changed_fields == {
        "transition_no": 2,
        "from_state": "eligibility_pending_unexposed",
        "to_state": "development_only",
        "reason": "read_by_model",
    }


async def test_it_is_marked_once(client, db_session, seeded_admin, seeded_contributor, model):
    entry = await mk_entry(db_session, seeded_contributor)
    await _suggestions(client, seeded_contributor, entry)
    await _suggestions(client, seeded_admin, entry)
    assert len(await _transitions(db_session, entry)) == 2


async def test_an_entry_from_before_states_were_recorded(
    client, db_session, seeded_contributor, model
):
    entry = await mk_entry(db_session, seeded_contributor, state=None)
    await _suggestions(client, seeded_contributor, entry)
    [only] = await _transitions(db_session, entry)
    assert (only.transition_no, only.from_state) == (1, None)
    assert only.to_state == CaptureEligibilityState.development_only


# --------------------------------------------------------- what is not read


@pytest.mark.parametrize(
    "state",
    [
        s for s in CaptureEligibilityState
        if s.value not in ("eligibility_pending_unexposed", "development_only")
    ],
)
async def test_an_entry_set_aside_for_the_official_test_is_never_sent(
    client, db_session, seeded_contributor, model, state
):
    entry = await mk_entry(db_session, seeded_contributor, state=state)
    assert (await _get(client, seeded_contributor, entry)).json() == NOTHING
    r = await _ask(client, seeded_contributor, entry)
    assert r.status_code == 409
    assert model.sent == [] and await _count(db_session, AiReading) == 0
    assert len(await _transitions(db_session, entry)) == 1


async def test_withdrawn_empty_and_too_long(client, db_session, seeded_contributor, model):
    withdrawn = await mk_entry(db_session, seeded_contributor)
    await add_revision(db_session, withdrawn, 2, withdrawn=True)
    no_text = await mk_entry(db_session, seeded_contributor, body=None)
    long = await mk_entry(db_session, seeded_contributor, body="x" * 4001)
    for entry, shown, code in (
        (withdrawn, NOTHING, 409),
        (no_text, NOTHING, 422),
        (long, {**UNREAD, "state": "too_long"}, 422),
    ):
        assert (await _get(client, seeded_contributor, entry)).json() == shown
        assert (await _ask(client, seeded_contributor, entry)).status_code == code
        assert len(await _transitions(db_session, entry)) == 1
    assert model.sent == [] and await _count(db_session, AiReading) == 0

    just_fits = await mk_entry(db_session, seeded_contributor, body="x" * 4000)
    await _suggestions(client, seeded_contributor, just_fits)


async def test_an_entry_one_may_not_open(client, db_session, seeded_contributor, model):
    entry = await mk_entry(db_session, seeded_contributor)
    stranger = await mk_user(db_session)
    for r in (
        await _get(client, stranger, entry),
        await _ask(client, stranger, entry),
        await client.get(f"/site-log-events/{entry.site_log_event_id}", headers=auth(stranger)),
        await client.post(f"/site-log-events/{uuid.uuid4()}/suggestions", headers=auth(stranger)),
    ):
        assert r.status_code == 404 and r.json() == {"detail": "Site log event not found"}
    assert model.sent == [] and len(await _transitions(db_session, entry)) == 1


async def test_nobody_signed_in(client, db_session, seeded_contributor, model):
    entry = await mk_entry(db_session, seeded_contributor)
    assert (await client.get(_url(entry))).status_code == 401
    assert (await client.post(_url(entry))).status_code == 401
    assert (await client.post(f"/suggestions/{uuid.uuid4()}/dismiss")).status_code == 401
    assert model.sent == []


# ----------------------------------------------------------------- "Add"


async def test_adding_a_task(client, db_session, seeded_admin, seeded_contributor, model):
    job = await mk_job(db_session, seeded_admin)
    entry = await mk_entry(db_session, seeded_contributor, job=job)
    task = (await _suggestions(client, seeded_contributor, entry))[TASK_AT]
    r = await _add_task(client, seeded_contributor, entry, task)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["title"] == TASK_WORDING and body["origin"] == "ai_suggestion"
    assert body["job"]["job_id"] == str(job.job_id)
    # Who and when are not taken over from the suggestion.
    assert body["assignee"] is None and body["due_date"] is None

    [record] = await _rows(db_session, Task)
    assert str(record.ai_candidate_id) == task["candidate_id"]
    [created] = await _rows(db_session, TaskAuditLog)
    detail = created.changed_fields
    assert detail["ai_candidate_id"] == task["candidate_id"]
    assert detail["origin"] == "ai_suggestion"
    assert detail["proposed_title"] == detail["final_title"] == TASK_WORDING
    assert detail["title_edited"] is False
    [candidate] = await _rows(
        db_session, AiCandidate, AiCandidate.candidate_id == record.ai_candidate_id
    )
    assert candidate.status == "accepted" and candidate.final_wording == TASK_WORDING
    assert candidate.accepted_by_user_id == seeded_contributor.user_id
    assert candidate.decided_at is not None

    shown = (await _get(client, seeded_contributor, entry)).json()["suggestions"][TASK_AT]
    assert shown == {
        **task, "status": "accepted", "final_wording": TASK_WORDING, "record_id": body["task_id"],
    }


async def test_adding_a_flag_with_another_wording(
    client, db_session, seeded_admin, seeded_contributor, model
):
    job = await mk_job(db_session, seeded_admin)
    entry = await mk_entry(db_session, seeded_contributor, job=job)
    flag = (await _suggestions(client, seeded_contributor, entry))[FLAG_AT]
    r = await _add_flag(client, seeded_contributor, entry, flag, title=" Second GPO, garage ")
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["title"] == "Second GPO, garage" and body["origin"] == "ai_suggestion"
    # A flag like any other: nothing is decided by adding it.
    assert body["review_state"] == "to_check" and body["decided_by"] is None

    [created] = await _rows(db_session, PotentialVariationAuditLog)
    detail = created.changed_fields
    assert detail["ai_candidate_id"] == flag["candidate_id"]
    assert detail["proposed_title"] == FLAG_WORDING
    assert detail["final_title"] == "Second GPO, garage" and detail["title_edited"] is True
    shown = (await _get(client, seeded_contributor, entry)).json()["suggestions"][FLAG_AT]
    assert shown["status"] == "accepted" and shown["wording"] == FLAG_WORDING
    assert shown["final_wording"] == "Second GPO, garage"
    assert shown["record_id"] == body["potential_variation_id"]


async def test_one_suggestion_one_record(client, db_session, seeded_contributor, model):
    entry = await mk_entry(db_session, seeded_contributor)
    _, flag, task = await _suggestions(client, seeded_contributor, entry)
    for add, suggestion, record in (
        (_add_task, task, Task), (_add_flag, flag, PotentialVariation),
    ):
        first = await add(client, seeded_contributor, entry, suggestion)
        assert first.status_code == 201
        # The same request sent again: the same record.
        resent = await add(client, seeded_contributor, entry, suggestion)
        assert resent.status_code == 200 and resent.json() == first.json()
        # The same key for something else is a mistake of the caller.
        other = await add(client, seeded_contributor, entry, suggestion, title="Something else")
        assert other.status_code == 409 and "suggestion" not in other.json()["detail"]
        without = await add(client, seeded_contributor, entry, suggestion, ai_candidate_id=None)
        assert without.status_code == 409 and "suggestion" not in without.json()["detail"]
        # A new key for the same suggestion: it is used up.
        new_key = str(uuid.uuid4())
        again = await add(
            client, seeded_contributor, entry, suggestion, create_client_id=new_key
        )
        assert again.status_code == 409
        assert again.json()["detail"].startswith("suggestion_unusable:")
        assert await _count(db_session, record) == 1


async def test_what_cannot_be_added(
    client, db_session, seeded_admin, seeded_contributor, model, monkeypatch
):
    entry = await mk_entry(db_session, seeded_contributor)
    other_entry = await mk_entry(db_session, seeded_contributor)
    fact, flag, task = await _suggestions(client, seeded_contributor, entry)
    admins = (await _suggestions(client, seeded_admin, entry))[TASK_AT]
    unknown = {**task, "candidate_id": str(uuid.uuid4())}
    refused = [
        ("a flag as a task", _add_task, seeded_contributor, entry, flag),
        ("a task as a flag", _add_flag, seeded_contributor, entry, task),
        ("a fact as a task", _add_task, seeded_contributor, entry, fact),
        ("a fact as a flag", _add_flag, seeded_contributor, entry, fact),
        ("somebody else's", _add_task, seeded_contributor, entry, admins),
        ("the other way round", _add_task, seeded_admin, entry, task),
        ("from another entry", _add_task, seeded_contributor, other_entry, task),
        ("unknown", _add_task, seeded_contributor, entry, unknown),
    ]
    for what, add, user, event, suggestion in refused:
        r = await add(client, user, event, suggestion)
        # One answer for all of them: nobody learns which it was.
        assert r.status_code == 409, what
        assert r.json() == {
            "detail": "suggestion_unusable: the suggestion can no longer be used"
        }, what

    # An entry the person may not open stays a 404 before anything else.
    stranger = await mk_user(db_session)
    assert (await _add_task(client, stranger, entry, task)).status_code == 404

    # The trial is over: the card is still on the screen, but adds nothing.
    switch(monkeypatch, ai_suggestions_end_date="2026-01-01")
    assert (await _add_task(client, seeded_contributor, entry, task)).status_code == 409
    assert (await _add_flag(client, seeded_contributor, entry, flag)).status_code == 409

    assert await _count(db_session, Task) == await _count(db_session, PotentialVariation) == 0
    assert await _count(db_session, TaskAuditLog) == 0
    assert all(c.status == "open" for c in await _rows(db_session, AiCandidate))


async def test_a_refused_title_leaves_the_suggestion_open(
    client, db_session, seeded_contributor, model
):
    entry = await mk_entry(db_session, seeded_contributor)
    _, flag, task = await _suggestions(client, seeded_contributor, entry)
    assert (await _add_task(client, seeded_contributor, entry, task, title=" ")).status_code == 422
    assert (
        await _add_flag(client, seeded_contributor, entry, flag, title="x" * 201)
    ).status_code == 422
    r = await _add_flag(client, seeded_contributor, entry, flag, source_revision_no=2)
    assert r.status_code == 409 and r.json()["detail"].startswith("source_changed")
    assert all(c.status == "open" for c in await _rows(db_session, AiCandidate))
    assert (await _add_task(client, seeded_contributor, entry, task)).status_code == 201


async def test_records_made_by_hand_are_as_before(client, db_session, seeded_contributor, model):
    entry = await mk_entry(db_session, seeded_contributor)
    r = await client.post(
        f"/site-log-events/{entry.site_log_event_id}/tasks",
        json={"create_client_id": str(uuid.uuid4()), "title": "By hand"},
        headers=auth(seeded_contributor),
    )
    assert r.status_code == 201 and r.json()["origin"] == "manual"
    [created] = await _rows(db_session, TaskAuditLog)
    assert "ai_candidate_id" not in created.changed_fields
    assert created.changed_fields["origin"] == "manual"


async def test_the_entry_moves_to_another_job_in_between(
    client, db_session, seeded_admin, seeded_contributor, model
):
    """Between reading and adding. A flag is for the Job the person saw, a
    task goes where the entry is now, both as by hand."""
    first = await mk_job(db_session, seeded_admin, name="First")
    second = await mk_job(db_session, seeded_admin, name="Second")
    before, now = str(first.job_id), str(second.job_id)
    entry = await mk_entry(db_session, seeded_contributor, job=first)
    _, flag, task = await _suggestions(client, seeded_contributor, entry)
    await _put_on(db_session, entry, second.job_id)

    r = await _add_flag(client, seeded_contributor, entry, flag, job_id=before)
    assert r.status_code == 409 and r.json()["detail"].startswith("job_changed")
    assert all(c.status == "open" for c in await _rows(db_session, AiCandidate))
    r = await _add_task(client, seeded_contributor, entry, task)
    assert r.status_code == 201 and r.json()["job"]["job_id"] == now
    # Once the person has seen the new Job, the flag can be added there.
    r = await _add_flag(client, seeded_contributor, entry, flag, job_id=now)
    assert r.status_code == 201 and r.json()["job"]["job_id"] == now


async def test_a_resend_after_the_end_still_gets_its_record(
    client, db_session, seeded_contributor, model, monkeypatch
):
    """The answer to "Add" was lost, and the trial ended before the phone
    asked again. A refusal would have the person add it a second time."""
    entry = await mk_entry(db_session, seeded_contributor)
    _, flag, task = await _suggestions(client, seeded_contributor, entry)
    for add, suggestion, record in (
        (_add_task, task, Task), (_add_flag, flag, PotentialVariation),
    ):
        switch(monkeypatch)
        first = await add(client, seeded_contributor, entry, suggestion)
        assert first.status_code == 201
        switch(monkeypatch, ai_suggestions_end_date="2026-01-01")
        resent = await add(client, seeded_contributor, entry, suggestion)
        assert resent.status_code == 200 and resent.json() == first.json()
        assert await _count(db_session, record) == 1


# ------------------------------------------------------------------ "No"


async def test_no_and_then_yes_after_all(client, db_session, seeded_contributor, model):
    entry = await mk_entry(db_session, seeded_contributor)
    task = (await _suggestions(client, seeded_contributor, entry))[TASK_AT]
    r = await _dismiss(client, seeded_contributor, task)
    assert r.status_code == 200 and r.json()["suggestions"][TASK_AT]["status"] == "dismissed"
    assert (await _dismiss(client, seeded_contributor, task)).json() == r.json()
    assert await _count(db_session, Task) == 0

    assert (await _add_task(client, seeded_contributor, entry, task)).status_code == 201
    # "No" to something already added changes nothing.
    late = await _dismiss(client, seeded_contributor, task)
    assert late.status_code == 200
    assert late.json()["suggestions"][TASK_AT]["status"] == "accepted"
    assert await _count(db_session, Task) == 1


async def test_who_and_what_can_be_told_no(
    client, db_session, seeded_admin, seeded_contributor, model, monkeypatch
):
    entry = await mk_entry(db_session, seeded_contributor)
    fact, flag, _ = await _suggestions(client, seeded_contributor, entry)
    not_found = {"detail": "Suggestion not found"}
    # The admin may open the entry, but this is not the admin's suggestion.
    for user, suggestion in (
        (seeded_admin, flag),
        (seeded_contributor, fact),
        (seeded_contributor, {"candidate_id": str(uuid.uuid4())}),
    ):
        r = await _dismiss(client, user, suggestion)
        assert r.status_code == 404 and r.json() == not_found

    switch(monkeypatch, ai_suggestions_enabled="")
    assert (await _dismiss(client, seeded_contributor, flag)).status_code == 404
    switch(monkeypatch)

    await add_revision(db_session, entry, 2, withdrawn=True)
    r = await _dismiss(client, seeded_contributor, flag)
    assert r.status_code == 404 and r.json() == not_found
    assert all(c.status == "open" for c in await _rows(db_session, AiCandidate))


# ------------------------------------------------ each person their own


async def test_each_person_has_their_own(
    client, db_session, seeded_admin, seeded_contributor, model
):
    entry = await mk_entry(db_session, seeded_contributor)
    mine = await _suggestions(client, seeded_contributor, entry)
    assert (await _get(client, seeded_admin, entry)).json() == UNREAD
    theirs = await _suggestions(client, seeded_admin, entry)
    assert len(model.sent) == 2
    assert not {s["candidate_id"] for s in mine} & {s["candidate_id"] for s in theirs}
    # Both add: two people, two records, as by hand.
    assert (await _add_task(client, seeded_contributor, entry, mine[TASK_AT])).status_code == 201
    assert (await _get(client, seeded_admin, entry)).json()["suggestions"] == theirs


async def test_losing_the_entry_loses_its_suggestions(
    client, db_session, seeded_admin, seeded_contributor, model
):
    """An entry on a Job is readable for everybody, one without only for its
    author and admins. It should never lose its Job; if it does, what was
    read in it goes with it."""
    job = await mk_job(db_session, seeded_admin)
    entry = await mk_entry(db_session, seeded_contributor, job=job)
    worker = await mk_user(db_session)
    task = (await _suggestions(client, worker, entry))[TASK_AT]
    await _put_on(db_session, entry, None)
    assert (await _get(client, worker, entry)).status_code == 404
    assert (await _dismiss(client, worker, task)).status_code == 404
    assert (await _add_task(client, worker, entry, task)).status_code == 404
    assert await _count(db_session, Task) == 0


async def test_losing_the_entry_while_it_is_being_read(
    client, db_session, seeded_admin, seeded_contributor, model
):
    """Whether the person may read it is asked again after the call."""
    job = await mk_job(db_session, seeded_admin)
    entry = await mk_entry(db_session, seeded_contributor, job=job)
    worker = await mk_user(db_session)

    async def taken_off_the_job():
        await _put_on(db_session, entry, None)

    model.meanwhile = taken_off_the_job
    r = await _ask(client, worker, entry)
    assert len(model.sent) == 1
    assert r.status_code == 404 and r.json() == {"detail": "Site log event not found"}


# -------------------------------------------------------------- failures


@pytest.mark.parametrize(
    ("answers", "reason", "model_answered"),
    [
        (reply(failure="timeout", text="", model=None), "timeout", None),
        (reply(failure="http_529", text="", model=None), "http_529", None),
        (reply(FACT, failure="stopped_max_tokens"), "stopped_max_tokens", "claude-opus-5-5"),
        (reply(text="```json\n{}\n```"), "not_json", "claude-opus-5-5"),
        (reply({"type": "decision"}), "wrong_shape", "claude-opus-5-5"),
        (reply(failure="X" * 200, text="", model="m" * 200), "X" * 64, "m" * 64),
    ],
)
async def test_a_failed_reading_can_be_tried_again(
    client, db_session, seeded_contributor, model, answers, reason, model_answered
):
    entry = await mk_entry(db_session, seeded_contributor)
    good, model.answers = model.answers, answers
    failed = {**UNREAD, "state": "failed"}
    r = await _ask(client, seeded_contributor, entry)
    assert r.status_code == 200 and r.json() == failed
    assert (await _get(client, seeded_contributor, entry)).json() == failed
    [reading] = await _rows(db_session, AiReading)
    assert reading.status == "failed" and reading.failure_reason == reason
    assert reading.model_answered == model_answered and reading.finished_at is not None
    assert await _count(db_session, AiCandidate) == 0

    model.answers = good
    assert len(await _suggestions(client, seeded_contributor, entry)) == 3
    assert len(model.sent) == 2 and await _count(db_session, AiReading) == 2


async def test_a_reading_that_never_came_back(client, db_session, seeded_contributor, model):
    """The server stopped during the call. Two minutes later it counts as
    failed, and asking again starts a new one."""
    entry = await mk_entry(db_session, seeded_contributor)
    lost = AiReading(
        site_log_event_id=entry.site_log_event_id,
        revision_no=1,
        asked_by_user_id=seeded_contributor.user_id,
        prompt_version="guided-v2",
        prompt_sha256="0" * 64,
        model_asked="claude-opus-5-5",
        asked_at=datetime.now(UTC) - timedelta(seconds=100),
    )
    db_session.add(lost)
    await db_session.flush()
    waiting = {**UNREAD, "state": "reading"}
    assert (await _get(client, seeded_contributor, entry)).json() == waiting
    assert (await _ask(client, seeded_contributor, entry)).json() == waiting
    assert model.sent == []

    lost.asked_at = datetime.now(UTC) - timedelta(seconds=121)
    await db_session.flush()
    assert (await _get(client, seeded_contributor, entry)).json() == {**UNREAD, "state": "failed"}
    await _suggestions(client, seeded_contributor, entry)
    await db_session.refresh(lost)
    assert lost.status == "failed" and lost.failure_reason == "given_up"
    assert await _count(db_session, AiReading) == 2


async def test_an_answer_after_that_is_thrown_away(client, db_session, seeded_contributor, model):
    entry = await mk_entry(db_session, seeded_contributor)

    async def given_up_meanwhile():
        await db_session.execute(
            update(AiReading).values(
                status="failed", failure_reason="given_up", finished_at=datetime.now(UTC)
            )
        )

    model.meanwhile = given_up_meanwhile
    r = await _ask(client, seeded_contributor, entry)
    assert r.json() == {**UNREAD, "state": "failed"}
    [reading] = await _rows(db_session, AiReading)
    assert reading.failure_reason == "given_up" and reading.model_answered is None
    assert await _count(db_session, AiCandidate) == 0


# ------------------------------------------------------------ the switch


@pytest.mark.parametrize(
    "wrong",
    [
        {"ai_suggestions_enabled": ""},
        {"ai_suggestions_end_date": "2026-01-01"},
        {"app_env": "staging"},
        {"app_env": "production"},
    ],
)
async def test_off_over_or_on_the_real_server_there_is_nothing(
    client, db_session, seeded_contributor, model, monkeypatch, wrong
):
    entry = await mk_entry(db_session, seeded_contributor)
    task = (await _suggestions(client, seeded_contributor, entry))[TASK_AT]
    assert (await _add_task(client, seeded_contributor, entry, task)).status_code == 201
    switch(monkeypatch, **wrong)
    r = await _get(client, seeded_contributor, entry)
    assert r.status_code == 200 and r.json() == NOTHING
    fresh = await mk_entry(db_session, seeded_contributor)
    r = await _ask(client, seeded_contributor, fresh)
    assert r.status_code == 404 and r.json() == {"detail": "AI suggestions are not available"}
    assert len(model.sent) == 1 and len(await _transitions(db_session, fresh)) == 1
    # What was added stays an ordinary task.
    [record] = await _rows(db_session, Task)
    r = await client.get(f"/tasks/{record.task_id}", headers=auth(seeded_contributor))
    assert r.status_code == 200 and r.json()["origin"] == "ai_suggestion"


async def test_without_the_switch_the_real_reader_has_no_key(client):
    """Nothing in the suite's environment could pay for a call."""
    assert get_reader().keywords == {"api_key": ""}


# ------------------------------------------------- what is never written


async def test_logs_and_audit_hold_no_text_of_the_entry(
    client, db_session, seeded_admin, seeded_contributor, model, caplog
):
    job = await mk_job(db_session, seeded_admin, name="Smith St 12")
    entry = await mk_entry(db_session, seeded_contributor, job=job)
    with caplog.at_level(logging.DEBUG, logger="app"):
        _, flag, task = await _suggestions(client, seeded_contributor, entry)
        await _add_task(client, seeded_contributor, entry, task)
        await _dismiss(client, seeded_contributor, flag)
        model.answers = reply(text="Sorry, the garage slab ...")
        await _ask(client, seeded_admin, entry)
    log = "\n".join(r.getMessage() for r in caplog.records)
    [mine] = await _rows(
        db_session, AiReading, AiReading.asked_by_user_id == seeded_contributor.user_id
    )
    line = next(m for m in log.splitlines() if str(mine.reading_id) in m)
    for part in (
        str(entry.site_log_event_id), "status=done", "prompt=guided-v2", prompt.SHA256[:12],
        "model=claude-opus-5-5", "input_tokens=1200", "output_tokens=300", "to_decide=2", "facts=1",
    ):
        assert part in line
    assert "failure=not_json" in log and "ai suggestion dismissed" in log
    audit = json.dumps([
        r.changed_fields for r in await _rows(db_session, SiteLogEventAuditLog)
    ])
    for secret in ("Slab", "slab", "power point", "cable", "Dave", "Smith St", "$300"):
        assert secret not in log and secret not in audit


async def test_the_entry_itself_is_untouched(client, db_session, seeded_contributor, model):
    entry = await mk_entry(db_session, seeded_contributor)
    _, flag, task = await _suggestions(client, seeded_contributor, entry)
    await _add_task(client, seeded_contributor, entry, task)
    await _add_flag(client, seeded_contributor, entry, flag)
    [revision] = await _rows(
        db_session, SiteLogEventRevision,
        SiteLogEventRevision.site_log_event_id == entry.site_log_event_id,
    )
    assert revision.body_text == NOTE and revision.revision_no == 1


async def test_a_role_is_no_way_around(client, db_session, seeded_contributor, model):
    """An admin may read the entry, but reads and decides for themself."""
    other_admin = await mk_user(db_session, role=UserRole.admin)
    entry = await mk_entry(db_session, seeded_contributor)
    task = (await _suggestions(client, seeded_contributor, entry))[TASK_AT]
    assert (await _get(client, other_admin, entry)).json() == UNREAD
    assert (await _dismiss(client, other_admin, task)).status_code == 404
    assert (await _add_task(client, other_admin, entry, task)).status_code == 409
