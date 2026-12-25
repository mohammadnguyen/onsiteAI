#!/usr/bin/env python3
"""Local labelling page for the founder's held-out notes.

Opens a page in the browser on this computer, where the founder types in
real site notes and answers two questions about each: is there a possible
variation, and is there something to do? The answers become the note's
label (annotation-schema-v0.2 §4.2). It reads and writes only the held-out
set in the private workspace:

  <private root>/dataset.heldout.jsonl           the notes and their labels
  <private root>/dataset.heldout.manifest.json   written once, at the start
  <private root>/dataset.heldout.jsonl.bak       the file as it was before
                                                 the latest save
  <private root>/heldout-inbox.jsonl             rows brought in from the
                                                 founder's own spreadsheet,
                                                 waiting to be checked

The founder can bring in notes they typed into a spreadsheet (.xlsx) instead
of copying them over one by one (sheet_import.py, xlsx_read.py). The rows
wait in the inbox file; a row reaches the held-out set only when the founder
opens it, checks it and saves it like any other note.

Nothing leaves the computer. The page is served on 127.0.0.1 only, loads
nothing from elsewhere, and answers data requests only when they carry the
token it was served with. The console shows case ids and counts, never note
text or labels. The page proposes no answers (calibration/README.md rule 1).
The blind relabel is not part of it yet.

The founder starts it. An AI tool does not open the page on real notes or
read the files behind it.

Usage:
  python evals/extraction/tools/label_page.py --private-root D:/FOREY_PRIVATE_CALIBRATION

Exit codes: 0 = stopped, 2 = usage or policy problem.
"""

from __future__ import annotations

import argparse
import base64
import binascii
import hmac
import json
import os
import re
import secrets
import socketserver
import sys
import tempfile
import threading
import webbrowser
from collections import Counter
from collections.abc import Callable
from datetime import date, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import sheet_import  # noqa: E402
from label_diff import fact_key  # noqa: E402
from path_policy import guard_private_paths  # noqa: E402
from xlsx_read import SheetError, cell_text, read_xlsx  # noqa: E402
from validate_dataset import (  # noqa: E402
    BASELINE_ELIGIBILITY,
    MINIMUM_REAL_CASES,
    TWO_QUESTIONS,
    check_line,
    is_multi_job,
    known_files,
    load_manifest,
    manifest_is_baseline_eligible,
    manifest_path_for,
    private_root,
    worktrees_or_exit,
)

CLASS = "heldout"  # the one corpus this page edits
STATIC = Path(__file__).resolve().parent / "label_page_static"
PAGES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/page.js": ("page.js", "text/javascript; charset=utf-8"),
    "/sheet.js": ("sheet.js", "text/javascript; charset=utf-8"),
    "/page.css": ("page.css", "text/css; charset=utf-8"),
}
TOKEN_SLOT = b"__LABEL_TOKEN__"

# The context fields the baseline runner sends to a model. It stops on any
# other, so the page refuses them before they reach the file.
CONTEXT_KEYS = (
    "reference_time", "job_state", "job", "people", "suppliers",
    "locations", "notes",
)
META_KEYS = ("modality", "privacy", "routing_case")

# The two questions, by the type of fact each is about, in the order asked.
ASKED = ("potential_variation", "task")

ATTR_NAME = re.compile(r"[a-z][a-z0-9_]{0,39}")
CASE_NUMBER = re.compile(r"R-(\d+)")
CASE_PATH = re.compile(r"/api/cases/([A-Za-z0-9._-]{1,64})")
MAX_BODY = 1_000_000
DRAIN_LIMIT = 16_000_000  # how much of a refused, oversized body is read and dropped

