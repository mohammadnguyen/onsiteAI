"""Pay day service (DEC-PAYDAY-001).

Sole writer of ``pay_day_settings``, ``pay_day_workers``, ``worker_payments``,
``worker_payment_days`` and ``pay_day_audit_log``. It reads attendance, Jobs,
the roster and people; it never writes to them, and it writes no expense. No
other service writes here: a worker is never marked as paid by anything but a
person.

Modules, dependencies one way: ``errors`` / ``calendar`` / ``lines`` →
``common`` → ``settings`` / ``recorded`` → ``views`` → ``payments`` /
``workers``.

Callers use ``from app.services import pay_day as pay_day_svc``.
"""

from __future__ import annotations

from .errors import (
    PayDayError,
    PayDayKeyReused,
    PayDayListChanged,
    PayDayPaymentNotFound,
    PayDaySettingsChanged,
    PayDayTakenBack,
    PayDayValidationError,
    PayDayWorkerNotFound,
)
from .lines import Line, Record
from .payments import Paid, record_payments, take_back_payment
from .recorded import CoveredDay, PaymentView, get_payment, history
from .settings import save_settings, turn_off
from .views import LeftOut, Overview, PayList, overview
from .workers import leave_out, put_back

__all__ = [
    "CoveredDay",
    "LeftOut",
    "Line",
    "Overview",
    "Paid",
    "PayDayError",
    "PayDayKeyReused",
    "PayDayListChanged",
    "PayDayPaymentNotFound",
    "PayDaySettingsChanged",
    "PayDayTakenBack",
    "PayDayValidationError",
    "PayDayWorkerNotFound",
    "PayList",
    "PaymentView",
    "Record",
    "get_payment",
    "history",
    "leave_out",
    "overview",
    "put_back",
    "record_payments",
    "save_settings",
    "take_back_payment",
    "turn_off",
]
