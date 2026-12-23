#!/usr/bin/env python3
"""Lay one run out for hand-scoring: scoring_sheets.md (runner-spec.md).

Rendering only. Nothing here compares the model with the gold labels or
counts anything: v0.1 scoring is the founder's, by hand (annotation-schema
v0.1 §9).
"""

from __future__ import annotations

import json
import textwrap

RUN_NOTES = {
    "baseline": "Quotes real site notes and labels. Keep this file private.",
    "development": (
        "Calibration only: it says nothing about notes the design has not "
        "seen. Quotes real site notes and labels. Keep this file private."
    ),
    "smoke": "Made-up cases, to check that the tool runs. Not evidence.",
}

LEGEND = """\
For each case, tick what matches, then fill in the counts.

- captured 抓到了 / missed 漏了 / captured, wrong type 抓到了但归错类
- hallucinated 凭空多出来的（原话里没有）
- attr-wrong 抓到了但细节错：person 人, trade 工种, time 时间, location 地点
"""

TALLY = """\
**Tally**

- captured: ___
- missed: ___
- captured, wrong type: ___
- hallucinated: ___
- attr-wrong: person ___ | trade ___ | time ___ | location ___
- missed and commercially important (variations first): ___
- note: ___
"""


def one_line(value: object) -> str:
    if isinstance(value, str):
        return " ".join(value.split())
    return json.dumps(value, ensure_ascii=False)


def attr_text(value: object) -> str:
    """Gold writes {"v", "support"}; a model may write anything."""
    if isinstance(value, dict) and "v" in value:
        text = "(not known)" if value["v"] is None else one_line(value["v"])
        return f"{text} ({value['support']})" if value.get("support") else text
    return one_line(value)


def fact_lines(fact: object) -> list[str]:
    if not isinstance(fact, dict):
        return [f"- [ ] {one_line(fact)}"]
    head = one_line(fact.get("type", "(no type)"))
    lines = [f"- [ ] **{head}**: {one_line(fact.get('summary', '(no summary)'))}"]
    rest = {k: v for k, v in fact.items() if k not in ("type", "summary", "attrs")}
    attrs = fact.get("attrs", {})
    rest.update(attrs if isinstance(attrs, dict) else {"attrs": attrs})
    lines += [f"  - {name}: {attr_text(value)}" for name, value in rest.items()]
    return lines


def fact_block(title: str, facts: list) -> list[str]:
    lines = [f"**{title}: {len(facts)}**", ""]
    for fact in facts:
        lines += fact_lines(fact)
    return [*lines, ""] if facts else lines


def case_sheet(number: int, case: dict, row: dict) -> str:
    context = case["context"]
    job = context.get("job") or {}
    lines = [
        f"## {number}. {case['id']}",
        "",
        "**Utterance**",
        "",
        *(f"> {line}" for line in case["utterance"].splitlines()),
        "",
        f"- time: {context['reference_time']}",
        f"- job: {job.get('name', 'unassigned')}",
    ]
    for key in ("people", "suppliers", "locations", "notes"):
        if context.get(key):
            lines.append(f"- {key}: {one_line(context[key])}")
    lines += ["", *fact_block("Gold", case["gold"]["facts"])]

    must_not = case["gold"].get("must_not_infer")
    if must_not:
        lines += ["Must not infer:", "", *(f"- {one_line(m)}" for m in must_not), ""]

    if "error" in row:
        lines += [f"**Model: no usable answer** ({row['error']})", ""]
        if row["model_output"]:
            raw = textwrap.indent(row["model_output"], "    ", lambda _: True)
            lines += [raw, ""]
    else:
        lines += fact_block("Model", row["model_output"]["facts"])

    return "\n".join([*lines, TALLY, "---", ""])


def render_sheets(name: str, meta: dict, cases: list[dict], rows: list[dict]) -> str:
    header = [
        f"# Scoring sheets: {name}",
        "",
        RUN_NOTES[meta["run"]],
        "",
        f"- model: {meta['provider']} / {meta['model']}",
        f"- prompt: {meta['prompt_version']}",
        f"- dataset: {meta['dataset_version']}",
        f"- cases: {len(rows)}, of which {meta['cases_with_error']} with no usable answer",
        "",
        LEGEND,
        "---",
        "",
    ]
    sheets = [
        case_sheet(number, case, row)
        for number, (case, row) in enumerate(zip(cases, rows, strict=True), start=1)
    ]
    return "\n".join([*header, *sheets])
