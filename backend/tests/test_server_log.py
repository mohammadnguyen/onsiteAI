"""What the server writes to its log: its own INFO lines, and no contents."""

import os
import subprocess
import sys
from pathlib import Path

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.database import get_engine

BACKEND = Path(__file__).resolve().parent.parent
START = """
import logging.config
from uvicorn.config import LOGGING_CONFIG
logging.config.dictConfig(LOGGING_CONFIG)
from app.main import create_app
create_app()
"""


def test_start_up_lines_reach_the_output_once_per_start():
    """In a process of its own, with uvicorn's logging set-up: ``caplog`` finds
    a line even when a running server drops it, which is how nobody noticed
    that every INFO line was lost."""
    run = subprocess.run(
        [sys.executable, "-c", START],
        cwd=BACKEND,
        env={**os.environ, "AI_SUGGESTIONS_ENABLED": "", "PYTHONUTF8": "1"},
        capture_output=True,
        text=True,
        timeout=120,
        check=True,
    )
    lines = run.stderr.splitlines()
    # Importing the module builds the server once; START builds it again.
    assert lines.count("INFO:     app.startup ai_suggestions off") == 2
    assert sum(x.startswith("INFO:     app.startup settings_loaded app_env=") for x in lines) == 2


@pytest.mark.asyncio
async def test_a_database_error_does_not_repeat_what_was_being_saved():
    """Its text ends up in the log with the traceback (app.main)."""
    engine = get_engine()
    try:
        async with engine.connect() as conn:
            with pytest.raises(DBAPIError) as caught:
                await conn.execute(text("SELECT :note FROM no_such_table"), {"note": "SECRET NOTE"})
    finally:
        await engine.dispose()
    assert "no_such_table" in str(caught.value)
    assert "SECRET NOTE" not in str(caught.value)
