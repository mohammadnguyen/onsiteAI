"""What the model is asked, word for word from the practice tool.

A copy, because the backend image does not contain ``evals/``: the prompt and
answer format ``guided-v2`` of ``evals/extraction/tools/prompts.py`` and the
message of ``baseline_runner.user_message``. The root test
``tests/test_app_prompt_is_the_measured_one.py`` fails if any of it differs.
What was measured says nothing about another wording, so a change here is a
new version that is measured first (CLAUDE.md, Eval Rule).

Standard library only: that test loads this file without the backend.
"""

from __future__ import annotations

import hashlib
import json

VERSION = "guided-v2"
MODEL = "claude-opus-5-5"
MAX_TOKENS = 16_000

# Nowhere to put an amount or an approval (DEC-PV-001).
ANSWER_SCHEMA = {
    "type": "object",
    "properties": {
        "facts": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "type": {
                        "type": "string",
                        "enum": ["site_log_fact", "task", "potential_variation"],
                    },
                    "summary": {"type": "string"},
                    "attrs": {
                        "type": "object",
                        "properties": {
                            "person": {"type": "string"},
                            "trade": {"type": "string"},
                            "location": {"type": "string"},
                            "when": {"type": "string"},
                            "due": {"type": "string"},
                            "requester": {"type": "string"},
                            "change": {"type": "string"},
                            "dependency": {"type": "string"},
                            "status": {"type": "string"},
                        },
                        "additionalProperties": False,
                    },
                },
                "required": ["type", "summary", "attrs"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["facts"],
    "additionalProperties": False,
}

SYSTEM = """\
You turn one site note from an Australian residential builder into structured
facts. The note may be in English, Chinese or both. The builder checks every
fact before it counts, so record what the note says, not what you would advise.
Write in the language the note is mainly in, and keep its own trade words.

Use only what the note and the context given with it support. Do not record
the same thing twice. If nothing in the note is worth recording, return an
empty facts list.

Types:
- site_log_fact: what happened, or what is the case. Plans, bookings, expected
  dates, things still being waited for, blockers and open questions belong here,
  and so does what has already been done.
- task: someone needs to do something, because the note tells them to, they have
  taken it on, or the note says it has to be done, checked or fixed without
  naming anyone. A follow-up that the note does not ask for is not a task,
  however sensible it is.
- potential_variation: a possible scope or commercial change, for the builder to
  check. A client's request or question about changing the scope is enough, and
  so is a trade asking for more than was allowed for. A problem found on site
  that may change the work counts too, such as a hidden condition or something
  that does not match the drawings, even if the note mentions neither money nor
  a change; what was found is still a site_log_fact of its own. Nothing has to
  be agreed yet. A trade's or a supplier's own mistake that they only have to
  put right does not count, and neither does an error in their bill. Missing one
  is worse than flagging one too many. Say what the change is and, where the
  note says so, who raised it. Leave amounts out, even when the note gives one,
  and never treat it as approved or decide who pays.

Attributes: fill in only those the note or the context gives, and leave the
others out. Each is one short phrase, with no comments of your own.
- person: who did it, said it or has to do it
- trade: the trade involved
- location: where on the site
- when: when it happened or is expected
- due: when a task has to be done
- requester: who asked for the change
- change: what would change
- dependency: what it is waiting for
- status: where it stands
Write a date as YYYY-MM-DD if the note and the reference time settle it,
otherwise in the note's own words.

Keep the note's doubts, such as "maybe", "probably" or "not sure whose fault",
in what you write. In the other two types, give an amount of money only as the
note states it. Never work one out: no totals, no GST, no rates."""

# Stored with every reading: the words and the answer format it used.
SHA256 = hashlib.sha256(
    json.dumps([SYSTEM, ANSWER_SCHEMA], ensure_ascii=False, sort_keys=True).encode()
).hexdigest()


def user_message(*, reference_time: str, job_name: str | None, text: str) -> str:
    """Everything that leaves the app about one entry: its time, its Job's
    name (or that it has none) and its text. The empty lists stay, because
    they were there when the prompt was measured."""
    context = {
        "reference_time": reference_time,
        "job_state": "unassigned" if job_name is None else "confirmed",
        "job": None if job_name is None else {"name": job_name},
        "people": [],
        "suppliers": [],
        "locations": [],
        "notes": "",
    }
    return (
        f"Context:\n{json.dumps(context, ensure_ascii=False, indent=2)}\n\n"
        f"Utterance:\n{text}"
    )
