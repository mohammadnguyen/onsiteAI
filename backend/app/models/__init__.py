"""SQLAlchemy ORM models.

Later tasks add additional concrete models which must be imported here
(and in ``alembic/env.py``) so that :class:`Base.metadata` knows about
them for autogenerate.
"""

from app.models.ai_suggestion import (
    AiCandidate,
    AiCandidateKind,
    AiCandidateStatus,
    AiReading,
    AiReadingStatus,
)
from app.models.base import Base
from app.models.category import Category
from app.models.client_payment import (
    ClientPayment,
    ClientPaymentAuditAction,
    ClientPaymentAuditLog,
    ClientPaymentReceipt,
)
from app.models.evidence import (
    Evidence,
    EvidenceAuditLog,
    EvidenceMediaType,
    EvidenceStatus,
)
from app.models.expense import (
    Expense,
    ExpenseType,
    PaymentMethod,
    ReceiptStatus,
    ReviewStatus,
)
from app.models.job import Job, JobAlias, JobCategoryBudget, JobStatus
from app.models.job_audit_log import JobAuditLog
from app.models.labour import LabourEntry, Worker
from app.models.org_settings import OrgSettings
from app.models.pay_day import (
    PayDayAuditAction,
    PayDayAuditLog,
    PayDaySettings,
    PayDayWorker,
    PayFrequency,
    PayUpTo,
    WorkerPayment,
    WorkerPaymentDay,
)
from app.models.potential_variation import (
    PotentialVariation,
    PotentialVariationAuditLog,
    PvAuditAction,
    PvEndReason,
    PvOrigin,
    PvReviewState,
)
from app.models.review_queue import (
    ExpenseAuditLog,
    ExpenseReviewQueue,
    ReviewQueueStatus,
    ReviewReasonCode,
)
from app.models.site_log import (
    AttachmentState,
    CaptureEligibilityState,
    CaptureEligibilityTransition,
    CaptureStatus,
    SiteLogAuditAction,
    SiteLogEvent,
    SiteLogEventAttachment,
    SiteLogEventAuditLog,
    SiteLogEventRevision,
)
from app.models.supplier import Supplier, SupplierAlias
from app.models.task import (
    Task,
    TaskAuditAction,
    TaskAuditLog,
    TaskOrigin,
    TaskStatus,
)
from app.models.user import LanguageCode, User, UserRole

__all__ = [
    "AiCandidate",
    "AiCandidateKind",
    "AiCandidateStatus",
    "AiReading",
    "AiReadingStatus",
    "AttachmentState",
    "Base",
    "CaptureEligibilityState",
    "CaptureEligibilityTransition",
    "CaptureStatus",
    "Category",
    "ClientPayment",
    "ClientPaymentAuditAction",
    "ClientPaymentAuditLog",
    "ClientPaymentReceipt",
    "Evidence",
    "EvidenceAuditLog",
    "EvidenceMediaType",
    "EvidenceStatus",
    "Expense",
    "ExpenseAuditLog",
    "ExpenseReviewQueue",
    "ExpenseType",
    "Job",
    "JobAlias",
    "JobAuditLog",
    "JobCategoryBudget",
    "JobStatus",
    "LabourEntry",
    "LanguageCode",
    "OrgSettings",
    "PayDayAuditAction",
    "PayDayAuditLog",
    "PayDaySettings",
    "PayDayWorker",
    "PayFrequency",
    "PayUpTo",
    "PaymentMethod",
    "PotentialVariation",
    "PotentialVariationAuditLog",
    "PvAuditAction",
    "PvEndReason",
    "PvOrigin",
    "PvReviewState",
    "ReceiptStatus",
    "ReviewQueueStatus",
    "ReviewReasonCode",
    "ReviewStatus",
    "SiteLogAuditAction",
    "SiteLogEvent",
    "SiteLogEventAttachment",
    "SiteLogEventAuditLog",
    "SiteLogEventRevision",
    "Supplier",
    "SupplierAlias",
    "Task",
    "TaskAuditAction",
    "TaskAuditLog",
    "TaskOrigin",
    "TaskStatus",
    "User",
    "UserRole",
    "Worker",
    "WorkerPayment",
    "WorkerPaymentDay",
]
