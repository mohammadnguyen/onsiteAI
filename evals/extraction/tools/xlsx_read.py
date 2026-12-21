#!/usr/bin/env python3
"""Read the values in an .xlsx spreadsheet, with the standard library only.

The labelling page (label_page.py) uses this to bring in notes the founder
typed into a spreadsheet. It reads what is in the cells, not how they look:
text, numbers, true/false, and dates and times, which Excel keeps as numbers
and marks with a number format. A formula gives its last calculated value.
Pictures, charts, comments and formatting are skipped.

SheetError messages are shown to the founder, so they are in Chinese.
"""

from __future__ import annotations

import io
import math
import posixpath
import re
import zipfile
import zlib
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from xml.etree import ElementTree

MAX_PART = 50_000_000  # unpacked bytes read from any one part of the file
MAX_ROWS = 20_000  # rows with something in them, per sheet
MAX_COLUMNS = 200  # columns read; cells further right are skipped

# Excel's built-in number formats that show a date, a time, or both. 27-36
# and 50-58 are the East Asian date and time formats.
BUILTIN_DATE = {14, 15, 16, 17, 27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 57, 58}
BUILTIN_TIME = {18, 19, 20, 21, 32, 33, 45, 46, 47, 55, 56}
BUILTIN_DATE_TIME = {22}

EPOCH_1900 = datetime(1899, 12, 30)  # day 0 as Excel counts it in most files
EPOCH_1904 = datetime(1904, 1, 1)  # day 0 in files that use the 1904 calendar
LAST_DAY = 2_958_466  # Excel cannot go past 9999-12-31

OLE = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"  # old .xls files, and password-protected ones
ESCAPED = re.compile(r"_x([0-9A-Fa-f]{4})_")
CELL_REF = re.compile(r"([A-Za-z]{1,3})[0-9]+")
QUOTED = re.compile(r'"[^"]*"')
BRACKETED = re.compile(r"\[[^\]]*\]")
ELAPSED = re.compile(r"\[(?:h+|m+|s+)\]", re.IGNORECASE)
LITERAL = re.compile(r"\\.|[_*].")
DOCTYPE = re.compile(rb"<!DOCTYPE", re.IGNORECASE)

NOT_XLSX = "这不是 Excel 表格文件（.xlsx）。"
BROKEN = (
    "这个表格文件读不了，可能坏了。在 Excel 里打开它，“另存为” .xlsx，"
    "再选新存的那个。"
)


class SheetError(Exception):
    """The file cannot be read as a spreadsheet. The message says why."""


@dataclass(frozen=True)
class Cell:
    kind: str  # text, number, bool, error, date, time or datetime
    value: object


@dataclass
class Sheet:
    name: str
    hidden: bool = False
    # (row number as Excel shows it, cells by column; None where empty).
    # Rows with nothing in them are left out.
    rows: list[tuple[int, list[Cell | None]]] = field(default_factory=list)

    @property
    def width(self) -> int:
        return max((len(cells) for _, cells in self.rows), default=0)


def read_xlsx(data: bytes) -> list[Sheet]:
    """Every worksheet in the file, in the workbook's order."""
    if data.startswith(OLE):
        raise SheetError(
            "这是旧的 .xls 格式，或者是加了密码的表格。在 Excel 里先去掉密码，"
            "再“另存为” .xlsx，然后选新存的那个。"
        )
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except (zipfile.BadZipFile, ValueError):
        raise SheetError(NOT_XLSX) from None
    try:
        with archive:
            return Workbook(archive).sheets()
    except SheetError:
        raise
    except (
        ElementTree.ParseError, zipfile.BadZipFile, zlib.error, KeyError,
        IndexError, ValueError, OverflowError, EOFError, RuntimeError,
        NotImplementedError,
    ):
        raise SheetError(BROKEN) from None


