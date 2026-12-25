"""The labelling page as it is used: clicks and typing, down to the file.

label_page_person.js stands in for the browser and the person. It runs the
page's own scripts against the real program, so these tests see what the
founder would see, and what ends up in the file. What they are about: an
answer is stored only when it was given, nothing typed goes missing without a
word, and every note that waits comes up.

Everything here is filler; nothing comes from a real note.
"""

from __future__ import annotations

import base64
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "evals" / "extraction" / "tools"))

import sheet_import  # noqa: E402
from test_label_page import GOLD, Page, context, lines, record, write_set  # noqa: E402
from test_label_page import clean  # noqa: E402, F401 - an autouse fixture: keeps the real private root out
from test_label_page_sheet import book, choices, inbox_lines  # noqa: E402

NODE = shutil.which("node")
PERSON = Path(__file__).with_name("label_page_person.js")
PV, TASK = "potential_variation", "task"
NO_NO = (("pick", PV, "no"), ("pick", TASK, "no"))
SCRUBBED = ("tick", "已经换掉了")
LATER = "先存着，以后再答"


@pytest.fixture(autouse=True)
def node_is_there():
    if NODE is None:
        missing = pytest.fail if os.environ.get("CI") else pytest.skip
        missing("node is needed to run the page's scripts")


@pytest.fixture
def root(tmp_path) -> Path:
    folder = tmp_path / "private"
    folder.mkdir()
    return folder


@pytest.fixture
def opened(root):
    """The program, started on a set with these notes."""
    running: list[Page] = []

    def start(*rows: dict) -> Page:
        write_set(root, list(rows))
        running.append(Page(root))
        return running[-1]

    yield start
    for page in running:
        page.stop()


def use(page: Page, *steps: tuple) -> SimpleNamespace:
    """Open the page and do the steps: the screen after each, what the page
    asked and sent, and in the end which answers are marked."""
    told = {"url": f"http://127.0.0.1:{page.port}", "token": page.server.token, "steps": steps}
    done = subprocess.run(
        [NODE, str(PERSON)], input=json.dumps(told), capture_output=True, encoding="utf-8",
        timeout=60,
    )
    assert done.returncode == 0, done.stderr
    seen = json.loads(done.stdout)
    assert not seen["locked"]
    return SimpleNamespace(screen=seen["screens"][-1], **seen)


def waiting(number: int, **ctx) -> dict:
    """A saved note without answers; nothing known but its time and Job."""
    row = record(number, gold=None)
    row["context"] = context(**{"people": [], **ctx})
    return row


def facts(row: dict) -> list[tuple[str, str]] | None:
    gold = row["gold"]
    return None if gold is None else [(f["type"], f["summary"]) for f in gold["facts"]]


def new_note(text: str = "filler typed in") -> tuple:
    return (
        ("click", "＋ 加一条记录"),
        ("fill", "utterance", text),
        ("fill", "language", "en"),
        SCRUBBED,
        ("fill", "time", "2026-12-12T08:30"),
        ("fill", "job", "JOB-FILLER"),
    )


# ---- answering -----------------------------------------------------------------------


def test_nothing_is_chosen_before_the_founder_chooses(opened, root):
    page = opened(waiting(1))
    seen = use(page, ("click", "保存"))
    assert seen.on == []
    assert "第 1 个问题还没答" in seen.screen and "第 2 个问题还没答" in seen.screen
    assert lines(root) == [waiting(1)]


def test_what_the_founder_answers_is_what_the_file_holds(opened, root):
    page = opened(waiting(1), waiting(2), waiting(3))
    seen = use(
        page,
        ("pick", PV, "no"), ("pick", TASK, "yes"), ("write", TASK, "first thing\n\n second  thing "),
        ("click", "保存，下一条"),
        ("pick", TASK, "no"), ("pick", PV, "yes"), ("write", PV, "a change"),
        ("click", "保存，下一条"),
        *NO_NO, ("click", "保存"),
    )
    assert "现在是 2 个" in seen.screens[3]
    assert "已保存 R-0001。这是下一条。" in seen.screens[4] and "记录 R-0002" in seen.screens[4]
    assert "放进来的都答完了" in seen.screen
    assert [facts(row) for row in lines(root)] == [
        [(TASK, "first thing"), (TASK, "second thing")], [(PV, "a change")], [],
    ]
    assert {row["gold"]["scope"] for row in lines(root)} == {"tasks_and_variations"}
    # Nothing but the label has changed.
    assert [{**row, "gold": None} for row in lines(root)] == [waiting(1), waiting(2), waiting(3)]


def test_a_changed_mind_counts(opened, root):
    page = opened(waiting(1))
    use(page, ("pick", PV, "yes"), ("write", PV, "not after all"), ("pick", PV, "no"),
        ("pick", TASK, "no"), ("click", "保存"))
    assert facts(lines(root)[0]) == []


