#!/usr/bin/env python3
"""Baseline runner: give every labelled case to one model, once, and lay the
answers out for hand-scoring (runner-spec.md). It scores nothing itself.

Three runs, each with its own dataset in the private workspace:

  baseline     dataset.heldout.jsonl  the real number
  development  dataset.v0.jsonl       calibration only, no unseen-data claims
  smoke        synthetic.jsonl        made-up cases, to see that it works

baseline and development send real site notes to the provider, so a person
has to confirm at the keyboard; a script cannot start them.

Usage (PowerShell):
  $env:EVAL_PROVIDER = "anthropic"; $env:EVAL_MODEL = "<model id>"
  python evals/extraction/tools/baseline_runner.py smoke `
      --private-root D:/FOREY_PRIVATE_CALIBRATION

A run uses the naive-v0 prompt. development and smoke can take another one
from prompts.py with --prompt; a baseline cannot.

Results go to <private-root>/results/<date>-<run>/ as outputs.jsonl,
run-meta.json and scoring_sheets.md; with another prompt its name is added to
the folder's. A run that stops early writes nothing.
The console shows case ids only, never the text of a case.

Exit codes: 0 = finished, 1 = the dataset is not good enough or the provider
stopped answering, 2 = usage/policy error.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import time
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from model_providers import (  # noqa: E402
    CallFailed,
    Provider,
    ProviderRejected,
    Reply,
    make_provider,
)
from path_policy import guard_private_paths, is_within  # noqa: E402
from prompts import NAIVE, PROMPTS, Prompt  # noqa: E402
from scoring_sheets import render_sheets  # noqa: E402
from validate_dataset import (  # noqa: E402
    MINIMUM_REAL_CASES,
    assert_readable_location,
    known_files,
    manifest_is_baseline_eligible,
    manifest_path_for,
    private_root,
    validate_file,
    worktrees_or_exit,
)

# Which dataset each run reads: a class in validate_dataset.known_files().
RUNS = {"baseline": "heldout", "development": "real", "smoke": "synthetic"}

# All the context a model may see (annotation-schema-v0.2 §3). Any other
# field, such as a suggested Job, stops the run.
CONTEXT_FIELDS = {
    "reference_time",
    "job_state",
    "job",
    "people",
    "suppliers",
    "locations",
    "notes",
}

RETRY_WAITS = (2, 8)  # seconds
MAX_FAILURES_IN_A_ROW = 3

# The human facts no script can check (annotation-schema-v0.2 §5), each
# confirmed before a baseline starts.
BASELINE_FACTS = (
    (
        "You labelled every case yourself, before seeing any AI answer for it.",
        "每一条都是你自己标的，标之前没看过 AI 的答案。",
    ),
    (
        "You labelled them all again, blind, at least one week later.",
        "至少隔了一周，你没看第一次的结果，又全部标了一遍。",
    ),
    (
        "Every difference between the two passes is settled.",
        "两次标得不一样的地方，都已经定下来了。",
    ),
    (
        "The dataset is frozen: nothing in it will change any more.",
        "这份数据已经定稿，不会再改。",
    ),
)


class Stop(Exception):
    """End the run: what to tell the person, and the exit code."""

    def __init__(self, code: int, *lines: str):
        super().__init__(*lines)
        self.code = code
        self.lines = lines


@dataclass(frozen=True)
class Corpus:
    cases: list[dict]
    version: str
    unlabelled: int
    multi_job: int


@dataclass
class Tally:
    retries: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    calls_without_usage: int = 0
    versions: set[str] = field(default_factory=set)

    def add(self, reply: Reply) -> None:
        if reply.input_tokens is None or reply.output_tokens is None:
            self.calls_without_usage += 1
        else:
            self.input_tokens += reply.input_tokens
            self.output_tokens += reply.output_tokens
        if reply.model_version:
            self.versions.add(reply.model_version)


# ------------------------------------------------------------------ the data


def read_rows(path: Path, raw: bytes) -> list[dict]:
    try:
        lines = raw.decode("utf-8").splitlines()
    except UnicodeDecodeError:
        raise Stop(1, f"{path.name} is not UTF-8 text.") from None
    rows = []
    for number, line in enumerate(lines, start=1):
        if not line.strip():
            continue
        try:
            row = json.loads(line)
        except ValueError:
            raise Stop(1, f"{path.name}:{number} is not valid JSON.") from None
        if not isinstance(row, dict):
            raise Stop(1, f"{path.name}:{number} is not a JSON object.")
        rows.append(row)
    return rows


def load_corpus(run: str, priv: Path, worktrees: list[Path]) -> Corpus:
    files = known_files(priv)
    path = files[RUNS[run]]
    assert_readable_location(path, worktrees)
    if not path.is_file():
        raise Stop(2, f"{path} not found.")

    raw = path.read_bytes()
    rows = read_rows(path, raw)
    _, _, errors, _, manifest = validate_file(path, files)
    if errors:
        raise Stop(1, f"{path.name} does not validate:", *(f"  - {e}" for e in errors))
    if manifest is None:
        raise Stop(
            1,
            f"{path.name} has no {manifest_path_for(path).name}. The runner "
            "takes annotation-schema-v0.2 only.",
        )
    for row in rows:
        extra = sorted(set(row["context"]) - CONTEXT_FIELDS)
        if extra:
            raise Stop(
                1, f"{path.name}: {row['id']} has context a model must not see: {extra}"
            )

    if run == "smoke" and manifest["event_origin"] != "synthetic":
        raise Stop(1, f"A smoke run takes made-up cases only; {path.name} is not.")
    if run == "baseline":
        eligible, reasons = manifest_is_baseline_eligible(manifest)
        if not eligible:
            raise Stop(
                1,
                f"{path.name} cannot support a baseline:",
                *(f"  - {r}" for r in reasons),
            )

    labelled = [row for row in rows if row["gold"] is not None]
    cases = [r for r in labelled if r["meta"].get("routing_case") != "multi_job"]
    if run == "baseline" and len(cases) < MINIMUM_REAL_CASES:
        raise Stop(
            1,
            f"{path.name} has {len(cases)} labelled cases; a baseline needs "
            f"{MINIMUM_REAL_CASES}.",
        )
    if not cases:
        raise Stop(1, f"{path.name} has no labelled cases.")
    return Corpus(
        cases=cases,
        version=f"{path.name} sha256:{hashlib.sha256(raw).hexdigest()}",
        unlabelled=len(rows) - len(labelled),
        multi_job=len(labelled) - len(cases),
    )


def user_message(case: dict) -> str:
    """The frozen context and the utterance: never the labels, id or meta."""
    context = dict(case["context"])
    if context["job_state"] == "unassigned":
        context["job"] = None  # say it is unknown rather than leave it out
    return (
        f"Context:\n{json.dumps(context, ensure_ascii=False, indent=2)}\n\n"
        f"Utterance:\n{case['utterance']}"
    )


# ----------------------------------------------------------------- the calls


def read_answer(reply: Reply) -> tuple[object, str | None]:
    """(what to record, error). Bad JSON is kept as it came, not repaired."""
    if reply.problem:
        return reply.text, reply.problem

    def refuse(constant: str) -> None:
        raise ValueError(f"{constant} is not JSON")

    try:
        answer = json.loads(reply.text, parse_constant=refuse)
    except (ValueError, RecursionError):
        return reply.text, "malformed JSON"
    if not isinstance(answer, dict) or not isinstance(answer.get("facts"), list):
        return reply.text, "JSON without a facts list"
    return answer, None


def ask_model(
    provider: Provider,
    prompt: Prompt,
    user: str,
    tally: Tally,
    sleep: Callable[[float], None],
) -> Reply:
    for wait in RETRY_WAITS:
        try:
            return provider.call_model(prompt.system, user, prompt.answer_schema)
        except CallFailed:
            tally.retries += 1
            sleep(wait)
    return provider.call_model(prompt.system, user, prompt.answer_schema)


def run_cases(
    cases: list[dict],
    provider: Provider,
    prompt: Prompt,
    delay: float,
    sleep: Callable[[float], None],
) -> tuple[list[dict], Tally]:
    rows: list[dict] = []
    tally = Tally()
    failures = 0
    for number, case in enumerate(cases, start=1):
        if number > 1 and delay:
            sleep(delay)
        row = {"id": case["id"], "gold": case["gold"], "model_output": None}
        try:
            reply = ask_model(provider, prompt, user_message(case), tally, sleep)
        except CallFailed as exc:
            row["error"] = f"no answer: {exc}"
            failures += 1
            if failures == MAX_FAILURES_IN_A_ROW:
                raise Stop(
                    1,
                    f"{failures} cases in a row got no answer ({exc}). "
                    "Stopped; nothing was written.",
                ) from None
        else:
            failures = 0
            tally.add(reply)
            row["model_output"], error = read_answer(reply)
            if error:
                row["error"] = error
        rows.append(row)
        print(f"{number}/{len(cases)} {case['id']}: {row.get('error', 'ok')}")
    return rows, tally


# ------------------------------------------------------------------- the run


def settings(run: str) -> tuple[str, str, float]:
    provider = os.environ.get("EVAL_PROVIDER", "").strip()
    model = os.environ.get("EVAL_MODEL", "").strip()
    if provider == "offline":
        model = model or "offline"
        if run != "smoke":
            raise Stop(2, "The offline provider calls no model; use it for smoke runs.")
    if not provider or not model:
        raise Stop(2, "Set EVAL_PROVIDER and EVAL_MODEL first.")
    delay = os.environ.get("EVAL_CALL_DELAY_MS", "0").strip()
    if not re.fullmatch(r"[0-9]+", delay):
        raise Stop(2, "EVAL_CALL_DELAY_MS must be a whole number of milliseconds.")
    return provider, model, int(delay) / 1000


def confirm(run: str, sending: tuple[str, str], ask: Callable[[str], str]) -> None:
    facts = (*BASELINE_FACTS, sending) if run == "baseline" else (sending,)
    for number, (english, chinese) in enumerate(facts, start=1):
        print(f"\n{number}/{len(facts)}  {chinese}\n     {english}")
        try:
            answer = ask("     yes / no: ")
        except (EOFError, KeyboardInterrupt):
            answer = ""
        if answer.strip().lower() not in ("yes", "y", "是"):
            raise Stop(2, "Not confirmed, so nothing was sent.")


def results_folder(priv: Path, name: str) -> Path:
    folder = priv / "results" / name
    guard_private_paths({"results folder": folder})
    if not is_within(folder, priv):
        raise Stop(2, f"{folder} leads outside {priv}.")
    if folder.exists():
        raise Stop(2, f"{folder} already exists. Add --label to keep both runs.")
    return folder


def estimated_cost(provider: Provider, tally: Tally) -> dict | None:
    if provider.price is None:
        return None
    per_input, per_output = provider.price
    usd = (tally.input_tokens * per_input + tally.output_tokens * per_output) / 1e6
    return {"usd": round(usd, 4), "basis": provider.price_basis}


def save(path: Path, text: str) -> None:
    # A model can emit half a surrogate pair, which UTF-8 cannot hold.
    path.write_text(text, encoding="utf-8", errors="backslashreplace", newline="\n")


def execute(
    args: argparse.Namespace,
    ask: Callable[[str], str],
    interactive: bool,
    today: date,
    sleep: Callable[[float], None],
) -> None:
    prompt = PROMPTS[args.prompt]
    if args.run == "baseline" and prompt is not NAIVE:
        raise Stop(
            2,
            f"A baseline takes the {NAIVE.version} prompt only; {prompt.version} "
            "is for development and smoke runs. Nothing was sent.",
        )

    worktrees = worktrees_or_exit()
    priv = private_root(args.private_root, worktrees)
    if priv is None:
        raise Stop(2, "Give --private-root, or set FOREY_PRIVATE_CALIBRATION.")
    name = f"{today.isoformat()}-{args.run}"
    if prompt is not NAIVE:
        name += f"-{prompt.version}"
    if args.label:
        name += f"-{args.label}"
    folder = results_folder(priv, name)

    provider_name, model, delay = settings(args.run)
    corpus = load_corpus(args.run, priv, worktrees)
    cases = corpus.cases[: args.limit]
    if args.run == "baseline" and len(cases) < MINIMUM_REAL_CASES:
        raise Stop(
            2, f"--limit {args.limit}: a baseline runs {MINIMUM_REAL_CASES} or more."
        )
    provider = make_provider(provider_name, model)

    if args.run != "smoke":
        if not interactive:
            raise Stop(
                2,
                "This run sends real site notes to a provider, so a person has "
                "to confirm it at the keyboard. Nothing was sent.",
            )
        sending = (
            f"The text of {len(cases)} real site notes goes to {provider_name} ({model}).",
            f"{len(cases)} 条真实工地记录的文字会发给 {provider_name}（{model}）。",
        )
        confirm(args.run, sending, ask)

    # Made before the first call, so that a folder that cannot be written to
    # costs nothing; taken away again if the run stops.
    folder.mkdir(parents=True)
    try:
        rows, tally = run_cases(cases, provider, prompt, delay, sleep)
    except BaseException:
        folder.rmdir()
        raise

    errors = sum("error" in row for row in rows)
    versions = sorted(tally.versions)
    meta = {
        "run": args.run,
        "provider": provider_name,
        "model": model,
        "model_version_or_snapshot": (
            versions[0] if len(versions) == 1 else versions or None
        ),
        "prompt_version": prompt.version,
        "answer_format": "json_schema" if prompt.answer_schema else None,
        "dataset_version": corpus.version,
        "sample_count": len(rows),
        "label_scopes": dict(
            Counter(case["gold"].get("scope", "everything") for case in cases)
        ),
        "temperature": provider.temperature,
        "request_settings": provider.settings,
        "retries_used": tally.retries,
        "token_usage": {
            "input": tally.input_tokens,
            "output": tally.output_tokens,
            "calls_without_usage": tally.calls_without_usage,
        },
        "api_cost": estimated_cost(provider, tally),
        "run_date": today.isoformat(),
        "cases_with_error": errors,
        "cases_unlabelled": corpus.unlabelled,
        "cases_multi_job": corpus.multi_job,
        "limit": args.limit,
        "founder_confirmed": (
            [english for english, _ in BASELINE_FACTS] if args.run == "baseline" else []
        ),
    }
    # The answers first: they are what was paid for.
    lines = [json.dumps(row, ensure_ascii=False) + "\n" for row in rows]
    save(folder / "outputs.jsonl", "".join(lines))
    save(
        folder / "run-meta.json",
        json.dumps(meta, ensure_ascii=False, indent=2) + "\n",
    )
    save(folder / "scoring_sheets.md", render_sheets(name, meta, cases, rows))
    print(f"\n{len(rows)} cases, {errors} with no usable answer.")
    print(f"Results: {folder}")


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    def positive(text: str) -> int:
        value = int(text)
        if value < 1:
            raise ValueError
        return value

    def label(text: str) -> str:
        if not re.fullmatch(r"[a-z0-9-]{1,40}", text):
            raise ValueError
        return text

    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("run", choices=RUNS)
    ap.add_argument(
        "--prompt",
        choices=PROMPTS,
        default=NAIVE.version,
        help=f"Which prompt to use; a baseline takes {NAIVE.version} only.",
    )
    ap.add_argument(
        "--private-root",
        help="Private calibration workspace (or $FOREY_PRIVATE_CALIBRATION), "
        "outside every worktree.",
    )
    ap.add_argument("--limit", type=positive, help="Run the first N cases only.")
    ap.add_argument(
        "--label",
        type=label,
        help="Added to the results folder's name, such as a model id; small "
        "letters, digits and dashes.",
    )
    return ap.parse_args(argv)


def main(
    argv: list[str] | None = None,
    *,
    ask: Callable[[str], str] = input,
    interactive: bool | None = None,
    today: date | None = None,
    sleep: Callable[[float], None] = time.sleep,
) -> int:
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(errors="backslashreplace")
    args = parse_args(argv)
    if interactive is None:
        interactive = sys.stdin.isatty()
    try:
        execute(args, ask, interactive, today or date.today(), sleep)
    except Stop as stop:
        for line in stop.lines:
            print(line, file=sys.stderr)
        return stop.code
    except ProviderRejected as exc:
        print(f"The provider cannot be used: {exc}.", file=sys.stderr)
        print("Nothing was written.", file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        print("Stopped. Nothing was written.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