class Workbook:
    """The parts of one .xlsx file (a zip of XML parts)."""

    def __init__(self, archive: zipfile.ZipFile):
        self.archive = archive
        self.names = {name.lower(): name for name in archive.namelist()}

    def part(self, path: str) -> ElementTree.Element | None:
        """One XML part, parsed; None if the file does not have it."""
        name = self.names.get(path.lower())
        if name is None:
            return None
        if self.archive.getinfo(name).file_size > MAX_PART:
            raise SheetError("表格文件里有一部分太大，读不了。只留文字另存一份再试。")
        data = self.archive.read(name)
        if DOCTYPE.search(data):  # never in a real workbook; refused, not parsed
            raise SheetError(BROKEN)
        return ElementTree.fromstring(data)

    def links(self, path: str) -> dict[str, tuple[str, str]]:
        """A part's relationships: id -> (kind, path of the part it points to)."""
        folder, name = posixpath.split(path)
        root = self.part(posixpath.join(folder, "_rels", f"{name}.rels"))
        found: dict[str, tuple[str, str]] = {}
        for link in root if root is not None else ():
            target = link.get("Target")
            if local(link.tag) != "Relationship" or not target:
                continue
            if link.get("TargetMode") == "External":
                continue
            if target.startswith("/"):
                where = target.lstrip("/")
            else:
                where = posixpath.normpath(posixpath.join(folder, target))
            kind = (link.get("Type") or "").rsplit("/", 1)[-1]
            found[link.get("Id") or ""] = (kind, where)
        return found

    def sheets(self) -> list[Sheet]:
        top = self.links("")
        book_path = next(
            (where for kind, where in top.values() if kind == "officeDocument"),
            "xl/workbook.xml",
        )
        book = self.part(book_path)
        if book is None:
            raise SheetError(NOT_XLSX)
        links = self.links(book_path)
        first: dict[str, str] = {}
        for kind, where in links.values():
            first.setdefault(kind, where)
        folder = posixpath.dirname(book_path)
        strings = self.strings(
            first.get("sharedStrings") or posixpath.join(folder, "sharedStrings.xml")
        )
        shapes = self.shapes(first.get("styles") or posixpath.join(folder, "styles.xml"))
        epoch = EPOCH_1904 if uses_1904(book) else EPOCH_1900
        sheets: list[Sheet] = []
        for entry in book.iter():
            if local(entry.tag) != "sheet":
                continue
            kind, where = links.get(linked_id(entry), ("", ""))
            if kind != "worksheet":
                continue  # a chart sheet has no cells to read
            sheet = Sheet(
                entry.get("name") or f"Sheet{len(sheets) + 1}",
                hidden=entry.get("state") in {"hidden", "veryHidden"},
            )
            root = self.part(where)
            if root is not None:
                sheet.rows = read_rows(root, strings, shapes, epoch)
            sheets.append(sheet)
        if not sheets:
            raise SheetError("这个表格文件里没有表。")
        return sheets

    def strings(self, path: str) -> list[str]:
        """The workbook's shared texts, which text cells point to by number."""
        root = self.part(path)
        if root is None:
            return []
        return [text_of(item) for item in root if local(item.tag) == "si"]

    def shapes(self, path: str) -> list[str | None]:
        """For each cell style, in order: 'date', 'time', 'datetime' or None."""
        root = self.part(path)
        if root is None:
            return []
        codes: dict[int, str] = {}
        for entry in root.iter():
            if local(entry.tag) == "numFmt":
                number = whole(entry.get("numFmtId"))
                if number is not None:
                    codes[number] = entry.get("formatCode") or ""
        shapes: list[str | None] = []
        for group in root:
            if local(group.tag) == "cellXfs":
                shapes.extend(
                    format_shape(whole(xf.get("numFmtId")) or 0, codes)
                    for xf in group
                    if local(xf.tag) == "xf"
                )
        return shapes


def read_rows(
    root: ElementTree.Element,
    strings: list[str],
    shapes: list[str | None],
    epoch: datetime,
) -> list[tuple[int, list[Cell | None]]]:
    rows: list[tuple[int, list[Cell | None]]] = []
    number = 0
    for row in root.iter():
        if local(row.tag) != "row":
            continue
        number = whole(row.get("r")) or number + 1
        cells: list[Cell | None] = []
        column = -1
        for entry in row:
            if local(entry.tag) != "c":
                continue
            column = column_of(entry.get("r"), column + 1)
            if column >= MAX_COLUMNS:
                continue
            cell = read_cell(entry, strings, shapes, epoch)
            if cell is None:
                continue
            cells.extend([None] * (column + 1 - len(cells)))
            cells[column] = cell
        if cells:
            rows.append((number, cells))
            if len(rows) > MAX_ROWS:
                raise SheetError("这一页太长了（超过 2 万行），读不了。")
    rows.sort(key=lambda pair: pair[0])
    return rows


def read_cell(
    entry: ElementTree.Element,
    strings: list[str],
    shapes: list[str | None],
    epoch: datetime,
) -> Cell | None:
    kind = entry.get("t") or "n"
    raw: str | None = None
    inline = None
    for child in entry:
        name = local(child.tag)
        if name == "v":
            raw = child.text or ""
        elif name == "is":
            inline = child
    if kind == "inlineStr":
        return text_cell(text_of(inline) if inline is not None else "")
    if raw is None or not raw.strip():
        return None
    if kind == "s":
        index = int(raw)
        if not 0 <= index < len(strings):
            raise IndexError(index)
        return text_cell(strings[index])
    if kind == "str":  # the text a formula gave
        return text_cell(unescape(raw))
    if kind == "b":
        return Cell("bool", raw.strip() == "1")
    if kind == "e":
        return Cell("error", raw.strip())
    if kind == "d":
        return iso_cell(raw.strip())
    number = float(raw)
    style = whole(entry.get("s")) or 0
    shape = shapes[style] if 0 <= style < len(shapes) else None
    moment = from_serial(number, epoch) if shape else None
    if moment is None:
        return Cell("number", number)
    if shape == "date":
        return Cell("date", moment.date())
    if shape == "time":
        return Cell("time", moment.time())
    return Cell("datetime", moment)