def test_what_to_fix_is_said_in_chinese_and_follows_what_is_typed(opened, root):
    page = opened(waiting(1))
    seen = use(
        page,
        ("pick", PV, "yes"), ("pick", TASK, "yes"), ("write", TASK, "same  thing\nSame thing"),
        ("click", "保存"),
        ("write", PV, "a change"), ("write", TASK, "same thing\nanother"),
    )
    assert "第 1 个问题答了“有”，写一句是什么" in seen.screens[4]
    assert "第 2 个问题里有两行一样" in seen.screens[4]
    assert "先改这些" not in seen.screen
    assert lines(root) == [waiting(1)]


def test_the_background_a_note_came_with_is_on_the_screen(opened):
    known = context(suppliers=["Filler Supplies"], locations=["Filler Room"], notes="filler background")
    seen = use(opened({**waiting(1), "context": known}))
    for line in ("Person-Filler-QZ（plumbing）", "供应商：Filler Supplies", "位置：Filler Room",
                 "其他背景：filler background", "按上面的原话答"):
        assert line in seen.screen


def test_a_note_without_background_mentions_none(opened):
    assert "背景" not in use(opened(waiting(1))).screen


def test_an_answered_note_is_corrected_in_place(opened, root):
    page = opened(record(1), waiting(2))
    seen = use(
        page,
        ("open", "R-0001"), ("pick", PV, "yes"), ("write", PV, "a change"), ("click", "保存"),
    )
    assert "还标过 1 件别的事" in seen.screens[1] and "还标过细节" in seen.screens[1]
    assert "已保存 R-0001。" in seen.screen and "记录 R-0001" in seen.screen
    task, delivery = GOLD["facts"]
    assert lines(root)[0]["gold"]["facts"] == [
        delivery, {"type": PV, "summary": "a change", "attrs": {}}, task,
    ]


# ---- clicks that were not meant ---------------------------------------------------------


def test_a_double_click_saves_a_new_note_once(opened, root):
    use(opened(), *new_note(), *NO_NO, ("double-click", "保存"))
    assert [row["id"] for row in lines(root)] == ["R-0001"]


def test_the_second_click_does_nothing_to_the_next_note(opened, root):
    page = opened(waiting(1), waiting(2))
    seen = use(
        page,
        *NO_NO, ("click", "保存，下一条"),
        ("pick", PV, "no", "at-once"), ("click", "保存", "at-once"),
    )
    assert "记录 R-0002" in seen.screen
    assert seen.on == [] and "先改这些" not in seen.screen
    assert [facts(row) for row in lines(root)] == [[], None]


def test_nothing_can_be_typed_while_a_save_is_under_way(opened):
    page = opened(waiting(1), waiting(2))
    seen = use(page, *NO_NO, ("click", "保存，下一条"))
    [save] = [request for request in seen.sent if request["method"] == "PUT"]
    assert (save["locked"], save["mark"]) == (True, "正在保存…")
    assert "正在保存" not in seen.screen


# ---- not sure yet -----------------------------------------------------------------------


def test_skipping_goes_round_and_stores_nothing(opened, root):
    page = opened(waiting(1), waiting(2), waiting(3))
    seen = use(page, *[("click", "先跳过")] * 3)
    assert [f"记录 R-000{n}" in screen for n, screen in zip((1, 2, 3, 1), seen.screens)] == [True] * 4
    assert [row["gold"] for row in lines(root)] == [None] * 3


def test_a_new_note_can_wait_with_one_answer_missing(opened, root):
    page = opened()
    half = (*new_note(), ("pick", PV, "yes"), ("write", PV, "half an answer"))
    seen = use(page, *half, ("reply", False), ("click", LATER))
    assert seen.asked == ["只存这条记录，刚才答的不存，以后重新答。好吗？"]
    assert "[half an answer]" in seen.screen and lines(root) == []

    seen = use(page, *half, ("click", LATER))
    [saved] = lines(root)
    assert (saved["utterance"], saved["gold"]) == ("filler typed in", None)
    assert "还没答，什么时候答都行" in seen.screen
    assert seen.on == []


def test_a_new_note_can_wait_without_any_answer(opened, root):
    seen = use(opened(), *new_note(), ("click", LATER))
    assert seen.asked == []
    assert [row["gold"] for row in lines(root)] == [None]


def test_a_correction_to_the_note_can_be_kept_without_answers(opened, root):
    page = opened(waiting(1))
    use(
        page,
        ("click", "改原话、时间、工地"), ("fill", "job", "JOB-OTHER"), ("click", "收起"),
        ("pick", PV, "no"), ("click", LATER),
    )
    [saved] = lines(root)
    assert (saved["context"]["job"], saved["gold"]) == ({"name": "JOB-OTHER"}, None)


def test_a_note_about_several_jobs_needs_no_answers(opened, root):
    page = opened(waiting(1))
    seen = use(
        page,
        ("click", "保存"), ("click", "改原话、时间、工地"),
        ("place", "说的是好几个工地（这种不算进正式测试）"), ("click", "保存"),
    )
    assert "个问题还没答" in seen.screens[1] and "个问题还没答" not in seen.screens[3]
    [saved] = lines(root)
    assert (saved["meta"]["routing_case"], saved["gold"]) == ("multi_job", None)


