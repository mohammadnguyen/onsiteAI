#!/usr/bin/env python3
"""Lay one run out for hand-scoring: scoring_sheets.md (runner-spec.md).

Rendering only. Nothing here compares the model with the gold labels; it says
how many facts each of them holds. v0.1 scoring is the founder's, by hand
(annotation-schema v0.1 §9).
"""

from __future__ import annotations

import json
import textwrap

from validate_dataset import GOLD_SCOPES, TYPES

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

# Added when a label covers only some types (annotation-schema-v0.2 §4.2).
SCOPED_LEGEND = """\
Where a label covers only tasks and possible variations, the model's plain facts
are listed apart. One is wrong only if the note does not say it. A task or a
variation found only among them counts as captured, wrong type.
Variations and tasks are counted apart. A wrong type goes on the line of the
type the label gives, something hallucinated on the line of the model's type.
Each line starts with how many the label and the model hold. Found (recall) is
captured / label, right (precision) is captured / model.
只标了变更和待办的记录，AI 写的普通情况另外列出：原话里没有的才算错。
变更或待办只出现在那里面的，算抓到了但归错类。
变更和待办分开数：归错类的记在标注写的那一类，凭空多出来的记在 AI 写的那一类。
每行开头是标注（label）和 AI（model）各有几个。找到多少 = 抓到的 ÷ 标注的；
写对多少 = 抓到的 ÷ AI 写的。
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

SCOPED_TALLY = """\
**Tally (tasks and possible variations only)**

{lines}
- plain facts the note does not say: ___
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


def fact_lines(fact: object, box: str = "- [ ]") -> list[str]:
    if not isinstance(fact, dict):
        return [f"{box} {one_line(fact)}"]
    head = one_line(fact.get("type", "(no type)"))
    lines = [f"{box} **{head}**: {one_line(fact.get('summary', '(no summary)'))}"]
    rest = {k: v for k, v in fact.items() if k not in ("type", "summary", "attrs")}
    attrs = fact.get("attrs", {})
    rest.update(attrs if isinstance(attrs, dict) else {"attrs": attrs})
    lines += [f"  - {name}: {attr_text(value)}" for name, value in rest.items()]
    return lines


def fact_block(title: str, facts: list, box: str = "- [ ]") -> list[str]:
    lines = [f"**{title}: {len(facts)}**", ""]
    for fact in facts:
        lines += fact_lines(fact, box)
    return [*lines, ""] if facts else lines


def unlabelled_types(gold: dict) -> set[str]:
    """The types of fact this label says nothing about."""
    return TYPES - GOLD_SCOPES.get(gold.get("scope"), TYPES)


def split_facts(facts: list, unlabelled: set[str]) -> tuple[list, list]:
    """A model's facts: those the label can judge, and those it cannot."""
    judged: list = []
    apart: list = []
    for fact in facts:
        kind = fact.get("type") if isinstance(fact, dict) else None
        away = isinstance(kind, str) and kind in unlabelled
        (apart if away else judged).append(fact)
    return judged, apart


def scoped_tally(label: list, model: list, kinds: set[str]) -> str:
    def held(facts: list, kind: str) -> int:
        return sum(isinstance(f, dict) and f.get("type") == kind for f in facts)

    lines = [
        f"- {kind} (label {held(label, kind)}, model {held(model, kind)}): "
        "captured ___ | missed ___ | wrong type ___ | hallucinated ___"
        for kind in sorted(kinds)
    ]
    return SCOPED_TALLY.format(lines="\n".join(lines))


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
    unlabelled = unlabelled_types(case["gold"])
    lines += ["", *fact_block("Gold", case["gold"]["facts"])]

    must_not = case["gold"].get("must_not_infer")
    if must_not:
        lines += ["Must not infer:", "", *(f"- {one_line(m)}" for m in must_not), ""]

    judged: list = []
    if "error" in row:
        lines += [f"**Model: no usable answer** ({row['error']})", ""]
        if row["model_output"]:
            raw = textwrap.indent(row["model_output"], "    ", lambda _: True)
            lines += [raw, ""]
    else:
        judged, apart = split_facts(row["model_output"]["facts"], unlabelled)
        lines += fact_block("Model", judged)
        if apart:
            lines += fact_block("Model, plain facts (not labelled)", apart, "-")

    tally = TALLY
    if unlabelled:
        tally = scoped_tally(case["gold"]["facts"], judged, TYPES - unlabelled)
    return "\n".join([*lines, tally, "---", ""])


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
        *([SCOPED_LEGEND] if any(unlabelled_types(c["gold"]) for c in cases) else []),
        "---",
        "",
    ]
    sheets = [
        case_sheet(number, case, row)
        for number, (case, row) in enumerate(zip(cases, rows, strict=True), start=1)
    ]
    return "\n".join([*header, *sheets])
