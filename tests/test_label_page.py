"""Labelling page: what it writes, what it refuses, what reaches the console.

On the page the founder answers two questions about each real note, and the
answers become its label. These tests are
about keeping that data where it belongs: only in the held-out file, only
in a shape the validator and the baseline runner accept, never on the
console, never written over a change made elsewhere, and never reachable
from another web page.

Everything here is filler; nothing comes from a real note.
"""

from __future__ import annotations

import http.client
import json
import os
import socket
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
EXTRACTION = REPO_ROOT / "evals" / "extraction"
sys.path.insert(0, str(EXTRACTION / "tools"))

import baseline_runner  # noqa: E402
import label_page  # noqa: E402
from validate_dataset import known_files, validate_file  # noqa: E402

TODAY = date(2026, 12, 13)
YES = {"real": True, "at_the_time": True, "word_for_word": True, "no_ai": True}

# Stand-ins for what a real note holds. None of them may reach the console.
NOTE_TEXT = "filler-note-text-qz"
JOB = "JOB-FILLER-QZ"
PERSON = "Person-Filler-QZ"
SUMMARY = "filler-summary-qz"
TRAP = "filler-trap-qz"

# What the page sends for the two questions, and the label it becomes.
ANSWERS = {"potential_variation": [], "task": [SUMMARY]}
LABEL = {
    "scope": "tasks_and_variations",
    "facts": [{"type": "task", "summary": SUMMARY, "attrs": {}}],
    "must_not_infer": [],
}

# A label from before the two questions: it covers everything.
GOLD = {
    "facts": [
        {
            "type": "task",
            "summary": SUMMARY,
            "attrs": {
                "person": {"v": PERSON, "support": "explicit"},
                "due": {"v": None, "support": "unknown"},
            },
        },
        {
            "type": "site_log_fact",
            "fact_category": "delivery",
            "summary": "filler delivery",
            "attrs": {},
        },
    ],
    "must_not_infer": [TRAP],
}


def context(**changes) -> dict:
    ctx = {
        "reference_time": "2026-12-12T08:30:00+11:00",
        "job_state": "confirmed",
        "job": {"name": JOB},
        "people": [{"name": PERSON, "trade": "plumbing"}],
        "suppliers": [],
        "locations": [],
        "notes": "",
    }
    ctx.update(changes)
    return ctx


def note(**changes) -> dict:
    """What the page sends for one note."""
    payload = {
        "utterance": f"{NOTE_TEXT} 加长200",
        "lang": "mixed",
        "context": context(),
        "answers": None,
        "meta": {"modality": "text", "privacy": "scrubbed", "routing_case": None},
    }
    payload.update(changes)
    return payload


def record(number: int, *, gold: dict | None = GOLD, lang: str = "mixed",
           multi_job: bool = False, privacy: str | None = "scrubbed") -> dict:
    """A line as it sits in the file."""
    row = {
        "id": f"R-{number:04d}",
        "utterance": f"{NOTE_TEXT} {number}",
        "lang": lang,
        "context": context(),
        "gold": gold,
        "meta": {"modality": "text", "collected_at": "2026-11-30"},
    }
    if privacy:
        row["meta"]["privacy"] = privacy
    if multi_job:
        row["context"] = context(job_state="unassigned")
        del row["context"]["job"]
        row["meta"]["routing_case"] = "multi_job"
    return row


def write_set(root: Path, rows: list[dict], **manifest) -> Path:
    path = root / "dataset.heldout.jsonl"
    path.write_text(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows),
        encoding="utf-8",
    )
    declared = {
        "schema_version": "0.2",
        "event_origin": "real",
        "creation_method": "contemporaneous_capture",
        "verbatim_capture": True,
        "ai_exposure": "none",
        "intended_use": "heldout",
    }
    (root / "dataset.heldout.manifest.json").write_text(
        json.dumps(declared | manifest), encoding="utf-8"
    )
    return path


def lines(root: Path) -> list[dict]:
    text = (root / "dataset.heldout.jsonl").read_text(encoding="utf-8")
    return [json.loads(line) for line in text.splitlines() if line.strip()]


def link_folder(link: Path, target: Path) -> None:
    if os.name == "nt":  # a symlink needs special rights there, a junction none
        import _winapi

        _winapi.CreateJunction(str(target), str(link))
    else:
        link.symlink_to(target, target_is_directory=True)