# ---- nothing left out, nothing lost --------------------------------------------------------


def test_a_note_with_a_problem_comes_up_too(opened, root):
    problem = waiting(1)
    del problem["meta"]["privacy"]
    page = opened(problem)
    seen = use(page, SCRUBBED, *NO_NO, ("click", "保存"))
    assert "还有 1 条没答" in seen.screens[0]
    assert "记录 R-0001" in seen.screens[0] and "文件里这条现在有问题" in seen.screens[0]
    assert facts(lines(root)[0]) == []


@pytest.mark.parametrize("typed", ["0026-12-12T08:30", "20261-12-12T08:30"])
def test_a_year_that_cannot_be_right_is_caught_before_saving(opened, root, typed):
    seen = use(opened(), *new_note(), ("fill", "time", typed), *NO_NO, ("click", "保存"))
    assert "年份不对" in seen.screen
    assert "." not in seen.screen.split("时区")[-1].split("\n")[0]
    assert lines(root) == []


def test_what_was_typed_stays_when_it_cannot_be_saved(opened, root):
    page = opened(waiting(1))
    path = root / "dataset.heldout.jsonl"
    path.write_text(path.read_text(encoding="utf-8") + "\n", encoding="utf-8")  # changed elsewhere
    seen = use(page, ("pick", PV, "no"), ("pick", TASK, "yes"), ("write", TASK, "typed text"),
               ("click", "保存"))
    assert "没保存：" in seen.screen and "被别的程序改过" in seen.screen
    assert "[typed text]" in seen.screen and f"pick-{TASK}-yes" in seen.on


# ---- rows of a spreadsheet ----------------------------------------------------------------


def test_after_an_import_its_first_row_comes_up(opened, root):
    page = opened(waiting(1))
    seen = use(
        page,
        ("click", "从表格导入"),
        ("file", "filler.xlsx", base64.b64encode(book()).decode("ascii")),
        ("click", "先看看会导入什么"), ("tick", "没经过 AI"), ("click", "导入 2 条"),
    )
    assert "[sheet-note-qz one]" in seen.screen and "这是第一条" in seen.screen
    assert [item["status"] for item in inbox_lines(root)] == ["waiting", "waiting"]


def test_a_row_that_is_not_wanted_gives_way_to_the_next_one(opened, root):
    page = opened(waiting(1))
    page.call("POST", "/api/sheet/import", choices())
    seen = use(page, ("open", "表格第 2 行"), ("click", "不要这条"),
               ("pick", PV, "no", "at-once"))
    assert "[sheet-note-qz two" in seen.screen and "这是下一条" in seen.screen
    assert seen.on == []
    assert [item["status"] for item in inbox_lines(root)] == ["set_aside", "waiting"]


def test_a_row_can_be_put_in_first_and_answered_later(opened, root):
    page = opened()
    page.call("POST", "/api/sheet/import", choices())
    seen = use(
        page,
        ("fill", "utterance", "names swapped"), SCRUBBED, ("pick", PV, "no"),
        ("click", LATER),
    )
    [saved] = lines(root)
    assert (saved["utterance"], saved["gold"]) == ("names swapped", None)
    assert "[sheet-note-qz two" in seen.screen
    assert [item["status"] for item in inbox_lines(root)] == ["saved", "waiting"]


def test_a_saved_row_does_not_come_up_again_even_if_the_list_cannot_be_written(
    opened, root, monkeypatch
):
    page = opened()
    page.call("POST", "/api/sheet/import", choices())
    write = sheet_import.replace_text

    def locked(*_args):
        raise PermissionError("locked")

    row = (SCRUBBED, *NO_NO)
    monkeypatch.setattr(sheet_import, "replace_text", locked)
    seen = use(page, *row, ("click", "保存，下一条"))
    assert "表格第 2 行已经存成 R-0001" in seen.screen
    assert "表格里的记录：还有 1 条" in seen.screen
    assert [item["status"] for item in inbox_lines(root)] == ["waiting", "waiting"]

    # The next row brings the list up to date.
    monkeypatch.setattr(sheet_import, "replace_text", write)
    use(page, ("fill", "job", "JOB-FILLER"), ("fill", "time", "2026-12-12T08:30"), *row,
        ("click", "保存"))
    assert [row["id"] for row in lines(root)] == ["R-0001", "R-0002"]
    assert [(item["status"], item["saved_as"]) for item in inbox_lines(root)] == [
        ("saved", "R-0001"), ("saved", "R-0002"),
    ]


# ---- the first start ------------------------------------------------------------------------


def test_a_set_starts_with_four_ticks(root):
    page = Page(root)
    try:
        ticks = [("tick", words) for words in ("真实的", "事后回忆", "原话照抄", "AI 没看过")]
        seen = use(page, *ticks, ("click", "开始"))
    finally:
        page.stop()
    assert "还没有记录" in seen.screen
    assert lines(root) == []
    assert (root / "dataset.heldout.manifest.json").exists()
