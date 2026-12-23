"""AI suggestions from a Site Log entry, test app only (DEC-AI-SUGGEST-001,
docs/adr/0005-ai-suggestions-in-the-backend.md).

Sole writer of ``ai_readings`` and ``ai_candidates``. It suggests and records
what a person decided; it cannot create a Task or a flag. The create services
of those two call :func:`accept` from inside their own transaction, never the
other way round.

Modules, dependencies one way: ``errors``, ``amounts``, ``prompt`` →
``checks``, ``reader``, ``availability`` → ``readings`` → ``candidates``.

* :mod:`errors` — the exception types; the API maps them to status codes.
* :mod:`availability` — is the trial on, here and today.
* :mod:`prompt` — what the model is asked, copied from the practice tool.
* :mod:`reader` — the one call to the model. Strings in, plain data out.
* :mod:`checks`, :mod:`amounts` — from the answer to what a person is shown.
* :mod:`readings` — one reading from claim to stored answer, and the view.
* :mod:`candidates` — what a person decides about a suggestion.

Callers use ``from app.services import suggestions as suggestion_svc``.
"""

from __future__ import annotations

from .availability import is_available, log_at_start
from .candidates import accept, dismiss
from .errors import (
    SuggestionError,
    SuggestionNotFound,
    SuggestionsNotAvailable,
    SuggestionUnusable,
)
from .reader import Reader, Reply, read_note
from .readings import (
    MAX_CHARS,
    ReadingState,
    SuggestionsView,
    SuggestionView,
    ask,
    get_suggestions,
)

__all__ = [
    "MAX_CHARS",
    "Reader",
    "ReadingState",
    "Reply",
    "SuggestionError",
    "SuggestionNotFound",
    "SuggestionUnusable",
    "SuggestionView",
    "SuggestionsNotAvailable",
    "SuggestionsView",
    "accept",
    "ask",
    "dismiss",
    "get_suggestions",
    "is_available",
    "log_at_start",
    "read_note",
]
