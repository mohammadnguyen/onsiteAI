"""The app asks the model exactly what the practice runs asked.

The backend image does not contain ``evals/``, so the app has its own copy of
the prompt (``backend/app/services/suggestions/prompt.py``). What is known
about its quality was measured with the practice tool, and holds only as long
as both ask the same question of the same model (DEC-AI-SUGGEST-001,
CLAUDE.md "Eval Rule").

If this fails: do not make the two agree by editing one of them. A new
wording is a new version, measured first.
"""

from __future__ import annotations

import importlib.util
import sys
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "evals" / "extraction" / "tools"))

import baseline_runner  # noqa: E402
import model_providers  # noqa: E402
import prompts  # noqa: E402


def _app_prompt():
    """The backend's file by itself: this test runs without the backend."""
    path = ROOT / "backend" / "app" / "services" / "suggestions" / "prompt.py"
    spec = importlib.util.spec_from_file_location("app_prompt", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


APP = _app_prompt()
MEASURED = prompts.GUIDED_V2


def _case(*, job: str | None, text: str) -> dict:
    """A practice case as it reaches the tool, with nothing but what the app
    also has: the time, the Job's name and the text."""
    return {
        "utterance": text,
        "context": {
            "reference_time": "2026-12-24T07:48:00+11:00",
            "job_state": "unassigned" if job is None else "confirmed",
            "job": None if job is None else {"name": job},
            "people": [],
            "suppliers": [],
            "locations": [],
            "notes": "",
        },
    }


def test_the_words_the_format_and_the_version_are_the_same():
    assert APP.VERSION == MEASURED.version == "guided-v2"
    assert APP.SYSTEM == MEASURED.system
    assert APP.ANSWER_SCHEMA == MEASURED.answer_schema


def test_the_message_is_the_same_to_the_letter():
    for job, text in (
        ("Smith St 12", "Slab poured. Owner wants a second power point."),
        (None, "石膏板送到了\n明天 Dave 来装 \"二楼\""),
    ):
        assert APP.user_message(
            reference_time="2026-12-24T07:48:00+11:00", job_name=job, text=text
        ) == baseline_runner.user_message(_case(job=job, text=text))


def test_the_request_is_the_same(monkeypatch):
    """What the practice tool sends, with a stand-in for the library. That
    the app sends exactly this is pinned by the backend's own test
    (``test_what_is_sent_and_what_comes_back``)."""
    sent = []

    def create(**kwargs):
        sent.append(kwargs)
        return types.SimpleNamespace(
            content=[],
            stop_reason="end_turn",
            model=APP.MODEL,
            usage=types.SimpleNamespace(input_tokens=1, output_tokens=1),
        )

    library = types.ModuleType("anthropic")
    library.Anthropic = lambda **_: types.SimpleNamespace(
        messages=types.SimpleNamespace(create=create)
    )
    monkeypatch.setitem(sys.modules, "anthropic", library)
    message = APP.user_message(reference_time="t", job_name=None, text="x")
    provider = model_providers.make_provider("anthropic", APP.MODEL)
    provider.call_model(MEASURED.system, message, MEASURED.answer_schema)
    assert sent == [{
        "model": APP.MODEL,
        "max_tokens": APP.MAX_TOKENS,
        "system": APP.SYSTEM,
        "messages": [{"role": "user", "content": message}],
        "output_config": {"format": {"type": "json_schema", "schema": APP.ANSWER_SCHEMA}},
    }]