def text_cell(text: str) -> Cell | None:
    return Cell("text", text) if text.strip() else None


def iso_cell(text: str) -> Cell:
    """A cell that holds an ISO date (rare: strict-format files)."""
    try:
        moment = datetime.fromisoformat(text)
    except ValueError:
        return Cell("text", text)
    moment = moment.replace(tzinfo=None)
    if "T" not in text and " " not in text:
        return Cell("date", moment.date())
    return Cell("datetime", moment)


def from_serial(number: float, epoch: datetime) -> datetime | None:
    """A date and time from Excel's count of days, to the nearest second."""
    if not math.isfinite(number) or not 0 <= number < LAST_DAY:
        return None
    try:
        return epoch + timedelta(seconds=round(number * 86_400))
    except OverflowError:
        return None


def format_shape(number: int, codes: dict[int, str]) -> str | None:
    """What a number format shows: 'date', 'time', 'datetime' or None."""
    if number in codes:
        return code_shape(codes[number])
    if number in BUILTIN_DATE_TIME:
        return "datetime"
    if number in BUILTIN_DATE:
        return "date"
    if number in BUILTIN_TIME:
        return "time"
    return None


def code_shape(code: str) -> str | None:
    """What a custom number format code shows, from its date and time letters
    (quoted text, [colours] and escaped characters aside)."""
    section = code.split(";", 1)[0]
    elapsed = ELAPSED.search(section) is not None
    plain = LITERAL.sub("", BRACKETED.sub("", QUOTED.sub("", section))).lower()
    clock = elapsed or "am/pm" in plain or "a/p" in plain
    plain = plain.replace("am/pm", "").replace("a/p", "")
    clock = clock or "h" in plain or "s" in plain
    day = "y" in plain or "d" in plain or ("m" in plain and not clock)
    if day and clock:
        return "datetime"
    if day:
        return "date"
    return "time" if clock else None


def uses_1904(book: ElementTree.Element) -> bool:
    for entry in book.iter():
        if local(entry.tag) == "workbookPr":
            return (entry.get("date1904") or "").lower() in {"1", "true"}
    return False


def linked_id(entry: ElementTree.Element) -> str:
    """A sheet entry's r:id, whatever prefix its namespace has."""
    for key, value in entry.attrib.items():
        if key.startswith("{") and local(key) == "id":
            return value
    return ""


def text_of(item: ElementTree.Element) -> str:
    """A string item's text: one run, or several formatted runs. Phonetic
    guides (rPh) are left out."""
    parts: list[str] = []
    for child in item:
        name = local(child.tag)
        if name == "t":
            parts.append(child.text or "")
        elif name == "r":
            parts.extend(t.text or "" for t in child if local(t.tag) == "t")
    return unescape("".join(parts))


def unescape(text: str) -> str:
    """Undo Excel's _xHHHH_ escapes, and use \\n for every line break."""

    def char(match: re.Match[str]) -> str:
        code = int(match.group(1), 16)
        return match.group(0) if 0xD800 <= code <= 0xDFFF else chr(code)

    return ESCAPED.sub(char, text).replace("\r\n", "\n").replace("\r", "\n")


def column_of(ref: str | None, fallback: int) -> int:
    """The column of a cell reference such as 'C7', counted from 0."""
    match = CELL_REF.fullmatch(ref or "")
    if match is None:
        return fallback
    index = 0
    for letter in match.group(1).upper():
        index = index * 26 + ord(letter) - 64
    return index - 1


def cell_text(cell: Cell | None) -> str:
    """A cell as the page shows it."""
    if cell is None:
        return ""
    value = cell.value
    if cell.kind == "number":
        if value.is_integer() and abs(value) < 1e15:
            return str(int(value))
        return format(value, ".15g")
    if cell.kind == "bool":
        return "TRUE" if value else "FALSE"
    if cell.kind == "date":
        return value.isoformat()
    if cell.kind == "time":
        return value.isoformat(timespec="seconds" if value.second else "minutes")
    if cell.kind == "datetime":
        return value.isoformat(sep=" ", timespec="seconds" if value.second else "minutes")
    return str(value)


def local(tag: str) -> str:
    """A tag or attribute name without its {namespace}."""
    return tag.rsplit("}", 1)[-1]


def whole(text: str | None) -> int | None:
    try:
        return int(text) if text is not None else None
    except ValueError:
        return None
