"""AI suggestions without a database: the answer's checks, the cut of amounts,
the settings, and the one call to the model with a stand-in for the library.

Synthetic text only. No test here or anywhere reaches a real model.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from datetime import UTC, date, datetime
from types import SimpleNamespace

import pytest

from app.config import Settings
from app.models.ai_suggestion import WORDING_MAX_CHARS, AiCandidateKind
from app.services.potential_variations.rules import create_fingerprint as pv_fingerprint
from app.services.suggestions import availability, checks, prompt, reader
from app.services.suggestions.amounts import without_amounts
from app.services.tasks.rules import create_fingerprint as task_fingerprint

FACT, TASK, FLAG = (
    AiCandidateKind.site_log_fact,
    AiCandidateKind.task,
    AiCandidateKind.potential_variation,
)


def fact(kind="task", summary="Order the bracing", **attrs) -> dict:
    return {"type": kind, "summary": summary, "attrs": attrs}


def answer(*facts) -> str:
    return json.dumps({"facts": list(facts)}, ensure_ascii=False)


# ------------------------------------------------------------- the answer


def test_items_keep_their_place_their_wording_and_what_came_back():
    first = fact("site_log_fact", "Slab  poured\nthis morning", location="garage")
    second = fact("Potential_Variation", "Owner wants a second power point", change="+1")
    items = checks.read_answer(answer(first, second))
    assert [(i.position, i.kind, i.wording) for i in items] == [
        (1, FACT, "Slab poured this morning"),
        (2, FLAG, "Owner wants a second power point"),
    ]
    # Stored as returned, capitals and all.
    assert [i.as_returned for i in items] == [first, second]


def test_no_facts_is_an_answer():
    assert checks.read_answer(answer()) == []


@pytest.mark.parametrize(
    "text",
    [
        "",
        "Here is the JSON:",
        "```json\n" + answer(fact()) + "\n```",
        answer(fact())[:-3],
        answer(fact()) + " Hope this helps!",
        '{"facts": [], "n": NaN}',
        pytest.param("[" * 100_000, id="nested-without-end"),
    ],
)
def test_an_answer_that_is_not_plain_json_is_not_repaired(text):
    with pytest.raises(checks.NotUsable) as caught:
        checks.read_answer(text)
    assert caught.value.reason == "not_json"


@pytest.mark.parametrize(
    "text",
    [
        "[]",
        "null",
        '"facts"',
        "{}",
        '{"facts": null}',
        '{"facts": {"type": "task"}}',
        '{"facts": ["Order the bracing"]}',
        answer(fact("decision")),
        answer({"summary": "x", "attrs": {}}),
        answer({"type": "task", "attrs": {}}),
        answer({"type": "task", "summary": 5, "attrs": {}}),
        answer({"type": "task", "summary": "x"}),
        answer({"type": "task", "summary": "x", "attrs": []}),
        answer(fact(due=20261224)),
        answer(fact(person=None)),
        # Valid JSON that the database cannot keep.
        '{"facts": [{"type": "task", "summary": "a\\u0000b", "attrs": {}}]}',
        '{"facts": [{"type": "task", "summary": "\\ud800", "attrs": {}}]}',
        '{"facts": [{"type": "task", "summary": "x", "attrs": {}, "n": 1e999}]}',
        # One bad item: the whole answer is no use.
        answer(fact(), fact("decision")),
    ],
)
def test_an_answer_of_another_shape_is_refused_whole(text):
    with pytest.raises(checks.NotUsable) as caught:
        checks.read_answer(text)
    assert caught.value.reason == "wrong_shape"


def test_empty_items_and_exact_repeats_are_left_out():
    items = checks.read_answer(
        answer(
            fact(summary="  \n "),
            fact(summary="Call Dave"),
            fact(summary="Call  Dave ", location=" "),
            fact("site_log_fact", "Call Dave"),
            fact("potential_variation", "$1,200"),
        )
    )
    assert [(i.position, i.kind, i.wording) for i in items] == [
        (2, TASK, "Call Dave"),
        (4, FACT, "Call Dave"),
    ]


def test_two_that_only_look_alike_are_two():
    """Leaving one out would lose it without a trace. What tells them apart
    may even be something the card does not show: an amount, the change."""
    alike = [
        fact(summary="Order tiles", location="ensuite"),
        fact(summary="Order tiles", location="laundry"),
        fact("potential_variation", "Extra door, $900"),
        fact("potential_variation", "Extra door, $1,200"),
        fact("potential_variation", "Move the door", change="400 mm to the left"),
        fact("potential_variation", "Move the door", change="into the hall"),
    ]
    assert [i.as_returned for i in checks.read_answer(answer(*alike))] == alike


def test_a_long_wording_is_cut_to_a_title():
    [item] = checks.read_answer(answer(fact(summary="ab " * 100)))
    assert len(item.wording) <= WORDING_MAX_CHARS
    assert item.wording == ("ab " * 100)[:WORDING_MAX_CHARS].rstrip()
    assert item.as_returned["summary"] == "ab " * 100


def test_details_leave_out_what_reads_like_a_price_or_an_approval():
    item = fact(
        "potential_variation",
        "Move the door",
        requester="Client, for $300",
        location="  kitchen ",
        when="",
        change="Door moves 400 mm",
        status="approved by the client",
    )
    assert checks.details_of(FLAG, item) == {
        "requester": "Client, for …",
        "location": "kitchen",
    }
    # A task may name an amount: "pay the $300 deposit" is what to do.
    assert checks.details_of(TASK, fact(requester="Dave, $300")) == {"requester": "Dave, $300"}


def test_a_date_the_note_does_not_hold_was_worked_out():
    assert checks.has_worked_out_date("Plumber tomorrow", "2026-12-25")
    assert checks.has_worked_out_date("Plumber tomorrow", "Plumber", "by 2026-12-25")
    assert not checks.has_worked_out_date("Plumber on 2026-12-25", "2026-12-25")
    assert not checks.has_worked_out_date("Plumber tomorrow", "tomorrow", "25/12")


# ------------------------------------------------------- amounts on a flag


@pytest.mark.parametrize(
    ("text", "left"),
    [
        ("Second power point for $1,200 + GST", "Second power point for …"),
        ("Extra bracing, $450.50 plus GST", "Extra bracing, …"),
        ("Extra bracing A$2k", "Extra bracing …"),
        ("Extra bracing AUD 1,800", "Extra bracing …"),
        ("Extra bracing, about 1800 dollars", "Extra bracing, about …"),
        ("New door for two grand or $1.5k-2k", "New door for … or …"),
        ("New door 3 grand", "New door …"),
        ("Extra 5 grand all up", "Extra … all up"),
        ("New doors, 3 grand per door", "New doors, … per door"),
        ("New door, 2 grand if approved", "New door, … if approved"),
        ("A grand extra for the pergola", "… extra for the pergola"),
        ("Extra bracing for three hundred dollars", "Extra bracing for …"),
        ("Extra bracing, a couple of hundred bucks", "Extra bracing, …"),
        ("Extra bracing, sixteen hundred and forty-five dollars", "Extra bracing, …"),
        ("Extra bracing, 300$", "Extra bracing, …"),
        ("Extra bracing, ＄1500", "Extra bracing, …"),
        ("Extra bracing, 300 US dollars", "Extra bracing, …"),
        ("Between $1,000 and $1,500", "Between … and …"),
        ("$1000-1500 for the door", "… for the door"),
        ("New door 1200 ex GST", "New door …"),
        ("New door, 1200+gst", "New door, …"),
        ("改窗加 1200 块", "改窗加 …"),
        ("改窗要 1200 块钱", "改窗要 …"),
        ("改窗要三百块", "改窗要…"),
        ("改窗要一千五百块", "改窗要…"),
        ("加一个插座 350 元", "加一个插座 …"),
        ("加一个插座，澳币 350", "加一个插座，…"),
        ("加一个插座 350 刀", "加一个插座 …"),
        ("加一个插座 ¥2000 不含 GST", "加一个插座 …"),
        ("换门 2 万澳元", "换门 …"),
        ("加一个插座 300 美元", "加一个插座 …"),
        ("瓷砖贵了 500 块", "瓷砖贵了 …"),
        ("瓷砖贵了 50 块", "瓷砖贵了 …"),
        ("每个插座多收 80 块", "每个插座多收 …"),
        # About a thing made of what is counted in 块, not about pieces of it.
        ("换木门加 1200 块", "换木门加 …"),
        ("换玻璃门加 800 块", "换玻璃门加 …"),
        ("加 800 块玻璃门", "加 …玻璃门"),
        ("加 800 块换玻璃", "加 …换玻璃"),
        ("加 1200 块把石材换掉", "加 …把石材换掉"),
        ("天花板降低加 500 块", "天花板降低加 …"),
        ("加 500 块石膏板钱", "加 …石膏板钱"),
        ("付 500 块木工费", "付 …木工费"),
        ("加 500 块 for the tiles", "加 … for the tiles"),
        ("加 800 块 replace tiles", "加 … replace tiles"),
        ("加 500 块贴瓷砖", "加 …贴瓷砖"),
        ("加 800 块玻璃推拉门", "加 …玻璃推拉门"),
        ("多收 300 块玻璃安装费", "多收 …玻璃安装费"),
        ("加五百刀", "加…"),
    ],
)
def test_amounts_go(text, left):
    assert without_amounts(text) == left


@pytest.mark.parametrize(
    "text",
    [
        "Two extra power points in the kitchen",
        "Move the door 300 mm to the left",
        "90x45 studs instead of 70x35",
        "4K cameras at the gate",
        "Use 32 MPa instead of 25 MPa",
        "GST number missing on the invoice",
        "Level 2, unit 14",
        "2026-12-24",
        "Grand entrance gets a new door",
        "12 Grand Ave: owner wants a taller fence",
        "A grand stair instead of the plain one",
        "3 grand columns at the porch",
        "Two extra doors, one hundred mm wider",
        "加 25 块瓷砖",
        "瓷砖多加 25 块",
        "地板砖再要 120 块",
        "加 120 块地砖",
        "两块玻璃换成双层",
        "把这一块改大",
        "多加一百块红砖",
        "赔 3 块玻璃",
        "保温棉再要 200 块",
        "砌块再加 300 块",
        "玻璃还差 200 块",
        "加 150 块石膏板",
        "加 120 块 tiles",
        "加 120 块 grey plasterboard",
        "加 120 块 light grey tiles",
        "加 150 块 10mm 石膏板",
        "加 120 块 600x600 地砖",
        "再加 200 块浅灰色地砖",
        "瓷砖不够，还差 120 块",
        "石膏板多用了 120 块",
        "地砖要再订 150 块",
        "天花多 3 块",
        "腻子再批两刀",
        "4K 摄像头",
        "一刀切",
        "两刀具柜",
        "三元素淋浴柱",
        "二楼加 3 个插座",
    ],
)
def test_counts_and_sizes_stay(text):
    assert without_amounts(text) == text


@pytest.mark.parametrize(
    "piece",
    [
        "1", ",000", "一", "$", "1-", "1,000 ", "百万 块 ", "$1 ", "a ", "two hundred ",
        "1 grand ", "砖再", "100 块a", "100 块 10",
    ],
)
def test_a_text_of_absurd_length_is_handled_like_any_other(piece):
    """And as fast: the whole server waits while this runs. A search that slows
    down with the square of the length would take most of a minute."""
    long = "Move the door " + piece * (50_000 // len(piece)) + " 块"
    started = time.perf_counter()
    assert checks.shown_text(FLAG, long).startswith("Move the door")
    assert time.perf_counter() - started < 5


def test_a_number_longer_than_python_reads_is_still_money():
    assert without_amounts("1" * 5000 + " 块") == "…"


# ------------------------------------------------------------ the settings


NOON_IN_SYDNEY = datetime(2026, 12, 24, 1, 0, tzinfo=UTC)


def settings(*, app_env="test", **changes) -> Settings:
    valid = Settings(
        **{
            "app_env": "test",
            "database_url": "postgresql+asyncpg://x:x@localhost:1/x",
            "jwt_secret": "x" * 40,
            "cors_allowed_origins": ["https://localhost.test"],
            "ai_suggestions_enabled": "true",
            "ai_suggestions_end_date": "2026-12-24",
            "anthropic_api_key": "k",
            **changes,
        }
    )
    # Not checked again: what else a real server needs does not matter here.
    return valid.model_copy(update={"app_env": app_env})


@pytest.mark.parametrize(
    ("changes", "problem"),
    [
        ({}, None),
        ({"app_env": "development"}, None),
        ({"app_env": "staging"}, "never on this server"),
        ({"app_env": "production"}, "never on this server"),
        ({"anthropic_api_key": "  "}, "no key"),
        ({"ai_suggestions_end_date": ""}, "no readable end date"),
        ({"ai_suggestions_end_date": "24/12/2026"}, "no readable end date"),
        ({"ai_suggestions_end_date": "2026-12-23"}, "over"),
    ],
)
def test_every_setting_must_be_right(changes, problem):
    assert availability.problem_with(settings(**changes), NOON_IN_SYDNEY) == problem


def test_the_last_day_is_a_sydney_day():
    last_minute = datetime(2026, 12, 24, 12, 59, tzinfo=UTC)
    midnight = datetime(2026, 12, 24, 13, 0, tzinfo=UTC)
    assert availability.problem_with(settings(), last_minute) is None
    assert availability.problem_with(settings(), midnight) == "over"


@pytest.mark.parametrize("value", ["", "0", "false", " No ", "off"])
def test_off(value, monkeypatch, caplog):
    off = settings(ai_suggestions_enabled=value, ai_suggestions_end_date="2999-01-01")
    monkeypatch.setattr(availability, "get_settings", lambda: off)
    assert availability.is_available() is False
    with caplog.at_level(logging.INFO, logger="app.startup"):
        availability.log_at_start(off)
    [line] = caplog.records
    assert (line.levelno, line.getMessage()) == (logging.INFO, "ai_suggestions off")


@pytest.mark.parametrize("value", ["ture", "maybe", "sk-ant-in-the-wrong-place"])
def test_a_mistyped_switch_is_off_and_said_to_be_wrong(value, monkeypatch, caplog):
    mistyped = settings(ai_suggestions_enabled=value, ai_suggestions_end_date="2999-01-01")
    monkeypatch.setattr(availability, "get_settings", lambda: mistyped)
    assert availability.is_available() is False
    with caplog.at_level(logging.INFO, logger="app.startup"):
        availability.log_at_start(mistyped)
    [line] = caplog.records
    assert line.levelno == logging.ERROR
    assert "AI_SUGGESTIONS_ENABLED says neither yes nor no" in line.getMessage()
    assert value not in caplog.text


@pytest.mark.parametrize("value", ["1", "true", " TRUE ", "yes", "on"])
def test_on(value, monkeypatch, caplog):
    on = settings(
        ai_suggestions_enabled=value,
        ai_suggestions_end_date=" 2999-01-01 ",
        anthropic_api_key="a-secret-value",
    )
    monkeypatch.setattr(availability, "get_settings", lambda: on)
    assert availability.is_available() is True
    with caplog.at_level(logging.INFO, logger="app.startup"):
        availability.log_at_start(on)
    [line] = caplog.records
    assert line.levelno == logging.INFO
    assert line.getMessage() == "ai_suggestions on last_day=2999-01-01"
    assert "a-secret-value" not in caplog.text and "a-secret-value" not in repr(on)


def test_switched_on_where_it_must_not_run_says_so_at_start(caplog):
    with caplog.at_level(logging.INFO, logger="app.startup"):
        availability.log_at_start(settings(app_env="staging", anthropic_api_key="a-secret-value"))
    [line] = caplog.records
    assert line.levelno == logging.ERROR
    assert "never on this server" in line.getMessage()
    assert "a-secret-value" not in caplog.text


# ---------------------------------------------------- one call to the model


class FakeClient:
    """In place of ``anthropic.AsyncAnthropic``."""

    def __init__(self, create):
        self.calls: list[dict] = []
        self.closed = False

        async def record(**kwargs):
            self.calls.append(kwargs)
            return await create()

        self.messages = SimpleNamespace(create=record)

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        self.closed = True


def message(*texts, stop="end_turn"):
    blocks = [SimpleNamespace(type="thinking", thinking="", signature="s")]
    blocks += [SimpleNamespace(type="text", text=t) for t in texts]
    return SimpleNamespace(
        content=blocks,
        stop_reason=stop,
        model="claude-opus-5-5",
        usage=SimpleNamespace(input_tokens=11, output_tokens=7),
    )


async def ask(monkeypatch, create):
    client = FakeClient(create)
    monkeypatch.setattr(reader, "_client", lambda api_key: client)
    return client, await reader.read_note("the message", api_key="k")


@pytest.mark.asyncio
async def test_what_is_sent_and_what_comes_back(monkeypatch):
    async def create():
        return message('{"facts"', ": []}")

    client, reply = await ask(monkeypatch, create)
    assert reply == reader.Reply(
        text='{"facts": []}', model="claude-opus-5-5", input_tokens=11, output_tokens=7
    )
    assert client.closed
    assert client.calls == [
        {
            "model": "claude-opus-5-5",
            "max_tokens": 16_000,
            "system": prompt.SYSTEM,
            "messages": [{"role": "user", "content": "the message"}],
            "output_config": {
                "format": {"type": "json_schema", "schema": prompt.ANSWER_SCHEMA}
            },
        }
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize("stop", ["max_tokens", "refusal", "schema_enforcement_failed"])
async def test_an_unfinished_answer_is_a_failure_that_still_counts_its_tokens(monkeypatch, stop):
    async def create():
        return message('{"facts": []}', stop=stop)

    _, reply = await ask(monkeypatch, create)
    assert reply.failure == f"stopped_{stop}"
    assert (reply.model, reply.input_tokens, reply.output_tokens) == ("claude-opus-5-5", 11, 7)


@pytest.mark.asyncio
async def test_a_failure_is_a_code_never_the_providers_words(monkeypatch, caplog):
    class Overloaded(Exception):
        status_code = 529

    async def overloaded():
        raise Overloaded("the note said: SECRET NOTE")

    async def broken():
        raise RuntimeError("the note said: SECRET NOTE")

    with caplog.at_level(logging.DEBUG):
        client, reply = await ask(monkeypatch, overloaded)
        assert reply == reader.Reply(failure="http_529")
        assert client.closed and len(client.calls) == 1  # no second try
        _, reply = await ask(monkeypatch, broken)
        assert reply == reader.Reply(failure="RuntimeError")
    assert "SECRET NOTE" not in caplog.text


@pytest.mark.asyncio
async def test_a_slow_model_is_given_up(monkeypatch):
    async def never():
        await asyncio.sleep(60)

    monkeypatch.setattr(reader, "TIME_LIMIT_SECONDS", 0.05)
    client, reply = await ask(monkeypatch, never)
    assert reply == reader.Reply(failure="timeout")
    assert client.closed


@pytest.mark.asyncio
async def test_the_real_library_is_built_with_this_key_and_no_retries(monkeypatch):
    # Another credential in the environment must not be picked up instead.
    monkeypatch.setenv("ANTHROPIC_AUTH_TOKEN", "someone-elses")
    client = reader._client("the-key")
    try:
        assert client.api_key == "the-key"
        assert client.max_retries == 0
        # The API version the practice runs were measured with.
        assert client.default_headers["anthropic-version"] == "2023-06-01"
    finally:
        await client.close()


# ----------------------------------------------------- what else must hold


def test_a_create_without_a_suggestion_hashes_as_it_always_did():
    """A phone that resends a create from before the update must be answered
    with the record it made, so these two hashes are fixed for good."""
    entry = uuid.UUID(int=1)
    task = dict(
        source_site_log_event_id=entry,
        title="Add roof bracing",
        assignee_user_id=None,
        due_date=date(2026, 10, 17),
    )
    flag = dict(
        source_site_log_event_id=entry,
        source_revision_no=1,
        job_id=None,
        title="Two extra power points",
    )
    assert task_fingerprint(**task) == TASK_HASH_BEFORE
    assert pv_fingerprint(**flag) == FLAG_HASH_BEFORE
    named = uuid.UUID(int=2)
    assert task_fingerprint(**task, ai_candidate_id=named) != TASK_HASH_BEFORE
    assert pv_fingerprint(**flag, ai_candidate_id=named) != FLAG_HASH_BEFORE


# Computed with the two functions as they were on main (0f6e968).
TASK_HASH_BEFORE = "54c1cb54bcd9331de422e6145d953e3d16e01eb151f0f1f820e38b34558d4753"
FLAG_HASH_BEFORE = "7334a64ccb01e9b05d07f29b44f30797eea68ce3a7cc146241b3791f7de51aa3"
