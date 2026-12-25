#!/usr/bin/env python3
"""Produce a blind-relabel worksheet: shuffled cases with gold STRIPPED.

Independence control for the one-week blind relabel (schema §8): the
founder must not see their first-pass labels. This tool takes the
labelled dataset, removes every gold label, shuffles case order
deterministically from a seed, and writes:

  1. a relabel worksheet (markdown) with utterance + frozen context and
     a blank gold template per case — NO prior labels anywhere in it;
  2. an order-mapping JSON (shuffled position -> case id).

Notes about several Jobs are left out: they need no label and never count.
The blank label asks for as much as the first pass was asked for: the two
questions of schema v0.2 §4.2, or everything.

**All three paths (dataset, worksheet, mapping) must live outside every
registered Git worktree** — the worksheet carries verbatim utterances and
frozen context, so it is exactly as sensitive as the dataset. The check
runs before anything is read or written, fails closed, and leaves no
partial output (see path_policy.py).

The elapsed week is a human control — this tool does not and cannot
compress it.

Usage:
  python evals/extraction/tools/blind_shuffle.py DATASET.jsonl \
      --seed 20260821 --worksheet OUT.md --mapping C:/private/map.json
"""

from __future__ import annotations

import argparse
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from path_policy import guard_private_paths  # noqa: E402
from validate_dataset import GOLD_SCOPES, is_multi_job  # noqa: E402

TWO_QUESTIONS_RULE = (
    "Where the blank label has a \"scope\", answer two questions only (§4.2): is\n"
    "there a possible variation, and is there something to do? One fact per\n"
    "item. Neither: \"facts\": []. Answer from the utterance; the frozen\n"
    "context only helps to understand it.\n"
)


def gold_scope(d: dict) -> str | None:
    gold = d.get("gold")
    scope = gold.get("scope") if isinstance(gold, dict) else None
    return scope if isinstance(scope, str) and scope in GOLD_SCOPES else None


def blank_label(scope: str | None) -> dict:
    if scope:
        kinds = " | ".join(sorted(GOLD_SCOPES[scope]))
        return {
            "scope": scope,
            "facts": [{"type": kinds, "summary": "", "attrs": {}}],
            "must_not_infer": [],
        }
    return {
        "facts": [
            {
                "type": "site_log_fact | task | potential_variation",
                "summary": "",
                "attrs": {
                    "<attr>": {"v": "", "support": "explicit | reasonable | unknown | ambiguous"}
                },
            }
        ],
        "must_not_infer": [],
    }


