"""Is the AI trial on, here and today? One answer for everybody who asks
(DEC-AI-SUGGEST-001: test app only, and it ends by itself).

Three settings must all be right: the switch, a key, and an end date that has
not passed. Anything missing, wrong or unreadable means "not available"; no
value of them can stop the server.
"""

from __future__ import annotations

import logging
from datetime import date, datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.config import Settings, get_settings

logger = logging.getLogger("app.startup")

# Real Forey runs as "staging". It must never answer here, switch or not.
_ALLOWED_ENVIRONMENTS = frozenset({"test", "development"})
_ON = frozenset({"1", "true", "yes", "on"})
_OFF = frozenset({"", "0", "false", "no", "off"})


def in_sydney(moment: datetime) -> datetime:
    """The app's operating time zone, to the second."""
    return moment.astimezone(ZoneInfo("Australia/Sydney")).replace(microsecond=0)


def problem_with(settings: Settings, now: datetime) -> str | None:
    """Why the switched-on trial does not run, or None if it does."""
    if settings.app_env not in _ALLOWED_ENVIRONMENTS:
        return "never on this server"
    if not settings.anthropic_api_key.get_secret_value().strip():
        return "no key"
    try:
        last_day = date.fromisoformat(settings.ai_suggestions_end_date.strip())
    except ValueError:
        return "no readable end date"
    try:
        today = in_sydney(now).date()
    except ZoneInfoNotFoundError:
        return "no time zone database"
    return "over" if today > last_day else None


def _switch(settings: Settings) -> str:
    return settings.ai_suggestions_enabled.strip().lower()


def is_available() -> bool:
    settings = get_settings()
    return _switch(settings) in _ON and problem_with(settings, datetime.now().astimezone()) is None


def log_at_start(settings: Settings) -> None:
    """One line when the server starts: on, off, or on but unusable and why.
    Never anything about the key beyond whether there is one."""
    if _switch(settings) in _OFF:
        logger.info("ai_suggestions off")
        return
    if _switch(settings) not in _ON:
        logger.error("ai_suggestions off: AI_SUGGESTIONS_ENABLED says neither yes nor no")
        return
    problem = problem_with(settings, datetime.now().astimezone())
    if problem is None:
        logger.info(
            "ai_suggestions on last_day=%s", settings.ai_suggestions_end_date.strip()
        )
    else:
        logger.error("ai_suggestions switched on but not available: %s", problem)