class Page:
    """A running page, and a client that talks to it the way the browser does."""

    def __init__(self, root: Path):
        self.root = root
        self.corpus = label_page.Corpus(root, today=lambda: TODAY)
        self.server = label_page.LabelServer(self.corpus, 0)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(
            target=self.server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True
        )
        self.thread.start()

    def call(self, method, path, body=None, *, token=True, headers=None, raw=None):
        sent = {"Host": f"127.0.0.1:{self.port}"}
        if token:
            sent["X-Label-Token"] = self.server.token
        data = raw
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            sent["Content-Type"] = "application/json"
        sent.update(headers or {})
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            conn.request(method, path, body=data, headers=sent)
            response = conn.getresponse()
            payload = response.read()
        finally:
            conn.close()
        kind = response.getheader("Content-Type") or ""
        if kind.startswith("application/json"):
            return response.status, json.loads(payload), response
        return response.status, payload.decode("utf-8"), response

    def stop(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)


@pytest.fixture(autouse=True)
def clean(monkeypatch, tmp_path):
    monkeypatch.delenv("FOREY_PRIVATE_CALIBRATION", raising=False)
    monkeypatch.setattr("validate_dataset.EXTRACTION_DIR", tmp_path / "no-fixtures")


@pytest.fixture
def root(tmp_path) -> Path:
    folder = tmp_path / "private"
    folder.mkdir()
    return folder


@pytest.fixture
def page(root):
    running = Page(root)
    yield running
    running.stop()


@pytest.fixture
def started(page):
    assert page.call("POST", "/api/start", YES)[0] == 200
    return page


def console_with(capsys, *wanted: str) -> str:
    """What the console shows once these are there. A line is printed after the
    page has its answer, so the last ones may take a moment."""
    console = ""
    until = time.monotonic() + 5
    while True:
        seen = capsys.readouterr()
        console += seen.out + seen.err
        missing = [words for words in wanted if words not in console]
        if not missing:
            return console
        assert time.monotonic() < until, (missing, console)
        time.sleep(0.01)


def main(root: Path, *extra: str) -> int:
    return label_page.main(
        ["--private-root", str(root), "--no-browser", *extra], today=lambda: TODAY
    )


# ---- the page itself ----------------------------------------------------------


def test_the_page_carries_its_token_and_loads_nothing_from_elsewhere(page):
    status, html, response = page.call("GET", "/", token=False)
    assert status == 200
    assert page.server.token in html
    assert "__LABEL_TOKEN__" not in html
    policy = response.getheader("Content-Security-Policy")
    assert "default-src 'none'" in policy
    assert "connect-src 'self'" in policy
    assert response.getheader("X-Content-Type-Options") == "nosniff"
    assert response.getheader("Referrer-Policy") == "no-referrer"
    for path in ("/page.js", "/sheet.js", "/page.css"):
        assert page.call("GET", path, token=False)[0] == 200
    for name in ("index.html", "page.js", "sheet.js", "page.css"):
        assert "://" not in (label_page.STATIC / name).read_text(encoding="utf-8")


@pytest.mark.parametrize(
    "path", ["/label_page.py", "/../label_page.py", "/page.js/", "/api", "/api/nothing"]
)
def test_only_the_page_files_and_its_data_are_served(page, path):
    assert page.call("GET", path)[0] == 404


def test_data_needs_the_token(page):
    assert page.call("GET", "/api/state", token=False)[0] == 403
    assert page.call("GET", "/api/state", headers={"X-Label-Token": "wrong"})[0] == 403
    assert page.call("POST", "/api/start", YES, token=False)[0] == 403
    assert not any(page.root.iterdir())


def test_another_host_name_is_refused(page):
    # A site that points its own name at 127.0.0.1 still sends that name.
    assert page.call("GET", "/api/state", headers={"Host": "attacker.example"})[0] == 403
    assert page.call("GET", "/", token=False, headers={"Host": "attacker.example"})[0] == 403


def test_a_request_from_another_site_is_refused(page):
    refused = page.call("POST", "/api/start", YES, headers={"Origin": "http://attacker.example"})
    assert refused[0] == 403
    assert not any(page.root.iterdir())


