"""Client payment service (DEC-CLIENT-PAY-001).

Sole writer of ``client_payments``, ``client_payment_receipts`` and
``client_payment_audit_log``. It reads Jobs and people; it never writes to
them, and no other service writes here: a payment is never created, asked for
or marked received by the Site Log, a Task, a flag or AI.

Modules, dependencies one way: ``errors`` → ``rules`` → ``views`` →
``create`` / ``changes`` → ``receipts``.

Callers use ``from app.services import client_payments as payment_svc``.
"""

from __future__ import annotations

from .changes import EDITABLE_FIELDS, ask, edit_payment, remove_payment, take_back_ask
from .create import CreateResult, create_payment
from .errors import (
    ClientPaymentAboveOutstanding,
    ClientPaymentBelowReceived,
    ClientPaymentChanged,
    ClientPaymentError,
    ClientPaymentHasMoney,
    ClientPaymentJobNotFound,
    ClientPaymentKeyReused,
    ClientPaymentLooksRecorded,
    ClientPaymentNotFound,
    ClientPaymentReceiptNotFound,
    ClientPaymentReceivedInFull,
    ClientPaymentValidationError,
)
from .receipts import ReceiptResult, record_receipt, take_back_receipt
from .views import (
    JobPayments,
    OpenPayments,
    PaymentView,
    ReceiptView,
    get_payment,
    list_for_job,
    list_open,
)

__all__ = [
    "EDITABLE_FIELDS",
    "ClientPaymentAboveOutstanding",
    "ClientPaymentBelowReceived",
    "ClientPaymentChanged",
    "ClientPaymentError",
    "ClientPaymentHasMoney",
    "ClientPaymentJobNotFound",
    "ClientPaymentKeyReused",
    "ClientPaymentLooksRecorded",
    "ClientPaymentNotFound",
    "ClientPaymentReceiptNotFound",
    "ClientPaymentReceivedInFull",
    "ClientPaymentValidationError",
    "CreateResult",
    "JobPayments",
    "OpenPayments",
    "PaymentView",
    "ReceiptResult",
    "ReceiptView",
    "ask",
    "create_payment",
    "edit_payment",
    "get_payment",
    "list_for_job",
    "list_open",
    "record_receipt",
    "remove_payment",
    "take_back_ask",
    "take_back_receipt",
]