# Bringing in the founder's spreadsheet (sheet_import.py).
INBOX = "heldout-inbox.jsonl"
SHEET_UPLOADS = ("/api/sheet/read", "/api/sheet/import")  # requests that carry the file
SHEET_ITEM_PATH = re.compile(r"/api/sheet/items/(S-\d{1,6})")
MAX_SHEET_FILE = 8_000_000  # bytes of the spreadsheet itself
MAX_SHEET_BODY = 11_000_000  # the file in base64, and the choices sent with it
SHEET_ROWS_SHOWN = 8  # rows of each sheet shown while the columns are chosen
SHEET_TOO_BIG = (
    "表格文件太大（超过 8 MB）。把里面的图片删掉，或者只留文字另存一份，再试。"
)

# What the founder confirms before a held-out set starts. Only all four
# true gives the manifest the full Baseline eligibility quintuple.
CONFIRMATIONS = ("real", "at_the_time", "word_for_word", "no_ai")

HEADERS = {
    "Content-Security-Policy": (
        "default-src 'none'; script-src 'self'; style-src 'self'; "
        "connect-src 'self'; base-uri 'none'; form-action 'none'; "
        "frame-ancestors 'none'"
    ),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
}


class Stop(Exception):
    """A problem reported on the console before the page opens."""


class Refused(Exception):
    """A request the page will not carry out: a status and messages for it."""

    def __init__(self, status: int, *messages: str):
        super().__init__(messages[0] if messages else "")
        self.status = status
        self.messages = list(messages)


def say(text: str) -> None:
    print(text, flush=True)


def blank(value: object) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def has_offset(text: str) -> bool:
    try:
        return datetime.fromisoformat(text).tzinfo is not None
    except ValueError:
        return False


def problems(record: dict) -> list[str]:
    """Why a note cannot be saved as it is: the validator's rules, plus the
    few the baseline runner and label_diff need on top."""
    cid = str(record.get("id", "?"))
    found: list[str] = []
    check_line(record, cid, CLASS, found, [], v2=True)

    ctx = record.get("context")
    if isinstance(ctx, dict):
        extra = sorted(set(ctx) - set(CONTEXT_KEYS))
        if extra:
            found.append(
                f"{cid}: context fields {extra} are not ones the baseline "
                "runner sends"
            )
        when = ctx.get("reference_time")
        if isinstance(when, str) and not has_offset(when):
            found.append(
                f"{cid}: context.reference_time must be a date and time "
                "with a UTC offset"
            )

    gold = record.get("gold")
    facts = gold.get("facts") if isinstance(gold, dict) else None
    keys: set[str] = set()
    for i, fact in enumerate(facts if isinstance(facts, list) else []):
        if not isinstance(fact, dict):
            continue
        where = f"{cid} fact[{i}]"
        attrs = fact.get("attrs")
        for name, value in attrs.items() if isinstance(attrs, dict) else ():
            if not ATTR_NAME.fullmatch(name):
                found.append(
                    f"{where}: attribute name {name!r} must be lower-case "
                    "letters, digits and _"
                )
            if (
                isinstance(value, dict)
                and value.get("support") in {"explicit", "reasonable", "ambiguous"}
                and blank(value.get("v"))
            ):
                found.append(
                    f"{where}: attribute {name!r} needs a value, or support "
                    "'unknown'"
                )
        if not isinstance(fact.get("summary"), str):
            continue
        key = fact_key(fact)
        if key in keys:
            found.append(
                f"{where}: same type and summary start as an earlier fact, "
                "so label_diff could not tell them apart"
            )
        keys.add(key)
    return found


def facts_in(gold: object) -> list[dict]:
    facts = gold.get("facts") if isinstance(gold, dict) else None
    return [f for f in facts if isinstance(f, dict)] if isinstance(facts, list) else []


def line_of(fact: dict) -> str:
    """A fact as one line of an answer."""
    return sheet_import.text_key(str(fact.get("summary") or ""))


def answers_in(gold: object) -> dict[str, list[str]] | None:
    """The two answers as a label holds them, one line per item; no lines is
    a "no". None while there is no label, or none that can be read."""
    if not isinstance(gold, dict) or not isinstance(gold.get("facts"), list):
        return None
    return {
        kind: [line_of(f) for f in facts_in(gold) if f.get("type") == kind]
        for kind in ASKED
    }


