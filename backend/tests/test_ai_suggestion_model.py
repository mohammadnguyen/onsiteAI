"""AI suggestions: what the database refuses, whatever the code does
(DEC-AI-BOUNDARY-001, docs/adr/0005-ai-suggestions-in-the-backend.md).

The point of these tests: a Task or a flag that says it came from AI cannot
exist without a suggestion that a person accepted, and that person must be
the one who made the record. Rows are written straight to the tables here,
as a mistake in a service would.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

import pytest
from sqlalchemy.exc import IntegrityError

from app.models import (
    AiCandidate,
    AiReading,
    PotentialVariation,
    Task,
)
from app.models.user import UserRole
from tests.support.suggestions import mk_entry, mk_user

pytestmark = pytest.mark.asyncio

NOW = datetime(2026, 12, 24, 1, 0, tzinfo=UTC)


@pytest.fixture
async def scene(db_session):
    """An author, an admin, an entry, and a finished reading by the author."""
    author = await mk_user(db_session)
    admin = await mk_user(db_session, role=UserRole.admin)
    entry = await mk_entry(db_session, author)
    reading = await _reading(db_session, author, entry, status="done", finished_at=NOW)
    return author, admin, entry, reading


async def _reading(db, user, entry, **changes) -> AiReading:
    row = AiReading(
        **{
            "reading_id": uuid.uuid4(),
            "site_log_event_id": entry.site_log_event_id,
            "revision_no": 1,
            "asked_by_user_id": user.user_id,
            "status": "reading",
            "prompt_version": "guided-v2",
            "prompt_sha256": "0" * 64,
            "model_asked": "claude-opus-5-5",
            **changes,
        }
    )
    db.add(row)
    await db.flush()
    return row


async def _candidate(db, reading, position=1, **changes) -> AiCandidate:
    row = AiCandidate(
        **{
            "candidate_id": uuid.uuid4(),
            "reading_id": reading.reading_id,
            "position": position,
            "kind": "task",
            "item": {"type": "task", "summary": "Order the cable", "attrs": {}},
            "wording": "Order the cable",
            "status": "open",
            **changes,
        }
    )
    db.add(row)
    await db.flush()
    return row


def _accepted_by(user) -> dict:
    return {
        "status": "accepted",
        "accepted_by_user_id": user.user_id,
        "final_wording": "Order the cable",
        "decided_at": NOW,
    }


async def _record(db, model, user, entry, **changes):
    row = model(
        **{
            "source_site_log_event_id": entry.site_log_event_id,
            "source_revision_no": 1,
            "title": "Order the cable",
            "created_by_user_id": user.user_id,
            "create_client_id": uuid.uuid4(),
            **changes,
        }
    )
    db.add(row)
    await db.flush()
    return row


async def _refused(db, constraint: str, make) -> None:
    with pytest.raises(IntegrityError) as caught:
        async with db.begin_nested():
            await make()
    assert constraint in str(caught.value.orig)


RECORDS = [(Task, "task"), (PotentialVariation, "pv")]


@pytest.mark.parametrize(("model", "prefix"), RECORDS)
async def test_a_record_of_ai_origin_needs_an_accepted_suggestion(
    db_session, scene, model, prefix
):
    author, admin, entry, reading = scene
    open_one = await _candidate(db_session, reading, 1)
    dismissed = await _candidate(db_session, reading, 2, status="dismissed", decided_at=NOW)
    authors = await _candidate(db_session, reading, 3, **_accepted_by(author))

    async def record(user=author, **changes):
        return await _record(db_session, model, user, entry, **changes)

    # AI origin with nothing to show for it, and the reverse.
    await _refused(
        db_session, f"ck_{prefix}_origin_suggestion",
        lambda: record(origin="ai_suggestion"),
    )
    await _refused(
        db_session, f"ck_{prefix}_origin_suggestion",
        lambda: record(origin="manual", ai_candidate_id=authors.candidate_id),
    )
    # Not accepted, unknown, or accepted by somebody else.
    for candidate_id, user in (
        (open_one.candidate_id, author),
        (dismissed.candidate_id, author),
        (uuid.uuid4(), author),
        (authors.candidate_id, admin),
    ):
        await _refused(
            db_session, f"fk_{prefix}_accepted_suggestion",
            lambda c=candidate_id, u=user: record(u, origin="ai_suggestion", ai_candidate_id=c),
        )
    # Accepted, by the person who makes the record: once.
    await record(origin="ai_suggestion", ai_candidate_id=authors.candidate_id)
    await _refused(
        db_session, f"uq_{prefix}_ai_candidate",
        lambda: record(origin="ai_suggestion", ai_candidate_id=authors.candidate_id),
    )
    # By hand, as ever.
    await record()
    await record(origin="manual")


@pytest.mark.parametrize(("model", "prefix"), RECORDS)
async def test_an_acceptance_with_a_record_cannot_be_taken_back(
    db_session, scene, model, prefix
):
    author, admin, entry, reading = scene
    candidate = await _candidate(db_session, reading, **_accepted_by(author))
    await _record(
        db_session, model, author, entry,
        origin="ai_suggestion", ai_candidate_id=candidate.candidate_id,
    )

    async def somebody_elses():
        candidate.accepted_by_user_id = admin.user_id
        await db_session.flush()

    await _refused(db_session, f"fk_{prefix}_accepted_suggestion", somebody_elses)


async def test_one_live_reading_per_person_and_version(db_session, scene):
    author, admin, entry, _ = scene
    # The author has a finished one; a second, running or finished, is refused.
    await _refused(
        db_session, "uq_ai_reading_live", lambda: _reading(db_session, author, entry)
    )
    await _refused(
        db_session, "uq_ai_reading_live",
        lambda: _reading(db_session, author, entry, status="done", finished_at=NOW),
    )
    # Failed ones do not count, and neither does another person's.
    for _ in range(2):
        await _reading(
            db_session, author, entry, status="failed", failure_reason="timeout", finished_at=NOW
        )
    await _reading(db_session, admin, entry)


async def test_a_reading_belongs_to_a_version_that_exists(db_session, scene):
    author, _, entry, _ = scene
    await _refused(
        db_session, "fk_ai_reading_revision",
        lambda: _reading(db_session, author, entry, revision_no=2),
    )


@pytest.mark.parametrize(
    ("changes", "constraint"),
    [
        ({"status": "failed", "finished_at": NOW}, "ck_ai_reading_failed_has_reason"),
        ({"failure_reason": "timeout"}, "ck_ai_reading_failed_has_reason"),
        ({"finished_at": NOW}, "ck_ai_reading_finished_at"),
        ({"status": "done"}, "ck_ai_reading_finished_at"),
    ],
)
async def test_how_a_reading_ended_is_whole(db_session, scene, changes, constraint):
    _, admin, entry, _ = scene
    await _refused(
        db_session, constraint, lambda: _reading(db_session, admin, entry, **changes)
    )


async def test_what_was_decided_is_whole(db_session, scene):
    author, _, _, reading = scene
    accepted = _accepted_by(author)
    for changes, constraint in (
        ({**accepted, "accepted_by_user_id": None}, "ck_ai_candidate_accepted_whole"),
        ({**accepted, "final_wording": None}, "ck_ai_candidate_accepted_whole"),
        ({"accepted_by_user_id": author.user_id}, "ck_ai_candidate_accepted_whole"),
        ({**accepted, "decided_at": None}, "ck_ai_candidate_decided_at"),
        ({"status": "dismissed"}, "ck_ai_candidate_decided_at"),
        ({"decided_at": NOW}, "ck_ai_candidate_decided_at"),
        # A fact is only ever shown.
        ({"kind": "site_log_fact", **accepted}, "ck_ai_candidate_fact_undecided"),
        (
            {"kind": "site_log_fact", "status": "dismissed", "decided_at": NOW},
            "ck_ai_candidate_fact_undecided",
        ),
        ({"wording": "   "}, "ck_ai_candidate_wording_not_blank"),
        ({"position": 0}, "ck_ai_candidate_position_ge_1"),
    ):
        await _refused(
            db_session, constraint, lambda c=changes: _candidate(db_session, reading, **c)
        )
    await _candidate(db_session, reading, 1)
    await _refused(
        db_session, "uq_ai_candidate_position", lambda: _candidate(db_session, reading, 1)
    )
