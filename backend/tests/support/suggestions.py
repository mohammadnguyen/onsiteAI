"""Shared pieces of the AI suggestion tests: the trial switched on, a stand-in
where the model is, and people, jobs and entries written straight to the
tables. Synthetic text only. Nothing here can reach a real model.
"""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime

from pydantic import SecretStr

from app.config import get_settings
from app.core.security import create_access_token, hash_password
from app.models import (
    CaptureEligibilityState,
    CaptureEligibilityTransition,
    CaptureStatus,
    Job,
    JobStatus,
    SiteLogEvent,
    SiteLogEventRevision,
)
from app.models.user import LanguageCode, User, UserRole
from app.services.suggestions import Reply, availability

NOTE = (
    "Slab poured in the garage this morning.\n"
    "Owner wants a second power point there, about $300.\n"
    "Dave to order the cable tomorrow."
)
# 07:48 on 24 December in Sydney.
NOTED_AT = datetime(2026, 12, 23, 20, 48, tzinfo=UTC)

FACT = {
    "type": "site_log_fact",
    "summary": "Slab poured in the garage",
    "attrs": {"location": "garage"},
}
FLAG = {
    "type": "potential_variation",
    "summary": "Owner wants a second power point in the garage, about $300",
    "attrs": {"requester": "owner", "change": "one more power point", "status": "requested"},
}
TASK = {
    "type": "task",
    "summary": "Order the cable",
    "attrs": {"person": "Dave", "due": "2026-12-25"},
}
FLAG_WORDING = "Owner wants a second power point in the garage, about …"
TASK_WORDING = "Order the cable"


def reply(*facts, **changes) -> Reply:
    return Reply(
        **{
            "text": json.dumps({"facts": list(facts)}, ensure_ascii=False),
            "model": "claude-opus-5-5",
            "input_tokens": 1200,
            "output_tokens": 300,
            **changes,
        }
    )


class StandIn:
    """Where the model is. Remembers what it was sent and answers as told."""

    def __init__(self) -> None:
        self.sent: list[str] = []
        self.answers = reply(FACT, FLAG, TASK)
        # Awaited during the "call", for what happens in the meantime.
        self.meanwhile = None

    async def __call__(self, message: str) -> Reply:
        self.sent.append(message)
        if self.meanwhile is not None:
            await self.meanwhile()
        return self.answers


def switch(monkeypatch, **changes) -> None:
    """The trial on, or on with something wrong."""
    settings = get_settings().model_copy(
        update={
            "app_env": "test",
            "ai_suggestions_enabled": "true",
            "ai_suggestions_end_date": "2999-12-31",
            "anthropic_api_key": SecretStr("not-a-key"),
            **changes,
        }
    )
    monkeypatch.setattr(availability, "get_settings", lambda: settings)


def auth(user: User) -> dict[str, str]:
    token = create_access_token({"sub": str(user.user_id)})
    return {"Authorization": f"Bearer {token}"}


async def mk_user(db, *, role=UserRole.contributor) -> User:
    user_id = uuid.uuid4()
    user = User(
        user_id=user_id,
        full_name=f"User {str(user_id)[:6]}",
        email=f"{user_id}@example.com",
        password_hash=hash_password("x"),
        role=role,
        language_preference=LanguageCode.en,
        is_active=True,
    )
    db.add(user)
    await db.flush()
    return user


async def mk_job(db, creator: User, *, name="Simulated job") -> Job:
    job = Job(
        job_id=uuid.uuid4(), job_name=name, status=JobStatus.active, created_by=creator.user_id
    )
    db.add(job)
    await db.flush()
    return job


async def mk_entry(
    db,
    author: User,
    *,
    job: Job | None = None,
    body: str | None = NOTE,
    occurred_at=NOTED_AT,
    state: CaptureEligibilityState | None = CaptureEligibilityState.eligibility_pending_unexposed,
) -> SiteLogEvent:
    """An entry as a capture leaves it, without storage. ``state=None``: one
    from before every capture recorded a first state."""
    event = SiteLogEvent(
        site_log_event_id=uuid.uuid4(),
        author_user_id=author.user_id,
        job_id=job.job_id if job is not None else None,
        capture_client_id=uuid.uuid4(),
        capture_status=CaptureStatus.complete,
    )
    db.add(event)
    await db.flush()
    db.add(
        SiteLogEventRevision(
            site_log_event_id=event.site_log_event_id,
            revision_no=1,
            body_text=body,
            occurred_at=occurred_at,
            actor_user_id=author.user_id,
        )
    )
    if state is not None:
        db.add(
            CaptureEligibilityTransition(
                site_log_event_id=event.site_log_event_id,
                transition_no=1,
                from_state=None,
                to_state=state,
                reason="capture_created",
                actor_user_id=author.user_id,
            )
        )
    await db.flush()
    return event


async def add_revision(db, event: SiteLogEvent, revision_no: int, *, body=NOTE, withdrawn=False):
    db.add(
        SiteLogEventRevision(
            site_log_event_id=event.site_log_event_id,
            revision_no=revision_no,
            body_text=body,
            occurred_at=NOTED_AT,
            withdrawn=withdrawn,
            reason="recorded by mistake" if withdrawn else "corrected",
            actor_user_id=event.author_user_id,
        )
    )
    await db.flush()