def label_from(answers: object, old: object) -> object:
    """The label for the two answers; without answers, the label there was.
    Whatever else an older label holds is kept, and so is an item whose line
    has not changed. A line that is new or changed starts without details."""
    if answers is None:
        return old
    if not (
        isinstance(answers, dict)
        and set(answers) == set(ASKED)
        and all(isinstance(said, list) for said in answers.values())
        and all(isinstance(line, str) for said in answers.values() for line in said)
    ):
        raise Refused(400, "The page sent something that is not a note.")
    before = facts_in(old)
    facts = [f for f in before if f.get("type") not in ASKED]
    for kind in ASKED:
        same = {line_of(f): f for f in before if f.get("type") == kind}
        for said in answers[kind]:
            line = sheet_import.text_key(said)
            facts.append(
                same.get(line) or {"type": kind, "summary": line, "attrs": {}}
            )
    if answers_in(old) is not None:
        return {**old, "facts": facts}
    # No label yet, or one whose facts cannot be read: only the two questions
    # are answered, and the label says so.
    label = {"scope": TWO_QUESTIONS, "facts": facts, "must_not_infer": []}
    if isinstance(old, dict):
        label |= {k: v for k, v in old.items() if k not in ("scope", "facts")}
    return label


def summary(records: list[dict]) -> dict:
    """Counts for the page. 'counting' follows the structural gate in
    validate_dataset.py: labelled, valid, and not multi-Job."""
    langs: Counter[str] = Counter()
    types: Counter[str] = Counter()
    labelled = counting = multi = neither = flagged = 0
    for record in records:
        multi += int(is_multi_job(record))
        langs[str(record.get("lang"))] += 1
        if problems(record):
            flagged += 1
            continue
        gold = record.get("gold")
        if gold is None:
            continue
        labelled += 1
        counting += int(not is_multi_job(record))
        facts = [f for f in gold["facts"] if isinstance(f, dict)]
        neither += int(not any(answers_in(gold).values()))
        types.update(str(f.get("type")) for f in facts)
    return {
        "total": len(records),
        "labelled": labelled,
        "counting": counting,
        "minimum": MINIMUM_REAL_CASES,
        "needed": max(0, MINIMUM_REAL_CASES - counting),
        "multi_job": multi,
        "neither": neither,
        "with_problems": flagged,
        "langs": dict(langs),
        "types": dict(types),
    }


def progress(counts: dict) -> str:
    return (
        f"notes: {counts['total']}, labelled: {counts['labelled']}, "
        f"toward the baseline: {counts['counting']}/{counts['minimum']}"
    )


def sheet_view(sheet) -> dict:
    """One sheet of a spreadsheet as the page shows it while columns are chosen."""
    return {
        "name": sheet.name,
        "hidden": sheet.hidden,
        "rows": len(sheet.rows),
        "width": sheet.width,
        "first": [
            [number, [cell_text(cell) for cell in cells]]
            for number, cells in sheet.rows[:SHEET_ROWS_SHOWN]
        ],
    }


def tidy_context(context: dict) -> dict:
    tidy = {key: context[key] for key in CONTEXT_KEYS if key in context}
    if tidy.get("job_state") == "unassigned" and tidy.get("job") is None:
        tidy.pop("job", None)
    # Anything else is kept so that problems() can name it.
    tidy.update((k, v) for k, v in context.items() if k not in CONTEXT_KEYS)
    return tidy


