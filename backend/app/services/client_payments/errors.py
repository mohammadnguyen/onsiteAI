"""Domain exceptions of the client payment service. The API layer maps them to
status codes; services never raise HTTP errors themselves.

A message starts with a machine-readable word and a colon. The app shows its
own sentence for that word, in the reader's language."""

from __future__ import annotations


class ClientPaymentError(Exception):
    """Base class. ``message`` is safe to return to the caller."""

    message = "Client payment error"

    def __init__(self, message: str | None = None) -> None:
        if message is not None:
            self.message = message
        super().__init__(self.message)


class ClientPaymentNotFound(ClientPaymentError):
    """Unknown, or removed from the list."""

    message = "payment_not_found: this payment is not on the list any more"


class ClientPaymentReceiptNotFound(ClientPaymentError):
    message = "receipt_not_found: this money is not recorded on the payment"


class ClientPaymentJobNotFound(ClientPaymentError):
    message = "job_not_found: job not found"


class ClientPaymentChanged(ClientPaymentError):
    """The payment is not the one the person was looking at. Nothing was
    written: they look again and decide."""

    message = "payment_changed: this payment was changed in the meantime"


class ClientPaymentKeyReused(ClientPaymentError):
    message = "key_reused: create_client_id reused with different values"


class ClientPaymentLooksRecorded(ClientPaymentError):
    """Money of this amount is on the Job already. Nothing was written: the
    person says whether this is other money."""

    message = "looks_recorded: this amount is already recorded on this Job"


class ClientPaymentHasMoney(ClientPaymentError):
    message = "payment_has_money: take back the money recorded on it first"


class ClientPaymentReceivedInFull(ClientPaymentError):
    message = "received_in_full: this payment has been received in full"


class ClientPaymentBelowReceived(ClientPaymentError):
    message = "below_received: more than this amount has already been received"


class ClientPaymentAboveOutstanding(ClientPaymentError):
    message = "above_outstanding: more than what is still open on this payment"


class ClientPaymentValidationError(ClientPaymentError):
    message = "invalid: invalid client payment"