def render_case(position: int, d: dict) -> str:
    ctx = d.get("context", {})
    lines = [
        f"## Case {position}",
        "",
        f"**Utterance ({d.get('lang', '?')}):**",
        "",
        f"> {d['utterance']}",
        "",
        "**Frozen context:**",
        "",
        f"- reference_time: {ctx.get('reference_time')}",
        f"- job: {(ctx.get('job') or {}).get('name')}",
        f"- people: {json.dumps(ctx.get('people', []), ensure_ascii=False)}",
        f"- suppliers: {json.dumps(ctx.get('suppliers', []), ensure_ascii=False)}",
        f"- locations: {json.dumps(ctx.get('locations', []), ensure_ascii=False)}",
    ]
    if ctx.get("notes"):
        lines.append(f"- notes: {ctx['notes']}")
    lines += [
        "",
        "**Gold (fill in — do not consult any earlier labels):**",
        "",
        "```json",
        json.dumps(blank_label(gold_scope(d)), ensure_ascii=False, indent=2),
        "```",
        "",
        "---",
        "",
    ]
    return "\n".join(lines)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("dataset", type=Path)
    ap.add_argument("--seed", required=True, type=int,
                    help="Shuffle seed (record it; makes the order reproducible)")
    ap.add_argument("--worksheet", required=True, type=Path)
    ap.add_argument("--mapping", required=True, type=Path,
                    help="Order-mapping JSON path — MUST be outside every worktree")
    args = ap.parse_args()

    # Fail closed BEFORE reading or writing anything: dataset, worksheet
    # and mapping all carry (or reveal) real capture content.
    guard_private_paths(
        {
            "dataset": args.dataset,
            "--worksheet": args.worksheet,
            "--mapping": args.mapping,
        }
    )
    mapping_path = args.mapping.resolve()

    if not args.dataset.exists():
        print(f"ERROR: dataset {args.dataset} not found", file=sys.stderr)
        return 2

    cases = []
    for lineno, raw in enumerate(
        args.dataset.read_text(encoding="utf-8").splitlines(), start=1
    ):
        if not raw.strip():
            continue
        try:
            d = json.loads(raw)
        except json.JSONDecodeError as exc:
            print(
                f"ERROR: {args.dataset.name}:{lineno}: invalid JSON ({exc.msg}). "
                "No output written.",
                file=sys.stderr,
            )
            return 2
        if not isinstance(d, dict) or not isinstance(d.get("id"), str):
            print(
                f"ERROR: {args.dataset.name}:{lineno}: line has no string 'id'. "
                "No output written.",
                file=sys.stderr,
            )
            return 2
        cases.append(d)

    if not cases:
        print("ERROR: dataset is empty", file=sys.stderr)
        return 2

    ids = [d["id"] for d in cases]
    duplicates = sorted({cid for cid in ids if ids.count(cid) > 1})
    if duplicates:
        print(
            f"ERROR: duplicate case id(s) {duplicates} — refusing to shuffle "
            "a dataset whose ids cannot be re-attached unambiguously. "
            "No output written.",
            file=sys.stderr,
        )
        return 2

    several_jobs = sum(is_multi_job(d) for d in cases)
    cases = [d for d in cases if not is_multi_job(d)]
    if not cases:
        print("ERROR: every note is about several Jobs", file=sys.stderr)
        return 2

    # A blind relabel only means something against a COMPLETE first pass.
    # Shuffling a partially-labelled set would silently produce a second
    # pass with nothing to compare against for the unlabelled cases.
    unlabelled = [d["id"] for d in cases if d.get("gold") is None]
    if unlabelled:
        print(
            f"ERROR: {len(unlabelled)} case(s) still have 'gold': null — "
            "the first labelling pass is not complete, so a blind relabel "
            "cannot be prepared. No output written.",
            file=sys.stderr,
        )
        print(f"  unlabelled case ids: {sorted(unlabelled)}", file=sys.stderr)
        return 2

    rng = random.Random(args.seed)
    rng.shuffle(cases)

    # Schema-aware instruction: a v0.2 sidecar manifest makes this a v0.2
    # corpus; without one it is a legacy v0.1 corpus. The manifest presence
    # check reads nothing from the records themselves.
    manifest_name = args.dataset.name
    if manifest_name.endswith(".jsonl"):
        manifest_name = manifest_name[: -len(".jsonl")]
    has_v2_manifest = args.dataset.with_name(
        manifest_name + ".manifest.json"
    ).exists()
    if has_v2_manifest:
        schema_rule = (
            "Rules: label every case fresh using annotation-schema-v0.2 "
            "(CURRENT);\nv0.1 definitions apply only where v0.2 explicitly "
            "inherits them.\n"
        )
    else:
        schema_rule = (
            "Rules: this is a LEGACY v0.1 corpus (no v0.2 sidecar manifest).\n"
            "Label every case fresh using its original annotation-schema-v0.1\n"
            "contract. Legacy corpora contribute "
            "zero cases to v0.2 Baseline readiness.\n"
        )

    if any(gold_scope(d) for d in cases):
        schema_rule += TWO_QUESTIONS_RULE

    header = (
        "# Blind relabel worksheet\n\n"
        f"Source: {args.dataset.name} · cases: {len(cases)} · seed: {args.seed}\n\n"
        + schema_rule +
        "Do NOT open the original dataset, the first-pass labels, or the\n"
        "order mapping until every case below is labelled.\n\n---\n\n"
    )
    body = "".join(
        render_case(pos, d) for pos, d in enumerate(cases, start=1)
    )
    args.worksheet.parent.mkdir(parents=True, exist_ok=True)
    args.worksheet.write_text(header + body, encoding="utf-8")

    mapping = {str(pos): d["id"] for pos, d in enumerate(cases, start=1)}
    mapping_path.parent.mkdir(parents=True, exist_ok=True)
    mapping_path.write_text(
        json.dumps({"seed": args.seed, "source": args.dataset.name,
                    "order": mapping}, indent=2),
        encoding="utf-8",
    )

    print(f"worksheet: {args.worksheet} ({len(cases)} cases, gold stripped)")
    if several_jobs:
        print(f"left out:  {several_jobs} about several Jobs (no label needed)")
    print(f"mapping:   {mapping_path} (keep private until diff time)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