def build_record(
    case_id: str, payload: dict, existing: dict | None, today: date
) -> dict:
    """The note as it goes into the file: what the page edits, plus anything
    else the line already carried, in the schema's order."""
    old = existing or {}
    meta = dict(old["meta"]) if isinstance(old.get("meta"), dict) else {}
    sent = payload.get("meta") if isinstance(payload.get("meta"), dict) else {}
    for key in META_KEYS:
        if sent.get(key) is None:
            meta.pop(key, None)
        else:
            meta[key] = sent[key]
    meta.setdefault("collected_at", today.isoformat())
    utterance = payload.get("utterance")
    record = {
        "id": case_id,
        "utterance": utterance.strip() if isinstance(utterance, str) else utterance,
        "lang": payload.get("lang"),
        "context": tidy_context(payload["context"]),
        "gold": label_from(payload.get("answers"), old.get("gold")),
        "meta": meta,
    }
    for key, value in old.items():
        record.setdefault(key, value)
    return record


class Corpus:
    """The held-out file, its manifest, and the notes in it."""

    def __init__(self, priv: Path, today: Callable[[], date] = date.today):
        self.path = known_files(priv)[CLASS]
        self.manifest_path = manifest_path_for(self.path)
        self.backup_path = self.path.with_name(self.path.name + ".bak")
        self.inbox_path = self.path.with_name(INBOX)
        guard_private_paths(
            {
                "dataset": self.path,
                "manifest": self.manifest_path,
                "backup": self.backup_path,
                "inbox": self.inbox_path,
            }
        )
        self.today = today
        self.manifest: dict | None = None
        self.records: list[dict] = []
        self.stamp: tuple[int, int] | None = None
        self.load()
        try:
            self.inbox = sheet_import.Inbox(self.inbox_path)
        except sheet_import.Problem as exc:
            raise Stop(exc.messages[0]) from None

    def load(self) -> None:
        has_data, has_manifest = self.path.exists(), self.manifest_path.exists()
        if has_data and not has_manifest:
            raise Stop(
                f"{self.path.name} has no {self.manifest_path.name}, so it is "
                "a legacy v0.1 file. This page edits v0.2 held-out sets only "
                "and leaves that file alone."
            )
        if has_manifest and not has_data:
            raise Stop(
                f"{self.manifest_path.name} is there but {self.path.name} is "
                "not. Nothing was changed."
            )
        if not has_data:
            return
        errors: list[str] = []
        manifest = load_manifest(self.path, CLASS, errors)
        if errors:
            raise Stop(
                "the manifest is not a valid v0.2 manifest:\n  "
                + "\n  ".join(errors)
            )
        records: list[dict] = []
        seen: set[str] = set()
        text = self.path.read_text(encoding="utf-8")
        for lineno, raw in enumerate(text.split("\n"), start=1):
            if not raw.strip():
                continue
            where = f"{self.path.name} line {lineno}"
            try:
                record = json.loads(raw)
            except json.JSONDecodeError:
                raise Stop(
                    f"{where} is not valid JSON. Fix or remove that line by "
                    "hand; nothing was changed."
                ) from None
            if not isinstance(record, dict) or not isinstance(record.get("id"), str):
                raise Stop(f"{where} has no string id. Nothing was changed.")
            if record["id"] in seen:
                raise Stop(f"{where} repeats an earlier id. Nothing was changed.")
            seen.add(record["id"])
            records.append(record)
        self.manifest = manifest
        self.records = records
        self.stamp = self.disk_stamp()

    def disk_stamp(self) -> tuple[int, int] | None:
        try:
            info = self.path.stat()
        except FileNotFoundError:
            return None
        return info.st_mtime_ns, info.st_size

    def state(self) -> dict:
        eligible, reasons = manifest_is_baseline_eligible(self.manifest)
        return {
            "started": self.manifest is not None,
            "file": str(self.path),
            "eligible": eligible,
            "reasons": [] if eligible else reasons,
            "summary": summary(self.records),
            "cases": [
                {"record": r, "errors": problems(r), "answers": answers_in(r.get("gold"))}
                for r in self.records
            ],
            "sheet": {"waiting": self.inbox.waiting(), "counts": self.inbox.counts()},
        }

    def known_texts(self) -> set[str]:
        """Note texts already here or brought in before, spaces aside: a
        spreadsheet row with one of them is not brought in again."""
        texts = {
            sheet_import.text_key(record["utterance"])
            for record in self.records
            if isinstance(record.get("utterance"), str)
        }
        return texts | self.inbox.keys()

    def start(self, answers: object) -> None:
        if self.manifest is not None or self.path.exists() or self.manifest_path.exists():
            raise Refused(409, "A held-out set is already there.")
        if not isinstance(answers, dict) or any(
            answers.get(key) is not True for key in CONFIRMATIONS
        ):
            raise Refused(
                400, "All four statements must be true before a held-out set starts."
            )
        manifest = {"schema_version": "0.2", **BASELINE_ELIGIBILITY}
        with open(self.path, "x", encoding="utf-8"):
            pass
        try:
            with open(self.manifest_path, "x", encoding="utf-8", newline="\n") as out:
                out.write(json.dumps(manifest, indent=2) + "\n")
        except BaseException:
            self.path.unlink(missing_ok=True)
            raise
        self.manifest = manifest
        self.records = []
        self.stamp = self.disk_stamp()

    def require_started(self) -> None:
        if self.manifest is None:
            raise Refused(409, "Start the held-out set first.")

    def index(self, case_id: str) -> int:
        for i, record in enumerate(self.records):
            if record.get("id") == case_id:
                return i
        raise Refused(404, f"{case_id} is not in the file.")

    def next_id(self) -> str:
        numbers = [
            int(match.group(1))
            for record in self.records
            if (match := CASE_NUMBER.fullmatch(str(record.get("id"))))
        ]
        return f"R-{max(numbers, default=0) + 1:04d}"

    def save(self, case_id: str | None, payload: object) -> str:
        self.require_started()
        if not isinstance(payload, dict) or not isinstance(payload.get("context"), dict):
            raise Refused(400, "The page sent something that is not a note.")
        index = None if case_id is None else self.index(case_id)
        existing = None if index is None else self.records[index]
        record = build_record(
            case_id or self.next_id(), payload, existing, self.today()
        )
        found = problems(record)
        if found:
            raise Refused(400, *found)
        records = list(self.records)
        if index is None:
            records.append(record)
        else:
            records[index] = record
        self.write(records)
        return record["id"]

    def delete(self, case_id: str) -> None:
        self.require_started()
        index = self.index(case_id)
        self.write(self.records[:index] + self.records[index + 1 :])

    def write(self, records: list[dict]) -> None:
        """Replace the file in one step, keeping the old one as .bak."""
        if self.disk_stamp() != self.stamp:
            raise Refused(
                409,
                "页面打开以后，这个文件被别的程序改过，所以没保存。关掉标注程序的"
                "命令窗口，重新运行命令，再改一次。",
            )
        text = "".join(sheet_import.json_line(record) for record in records)
        try:
            self.backup_path.write_bytes(self.path.read_bytes())
            handle, temp = tempfile.mkstemp(
                prefix=f"{self.path.name}.", suffix=".tmp", dir=self.path.parent
            )
            try:
                with os.fdopen(handle, "w", encoding="utf-8", newline="\n") as out:
                    out.write(text)
                    out.flush()
                    os.fsync(out.fileno())
                os.replace(temp, self.path)
            except BaseException:
                Path(temp).unlink(missing_ok=True)
                raise
        except OSError as exc:
            say(f"Could not write {self.path.name}: {type(exc).__name__}")
            raise Refused(
                500,
                "没存上。是不是有别的程序正开着这个文件？文件没有变，再试一次。",
            ) from None
        self.records = records
        self.stamp = self.disk_stamp()


