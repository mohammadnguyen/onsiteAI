"""Bringing the founder's own spreadsheet into the labelling page.

What the import is held to: a spreadsheet row reaches the held-out file only
through the page's normal save, with every check; nothing is labelled on the
way; the console shows ids and counts, never what the sheet says; and an odd
or broken file gets a plain answer instead of a crash.

Every spreadsheet here is built by the test, from filler.
"""

from __future__ import annotations

import base64
import io
import json
import re
import sys
import zipfile
from dataclasses import dataclass
from datetime import date, datetime, time
from pathlib import Path
from xml.sax.saxutils import escape, quoteattr

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "evals" / "extraction" / "tools"))

import label_page  # noqa: E402
import sheet_import  # noqa: E402
import xlsx_read  # noqa: E402
from test_label_page import TODAY, YES, Page, lines, main, note, write_set  # noqa: E402
from test_label_page import clean  # noqa: E402, F401 - an autouse fixture: keeps the real private root out
from validate_dataset import known_files, validate_file  # noqa: E402

MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
DOC_RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG_RELS = "http://schemas.openxmlformats.org/package/2006/relationships"
EPOCH = datetime(1899, 12, 30)
NOV_3 = datetime(2026, 11, 3, 7, 30)
REAL_OFFSET = sheet_import.local_offset  # the page tests below swap it for a fixed one

# Stand-ins for what a real spreadsheet holds. None may reach the console.
SHEET_TEXT = "sheet-note-qz"
SHEET_JOB = "SHEET-JOB-QZ"
SHEET_PERSON = "Sheet-Person-QZ"
SHEET_PAGE = "Sheet-Page-QZ"


# ---- building spreadsheets -----------------------------------------------------------


def serial(moment: datetime | date) -> float:
    """Excel's count of days for a date or a date and time."""
    if not isinstance(moment, datetime):
        moment = datetime.combine(moment, time())
    return (moment - EPOCH).total_seconds() / 86_400


@dataclass(frozen=True)
class Fmt:
    """A number cell with a number format: a built-in id or a format code."""

    value: float
    code: int | str


@dataclass(frozen=True)
class Raw:
    """A cell written as given; {ref} becomes its reference."""

    xml: str


def column_letter(index: int) -> str:
    name = ""
    n = index + 1
    while n:
        n, rest = divmod(n - 1, 26)
        name = chr(65 + rest) + name
    return name


def make_xlsx(*sheets: tuple[str, list], date1904: bool = False, inline: bool = False) -> bytes:
    """A small workbook. Each sheet is (name, rows); each row a list of cells,
    or (row number, cells) to leave rows out. A cell is str for text, bool,
    int or float for a number, Fmt, Raw, or None for an empty cell."""
    strings: list[str] = []
    styles: list[int] = [0]  # the number format of each cell style; 0 is General
    codes: dict[str, int] = {}

    def style_for(code: int | str) -> int:
        number = codes.setdefault(code, 164 + len(codes)) if isinstance(code, str) else code
        if number not in styles:
            styles.append(number)
        return styles.index(number)

    def cell(ref: str, value: object) -> str:
        if value is None:
            return ""
        if isinstance(value, Raw):
            return value.xml.format(ref=ref)
        if isinstance(value, bool):
            return f'<c r="{ref}" t="b"><v>{int(value)}</v></c>'
        if isinstance(value, (int, float)):
            return f'<c r="{ref}"><v>{value!r}</v></c>'
        if isinstance(value, Fmt):
            return f'<c r="{ref}" s="{style_for(value.code)}"><v>{value.value!r}</v></c>'
        if inline:
            return f'<c r="{ref}" t="inlineStr"><is><t xml:space="preserve">{escape(value)}</t></is></c>'
        if value not in strings:
            strings.append(value)
        return f'<c r="{ref}" t="s"><v>{strings.index(value)}</v></c>'

    sheet_parts = []
    for _, rows in sheets:
        body = []
        number = 0
        for row in rows:
            number, cells = row if isinstance(row, tuple) else (number + 1, row)
            refs = "".join(cell(f"{column_letter(i)}{number}", value) for i, value in enumerate(cells))
            body.append(f'<row r="{number}">{refs}</row>')
        sheet_parts.append(f'<worksheet xmlns="{MAIN}"><sheetData>{"".join(body)}</sheetData></worksheet>')

    entries = "".join(
        f'<sheet name={quoteattr(name)} sheetId="{i + 1}" r:id="rId{i + 1}"/>'
        for i, (name, _) in enumerate(sheets)
    )
    pr = '<workbookPr date1904="1"/>' if date1904 else ""
    workbook = f'<workbook xmlns="{MAIN}" xmlns:r="{DOC_RELS}">{pr}<sheets>{entries}</sheets></workbook>'
    count = len(sheets)
    links = "".join(
        f'<Relationship Id="rId{i + 1}" Type="{DOC_RELS}/worksheet" Target="worksheets/sheet{i + 1}.xml"/>'
        for i in range(count)
    )
    links += f'<Relationship Id="rId{count + 1}" Type="{DOC_RELS}/sharedStrings" Target="sharedStrings.xml"/>'
    links += f'<Relationship Id="rId{count + 2}" Type="{DOC_RELS}/styles" Target="styles.xml"/>'
    formats = "".join(f'<numFmt numFmtId="{n}" formatCode={quoteattr(code)}/>' for code, n in codes.items())
    xfs = "".join(f'<xf numFmtId="{n}"/>' for n in styles)
    texts = "".join(f'<si><t xml:space="preserve">{escape(text)}</t></si>' for text in strings)
    parts = {
        "_rels/.rels": (
            f'<Relationships xmlns="{PKG_RELS}"><Relationship Id="rId1" '
            f'Type="{DOC_RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>'
        ),
        "xl/workbook.xml": workbook,
        "xl/_rels/workbook.xml.rels": f'<Relationships xmlns="{PKG_RELS}">{links}</Relationships>',
        "xl/sharedStrings.xml": f'<sst xmlns="{MAIN}">{texts}</sst>',
        "xl/styles.xml": (
            f'<styleSheet xmlns="{MAIN}"><numFmts>{formats}</numFmts>'
            f"<cellXfs>{xfs}</cellXfs></styleSheet>"
        ),
    }
    for i, part in enumerate(sheet_parts, start=1):
        parts[f"xl/worksheets/sheet{i}.xml"] = part
    return zip_of(parts)


