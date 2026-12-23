"""Domain exceptions of the suggestions service. The API layer maps them to
status codes; services never raise HTTP errors themselves."""

from __future__ import annotations


class SuggestionError(Exception):
    """Base class. ``message`` is safe to return to the caller."""

    message = "Suggestion error"

    def __init__(self) -> None:
        super().__init__(self.message)


class SuggestionsNotAvailable(SuggestionError):
    """Switched off, over, or not on this server."""

    message = "AI suggestions are not available"


class SuggestionNotFound(SuggestionError):
    """Unknown, somebody else's, or about an entry the caller may no longer
    read. One answer for all of them: nobody learns that others exist."""

    message = "Suggestion not found"


class SuggestionUnusable(SuggestionError):
    """This suggestion cannot become this record.

    One answer for every reason: not the caller's, another entry or version,
    the other kind, already added, or the trial is over. The create services
    answer with their own error types; the app reloads and shows what the
    server has.
    """

    message = "suggestion_unusable: the suggestion can no longer be used"