class LabelServer(ThreadingHTTPServer):
    """Threads, because a browser may open a connection it does not use yet,
    and one at a time would wait on it. The requests themselves take turns."""

    allow_reuse_address = False  # never share the port with another program

    def __init__(self, corpus: Corpus, port: int):
        super().__init__(("127.0.0.1", port), Handler)
        self.corpus = corpus
        self.turn = threading.Lock()
        self.token = secrets.token_urlsafe(32)
        bound = self.server_address[1]
        self.hosts = {f"127.0.0.1:{bound}", f"localhost:{bound}"}
        self.origins = {f"http://{host}" for host in self.hosts}
        self.url = f"http://127.0.0.1:{bound}/"

    def server_bind(self) -> None:
        # HTTPServer.server_bind also looks up this machine's network name,
        # which can stall for seconds on Windows and is never used here.
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = "127.0.0.1", self.server_address[1]


class Handler(BaseHTTPRequestHandler):
    server: LabelServer
    server_version = "label-page"
    sys_version = ""

    def log_message(self, *_args: object) -> None:
        """Request lines stay off the console."""

    def tell(self, line: str) -> None:
        """A line for the console, printed once the page has its answer: while
        text is marked in an old Windows console, every print waits."""
        self.news.append(line)

    def do_GET(self) -> None:
        self.handle_request("GET")

    def do_POST(self) -> None:
        self.handle_request("POST")

    def do_PUT(self) -> None:
        self.handle_request("PUT")

    def do_DELETE(self) -> None:
        self.handle_request("DELETE")

    def handle_request(self, method: str) -> None:
        self.news: list[str] = []
        try:
            path = self.path.split("?", 1)[0]
            # Read the body first, whatever happens next: an answer sent over
            # an unread body can be lost to a reset connection.
            if path in SHEET_UPLOADS:
                self.body = self.read_body(MAX_SHEET_BODY, SHEET_TOO_BIG)
            else:
                self.body = self.read_body(MAX_BODY, "Too much at once.")
            if self.headers.get("Host") not in self.server.hosts:
                raise Refused(403, "This page answers only on 127.0.0.1.")
            if method == "GET" and path in PAGES:
                self.send_page(path)
                return
            if not path.startswith("/api/"):
                raise Refused(404, "Not found.")
            self.check_caller(method)
            with self.server.turn:
                answer = self.api(method, path)
            self.send_json(200, answer)
        except (Refused, sheet_import.Problem) as exc:
            self.send_json(exc.status, {"errors": exc.messages})
        except Exception as exc:  # the console names the kind, never the content
            self.tell(f"Error: {type(exc).__name__}")
            self.send_json(
                500,
                {"errors": [
                    "出错了。刷新页面，看看哪些已经保存；命令窗口里写着是什么错。"
                ]},
            )
        finally:
            for line in self.news:
                say(line)

    def read_body(self, limit: int, too_big: str) -> bytes:
        raw = self.headers.get("Content-Length")
        if raw is None:
            return b""
        try:
            size = int(raw)
        except ValueError:
            raise Refused(400, "Bad Content-Length.") from None
        if size < 0:
            raise Refused(400, "Bad Content-Length.")
        if size > limit:
            # Read and drop the body first: closing with unread bytes resets
            # the connection, and the page would see a network error instead
            # of this answer.
            left = min(size, DRAIN_LIMIT)
            while left > 0:
                chunk = self.rfile.read(min(left, 65536))
                if not chunk:
                    break
                left -= len(chunk)
            raise Refused(413, too_big)
        return self.rfile.read(size)

    def read_json(self) -> object:
        try:
            return json.loads(self.body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise Refused(400, "The page sent something that is not JSON.") from None

    def check_caller(self, method: str) -> None:
        sent = self.headers.get("X-Label-Token", "").encode("utf-8", "replace")
        if not hmac.compare_digest(sent, self.server.token.encode("ascii")):
            raise Refused(403, "Missing or wrong page token. Reload the page.")
        origin = self.headers.get("Origin")
        if origin is not None and origin not in self.server.origins:
            raise Refused(403, "Requests from other sites are refused.")
        kind = self.headers.get("Content-Type", "")
        if method in ("POST", "PUT") and not kind.startswith("application/json"):
            raise Refused(415, "Send JSON.")

    def api(self, method: str, path: str) -> dict:
        corpus = self.server.corpus
        if (method, path) == ("GET", "/api/state"):
            return corpus.state()
        if (method, path) == ("POST", "/api/start"):
            corpus.start(self.read_json())
            self.tell(f"Started a held-out set: {corpus.path}")
            return corpus.state()
        match = CASE_PATH.fullmatch(path)
        if (method, path) == ("POST", "/api/cases") or (match and method == "PUT"):
            return self.save_note(match.group(1) if match else None)
        if match and method == "DELETE":
            corpus.delete(match.group(1))
            self.tell(f"Deleted {match.group(1)} | {progress(summary(corpus.records))}")
            return corpus.state()
        if path.startswith("/api/sheet/"):
            corpus.require_started()
            return self.sheet_api(method, path)
        raise Refused(404, "Not found.")

    def save_note(self, case_id: str | None) -> dict:
        """Save a note. A new note can come from a waiting spreadsheet row
        ("from_sheet"): the row is marked done only once the note is saved."""
        corpus = self.server.corpus
        payload = self.read_json()
        sheet_id = row = None
        if isinstance(payload, dict) and "from_sheet" in payload:
            payload = dict(payload)
            sheet_id = payload.pop("from_sheet")
            if case_id is not None or not isinstance(sheet_id, str):
                raise Refused(400, "The page sent something that is not a note.")
            row = corpus.inbox.items[corpus.inbox.find(sheet_id)].get("row")
            corpus.inbox.require_unchanged()  # before anything is written
        try:
            saved = corpus.save(case_id, payload)
        except Refused as exc:
            if exc.status == 400:
                self.tell(
                    f"{case_id or 'New note'} not saved: "
                    f"{len(exc.messages)} problem(s), listed on the page"
                )
            raise
        warnings: list[str] = []
        if sheet_id is not None:
            try:
                corpus.inbox.settle(sheet_id, "saved", saved)
            except sheet_import.Problem:
                self.tell(f"Saved {saved}, but {sheet_id} could not be marked as done")
                warnings.append(
                    f"表格第 {row} 行已经存成 {saved}，但清单里没能记下来。以后打开"
                    f"要是又看到第 {row} 行，点“不要这条”，别再存一次。"
                )
        origin = f" from {sheet_id}" if sheet_id else ""
        self.tell(f"Saved {saved}{origin} | {progress(summary(corpus.records))}")
        return {"saved": saved, "warnings": warnings, **corpus.state()}

    def sheet_api(self, method: str, path: str) -> dict:
        corpus = self.server.corpus
        if (method, path) == ("POST", "/api/sheet/read"):
            _, sheets = self.read_sheet()
            rows = sum(len(sheet.rows) for sheet in sheets)
            self.tell(f"Read a spreadsheet: {len(sheets)} sheet(s), {rows} row(s)")
            return {"sheets": [sheet_view(sheet) for sheet in sheets]}
        if (method, path) == ("POST", "/api/sheet/import"):
            payload, sheets = self.read_sheet()
            mapping = sheet_import.mapping_from(payload, sheets)
            planned = sheet_import.plan(
                sheets[mapping.sheet], mapping, corpus.known_texts(), corpus.today()
            )
            if payload.get("dry_run") is not False:
                return {"report": planned.report()}
            if payload.get("confirmed") is not True:
                raise Refused(
                    400, "先勾上：表里每一条都是当时的原话，是人打进表里的，没经过 AI。"
                )
            added = corpus.inbox.add(planned.items)
            span = f" as {added[0]}..{added[-1]}" if added else ""
            self.tell(
                f"Brought in {len(added)} spreadsheet row(s){span} | "
                f"rows waiting: {len(corpus.inbox.waiting())}"
            )
            return {"report": planned.report(), "added": added, **corpus.state()}
        item = SHEET_ITEM_PATH.fullmatch(path)
        if item and method == "DELETE":
            corpus.inbox.settle(item.group(1), "set_aside")
            self.tell(f"Set aside {item.group(1)} | rows waiting: {len(corpus.inbox.waiting())}")
            return corpus.state()
        if (method, path) == ("POST", "/api/sheet/clear"):
            cleared = corpus.inbox.clear()
            self.tell(f"Cleared {cleared} waiting spreadsheet row(s)")
            return corpus.state()
        raise Refused(404, "Not found.")

    def read_sheet(self) -> tuple[dict, list]:
        """The spreadsheet the page sent (base64, inside JSON), read."""
        payload = self.read_json()
        data = payload.get("data") if isinstance(payload, dict) else None
        if not isinstance(data, str) or not data:
            raise Refused(400, "没收到表格文件。再选一次。")
        try:
            raw = base64.b64decode(data, validate=True)
        except (binascii.Error, ValueError):
            raise Refused(400, "表格文件没传完整。再选一次。") from None
        if len(raw) > MAX_SHEET_FILE:
            raise Refused(413, SHEET_TOO_BIG)
        try:
            return payload, read_xlsx(raw)
        except SheetError as exc:
            raise Refused(400, str(exc)) from None

    def send_page(self, path: str) -> None:
        name, kind = PAGES[path]
        body = (STATIC / name).read_bytes()
        if name == "index.html":
            body = body.replace(TOKEN_SLOT, self.server.token.encode("ascii"))
        self.send(200, kind, body)

    def send_json(self, status: int, data: dict) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send(status, "application/json; charset=utf-8", body)

    def send(self, status: int, kind: str, body: bytes) -> None:
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        for name, value in HEADERS.items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)