def test_localhost_is_the_same_page(page):
    same = {"Host": f"localhost:{page.port}", "Origin": f"http://localhost:{page.port}"}
    assert page.call("GET", "/api/state", headers=same)[0] == 200


def test_writes_must_be_json(page):
    status, _, _ = page.call(
        "POST", "/api/start", raw=b"real=1",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    assert status == 415
    assert page.call("POST", "/api/start", raw=b"{not json", headers={"Content-Type": "application/json"})[0] == 400
    assert not any(page.root.iterdir())


def test_too_much_at_once_is_refused(started, monkeypatch):
    monkeypatch.setattr(label_page, "MAX_BODY", 10)
    status, _, _ = started.call("POST", "/api/cases", note())
    assert status == 413
    assert lines(started.root) == []


def test_a_connection_that_says_nothing_does_not_hold_up_the_page(page):
    # Browsers open connections ahead of using them.
    with socket.create_connection(("127.0.0.1", page.port), timeout=5):
        assert page.call("GET", "/api/state")[0] == 200


def test_a_console_that_is_held_up_does_not_hold_up_the_page(started, monkeypatch):
    # As an old Windows console is while text in it is marked.
    printed: list[str] = []
    go_on = threading.Event()

    def held_up(line: str) -> None:
        go_on.wait(20)
        printed.append(line)

    monkeypatch.setattr(label_page, "say", held_up)
    try:
        assert started.call("POST", "/api/cases", note())[0] == 200
        assert started.call("PUT", "/api/cases/R-0001", note(answers=ANSWERS))[0] == 200
        assert printed == []
    finally:
        go_on.set()
    assert lines(started.root)[0]["gold"] == LABEL


# ---- starting a held-out set ---------------------------------------------------------


@pytest.mark.parametrize("missing", sorted(YES))
def test_nothing_is_written_until_all_four_statements_are_true(page, missing):
    assert page.call("POST", "/api/start", {**YES, missing: False})[0] == 400
    assert page.call("POST", "/api/start", {**YES, missing: "yes"})[0] == 400
    assert not any(page.root.iterdir())


def test_notes_wait_for_the_set_to_start(page):
    assert page.call("POST", "/api/cases", note())[0] == 409
    assert not any(page.root.iterdir())


def test_starting_declares_a_baseline_eligible_held_out_set(started):
    manifest = json.loads(
        (started.root / "dataset.heldout.manifest.json").read_text(encoding="utf-8")
    )
    assert manifest == {
        "schema_version": "0.2",
        "event_origin": "real",
        "creation_method": "contemporaneous_capture",
        "verbatim_capture": True,
        "ai_exposure": "none",
        "intended_use": "heldout",
    }
    assert (started.root / "dataset.heldout.jsonl").read_text(encoding="utf-8") == ""
    state = started.call("GET", "/api/state")[1]
    assert state["started"] and state["eligible"]
    assert started.call("POST", "/api/start", YES)[0] == 409


# ---- saving notes ---------------------------------------------------------------------


def test_a_note_and_its_label_pass_the_validator_and_suit_the_runner(started):
    status, body, _ = started.call("POST", "/api/cases", note())
    assert (status, body["saved"]) == (200, "R-0001")
    status, body, _ = started.call("PUT", "/api/cases/R-0001", note(answers=ANSWERS))
    assert status == 200

    [saved] = lines(started.root)
    assert saved["id"] == "R-0001"
    assert saved["utterance"] == f"{NOTE_TEXT} 加长200"
    assert saved["gold"] == LABEL
    assert saved["meta"] == {"modality": "text", "privacy": "scrubbed", "collected_at": "2026-12-13"}
    assert set(saved["context"]) <= baseline_runner.CONTEXT_FIELDS

    path = started.root / "dataset.heldout.jsonl"
    cls, infos, errors, warnings, _ = validate_file(path, known_files(started.root))
    assert (cls, errors, warnings) == ("heldout", [], [])
    assert infos[0]["labelled"]
    assert body["summary"]["labelled"] == 1
    assert body["summary"]["needed"] == 29


def test_an_unassigned_note_is_saved_without_a_job(started):
    payload = note(context=context(job_state="unassigned", job=None))
    assert started.call("POST", "/api/cases", payload)[0] == 200
    assert "job" not in lines(started.root)[0]["context"]


def test_ids_count_up_from_the_highest(started):
    for _ in range(3):
        started.call("POST", "/api/cases", note())
    assert started.call("DELETE", "/api/cases/R-0002")[0] == 200
    assert started.call("POST", "/api/cases", note())[1]["saved"] == "R-0004"
    assert [r["id"] for r in lines(started.root)] == ["R-0001", "R-0003", "R-0004"]


BAD_NOTES = {
    "not scrubbed": note(meta={"modality": "text", "privacy": None}),
    "time without an offset": note(context=context(reference_time="2026-12-12T08:30")),
    "a yes without a word": note(answers={"potential_variation": [" "], "task": []}),
    "two lines label_diff cannot tell apart": note(
        answers={"potential_variation": [], "task": ["same", "SAME "]}),
    "one question left out": note(answers={"task": [SUMMARY]}),
    "a third question": note(answers={**ANSWERS, "site_log_fact": []}),
    "an answer that is not a list": note(answers={**ANSWERS, "potential_variation": "yes"}),
    "a line that is not text": note(answers={**ANSWERS, "potential_variation": [7]}),
    "answers that are a list": note(answers=[]),
    "answers that are only no": note(answers=False),
    "context the runner never sends": note(context=context(extra_field="x")),
    "job on an unassigned note": note(context=context(job_state="unassigned")),
    "multi-job with a job": note(meta={"modality": "text", "privacy": "scrubbed", "routing_case": "multi_job"}),
    "empty note": note(utterance="   "),
    "no language": note(lang=None),
    "not a note": [1, 2, 3],
    "context not an object": note(context="x"),
}


@pytest.mark.parametrize("name", sorted(BAD_NOTES))
def test_a_note_that_breaks_a_rule_is_not_saved(started, name):
    started.call("POST", "/api/cases", note())
    path = started.root / "dataset.heldout.jsonl"
    before = path.read_bytes()
    status, body, _ = started.call("PUT", "/api/cases/R-0001", BAD_NOTES[name])
    assert status == 400
    assert body["errors"]
    assert path.read_bytes() == before


BAD_LABELS = {
    "unknown with a value": {"facts": [{"type": "task", "summary": "s", "attrs": {
        "due": {"v": "Monday", "support": "unknown"}}}]},
    "category on a task": {"facts": [{"type": "task", "fact_category": "delivery",
                                      "summary": "s", "attrs": {}}]},
    "attribute without a value": {"facts": [{"type": "task", "summary": "s", "attrs": {
        "person": {"v": " ", "support": "explicit"}}}]},
    "attribute name out of shape": {"facts": [{"type": "task", "summary": "s", "attrs": {
        "Who": {"v": "P", "support": "explicit"}}}]},
    "two facts label_diff cannot tell apart": {"facts": [
        {"type": "task", "summary": "same", "attrs": {}},
        {"type": "task", "summary": "SAME ", "attrs": {}},
    ]},
    "a plain fact in a two-question label": {**LABEL, "facts": [
        {"type": "site_log_fact", "summary": "s", "attrs": {}}]},
}


@pytest.mark.parametrize("name", sorted(BAD_LABELS))
def test_a_label_in_the_file_that_breaks_a_rule_is_flagged(name):
    assert label_page.problems(record(1, gold=GOLD)) == []
    assert label_page.problems(record(1, gold=LABEL)) == []
    assert label_page.problems(record(1, gold=BAD_LABELS[name]))


def test_unknown_notes_are_not_found(started):
    assert started.call("PUT", "/api/cases/R-0404", note())[0] == 404
    assert started.call("DELETE", "/api/cases/R-0404")[0] == 404
    assert started.call("PUT", "/api/cases/bad%20id", note())[0] == 404


def test_what_the_page_does_not_edit_is_kept(root):
    row = record(1, gold=None)
    row["meta"]["source"] = "founder_voice"
    row["kept_note"] = "kept"
    write_set(root, [row])
    page = Page(root)
    try:
        assert page.call("PUT", "/api/cases/R-0001", note(answers=ANSWERS))[0] == 200
    finally:
        page.stop()
    [saved] = lines(root)
    assert saved["meta"]["source"] == "founder_voice"
    assert saved["meta"]["collected_at"] == "2026-11-30"
    assert saved["kept_note"] == "kept"
    assert list(saved)[:6] == ["id", "utterance", "lang", "context", "gold", "meta"]


# ---- the two questions ----------------------------------------------------------------


@pytest.mark.parametrize(
    ("answers", "facts"),
    [
        ({"potential_variation": [], "task": []}, []),
        ({"potential_variation": ["filler change"], "task": []},
         [("potential_variation", "filler change")]),
        ({"potential_variation": ["filler  change ", "another"], "task": [SUMMARY]},
         [("potential_variation", "filler change"), ("potential_variation", "another"),
          ("task", SUMMARY)]),
    ],
    ids=["neither", "one", "both"],
)
def test_the_two_answers_become_the_label(started, answers, facts):
    status, body, _ = started.call("POST", "/api/cases", note(answers=answers))
    assert status == 200
    [saved] = lines(started.root)
    assert saved["gold"] == {
        "scope": "tasks_and_variations",
        "facts": [{"type": kind, "summary": text, "attrs": {}} for kind, text in facts],
        "must_not_infer": [],
    }
    path = started.root / "dataset.heldout.jsonl"
    assert validate_file(path, known_files(started.root))[2:4] == ([], [])
    assert body["summary"]["counting"] == 1
    assert body["summary"]["neither"] == int(not facts)
    # The page shows them again as they were saved.
    [shown] = body["cases"]
    assert shown["answers"] == {
        kind: [text for k, text in facts if k == kind]
        for kind in ("potential_variation", "task")
    }


def test_a_note_saved_without_answers_waits_for_them(started):
    body = started.call("POST", "/api/cases", note())[1]
    assert lines(started.root)[0]["gold"] is None
    assert body["cases"][0]["answers"] is None
    assert body["summary"]["counting"] == 0


def test_answers_can_change(started):
    started.call("POST", "/api/cases", note(answers=ANSWERS))
    changed = {"potential_variation": ["filler change"], "task": []}
    assert started.call("PUT", "/api/cases/R-0001", note(answers=changed))[0] == 200
    [saved] = lines(started.root)
    assert saved["gold"] == {**LABEL, "facts": [
        {"type": "potential_variation", "summary": "filler change", "attrs": {}}]}


@pytest.mark.parametrize("gold", [None, LABEL, GOLD], ids=["none", "two-questions", "full"])
def test_a_save_without_answers_leaves_the_label_alone(root, gold):
    write_set(root, [record(1, gold=gold), record(2)])
    page = Page(root)
    try:
        changed = note(utterance="other filler")
        assert page.call("PUT", "/api/cases/R-0001", changed)[0] == 200
    finally:
        page.stop()
    first, second = lines(root)
    assert (first["utterance"], first["gold"]) == ("other filler", gold)
    assert second == record(2)


def test_an_older_label_keeps_what_the_questions_do_not_ask(root):
    write_set(root, [record(1, gold=GOLD)])
    page = Page(root)
    try:
        [shown] = page.call("GET", "/api/state")[1]["cases"]
        assert shown["answers"] == {"potential_variation": [], "task": [SUMMARY]}
        answers = {**shown["answers"], "potential_variation": ["filler change"]}
        assert page.call("PUT", "/api/cases/R-0001", note(answers=answers))[0] == 200
        kept = lines(root)[0]
        no = {"potential_variation": [], "task": []}
        assert page.call("PUT", "/api/cases/R-0001", note(answers=no))[0] == 200
    finally:
        page.stop()
    # Still a label that covers everything: the task with its details, the
    # delivery, what must not be inferred, and now the change.
    task, delivery = GOLD["facts"]
    change = {"type": "potential_variation", "summary": "filler change", "attrs": {}}
    assert kept["gold"] == {"facts": [delivery, change, task], "must_not_infer": [TRAP]}
    assert lines(root)[0]["gold"] == {"facts": [delivery], "must_not_infer": [TRAP]}


@pytest.mark.parametrize(
    ("gold", "trap"),
    [("text", []), ([], []), ({}, []), ({"facts": "text"}, []), ({"must_not_infer": [TRAP]}, [TRAP])],
)
def test_a_label_that_cannot_be_read_is_not_two_noes(root, gold, trap):
    write_set(root, [record(1, gold=gold)])
    page = Page(root)
    try:
        state = page.call("GET", "/api/state")[1]
        assert state["cases"][0]["answers"] is None
        assert state["cases"][0]["errors"]
        assert state["summary"]["counting"] == 0
        # Saving it as it is stays impossible; answering puts it right.
        assert page.call("PUT", "/api/cases/R-0001", note())[0] == 400
        assert page.call("PUT", "/api/cases/R-0001", note(answers=ANSWERS))[0] == 200
    finally:
        page.stop()
    # Only the two questions were answered, and the label says so.
    assert lines(root)[0]["gold"] == {**LABEL, "must_not_infer": trap}


# ---- the file on disk -----------------------------------------------------------------


def test_a_change_made_elsewhere_is_not_overwritten(started):
    started.call("POST", "/api/cases", note())
    path = started.root / "dataset.heldout.jsonl"
    elsewhere = path.read_text(encoding="utf-8") + json.dumps(record(9)) + "\n"
    path.write_text(elsewhere, encoding="utf-8")
    assert started.call("PUT", "/api/cases/R-0001", note(answers=ANSWERS))[0] == 409
    assert path.read_text(encoding="utf-8") == elsewhere


def test_a_note_stays_one_line_whatever_characters_it_holds(root):
    text = f"{NOTE_TEXT} one\x85two\u2028three\u2029four"
    path = write_set(root, [{**record(1), "utterance": text}])  # as another tool may write it
    page = Page(root)
    try:
        assert page.call("POST", "/api/cases", note(utterance=text))[0] == 200
    finally:
        page.stop()
    assert len(path.read_text(encoding="utf-8").splitlines()) == 2
    assert [row["utterance"] for row in label_page.Corpus(root).records] == [text, text]
    assert validate_file(path, known_files(root))[2] == []


def test_saves_that_come_at_the_same_time_take_turns(started):
    def add(number):
        return started.call("POST", "/api/cases", note(utterance=f"filler {number}"))[0]

    with ThreadPoolExecutor(8) as pool:
        assert list(pool.map(add, range(16))) == [200] * 16
    saved = lines(started.root)
    assert sorted(row["id"] for row in saved) == [f"R-{n:04d}" for n in range(1, 17)]
    assert {row["utterance"] for row in saved} == {f"filler {n}" for n in range(16)}


def test_the_backup_holds_the_file_before_the_latest_save(started):
    started.call("POST", "/api/cases", note())
    before = (started.root / "dataset.heldout.jsonl").read_bytes()
    started.call("PUT", "/api/cases/R-0001", note(answers=ANSWERS))
    assert (started.root / "dataset.heldout.jsonl.bak").read_bytes() == before


def test_a_failed_write_leaves_the_file_as_it_was(started, monkeypatch):
    started.call("POST", "/api/cases", note())
    path = started.root / "dataset.heldout.jsonl"
    before = path.read_bytes()

    def locked(*_args):
        raise PermissionError("locked")

    monkeypatch.setattr(label_page.os, "replace", locked)
    status, body, _ = started.call("PUT", "/api/cases/R-0001", note(answers=ANSWERS))
    assert status == 500
    assert path.read_bytes() == before
    assert sorted(p.name for p in started.root.iterdir()) == [
        "dataset.heldout.jsonl", "dataset.heldout.jsonl.bak", "dataset.heldout.manifest.json",
    ]
    assert started.call("GET", "/api/state")[1]["cases"][0]["record"]["gold"] is None


def test_the_console_never_shows_note_text_or_labels(started, capsys):
    started.call("POST", "/api/cases", note())
    started.call("PUT", "/api/cases/R-0001", note(answers=ANSWERS))
    started.call("PUT", "/api/cases/R-0001", note(meta={"modality": "text", "privacy": None}))
    started.call("DELETE", "/api/cases/R-0001")
    console = console_with(
        capsys, "Saved R-0001", "R-0001 not saved: 1 problem(s)", "Deleted R-0001"
    )
    for secret in (NOTE_TEXT, "加长", JOB, PERSON, SUMMARY):
        assert secret not in console


# ---- counting ------------------------------------------------------------------------


def test_counts_follow_the_structural_gate(root):
    write_set(root, [
        record(1, gold=GOLD, lang="en"),
        record(2, gold={**LABEL, "facts": []}, lang="zh"),
        record(3, gold=None),
        record(4, gold=GOLD, multi_job=True),
        record(5, gold=GOLD, privacy=None),  # a problem on disk: flagged, not counted
        record(6, gold={"facts": GOLD["facts"][1:]}),  # neither a variation nor a task
    ])
    page = Page(root)
    try:
        state = page.call("GET", "/api/state")[1]
    finally:
        page.stop()
    assert state["summary"] == {
        "total": 6,
        "labelled": 4,
        "counting": 3,
        "minimum": 30,
        "needed": 27,
        "multi_job": 1,
        "neither": 2,
        "with_problems": 1,
        "langs": {"en": 1, "zh": 1, "mixed": 4},
        "types": {"task": 2, "site_log_fact": 3},
    }
    assert [c["record"]["id"] for c in state["cases"] if c["errors"]] == ["R-0005"]


def test_a_set_that_cannot_give_the_official_number_says_why(root):
    write_set(root, [], ai_exposure="raw_seen")
    page = Page(root)
    try:
        state = page.call("GET", "/api/state")[1]
    finally:
        page.stop()
    assert state["started"] and not state["eligible"]
    assert any("ai_exposure" in reason for reason in state["reasons"])


# ---- starting the program ------------------------------------------------------------


def test_it_serves_until_stopped_and_prints_no_content(root, monkeypatch, capsys):
    write_set(root, [record(1)])
    opened: list[str] = []

    def stop_at_once(self, poll_interval=0.5):
        raise KeyboardInterrupt

    monkeypatch.setattr(label_page.LabelServer, "serve_forever", stop_at_once)
    code = label_page.main(["--private-root", str(root)], today=lambda: TODAY,
                           open_browser=opened.append)
    out = capsys.readouterr().out
    assert code == 0
    assert len(opened) == 1 and opened[0].startswith("http://127.0.0.1:")
    assert opened[0] in out
    assert "notes: 1, labelled: 1, toward the baseline: 1/30" in out
    assert "Stopped." in out
    for secret in (NOTE_TEXT, JOB, PERSON, SUMMARY, TRAP):
        assert secret not in out


def test_it_refuses_a_legacy_file_without_a_manifest(root, capsys):
    (root / "dataset.heldout.jsonl").write_text(json.dumps(record(1)) + "\n", encoding="utf-8")
    assert main(root) == 2
    err = capsys.readouterr().err
    assert "legacy v0.1" in err
    assert NOTE_TEXT not in err


def test_it_refuses_a_historical_manifest(root, capsys):
    write_set(root, [record(1)], ai_raw_exposed=False, ai_gold_exposed=False)
    assert main(root) == 2
    assert "not a valid v0.2 manifest" in capsys.readouterr().err


def test_it_refuses_a_line_that_is_not_json_without_showing_it(root, capsys):
    path = write_set(root, [record(1)])
    path.write_text(path.read_text(encoding="utf-8") + f"{{{NOTE_TEXT}\n", encoding="utf-8")
    assert main(root) == 2
    err = capsys.readouterr().err
    assert "line 2 is not valid JSON" in err
    assert NOTE_TEXT not in err


def test_it_refuses_a_repeated_id(root, capsys):
    write_set(root, [record(1), record(1)])
    assert main(root) == 2
    assert "repeats an earlier id" in capsys.readouterr().err


def test_it_needs_a_private_root(capsys):
    assert label_page.main(["--no-browser"]) == 2
    assert "--private-root" in capsys.readouterr().err


def test_it_needs_the_folder_to_exist(tmp_path, capsys):
    assert main(tmp_path / "missing") == 2
    assert "is not a folder" in capsys.readouterr().err


def test_it_refuses_a_private_root_inside_the_repository():
    with pytest.raises(SystemExit) as stopped:
        main(EXTRACTION / "calibration")
    assert stopped.value.code == 2


def test_it_refuses_a_link_that_leads_into_the_repository(tmp_path):
    link = tmp_path / "private-link"
    link_folder(link, EXTRACTION / "calibration")
    with pytest.raises(SystemExit) as stopped:
        main(link)
    assert stopped.value.code == 2
