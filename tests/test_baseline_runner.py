"""Baseline runner: what it reads, what reaches a model, what it leaves behind.

This is the one calibration tool that sends case text off the machine, so most
of these tests are about what must NOT happen: a run on the wrong dataset,
anything sent without a person confirming, a label inside a prompt, files from
a run that stopped, case text on the console.

No test reaches a real model. The provider is a fake, and the Claude adapter
runs against a stand-in SDK, since CI does not install the real one.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
import types
from datetime import date
from pathlib import Path
from types import SimpleNamespace

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
EXTRACTION = REPO_ROOT / "evals" / "extraction"
sys.path.insert(0, str(EXTRACTION / "tools"))

import baseline_runner as runner  # noqa: E402
import model_providers  # noqa: E402
from model_providers import CallFailed, ProviderRejected, Reply  # noqa: E402

TODAY = date(2026, 12, 11)

FOUND_NOTHING = Reply('{"facts":[]}', "fake-1-snapshot", 100, 10)
FOUND_A_TASK = Reply(
    '{"facts":[{"type":"task","summary":"model filler task",'
    '"attrs":{"person":"model filler person"}}]}',
    "fake-1-snapshot",
    100,
    10,
)

GOLD = {
    "facts": [
        {
            "type": "task",
            "summary": "gold filler task",
            "attrs": {"person": {"v": "gold filler person", "support": "explicit"}},
        }
    ],
    "must_not_infer": ["gold filler trap"],
}

# file name and manifest of each run's dataset
DATASETS = {
    "baseline": ("dataset.heldout", "real", "heldout"),
    "development": ("dataset.v0", "real", "development"),
    "smoke": ("synthetic", "synthetic", "reference"),
}


def case(number: int, *, gold: dict | None = GOLD, unassigned: bool = False,
         multi_job: bool = False) -> dict:
    """A valid v0.2 line. Content is filler, never a real capture."""
    row = {
        "id": f"R-{number:04d}",
        "utterance": f"filler utterance {number}, 加长200\nsecond line",
        "lang": "mixed",
        "context": {
            "reference_time": "2026-12-11T09:00:00+11:00",
            "job_state": "confirmed",
            "job": {"name": "JOB-FILLER"},
            "people": [{"name": "Pat", "trade": "plumbing"}],
        },
        "gold": gold,
        "meta": {"modality": "text", "privacy": "scrubbed"},
    }
    if unassigned or multi_job:
        row["context"]["job_state"] = "unassigned"
        del row["context"]["job"]
    if multi_job:
        row["meta"]["routing_case"] = "multi_job"
    return row


def dataset(root: Path, run: str, rows: list[dict] | None = None, **manifest) -> Path:
    if rows is None:
        rows = [case(n) for n in range(1, 31 if run == "baseline" else 3)]
    name, origin, use = DATASETS[run]
    path = root / f"{name}.jsonl"
    path.write_text(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows),
        encoding="utf-8",
    )
    declared = {
        "schema_version": "0.2",
        "event_origin": origin,
        "creation_method": "contemporaneous_capture",
        "verbatim_capture": True,
        "ai_exposure": "none",
        "intended_use": use,
    }
    (root / f"{name}.manifest.json").write_text(
        json.dumps(declared | manifest), encoding="utf-8"
    )
    return path


class FakeProvider:
    temperature = 0.0
    settings = {"max_tokens": 1}
    price = (1.0, 10.0)
    price_basis = "made up"

    def __init__(self):
        self.calls: list[tuple[str, str]] = []
        self.answers: list[Reply | Exception] = [FOUND_NOTHING]  # the last repeats

    def call_model(self, system: str, user: str) -> Reply:
        self.calls.append((system, user))
        answer = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        if isinstance(answer, Exception):
            raise answer
        return answer


@pytest.fixture(autouse=True)
def fake(monkeypatch, tmp_path):
    """Every test runs on the fake, with nothing from the real machine."""
    for name in ("FOREY_PRIVATE_CALIBRATION", "EVAL_CALL_DELAY_MS"):
        monkeypatch.delenv(name, raising=False)
    # A synthetic.jsonl in the repository would win over the test's own.
    monkeypatch.setattr("validate_dataset.EXTRACTION_DIR", tmp_path / "no-fixtures")
    provider = FakeProvider()
    monkeypatch.setitem(model_providers.PROVIDERS, "fake", lambda model: provider)
    monkeypatch.setenv("EVAL_PROVIDER", "fake")
    monkeypatch.setenv("EVAL_MODEL", "fake-1")
    return provider


def start(root: Path | None, *args: str, ask=lambda _: "yes", interactive=True,
          sleep=lambda _: None) -> int:
    if root is not None:
        args = (*args, "--private-root", str(root))
    try:
        return runner.main(
            list(args), ask=ask, interactive=interactive, today=TODAY, sleep=sleep
        )
    except SystemExit as exc:  # argparse and the shared path guards
        return exc.code


def link_folder(link: Path, target: Path) -> None:
    if os.name == "nt":  # a symlink needs special rights there, a junction none
        import _winapi

        _winapi.CreateJunction(str(target), str(link))
    else:
        link.symlink_to(target, target_is_directory=True)


def results(root: Path, name: str) -> Path:
    return root / "results" / f"2026-12-11-{name}"


def outputs(folder: Path) -> list[dict]:
    text = (folder / "outputs.jsonl").read_text(encoding="utf-8")
    return [json.loads(line) for line in text.splitlines()]


def run_meta(folder: Path) -> dict:
    return json.loads((folder / "run-meta.json").read_text(encoding="utf-8"))


def assert_nothing_happened(root: Path, fake: FakeProvider) -> None:
    assert fake.calls == []
    assert not (root / "results").exists()


# ------------------------------------------------------------- where it works


def test_private_root_inside_a_worktree_is_refused(fake, capsys):
    assert start(EXTRACTION, "smoke") == 2
    assert "worktree" in capsys.readouterr().err
    assert_nothing_happened(EXTRACTION, fake)


def test_results_leading_into_a_worktree_are_refused(tmp_path, fake, monkeypatch):
    """The private root is fine, but its results folder points elsewhere."""
    private, worktree = tmp_path / "private", tmp_path / "worktree"
    private.mkdir()
    worktree.mkdir()
    dataset(private, "smoke")
    link_folder(private / "results", worktree)
    monkeypatch.setattr("path_policy.registered_worktrees", lambda: [worktree])

    assert start(private, "smoke") == 2
    assert fake.calls == []
    assert list(worktree.iterdir()) == []


def test_results_leading_outside_the_private_root_are_refused(tmp_path, fake):
    private, elsewhere = tmp_path / "private", tmp_path / "elsewhere"
    private.mkdir()
    elsewhere.mkdir()
    dataset(private, "smoke")
    link_folder(private / "results", elsewhere)

    assert start(private, "smoke") == 2
    assert fake.calls == []
    assert list(elsewhere.iterdir()) == []


def test_private_root_is_required(fake, capsys):
    assert start(None, "smoke") == 2
    assert "--private-root" in capsys.readouterr().err
    assert fake.calls == []


# -------------------------------------------------------- which data it takes


@pytest.mark.parametrize(
    ("rows", "manifest", "needle"),
    [
        (29, {}, "29 labelled cases"),
        (30, {"ai_exposure": "raw_seen"}, "ai_exposure"),
        (30, {"creation_method": "retrospective_reconstruction"}, "creation_method"),
        (30, {"verbatim_capture": False}, "verbatim_capture"),
        (30, {"event_origin": "unknown"}, "event_origin"),
        (30, {"intended_use": "development"}, "intended_use"),
    ],
)
def test_baseline_refuses_data_that_cannot_support_one(
    tmp_path, fake, capsys, rows, manifest, needle
):
    dataset(tmp_path, "baseline", [case(n) for n in range(1, rows + 1)], **manifest)
    assert start(tmp_path, "baseline") == 1
    assert needle in capsys.readouterr().err
    assert_nothing_happened(tmp_path, fake)


def test_multi_job_and_unlabelled_cases_do_not_count_towards_thirty(tmp_path, fake):
    rows = [case(n) for n in range(1, 30)]
    rows += [case(30, multi_job=True), case(31, gold=None)]
    dataset(tmp_path, "baseline", rows)
    assert start(tmp_path, "baseline") == 1
    assert_nothing_happened(tmp_path, fake)


def test_baseline_does_not_fall_back_to_development_data(tmp_path, fake, capsys):
    dataset(tmp_path, "development", [case(n) for n in range(1, 41)])
    assert start(tmp_path, "baseline") == 2
    assert "dataset.heldout.jsonl not found" in capsys.readouterr().err
    assert_nothing_happened(tmp_path, fake)


def test_dataset_without_a_manifest_is_refused(tmp_path, fake, capsys):
    path = dataset(tmp_path, "development")
    path.with_name("dataset.v0.manifest.json").unlink()
    assert start(tmp_path, "development") == 1
    # v0.1 rules apply without one, so either message is a refusal to run.
    assert "dataset.v0" in capsys.readouterr().err
    assert_nothing_happened(tmp_path, fake)


def test_smoke_takes_made_up_cases_only(tmp_path, fake, capsys):
    dataset(tmp_path, "smoke", event_origin="unknown")
    assert start(tmp_path, "smoke") == 1
    assert "made-up" in capsys.readouterr().err
    assert_nothing_happened(tmp_path, fake)


def test_context_outside_the_schema_never_reaches_a_model(tmp_path, fake, capsys):
    """A suggested Job is not extractor input (annotation-schema-v0.2 §3.1)."""
    row = case(1, unassigned=True)
    row["context"]["suggested_job"] = "JOB-FILLER"
    dataset(tmp_path, "smoke", [row])
    assert start(tmp_path, "smoke") == 1
    assert "suggested_job" in capsys.readouterr().err
    assert_nothing_happened(tmp_path, fake)


@pytest.mark.parametrize(
    "broken", [b'{"id": "R-0001", ', b'["not an object"]', b"\xff\xfe\x00", b"\n"]
)
def test_broken_dataset_is_a_message_not_a_traceback(tmp_path, fake, capsys, broken):
    dataset(tmp_path, "smoke").write_bytes(broken)
    assert start(tmp_path, "smoke") == 1
    assert capsys.readouterr().err.strip()
    assert_nothing_happened(tmp_path, fake)


def test_baseline_cannot_be_cut_below_thirty(tmp_path, fake, capsys):
    dataset(tmp_path, "baseline", [case(n) for n in range(1, 41)])
    assert start(tmp_path, "baseline", "--limit", "10") == 2
    assert "--limit" in capsys.readouterr().err
    assert_nothing_happened(tmp_path, fake)


# ---------------------------------------------------- a person has to confirm


@pytest.mark.parametrize("refused", range(5))
def test_baseline_needs_a_yes_to_every_question(tmp_path, fake, refused):
    dataset(tmp_path, "baseline")
    answers = ["yes"] * 5
    answers[refused] = "no"
    assert start(tmp_path, "baseline", ask=lambda _: answers.pop(0)) == 2
    assert_nothing_happened(tmp_path, fake)


@pytest.mark.parametrize("run", ["baseline", "development"])
def test_real_notes_are_not_sent_without_a_person(tmp_path, fake, capsys, run):
    dataset(tmp_path, run)
    assert start(tmp_path, run, interactive=False) == 2
    assert "Nothing was sent" in capsys.readouterr().err
    assert_nothing_happened(tmp_path, fake)


@pytest.mark.parametrize("run", ["baseline", "development"])
def test_no_keyboard_input_counts_as_no(tmp_path, fake, run):
    """Windows calls the null device a terminal, so end-of-file must refuse."""

    def end_of_file(_):
        raise EOFError

    dataset(tmp_path, run)
    assert start(tmp_path, run, ask=end_of_file) == 2
    assert_nothing_happened(tmp_path, fake)


@pytest.mark.parametrize(("run", "questions"), [("development", 1), ("smoke", 0)])
def test_other_runs_ask_only_what_they_need(tmp_path, run, questions):
    asked = []

    def yes(question):
        asked.append(question)
        return "yes"

    dataset(tmp_path, run)
    assert start(tmp_path, run, ask=yes) == 0
    assert len(asked) == questions


@pytest.mark.parametrize("run", ["baseline", "development"])
def test_offline_stand_in_cannot_fill_a_real_results_folder(
    tmp_path, fake, monkeypatch, run
):
    monkeypatch.setenv("EVAL_PROVIDER", "offline")
    dataset(tmp_path, run)
    assert start(tmp_path, run) == 2
    assert_nothing_happened(tmp_path, fake)


# --------------------------------------------------------- what the model sees


def test_prompt_is_word_for_word_the_spec():
    spec = (EXTRACTION / "runner-spec.md").read_text(encoding="utf-8")
    line = spec.split("- System: ", 1)[1].splitlines()[0]
    assert runner.SYSTEM_PROMPT == line.replace("`", "")


def test_model_sees_the_context_and_the_words_but_never_the_labels(tmp_path, fake):
    dataset(tmp_path, "smoke", [case(7)])
    assert start(tmp_path, "smoke") == 0

    [(system, user)] = fake.calls
    assert system == runner.SYSTEM_PROMPT
    assert user.endswith("Utterance:\nfiller utterance 7, 加长200\nsecond line")
    for shown in ("JOB-FILLER", "Pat", "plumbing", "2026-12-11T09:00:00+11:00"):
        assert shown in user
    for hidden in ("gold", "R-0007", "must_not_infer", "modality", "scrubbed"):
        assert hidden not in user


def test_unassigned_job_is_said_to_be_unknown(tmp_path, fake):
    dataset(tmp_path, "smoke", [case(1, unassigned=True)])
    assert start(tmp_path, "smoke") == 0
    [(_, user)] = fake.calls
    assert '"job_state": "unassigned"' in user
    assert '"job": null' in user


# ------------------------------------------------------------------ the calls


def test_each_labelled_case_is_asked_once_in_order(tmp_path, fake):
    rows = [case(1), case(2, gold=None), case(3, multi_job=True), case(4)]
    dataset(tmp_path, "development", rows)
    assert start(tmp_path, "development") == 0

    assert [u.split("filler utterance ")[1][0] for _, u in fake.calls] == ["1", "4"]
    folder = results(tmp_path, "development")
    assert [row["id"] for row in outputs(folder)] == ["R-0001", "R-0004"]
    meta = run_meta(folder)
    assert (meta["sample_count"], meta["cases_unlabelled"], meta["cases_multi_job"]) == (
        2, 1, 1,
    )


def test_limit_and_delay(tmp_path, fake, monkeypatch):
    monkeypatch.setenv("EVAL_CALL_DELAY_MS", "250")
    dataset(tmp_path, "smoke", [case(n) for n in range(1, 6)])
    waits = []
    assert start(tmp_path, "smoke", "--limit", "3", sleep=waits.append) == 0
    assert len(fake.calls) == 3
    assert waits == [0.25, 0.25]  # between calls, not before the first


def test_failed_call_is_tried_twice_more(tmp_path, fake):
    fake.answers = [CallFailed("HTTP 529"), CallFailed("HTTP 529"), FOUND_NOTHING]
    dataset(tmp_path, "smoke", [case(1)])
    waits = []
    assert start(tmp_path, "smoke", sleep=waits.append) == 0
    assert len(fake.calls) == 3
    assert waits == list(runner.RETRY_WAITS)

    folder = results(tmp_path, "smoke")
    assert run_meta(folder)["retries_used"] == 2
    assert "error" not in outputs(folder)[0]


def test_case_without_an_answer_is_recorded_and_the_run_goes_on(tmp_path, fake):
    fake.answers = [CallFailed("HTTP 529")] * 3 + [FOUND_NOTHING]
    dataset(tmp_path, "smoke", [case(1), case(2)])
    assert start(tmp_path, "smoke") == 0

    first, second = outputs(results(tmp_path, "smoke"))
    assert first["error"] == "no answer: HTTP 529"
    assert first["model_output"] is None
    assert "error" not in second
    assert run_meta(results(tmp_path, "smoke"))["cases_with_error"] == 1


def test_run_stops_when_nothing_gets_through(tmp_path, fake, capsys):
    fake.answers = [CallFailed("HTTP 429")]
    dataset(tmp_path, "smoke", [case(n) for n in range(1, 11)])
    assert start(tmp_path, "smoke") == 1
    assert "nothing was written" in capsys.readouterr().err
    assert len(fake.calls) == 9  # three cases, three tries each
    assert list((tmp_path / "results").iterdir()) == []


@pytest.mark.parametrize("stop", [ProviderRejected("HTTP 401"), KeyboardInterrupt()])
def test_stopped_run_leaves_no_files(tmp_path, fake, stop):
    class Stopping(FakeProvider):
        def call_model(self, system, user):
            self.calls.append((system, user))
            if len(self.calls) == 2:
                raise stop
            return FOUND_NOTHING

    stopping = Stopping()
    model_providers.PROVIDERS["fake"] = lambda model: stopping
    dataset(tmp_path, "smoke", [case(n) for n in range(1, 6)])
    assert start(tmp_path, "smoke") in (1, 2)
    assert len(stopping.calls) == 2
    assert list((tmp_path / "results").iterdir()) == []


@pytest.mark.parametrize(
    "text",
    [
        "Here you go: nothing.",
        '```json\n{"facts":[]}\n```',
        "[]",
        '{"facts":{}}',
        '{"facts":[NaN]}',
        "[" * 100_000,
        "",
    ],
    ids=["prose", "fenced", "list", "facts-not-a-list", "nan", "too-deep", "empty"],
)
def test_unusable_answer_is_kept_as_it_came_and_not_asked_again(tmp_path, fake, text):
    fake.answers = [Reply(text)]
    dataset(tmp_path, "smoke", [case(1)])
    assert start(tmp_path, "smoke") == 0
    assert len(fake.calls) == 1
    [row] = outputs(results(tmp_path, "smoke"))
    assert row["error"]
    assert row["model_output"] == text


def test_refusal_is_an_error_even_if_the_text_parses(tmp_path, fake):
    fake.answers = [Reply('{"facts":[]}', problem="stopped early: refusal")]
    dataset(tmp_path, "smoke", [case(1)])
    assert start(tmp_path, "smoke") == 0
    [row] = outputs(results(tmp_path, "smoke"))
    assert row["error"] == "stopped early: refusal"


# ------------------------------------------------------------ what it writes


def test_baseline_writes_outputs_and_the_full_run_record(tmp_path, fake):
    fake.answers = [FOUND_A_TASK]
    path = dataset(tmp_path, "baseline")
    assert start(tmp_path, "baseline") == 0

    folder = results(tmp_path, "baseline")
    assert sorted(p.name for p in folder.iterdir()) == [
        "outputs.jsonl", "run-meta.json", "scoring_sheets.md",
    ]
    rows = outputs(folder)
    assert len(rows) == 30
    assert rows[0] == {
        "id": "R-0001",
        "gold": GOLD,
        "model_output": json.loads(FOUND_A_TASK.text),
    }

    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    assert run_meta(folder) == {
        "run": "baseline",
        "provider": "fake",
        "model": "fake-1",
        "model_version_or_snapshot": "fake-1-snapshot",
        "prompt_version": "naive-v0",
        "dataset_version": f"dataset.heldout.jsonl sha256:{digest}",
        "sample_count": 30,
        "temperature": 0.0,
        "request_settings": {"max_tokens": 1},
        "retries_used": 0,
        "token_usage": {"input": 3000, "output": 300, "calls_without_usage": 0},
        "api_cost": {"usd": 0.006, "basis": "made up"},
        "run_date": "2026-12-11",
        "cases_with_error": 0,
        "cases_unlabelled": 0,
        "cases_multi_job": 0,
        "limit": None,
        "founder_confirmed": [english for english, _ in runner.BASELINE_FACTS],
    }


def test_run_record_covers_every_field_the_spec_lists():
    spec = (EXTRACTION / "runner-spec.md").read_text(encoding="utf-8")
    listed = spec.split("`{provider, model,", 1)[1].split("}`", 1)[0]
    source = (EXTRACTION / "tools" / "baseline_runner.py").read_text(encoding="utf-8")
    for item in listed.split(","):
        field = item.split("(")[0].strip()
        if field.isidentifier():
            assert f'"{field}"' in source, field


def test_unknown_usage_and_price_are_not_made_up(tmp_path, fake, monkeypatch):
    monkeypatch.setattr(fake, "price", None, raising=False)
    fake.answers = [Reply('{"facts":[]}')]
    dataset(tmp_path, "smoke", [case(1)])
    assert start(tmp_path, "smoke") == 0
    meta = run_meta(results(tmp_path, "smoke"))
    assert meta["api_cost"] is None
    assert meta["token_usage"]["calls_without_usage"] == 1
    assert meta["model_version_or_snapshot"] is None


def test_scoring_sheet_shows_both_sides_and_leaves_the_counts_blank(tmp_path, fake):
    fake.answers = [FOUND_A_TASK, Reply("no JSON here"), CallFailed("HTTP 529")]
    dataset(tmp_path, "smoke", [case(1), case(2, unassigned=True), case(3)])
    assert start(tmp_path, "smoke") == 0
    sheet = (results(tmp_path, "smoke") / "scoring_sheets.md").read_text(
        encoding="utf-8"
    )
    first, second, third = sheet.split("\n## ")[1:]

    assert "> filler utterance 1, 加长200\n> second line" in first
    assert "job: JOB-FILLER" in first
    assert "- [ ] **task**: gold filler task" in first
    assert "person: gold filler person (explicit)" in first
    assert "gold filler trap" in first
    assert "- [ ] **task**: model filler task" in first
    assert "person: model filler person" in first
    for count in ("captured", "missed", "hallucinated"):
        assert f"- {count}: ___" in first
    assert "attr-wrong: person ___ | trade ___ | time ___ | location ___" in first

    assert "job: unassigned" in second
    assert "no usable answer** (malformed JSON)" in second
    assert "    no JSON here" in second
    assert "no usable answer** (no answer: HTTP 529)" in third


def test_scoring_sheet_survives_whatever_a_model_puts_in_a_fact(tmp_path, fake):
    odd = [
        "just text",
        {"summary": None, "attrs": ["a"], "confidence": 0.9},
        {"type": ["task"], "attrs": {"x": {"v": None, "support": "unknown"}}},
        {"attrs": None},
        7,
    ]
    fake.answers = [Reply(json.dumps({"facts": odd}))]
    dataset(tmp_path, "smoke", [case(1)])
    assert start(tmp_path, "smoke") == 0
    sheet = (results(tmp_path, "smoke") / "scoring_sheets.md").read_text(
        encoding="utf-8"
    )
    for shown in ("just text", "confidence: 0.9", "x: (not known) (unknown)", "Model: 5"):
        assert shown in sheet


def test_text_that_is_not_valid_unicode_does_not_lose_the_run(tmp_path, fake):
    fake.answers = [Reply('{"facts":[{"type":"task","summary":"\\ud83d"}]}')]
    dataset(tmp_path, "smoke", [case(1)])
    assert start(tmp_path, "smoke") == 0
    [row] = outputs(results(tmp_path, "smoke"))
    assert row["model_output"]["facts"][0]["summary"] == "\ud83d"


def test_earlier_results_are_never_overwritten(tmp_path, fake, capsys):
    dataset(tmp_path, "smoke")
    assert start(tmp_path, "smoke") == 0
    before = (results(tmp_path, "smoke") / "outputs.jsonl").read_bytes()
    fake.answers = [FOUND_A_TASK]

    assert start(tmp_path, "smoke") == 2
    assert "already exists" in capsys.readouterr().err
    assert (results(tmp_path, "smoke") / "outputs.jsonl").read_bytes() == before

    assert start(tmp_path, "smoke", "--label", "second-model") == 0
    assert results(tmp_path, "smoke-second-model").is_dir()


@pytest.mark.parametrize("label", ["../up", "a/b", "a\\b", "C:", ""])
def test_label_cannot_move_the_results(tmp_path, fake, label):
    dataset(tmp_path, "smoke")
    assert start(tmp_path, "smoke", "--label", label) == 2
    assert_nothing_happened(tmp_path, fake)


def test_console_shows_ids_and_never_the_text(tmp_path, fake, capsys):
    fake.answers = [FOUND_A_TASK, Reply("model filler prose"), FOUND_A_TASK]
    dataset(tmp_path, "development", [case(n) for n in range(1, 5)])
    assert start(tmp_path, "development") == 0
    shown = "".join(capsys.readouterr())
    assert "1/4 R-0001: ok" in shown
    assert "2/4 R-0002: malformed JSON" in shown
    assert "filler" not in shown.lower()


# --------------------------------------------------------------- the settings


@pytest.mark.parametrize("missing", ["EVAL_PROVIDER", "EVAL_MODEL"])
def test_provider_and_model_are_never_assumed(
    tmp_path, fake, monkeypatch, capsys, missing
):
    monkeypatch.delenv(missing)
    dataset(tmp_path, "smoke")
    assert start(tmp_path, "smoke") == 2
    assert "EVAL_PROVIDER and EVAL_MODEL" in capsys.readouterr().err
    assert_nothing_happened(tmp_path, fake)


def test_unknown_provider_and_bad_delay_are_refused(tmp_path, fake, monkeypatch):
    dataset(tmp_path, "smoke")
    monkeypatch.setenv("EVAL_PROVIDER", "nobody")
    assert start(tmp_path, "smoke") == 2
    monkeypatch.setenv("EVAL_PROVIDER", "fake")
    monkeypatch.setenv("EVAL_CALL_DELAY_MS", "-1")
    assert start(tmp_path, "smoke") == 2
    assert_nothing_happened(tmp_path, fake)


def test_offline_smoke_run_needs_no_model_at_all(tmp_path, monkeypatch):
    monkeypatch.setenv("EVAL_PROVIDER", "offline")
    monkeypatch.delenv("EVAL_MODEL")
    dataset(tmp_path, "smoke")
    assert start(tmp_path, "smoke") == 0
    assert run_meta(results(tmp_path, "smoke"))["model"] == "offline"


# --------------------------------------------------------- the Claude adapter


@pytest.fixture
def sdk(monkeypatch):
    """Stands in for the anthropic package; records requests, sends none."""
    module = types.ModuleType("anthropic")

    class APIConnectionError(Exception):
        pass

    class APIStatusError(Exception):
        def __init__(self, status_code):
            super().__init__("secret-looking detail")
            self.status_code = status_code

    class Anthropic:
        def __init__(self, **options):
            module.options = options
            self.messages = SimpleNamespace(create=self.create)

        def create(self, **request):
            module.requests.append(request)
            if isinstance(module.answer, Exception):
                raise module.answer
            return module.answer

    module.APIConnectionError = APIConnectionError
    module.APIStatusError = APIStatusError
    module.Anthropic = Anthropic
    module.requests = []
    module.answer = SimpleNamespace(
        model="claude-answered",
        stop_reason="end_turn",
        content=[
            SimpleNamespace(type="thinking", thinking="not the answer"),
            SimpleNamespace(type="text", text='{"facts":'),
            SimpleNamespace(type="text", text="[]}"),
        ],
        usage=SimpleNamespace(input_tokens=12, output_tokens=34),
    )
    monkeypatch.setitem(sys.modules, "anthropic", module)
    return module


def claude(model="claude-opus-5-5"):
    return model_providers.make_provider("anthropic", model)


def test_claude_request_is_the_bare_prompt(sdk):
    reply = claude().call_model("the system", "the user")
    assert sdk.requests == [
        {
            "model": "claude-opus-5-5",
            "max_tokens": 16_000,
            "system": "the system",
            "messages": [{"role": "user", "content": "the user"}],
        }
    ]
    assert reply == Reply('{"facts":[]}', "claude-answered", 12, 34)
    # The runner counts retries, so the SDK must not add its own.
    assert sdk.options["max_retries"] == 0


def test_claude_records_that_no_temperature_was_sent(sdk):
    provider = claude()
    provider.call_model("s", "u")
    assert provider.temperature is None
    assert "temperature" not in sdk.requests[0]


@pytest.mark.parametrize("reason", ["refusal", "max_tokens"])
def test_claude_answer_that_is_not_whole_is_marked(sdk, reason):
    sdk.answer.stop_reason = reason
    assert claude().call_model("s", "u").problem == f"stopped early: {reason}"


@pytest.mark.parametrize("status", [408, 409, 429, 500, 503, 529])
def test_claude_errors_worth_another_try(sdk, status):
    sdk.answer = sdk.APIStatusError(status)
    with pytest.raises(CallFailed, match=f"^HTTP {status}$"):
        claude().call_model("s", "u")


def test_claude_connection_failure_is_worth_another_try(sdk):
    sdk.answer = sdk.APIConnectionError("secret-looking detail")
    with pytest.raises(CallFailed, match="^APIConnectionError$"):
        claude().call_model("s", "u")


@pytest.mark.parametrize("status", [400, 401, 402, 403, 404, 413])
def test_claude_errors_that_need_fixing_first(sdk, status):
    sdk.answer = sdk.APIStatusError(status)
    with pytest.raises(ProviderRejected, match=f"^HTTP {status}") as caught:
        claude().call_model("s", "u")
    assert "secret" not in str(caught.value)


def test_claude_surprises_do_not_print_their_text(sdk):
    """The real SDK raises TypeError when nobody is signed in."""
    sdk.answer = TypeError("secret-looking detail")
    with pytest.raises(ProviderRejected, match="^TypeError .*sign-in") as caught:
        claude().call_model("s", "u")
    assert "secret" not in str(caught.value)


def test_claude_without_the_package_says_how_to_get_it(monkeypatch):
    monkeypatch.setitem(sys.modules, "anthropic", None)
    with pytest.raises(ProviderRejected, match="pip install anthropic"):
        claude()


def test_claude_price_is_only_given_for_models_on_the_list(sdk):
    assert claude().price == (4.0, 20.0)
    assert claude("claude-from-the-future").price is None
    assert claude("claude-from-the-future").price_basis is None
