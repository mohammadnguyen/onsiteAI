"""One call to the model: a string goes in, plain data comes back.

This module is the only one that talks to a model, and it cannot do anything
with the answer (DEC-AI-BOUNDARY-001): it must not import the database, a
model class or any service. ``tests/test_suggestions_boundary.py`` reads its
imports. The model is given no tools, so text is all it can return.

One call is one attempt: nothing here retries, so one stored reading is at
most one paid call. No second model steps in either; what was measured was
this one.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from . import prompt

# For the whole call. The library's own limit counts each step by itself.
TIME_LIMIT_SECONDS = 45


@dataclass(frozen=True)
class Reply:
    """What came back. ``failure`` is a short code when there is no whole
    answer: ``timeout``, ``http_529``, ``stopped_refusal``, or the name of an
    error type. Never the provider's own words: they can repeat the note."""

    text: str = ""
    failure: str | None = None
    # What the provider says answered, and what it counted.
    model: str | None = None
    input_tokens: int | None = None
    output_tokens: int | None = None


Reader = Callable[[str], Awaitable[Reply]]


def _client(api_key: str):
    # Imported here, in a thread, at the first reading: the package takes a
    # moment to load, and this one process also answers the health check.
    import anthropic

    return anthropic.AsyncAnthropic(api_key=api_key, max_retries=0)


async def read_note(message: str, *, api_key: str) -> Reply:
    """Ask the model once. Always returns: every failure becomes a code."""
    try:
        async with (
            asyncio.timeout(TIME_LIMIT_SECONDS),
            await asyncio.to_thread(_client, api_key) as client,
        ):
            answer = await client.messages.create(
                model=prompt.MODEL,
                max_tokens=prompt.MAX_TOKENS,
                system=prompt.SYSTEM,
                messages=[{"role": "user", "content": message}],
                output_config={
                    "format": {"type": "json_schema", "schema": prompt.ANSWER_SCHEMA}
                },
            )
        # Anything but end_turn is not a whole answer: refused, cut off, ...
        stop = answer.stop_reason
        return Reply(
            text="".join(b.text for b in answer.content if b.type == "text"),
            failure=None if stop == "end_turn" else f"stopped_{stop}",
            model=answer.model,
            input_tokens=answer.usage.input_tokens,
            output_tokens=answer.usage.output_tokens,
        )
    except TimeoutError:
        return Reply(failure="timeout")
    except Exception as exc:
        status = getattr(exc, "status_code", None)
        return Reply(failure=f"http_{status}" if status else type(exc).__name__)