def main(
    argv: list[str] | None = None,
    *,
    today: Callable[[], date] = date.today,
    open_browser: Callable[[str], object] = webbrowser.open,
) -> int:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument(
        "--private-root",
        default=None,
        help="Private calibration workspace (or $FOREY_PRIVATE_CALIBRATION). "
        "Must be outside this repository.",
    )
    ap.add_argument(
        "--port", type=int, default=0, help="Port on 127.0.0.1 (default: any free one)"
    )
    ap.add_argument("--no-browser", action="store_true", help="Do not open a browser")
    args = ap.parse_args(argv)
    if not 0 <= args.port <= 65535:
        ap.error("--port must be between 0 and 65535")
    try:
        sys.stdout.reconfigure(errors="backslashreplace")
    except (AttributeError, ValueError):
        pass

    worktrees = worktrees_or_exit()
    priv = private_root(args.private_root, worktrees)
    if priv is None:
        print(
            "ERROR: give --private-root, or set FOREY_PRIVATE_CALIBRATION.",
            file=sys.stderr,
        )
        return 2
    if not priv.is_dir():
        print(
            f"ERROR: {priv} is not a folder. Create it first, outside every "
            "copy of this repository.",
            file=sys.stderr,
        )
        return 2
    try:
        corpus = Corpus(priv, today=today)
    except Stop as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    try:
        server = LabelServer(corpus, args.port)
    except OSError as exc:
        print(
            f"ERROR: could not open port {args.port} on 127.0.0.1 "
            f"({type(exc).__name__}). Is the page already open in another window?",
            file=sys.stderr,
        )
        return 2

    say(f"Labelling page: {server.url}")
    say(f"File: {corpus.path}")
    if corpus.manifest is None:
        say("Now: no held-out set yet. The page starts one.")
    else:
        say(f"Now: {progress(summary(corpus.records))}")
        waiting = len(corpus.inbox.waiting())
        if waiting:
            say(f"Spreadsheet rows waiting: {waiting}")
    say("Keep this window open while you label. Close it, or press Ctrl+C, to stop.")
    if not args.no_browser:
        open_browser(server.url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        with server.turn:  # let a save that is under way finish
            server.server_close()
    say("Stopped.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
