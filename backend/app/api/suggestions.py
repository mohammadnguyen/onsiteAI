"""AI suggestion endpoints (DEC-AI-SUGGEST-001: test app only).

Routes (absolute paths, included unprefixed like Site Log and tasks):

* ``GET  /site-log-events/{event_id}/suggestions`` — the caller's own
  suggestions for the entry's current version.
* ``POST /site-log-events/{event_id}/suggestions`` — read the entry once.
  Already read: the same answer, no new model call.
* ``POST /suggestions/{candidate_id}/dismiss`` — "No".

"Add" has no route here. It is the ordinary create of a Task or a flag with
``ai_candidate_id`` (``api/tasks.py``, ``api/potential_variations.py``).

Routes map domain exceptions to status codes and hold no business or
transaction logic. Switched off, over or on another server → 404.
"""

from __future__ import annotations

import functools
import uuid

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.database import get_db
from app.deps import get_current_user
from app.models.user import User
from app.schemas.suggestion import SuggestionDetailsOut, SuggestionOut, SuggestionsOut
from app.services import site_log as site_log_svc
from app.services import suggestions as suggestion_svc

router = APIRouter(tags=["suggestions"])


def get_reader() -> suggestion_svc.Reader:
    """The model. Tests put a stand-in here; none of them reaches it."""
    key = get_settings().anthropic_api_key.get_secret_value().strip()
    return functools.partial(suggestion_svc.read_note, api_key=key)


def _out(view: suggestion_svc.SuggestionsView) -> SuggestionsOut:
    return SuggestionsOut(
        available=view.state is not None,
        state=view.state,
        max_chars=suggestion_svc.MAX_CHARS,
        suggestions=[
            SuggestionOut(
                candidate_id=s.candidate.candidate_id,
                kind=s.candidate.kind,
                wording=s.candidate.wording,
                details=SuggestionDetailsOut(**s.details),
                dates_counted_from=s.dates_counted_from,
                status=s.candidate.status,
                final_wording=s.candidate.final_wording,
                record_id=s.record_id,
            )
            for s in view.suggestions
        ],
    )


# The Site Log's 404 wording on purpose: the app tells a deliberate 404 apart
# from a server without these routes by it.
_ANSWERS: dict[type[Exception], tuple[int, str]] = {
    site_log_svc.SiteLogNotFound: (404, "Site log event not found"),
    site_log_svc.SiteLogWithdrawn: (409, "The entry is withdrawn"),
    site_log_svc.SiteLogSetAside: (409, "The entry is set aside for the official test"),
    site_log_svc.SiteLogNoText: (422, "The entry has no text"),
    site_log_svc.SiteLogTextTooLong: (
        422,
        f"The entry has more than {suggestion_svc.MAX_CHARS} characters",
    ),
    suggestion_svc.SuggestionsNotAvailable: (404, suggestion_svc.SuggestionsNotAvailable.message),
    suggestion_svc.SuggestionNotFound: (404, suggestion_svc.SuggestionNotFound.message),
}


def _map(exc: Exception) -> HTTPException:
    code, detail = _ANSWERS.get(type(exc), (500, "Suggestion error"))
    return HTTPException(status_code=code, detail=detail)


_ERRORS = (site_log_svc.SiteLogError, suggestion_svc.SuggestionError)


@router.get("/site-log-events/{event_id}/suggestions", response_model=SuggestionsOut)
async def get_suggestions(
    event_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    try:
        return _out(await suggestion_svc.get_suggestions(db, user, event_id))
    except _ERRORS as exc:
        raise _map(exc) from exc


@router.post("/site-log-events/{event_id}/suggestions", response_model=SuggestionsOut)
async def ask_for_suggestions(
    event_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
    read: suggestion_svc.Reader = Depends(get_reader),
):
    try:
        return _out(await suggestion_svc.ask(db, user=user, event_id=event_id, read=read))
    except _ERRORS as exc:
        raise _map(exc) from exc


@router.post("/suggestions/{candidate_id}/dismiss", response_model=SuggestionsOut)
async def dismiss_suggestion(
    candidate_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    try:
        return _out(await suggestion_svc.dismiss(db, user=user, candidate_id=candidate_id))
    except _ERRORS as exc:
        raise _map(exc) from exc