def zip_of(parts: dict[str, str]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, content in parts.items():
            archive.writestr(name, content)
    return buffer.getvalue()


def by_hand(rows: str, *, strings: str = "", workbook: str | None = None,
            links: str | None = None, extra: dict[str, str] | None = None) -> bytes:
    """A workbook from given parts, for shapes make_xlsx does not make. Its
    links are absolute and its shared texts sit at a non-default path."""
    parts = {
        "_rels/.rels": (
            f'<Relationships xmlns="{PKG_RELS}"><Relationship Id="r1" '
            f'Type="{DOC_RELS}/officeDocument" Target="/xl/workbook.xml"/></Relationships>'
        ),
        "xl/workbook.xml": workbook or (
            f'<workbook xmlns="{MAIN}" xmlns:r="{DOC_RELS}"><sheets>'
            '<sheet name="Hand" sheetId="1" r:id="s1"/></sheets></workbook>'
        ),
        "xl/_rels/workbook.xml.rels": links or (
            f'<Relationships xmlns="{PKG_RELS}">'
            f'<Relationship Id="s1" Type="{DOC_RELS}/worksheet" Target="/xl/worksheets/a.xml"/>'
            f'<Relationship Id="t1" Type="{DOC_RELS}/sharedStrings" Target="texts/strings.xml"/>'
            "</Relationships>"
        ),
        "xl/worksheets/a.xml": f'<worksheet xmlns="{MAIN}"><sheetData>{rows}</sheetData></worksheet>',
        "xl/texts/strings.xml": f'<sst xmlns="{MAIN}">{strings}</sst>',
    }
    parts.update(extra or {})
    return zip_of(parts)


def only_sheet(data: bytes) -> xlsx_read.Sheet:
    [sheet] = xlsx_read.read_xlsx(data)
    return sheet


def shown(sheet: xlsx_read.Sheet) -> dict[int, list[str]]:
    return {number: [xlsx_read.cell_text(c) for c in cells] for number, cells in sheet.rows}


# ---- reading a spreadsheet ------------------------------------------------------------


def test_text_numbers_and_flags_are_read_by_row_and_column():
    sheet = only_sheet(make_xlsx(("Filler", [
        ["text-qz", 3, 2.5, True],
        (4, [None, "  ", "after a gap"]),  # a blank cell is an empty one
        (6, [Raw('<c r="{ref}" t="e"><v>#N/A</v></c>'), Raw('<c r="{ref}" t="str"><v>from a formula</v></c>')]),
    ])))
    assert (sheet.name, sheet.hidden, sheet.width) == ("Filler", False, 4)
    assert shown(sheet) == {
        1: ["text-qz", "3", "2.5", "TRUE"],
        4: ["", "", "after a gap"],
        6: ["#N/A", "from a formula"],
    }
    assert [c.kind for c in sheet.rows[0][1]] == ["text", "number", "number", "bool"]


def test_text_written_into_the_cell_itself_is_read_too():
    sheet = only_sheet(make_xlsx(("Filler", [["inline-qz", "两行\n文字"]]), inline=True))
    assert shown(sheet) == {1: ["inline-qz", "两行\n文字"]}


def test_dates_and_times_follow_the_number_format():
    cells = only_sheet(make_xlsx(("Filler", [[
        Fmt(serial(NOV_3), 22),  # built in: date and time
        Fmt(serial(NOV_3.date()), 14),  # built in: date
        Fmt(serial(NOV_3) % 1, 20),  # built in: time
        Fmt(serial(NOV_3), "d/mm/yyyy h:mm"),
        Fmt(serial(NOV_3.date()), 'yyyy"年"m"月"d"日"'),
        Fmt(serial(NOV_3) % 1, "[h]:mm"),
        Fmt(serial(NOV_3), "0.00"),  # a plain number
        Fmt(serial(NOV_3) - 1e-7, 22),  # a hair before 07:30 is 07:30
    ]]))).rows[0][1]
    assert [(c.kind, c.value) for c in cells[:6]] == [
        ("datetime", NOV_3),
        ("date", NOV_3.date()),
        ("time", time(7, 30)),
        ("datetime", NOV_3),
        ("date", NOV_3.date()),
        ("time", time(7, 30)),
    ]
    assert cells[6].kind == "number"
    assert cells[7].value == NOV_3
    assert [xlsx_read.cell_text(c) for c in cells[:3]] == ["2026-11-03 07:30", "2026-11-03", "07:30"]


def test_the_1904_calendar_is_followed():
    cells = only_sheet(make_xlsx(("Filler", [[Fmt(0, 14), Fmt(1.5, 22)]]), date1904=True)).rows[0][1]
    assert [c.value for c in cells] == [date(1904, 1, 1), datetime(1904, 1, 2, 12, 0)]


def test_formatted_runs_escapes_and_cells_without_references():
    strings = (
        "<si><r><t>rich </t></r><r><rPr><b/></rPr><t>text</t></r><rPh><t>left out</t></rPh></si>"
        "<si><t>line one_x000D_\nline two_x005F_x0041_</t></si>"
    )
    rows = '<row><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row><row><c><v>7</v></c></row>'
    assert shown(only_sheet(by_hand(rows, strings=strings))) == {
        1: ["rich text", "line one\nline two_x0041_"],
        2: ["7"],
    }


def test_hidden_sheets_are_marked_and_chart_sheets_skipped():
    workbook = (
        f'<workbook xmlns="{MAIN}" xmlns:r="{DOC_RELS}"><sheets>'
        '<sheet name="Shown" sheetId="1" r:id="s1"/>'
        '<sheet name="Chart" sheetId="2" r:id="c1"/>'
        '<sheet name="Kept away" sheetId="3" state="hidden" r:id="s2"/>'
        "</sheets></workbook>"
    )
    links = (
        f'<Relationships xmlns="{PKG_RELS}">'
        f'<Relationship Id="s1" Type="{DOC_RELS}/worksheet" Target="worksheets/a.xml"/>'
        f'<Relationship Id="c1" Type="{DOC_RELS}/chartsheet" Target="chartsheets/c.xml"/>'
        f'<Relationship Id="s2" Type="{DOC_RELS}/worksheet" Target="worksheets/b.xml"/>'
        "</Relationships>"
    )
    data = by_hand(
        '<row r="1"><c r="A1"><v>1</v></c></row>', workbook=workbook, links=links,
        extra={"xl/worksheets/b.xml": f'<worksheet xmlns="{MAIN}"><sheetData/></worksheet>'},
    )
    sheets = xlsx_read.read_xlsx(data)
    assert [(s.name, s.hidden, len(s.rows)) for s in sheets] == [
        ("Shown", False, 1), ("Kept away", True, 0),
    ]


@pytest.mark.parametrize("data, words", [
    (b"", "不是 Excel"),
    (b"plain text, not a spreadsheet", "不是 Excel"),
    (xlsx_read.OLE + b"\0" * 100, ".xls"),
    (zip_of({"notes.txt": "x"}), "不是 Excel"),
])
def test_a_file_that_is_not_a_spreadsheet_is_named_as_such(data, words):
    with pytest.raises(xlsx_read.SheetError) as refused:
        xlsx_read.read_xlsx(data)
    assert words in str(refused.value)


BROKEN_FILES = {
    "cut short": make_xlsx(("F", [["a"]]))[:-40],
    "XML that does not parse": by_hand("<row><c><v>1</v></row>"),
    "a text cell pointing past the shared texts": by_hand('<row><c t="s"><v>5</v></c></row>'),
    "a negative shared text": by_hand('<row><c t="s"><v>-1</v></c></row>', strings="<si><t>x</t></si>"),
    "a DOCTYPE": by_hand("", extra={
        "xl/worksheets/a.xml": f'<!DOCTYPE x [<!ENTITY a "b">]><worksheet xmlns="{MAIN}"/>',
    }),
}


@pytest.mark.parametrize("name", sorted(BROKEN_FILES))
def test_a_broken_file_gets_a_plain_answer(name):
    with pytest.raises(xlsx_read.SheetError) as refused:
        xlsx_read.read_xlsx(BROKEN_FILES[name])
    assert "读不了" in str(refused.value) or "不是 Excel" in str(refused.value)


def test_a_part_too_big_or_a_sheet_too_long_is_refused(monkeypatch):
    monkeypatch.setattr(xlsx_read, "MAX_ROWS", 2)
    with pytest.raises(xlsx_read.SheetError, match="太长"):
        xlsx_read.read_xlsx(make_xlsx(("F", [["a"], ["b"], ["c"]])))
    monkeypatch.setattr(xlsx_read, "MAX_PART", 100)
    with pytest.raises(xlsx_read.SheetError, match="太大"):
        xlsx_read.read_xlsx(make_xlsx(("F", [["x" * 500]])))


# ---- from rows to waiting items -------------------------------------------------------


@pytest.mark.parametrize("text, expected", [
    ("2026-11-03 07:30", (date(2026, 11, 3), time(7, 30))),
    ("2026-11-03T07:30:15", (date(2026, 11, 3), time(7, 30, 15))),
    ("2026/11/3", (date(2026, 11, 3), None)),
    ("3/11/2026 7:30pm", (date(2026, 11, 3), time(19, 30))),
    ("03.11.26", (date(2026, 11, 3), None)),
    ("3-11-2026 7.30 a.m.", (date(2026, 11, 3), time(7, 30))),
    ("2026年11月3日 下午3点半", (date(2026, 11, 3), time(15, 30))),
    ("２０２６－１１－０３　０７：３０", (date(2026, 11, 3), time(7, 30))),
    ("7:30", (None, time(7, 30))),
    ("19:05", (None, time(19, 5))),
    ("7am", (None, time(7, 0))),
    ("12am", (None, time(0, 0))),
    ("12pm", (None, time(12, 0))),
    ("中午1点", (None, time(13, 0))),
    ("早上6点15分", (None, time(6, 15))),
    ("31/02/2026", None),
    ("2026-13-01", None),
    ("1999-12-31", None),
    ("25:00", None),
    ("13pm", None),
    ("7", None),
    ("next Monday", None),
    ("3/11/2026 sometime", None),
    ("3/11", None),
])
def test_dates_and_times_written_as_text(text, expected):
    assert sheet_import.from_text(text) == expected


def test_plain_numbers_count_as_excel_days_only_when_they_can_be():
    assert sheet_import.from_number(0.3125) == (None, time(7, 30))
    assert sheet_import.from_number(serial(NOV_3)) == (date(2026, 11, 3), time(7, 30))
    assert sheet_import.from_number(serial(NOV_3.date())) == (date(2026, 11, 3), None)
    assert sheet_import.from_number(12) is None
    assert sheet_import.from_number(20261103) is None


@pytest.mark.parametrize("text, lang", [
    ("Tom 明天来", "mixed"), ("明天来", "zh"), ("Delivery at 7", "en"),
    ("A栋窗户", "zh"), ("OK 收到", "mixed"), ("2 x 3", "en"),
])
def test_the_language_is_guessed_from_the_characters(text, lang):
    assert sheet_import.guess_lang(text) == lang


def fixed_offset(_moment: datetime) -> str:
    return "+11:00"


def test_rows_become_waiting_items_as_the_founder_chose():
    [sheet] = xlsx_read.read_xlsx(make_xlsx(("Filler", [
        ["Site notes, a title above the titles"],
        ["日期", "时间", "原话", "工地", "人员"],
        [Fmt(serial(NOV_3.date()), 14), Fmt(0.3125, 20), "note one qz", "JOB-QZ", "Ann-QZ, Bob-QZ、Cy-QZ"],
        [Fmt(serial(NOV_3), 22), None, "note  two\nqz 明天", None, None],  # date and time in one cell
        ["3/11/2026", "sometime", "note three qz", None, None],  # a time that cannot be read
        [None, None, None, "JOB-QZ", None],  # no note: left out
        [None, None, "note one  qz", None, None],  # row 3 again, spaces aside
        [None, None, "already noted qz", None, None],  # already a note
    ])))
    mapping = sheet_import.Mapping(
        0, 2, {"date": 0, "time": 1, "utterance": 2, "job": 3, "people": 4}, "voice_transcript"
    )
    known = {sheet_import.text_key("already  noted qz")}
    planned = sheet_import.plan(sheet, mapping, known, TODAY, fixed_offset)
    first, second, third = planned.items
    assert first == {
        "row": 3, "utterance": "note one qz", "lang": "en", "modality": "voice_transcript",
        "time": "2026-11-03T07:30:00+11:00", "time_text": None, "job": "JOB-QZ",
        "people": ["Ann-QZ", "Bob-QZ", "Cy-QZ"], "suppliers": [], "locations": [], "notes": "",
        "imported_at": "2026-12-13",
    }
    assert (second["row"], second["utterance"], second["lang"]) == (4, "note  two\nqz 明天", "mixed")
    assert (second["time"], second["job"]) == ("2026-11-03T07:30:00+11:00", None)
    assert (third["row"], third["time"], third["time_text"]) == (5, None, "3/11/2026 sometime")
    assert (planned.empty, planned.repeated, planned.already, planned.no_time) == (1, 1, 1, 1)
    assert planned.report()["new"] == 3


def two_sheets() -> list[xlsx_read.Sheet]:
    return xlsx_read.read_xlsx(make_xlsx(("Filler", [["a", "b"], ["c", "d"]]), ("Empty", [])))


GOOD_CHOICE = {"sheet": 0, "header_row": 1, "columns": {"utterance": 0}, "modality": "text"}


def test_good_choices_are_taken():
    assert sheet_import.mapping_from(GOOD_CHOICE, two_sheets()) == sheet_import.Mapping(
        0, 1, {"utterance": 0}, "text"
    )
    no_titles = sheet_import.mapping_from({**GOOD_CHOICE, "header_row": None}, two_sheets())
    assert no_titles.header_row is None


@pytest.mark.parametrize("change", [
    {"sheet": 5}, {"sheet": True}, {"sheet": "0"}, {"sheet": 1},
    {"header_row": 0}, {"header_row": "1"}, {"header_row": True},
    {"columns": []}, {"columns": {"price": 0, "utterance": 0}}, {"columns": {"utterance": 2}},
    {"columns": {"utterance": True}}, {"columns": {"date": 0}}, {"columns": {"utterance": None}},
    {"modality": "fax"},
])
def test_the_founders_choices_are_checked(change):
    with pytest.raises(sheet_import.Problem) as refused:
        sheet_import.mapping_from({**GOOD_CHOICE, **change}, two_sheets())
    assert refused.value.status == 400


def test_the_offset_is_this_computers_on_that_date():
    moment = datetime(2026, 11, 3, 7, 30)
    offset = REAL_OFFSET(moment)
    assert re.fullmatch(r"[+-]\d{2}:\d{2}", offset)
    assert datetime.fromisoformat(f"2026-11-03T07:30:00{offset}").utcoffset() == moment.astimezone().utcoffset()


# ---- the waiting list -------------------------------------------------------------------


def test_the_waiting_list_keeps_the_rows_it_is_done_with(tmp_path):
    inbox = sheet_import.Inbox(tmp_path / "heldout-inbox.jsonl")
    assert inbox.add([]) == [] and not inbox.path.exists()
    rows = [{"row": n, "utterance": f"{text} qz"} for n, text in ((2, "a"), (3, "b"), (4, "c"))]
    assert inbox.add(rows) == ["S-0001", "S-0002", "S-0003"]
    inbox.settle("S-0001", "saved", "R-0007")
    inbox.settle("S-0002", "set_aside")
    with pytest.raises(sheet_import.Problem) as done:
        inbox.settle("S-0001", "set_aside")
    assert done.value.status == 409
    with pytest.raises(sheet_import.Problem) as missing:
        inbox.find("S-0404")
    assert missing.value.status == 404
    assert inbox.clear() == 1
    assert inbox.clear() == 0

    again = sheet_import.Inbox(inbox.path)
    assert [(i["id"], i["status"], i.get("saved_as")) for i in again.items] == [
        ("S-0001", "saved", "R-0007"), ("S-0002", "set_aside", None), ("S-0003", "cleared", None),
    ]
    assert again.keys() == {"a qz", "b qz"}  # a cleared row may come in again
    assert again.counts() == {"waiting": 0, "saved": 1, "set_aside": 1, "cleared": 1}
    assert again.add([{"row": 4, "utterance": "c qz"}]) == ["S-0004"]  # ids are never reused


def test_a_waiting_list_changed_elsewhere_is_not_written_over(tmp_path):
    inbox = sheet_import.Inbox(tmp_path / "heldout-inbox.jsonl")
    inbox.add([{"row": 2, "utterance": "a qz"}])
    elsewhere = inbox.path.read_text(encoding="utf-8") + "\n"
    inbox.path.write_text(elsewhere, encoding="utf-8")
    with pytest.raises(sheet_import.Problem) as refused:
        inbox.settle("S-0001", "saved", "R-0001")
    assert refused.value.status == 409
    assert inbox.path.read_text(encoding="utf-8") == elsewhere


@pytest.mark.parametrize("content", [
    "{inbox-secret-qz\n",
    '{"id": "S-0001", "status": "maybe", "utterance": "inbox-secret-qz"}\n',
    "[1]\n",
    '{"id": "S-0001", "status": "waiting", "utterance": "inbox-secret-qz"}\n' * 2,
])
def test_a_waiting_list_the_page_did_not_write_stops_it(root, content, capsys):
    write_set(root, [])
    (root / "heldout-inbox.jsonl").write_text(content, encoding="utf-8")
    assert main(root) == 2
    err = capsys.readouterr().err
    assert "heldout-inbox.jsonl line" in err
    assert "inbox-secret-qz" not in err


# ---- through the page ------------------------------------------------------------------


@pytest.fixture(autouse=True)
def same_offset_everywhere(monkeypatch):
    monkeypatch.setattr(sheet_import, "local_offset", fixed_offset)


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


def book() -> bytes:
    return make_xlsx((SHEET_PAGE, [
        ["日期时间", "原话", "工地", "人员"],
        [Fmt(serial(NOV_3), 22), f"{SHEET_TEXT} one", SHEET_JOB, SHEET_PERSON],
        [Fmt(serial(NOV_3.date()), 14), f"{SHEET_TEXT} two 明天", None, None],
        [None, None, SHEET_JOB, None],
    ]))


def upload(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def choices(data: bytes | None = None, **changes) -> dict:
    body = {
        "data": upload(book() if data is None else data),
        "sheet": 0,
        "header_row": 1,
        "columns": {"date": 0, "utterance": 1, "job": 2, "people": 3},
        "modality": "text",
        "dry_run": False,
        "confirmed": True,
    }
    body.update(changes)
    return body


def inbox_lines(root_path: Path) -> list[dict]:
    text = (root_path / "heldout-inbox.jsonl").read_text(encoding="utf-8")
    return [json.loads(line) for line in text.splitlines() if line.strip()]


def save_row(running, item_id, **changes):
    return running.call("POST", "/api/cases", {**note(**changes), "from_sheet": item_id})


def test_reading_a_spreadsheet_shows_its_first_rows_and_writes_nothing(started):
    status, body, _ = started.call("POST", "/api/sheet/read", {"data": upload(book())})
    assert status == 200
    [sheet] = body["sheets"]
    assert (sheet["name"], sheet["rows"], sheet["width"], sheet["hidden"]) == (SHEET_PAGE, 4, 4, False)
    assert sheet["first"][0] == [1, ["日期时间", "原话", "工地", "人员"]]
    assert sheet["first"][1] == [2, ["2026-11-03 07:30", f"{SHEET_TEXT} one", SHEET_JOB, SHEET_PERSON]]
    assert sorted(p.name for p in started.root.iterdir()) == [
        "dataset.heldout.jsonl", "dataset.heldout.manifest.json",
    ]


def test_only_the_first_rows_are_sent_back(started):
    rows = [[f"row {n} qz"] for n in range(1, 13)]
    [sheet] = started.call("POST", "/api/sheet/read", {"data": upload(make_xlsx(("F", rows)))})[1]["sheets"]
    assert sheet["rows"] == 12
    assert [number for number, _ in sheet["first"]] == list(range(1, 9))


@pytest.mark.parametrize("dry_run", [True, None, "no"])
def test_a_first_look_writes_nothing(started, dry_run):
    body = choices(dry_run=dry_run)
    if dry_run is None:
        del body["dry_run"]
    status, answer, _ = started.call("POST", "/api/sheet/import", body)
    assert status == 200
    report = answer["report"]
    assert (report["new"], report["empty"], report["already"], report["no_time"]) == (2, 1, 0, 1)
    assert report["first"][0] == {
        "row": 2, "time": "2026-11-03T07:30:00+11:00", "time_text": None,
        "job": SHEET_JOB, "utterance": f"{SHEET_TEXT} one",
    }
    assert report["first"][1]["time_text"] == "2026-11-03"
    assert "cases" not in answer
    assert not (started.root / "heldout-inbox.jsonl").exists()


def test_bringing_rows_in_fills_the_waiting_list_not_the_held_out_set(started):
    status, body, _ = started.call("POST", "/api/sheet/import", choices())
    assert status == 200
    assert body["added"] == ["S-0001", "S-0002"]
    assert lines(started.root) == []
    waiting = body["sheet"]["waiting"]
    assert [(item["id"], item["row"], item["people"]) for item in waiting] == [
        ("S-0001", 2, [SHEET_PERSON]), ("S-0002", 3, []),
    ]
    assert body["sheet"]["counts"] == {"waiting": 2, "saved": 0, "set_aside": 0, "cleared": 0}
    assert [item["status"] for item in inbox_lines(started.root)] == ["waiting", "waiting"]
    path = started.root / "dataset.heldout.jsonl"
    assert validate_file(path, known_files(started.root))[2] == []


@pytest.mark.parametrize("confirmed", [False, None, "yes"])
def test_bringing_rows_in_needs_the_founders_word(started, confirmed):
    status, body, _ = started.call("POST", "/api/sheet/import", choices(confirmed=confirmed))
    assert status == 400
    assert "没经过 AI" in body["errors"][0]
    assert not (started.root / "heldout-inbox.jsonl").exists()


def test_a_choice_the_file_does_not_fit_is_refused(started):
    status, body, _ = started.call("POST", "/api/sheet/import", choices(columns={"date": 0}))
    assert status == 400 and "原话" in body["errors"][0]
    assert started.call("POST", "/api/sheet/import", choices(sheet=1))[0] == 400


def test_a_waiting_row_joins_the_held_out_set_only_when_saved(started):
    started.call("POST", "/api/sheet/import", choices())
    status, body, _ = save_row(started, "S-0001", utterance=f"{SHEET_TEXT} one, names swapped")
    assert (status, body["saved"], body["warnings"]) == (200, "R-0001", [])
    [saved] = lines(started.root)
    assert "from_sheet" not in saved
    assert saved["utterance"] == f"{SHEET_TEXT} one, names swapped"
    assert [item["id"] for item in body["sheet"]["waiting"]] == ["S-0002"]
    first = inbox_lines(started.root)[0]
    assert (first["status"], first["saved_as"]) == ("saved", "R-0001")
    path = started.root / "dataset.heldout.jsonl"
    assert validate_file(path, known_files(started.root))[2:4] == ([], [])


def test_a_waiting_row_with_a_problem_is_not_saved_and_keeps_waiting(started):
    started.call("POST", "/api/sheet/import", choices())
    before = (started.root / "heldout-inbox.jsonl").read_bytes()
    status, _, _ = save_row(started, "S-0001", meta={"modality": "text", "privacy": None})
    assert status == 400
    assert lines(started.root) == []
    assert (started.root / "heldout-inbox.jsonl").read_bytes() == before


def test_a_row_is_saved_once_and_only_as_a_new_note(started):
    started.call("POST", "/api/sheet/import", choices())
    assert save_row(started, "S-0001")[0] == 200
    assert save_row(started, "S-0001")[0] == 409
    assert save_row(started, "S-0404")[0] == 404
    assert started.call("PUT", "/api/cases/R-0001", {**note(), "from_sheet": "S-0002"})[0] == 400
    assert started.call("POST", "/api/cases", {**note(), "from_sheet": 7})[0] == 400
    assert len(lines(started.root)) == 1


def test_nothing_is_saved_when_the_waiting_list_was_changed_elsewhere(started):
    started.call("POST", "/api/sheet/import", choices())
    path = started.root / "heldout-inbox.jsonl"
    path.write_text(path.read_text(encoding="utf-8") + "\n", encoding="utf-8")
    status, body, _ = save_row(started, "S-0001")
    assert status == 409 and "别处被改过" in body["errors"][0]
    assert lines(started.root) == []


def test_a_row_that_cannot_be_ticked_off_is_still_saved_only_once(started, monkeypatch):
    started.call("POST", "/api/sheet/import", choices())

    def locked(*_args):
        raise PermissionError("locked")

    monkeypatch.setattr(sheet_import, "replace_text", locked)
    status, body, _ = save_row(started, "S-0001")
    assert status == 200
    [warning] = body["warnings"]
    assert "第 2 行" in warning and "R-0001" in warning
    assert save_row(started, "S-0001")[0] == 409
    assert len(lines(started.root)) == 1


def test_a_waiting_row_stays_one_line_whatever_characters_it_holds(started):
    text = f"{SHEET_TEXT} one\x85two\u2028three\u2029four"
    sheet = make_xlsx((SHEET_PAGE, [["日期时间", "原话", "工地", "人员"], [None, text, None, None]]))
    assert started.call("POST", "/api/sheet/import", choices(sheet))[1]["added"] == ["S-0001"]
    path = started.root / "heldout-inbox.jsonl"
    [line] = path.read_text(encoding="utf-8").splitlines()
    # A list from before this was looked after holds them as they are.
    path.write_text(json.dumps(json.loads(line), ensure_ascii=False) + "\n", encoding="utf-8")
    [item] = sheet_import.Inbox(path).items
    assert item["utterance"] == text


def test_set_aside_rows_stay_away_and_cleared_rows_can_come_back(started):
    started.call("POST", "/api/sheet/import", choices())
    status, body, _ = started.call("DELETE", "/api/sheet/items/S-0001")
    assert status == 200
    assert [item["id"] for item in body["sheet"]["waiting"]] == ["S-0002"]
    assert started.call("DELETE", "/api/sheet/items/S-0001")[0] == 409
    status, body, _ = started.call("POST", "/api/sheet/clear", {})
    assert status == 200 and body["sheet"]["waiting"] == []
    assert body["sheet"]["counts"] == {"waiting": 0, "saved": 0, "set_aside": 1, "cleared": 1}
    assert started.call("DELETE", "/api/sheet/items/S-0002")[0] == 409
    status, body, _ = started.call("POST", "/api/sheet/import", choices())
    assert body["added"] == ["S-0003"]  # the cleared row is back, as a new id; the set-aside one is not
    assert body["report"]["already"] == 1


def test_importing_the_same_sheet_again_brings_only_new_rows(started):
    started.call("POST", "/api/sheet/import", choices())
    save_row(started, "S-0001", utterance="names swapped, so the text differs")
    status, body, _ = started.call("POST", "/api/sheet/import", choices())
    assert status == 200
    assert body["added"] == [] and body["report"]["already"] == 2
    bigger = make_xlsx((SHEET_PAGE, [
        ["日期时间", "原话", "工地", "人员"],
        [None, f"{SHEET_TEXT} one", None, None],
        [None, "a new row qz", None, None],
    ]))
    assert started.call("POST", "/api/sheet/import", choices(bigger))[1]["added"] == ["S-0003"]


def test_spreadsheet_requests_need_the_token_and_a_started_set(page):
    assert page.call("POST", "/api/sheet/read", {"data": upload(book())}, token=False)[0] == 403
    assert page.call("POST", "/api/sheet/read", {"data": upload(book())})[0] == 409
    assert page.call("POST", "/api/sheet/clear", {})[0] == 409
    assert page.call("DELETE", "/api/sheet/items/S-0001")[0] == 409
    assert not any(page.root.iterdir())


@pytest.mark.parametrize("body, words", [
    ({}, "没收到"),
    ({"data": ""}, "没收到"),
    ({"data": "not base64!"}, "没传完整"),
    ({"data": "文字"}, "没传完整"),
    ({"data": upload(b"plain text")}, "不是 Excel"),
])
def test_an_upload_that_is_not_a_spreadsheet_gets_a_plain_answer(started, body, words):
    status, answer, _ = started.call("POST", "/api/sheet/read", body)
    assert status == 400
    assert words in answer["errors"][0]


def test_a_spreadsheet_may_be_bigger_than_a_note_but_not_without_limit(started, monkeypatch):
    monkeypatch.setattr(label_page, "MAX_BODY", 100)
    assert started.call("POST", "/api/sheet/read", {"data": upload(book())})[0] == 200
    assert started.call("POST", "/api/cases", note())[0] == 413
    monkeypatch.setattr(label_page, "MAX_SHEET_FILE", 100)
    status, body, _ = started.call("POST", "/api/sheet/read", {"data": upload(book())})
    assert status == 413 and "8 MB" in body["errors"][0]
    monkeypatch.setattr(label_page, "MAX_SHEET_BODY", 100)
    assert started.call("POST", "/api/sheet/read", {"data": upload(book())})[0] == 413


def test_the_console_never_shows_what_the_spreadsheet_says(started, capsys):
    started.call("POST", "/api/sheet/read", {"data": upload(book())})
    started.call("POST", "/api/sheet/import", choices(dry_run=True))
    started.call("POST", "/api/sheet/import", choices())
    save_row(started, "S-0001")
    save_row(started, "S-0002", meta={"modality": "text", "privacy": None})
    started.call("DELETE", "/api/sheet/items/S-0002")
    started.call("POST", "/api/sheet/clear", {})
    seen = capsys.readouterr()
    console = seen.out + seen.err
    assert "Read a spreadsheet: 1 sheet(s), 4 row(s)" in console
    assert "Brought in 2 spreadsheet row(s) as S-0001..S-0002" in console
    assert "Saved R-0001 from S-0001" in console
    assert "Set aside S-0002" in console
    assert "Cleared 0 waiting spreadsheet row(s)" in console
    for secret in (SHEET_TEXT, SHEET_JOB, SHEET_PERSON, SHEET_PAGE, "明天", "日期时间", "原话"):
        assert secret not in console


def test_the_console_counts_rows_still_waiting(root, monkeypatch, capsys):
    write_set(root, [])
    item = {"id": "S-0001", "status": "waiting", "row": 2, "utterance": SHEET_TEXT}
    (root / "heldout-inbox.jsonl").write_text(json.dumps(item) + "\n", encoding="utf-8")

    def stop_at_once(self, poll_interval=0.5):
        raise KeyboardInterrupt

    monkeypatch.setattr(label_page.LabelServer, "serve_forever", stop_at_once)
    assert main(root) == 0
    out = capsys.readouterr().out
    assert "Spreadsheet rows waiting: 1" in out
    assert SHEET_TEXT not in out
