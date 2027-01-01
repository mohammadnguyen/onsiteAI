"""Domain exceptions of the pay day service. The API layer maps them to status
codes; services never raise HTTP errors themselves.

A message starts with a machine-readable word and a colon. The app shows its
own sentence for that word, in the reader's language."""

from __future__ import annotations


class PayDayError(Exception):
    """Base class. ``message`` is safe to return to the caller."""

    message = "Pay day error"

    def __init__(self, message: str | None = None) -> None:
        if message is not None:
            self.message = message
        super().__init__(self.message)


class PayDayPaymentNotFound(PayDayError):
    message = "payment_not_found: this payment is not recorded"


class PayDayTakenBack(PayDayError):
    """The same request again, after an answer that got lost. By now somebody
    has taken back what it recorded. Nothing was written: they look again."""

    message = "taken_back: this was recorded and has been taken back since"


class PayDayWorkerNotFound(PayDayError):
    message = "worker_not_found: worker not found"


class PayDaySettingsChanged(PayDayError):
    """They are not the ones the person was looking at. Nothing was written."""

    message = "settings_changed: these settings were changed in the meantime"


class PayDayListChanged(PayDayError):
    """The list is not the one the person was looking at: attendance or a
    setting was changed, or somebody else marked a worker as paid. Nothing was
    written, for nobody on it: they look again and decide."""

    message = "list_changed: the list was changed in the meantime"


class PayDayKeyReused(PayDayError):
    message = "key_reused: create_client_id reused with different values"


class PayDayValidationError(PayDayError):
    message = "invalid: invalid pay day request"
