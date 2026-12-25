#!/usr/bin/env python3
"""Rows of the founder's own spreadsheet, waiting to become held-out notes.

The founder types real site notes into a spreadsheet and brings them into
the labelling page (label_page.py) instead of copying them over one by one.
They say which column holds the note and which hold the time, the Job and
so on. Each row with a note becomes an item in a private waiting list,
heldout-inbox.jsonl, next to the held-out set:

  {"id": "S-0001", "status": "waiting", "row": 5, "utterance": "...", ...}

Nothing here writes the held-out set or labels anything. The founder opens
each waiting row in the page, swaps real names, amounts and addresses as for
any note, labels it and saves it; only that save, with all its checks, puts
it in the held-out set. The item then stays in the list as "saved" (or as
"set_aside" when the founder does not want it), so importing the same
spreadsheet again later brings in only rows that are new: a row is new when
no note and no item has the same text, spaces aside. Clearing the waiting
rows (after choosing the wrong columns, say) marks them "cleared": those
can come in again, under new ids, since ids are never reused.

The language is guessed from the characters, for the founder to check. A
time is read only when the sheet makes it plain (dates written with slashes
are read day first, as in Australia); otherwise the item carries what the
sheet said, for the founder to fill in.
"""

from __future__ import annotations

import json
import os
import re
import tempfile
import unicodedata
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from pathlib import Path

from xlsx_read import EPOCH_1900, Cell, Sheet, cell_text

FIELDS = ("utterance", "date", "time", "job", "people", "suppliers", "locations", "notes")
MODALITIES = ("text", "voice_transcript", "photo", "document", "other")
STATUSES = ("waiting", "saved", "set_aside", "cleared")
# These end a line for str.splitlines(), which the other tools read with. JSON
# may hold them as they are, so json.dumps leaves them.
LINE_ENDS = str.maketrans({char: f"\\u{ord(char):04x}" for char in "\x85\u2028\u2029"})
ITEM_ID = re.compile(r"S-(\d+)")
FIRST = 5  # rows shown back before an import, to check the columns
YEARS = (2000, 2100)  # a date outside these is taken as the wrong column
SERIALS = tuple((datetime(year, 1, 1) - EPOCH_1900).days for year in (YEARS[0], YEARS[1] + 1))

HAN = re.compile(r"[㐀-䶿一-鿿豈-﫿]")
LATIN_WORD = re.compile(r"[A-Za-z]{2,}")
LIST_BREAK = re.compile(r"[,，、;；\n]+")
YEAR_FIRST = re.compile(r"(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})")
CHINESE_DATE = re.compile(r"(\d{4})年(\d{1,2})月(\d{1,2})[日号]?")
DAY_FIRST = re.compile(r"(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)")
CLOCK = re.compile(
    r"(上午|早上|中午|下午|晚上)?\s*(\d{1,2})"
    r"(?:[:.](\d{2})(?::(\d{2}))?|点(?:(\d{1,2})分?|(半))?)?"
    r"\s*(am|pm|a\.m\.|p\.m\.)?"
)


class Problem(Exception):
    """A request that cannot be carried out: a status and messages for it."""

    def __init__(self, status: int, *messages: str):
        super().__init__(messages[0] if messages else "")
        self.status = status
        self.messages = list(messages)


# ---- what the founder chose -----------------------------------------------------


@dataclass(frozen=True)
class Mapping:
    sheet: int
    header_row: int | None  # this row and every row above it are not notes
    columns: dict[str, int]  # field -> column, counted from 0
    modality: str


def is_count(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def mapping_from(payload: dict, sheets: list[Sheet]) -> Mapping:
    """The founder's choices from the page, checked against the file."""
    index = payload.get("sheet")
    if not is_count(index) or not 0 <= index < len(sheets):
        raise Problem(400, "选用哪一页。")
    sheet = sheets[index]
    if not sheet.rows:
        raise Problem(400, "这一页是空的。")
    header = payload.get("header_row")
    if header is not None and (not is_count(header) or header < 1):
        raise Problem(400, "标题行要选一个行号，或者“没有标题行”。")
    chosen = payload.get("columns")
    if not isinstance(chosen, dict) or not set(chosen) <= set(FIELDS):
        raise Problem(400, "列没选对。重新选一次表格文件。")
    columns: dict[str, int] = {}
    for name, column in chosen.items():
        if column is None:
            continue
        if not is_count(column) or not 0 <= column < sheet.width:
            raise Problem(400, "选的列不在这一页里。")
        columns[name] = column
    if "utterance" not in columns:
        raise Problem(400, "选原话在哪一列。")
    modality = payload.get("modality")
    if modality not in MODALITIES:
        raise Problem(400, "选这些记录当时是怎么记的。")
    return Mapping(index, header, columns, modality)


# ---- from rows to waiting items -------------------------------------------------


@dataclass
class Plan:
    items: list[dict] = field(default_factory=list)
    empty: int = 0  # rows with nothing in the note column
    already: int = 0  # same text as a note, or as an item from an earlier import
    repeated: int = 0  # same text as an earlier row of this sheet
    no_time: int = 0  # new items whose time could not be read

    def report(self) -> dict:
        return {
            "new": len(self.items),
            "empty": self.empty,
            "already": self.already,
            "repeated": self.repeated,
            "no_time": self.no_time,
            "first": [
                {key: item[key] for key in ("row", "time", "time_text", "job", "utterance")}
                for item in self.items[:FIRST]
            ],
        }


def plan(
    sheet: Sheet,
    mapping: Mapping,
    known: set[str],
    today: date,
    offset_for: Callable[[datetime], str] | None = None,
) -> Plan:
    """The rows to bring in, and how many were left out and why. `known`
    holds the texts already there (text_key)."""
    offset_for = offset_for or local_offset
    result = Plan()
    seen: set[str] = set()
    for number, cells in sheet.rows:
        if mapping.header_row is not None and number <= mapping.header_row:
            continue
        utterance = cell_text(pick(cells, mapping, "utterance")).strip()
        if not utterance:
            result.empty += 1
            continue
        key = text_key(utterance)
        if key in known:
            result.already += 1
            continue
        if key in seen:
            result.repeated += 1
            continue
        seen.add(key)
        when, said = reference_time(
            pick(cells, mapping, "date"), pick(cells, mapping, "time"), offset_for
        )
        if when is None:
            result.no_time += 1
        result.items.append({
            "row": number,
            "utterance": utterance,
            "lang": guess_lang(utterance),
            "modality": mapping.modality,
            "time": when,
            "time_text": said,
            "job": cell_text(pick(cells, mapping, "job")).strip() or None,
            "people": several(pick(cells, mapping, "people")),
            "suppliers": several(pick(cells, mapping, "suppliers")),
            "locations": several(pick(cells, mapping, "locations")),
            "notes": cell_text(pick(cells, mapping, "notes")).strip(),
            "imported_at": today.isoformat(),
        })
    return result


def pick(cells: list[Cell | None], mapping: Mapping, name: str) -> Cell | None:
    column = mapping.columns.get(name)
    return cells[column] if column is not None and column < len(cells) else None


def text_key(text: str) -> str:
    """A note's text as compared for "already there": spaces and line breaks aside."""
    return " ".join(text.split())


def guess_lang(text: str) -> str:
    """en, zh or mixed, from the characters alone. The founder checks it."""
    han = HAN.search(text) is not None
    latin = LATIN_WORD.search(text) is not None
    if han and latin:
        return "mixed"
    return "zh" if han else "en"


def several(cell: Cell | None) -> list[str]:
    """A cell listing several names, split at commas, 、, semicolons and line breaks."""
    return [part.strip() for part in LIST_BREAK.split(cell_text(cell)) if part.strip()]


# ---- when a note was written ----------------------------------------------------


def reference_time(
    day_cell: Cell | None,
    clock_cell: Cell | None,
    offset_for: Callable[[datetime], str],
) -> tuple[str | None, str | None]:
    """The note's date and time with this computer's UTC offset; or None and
    what the sheet said, for the founder to read (None when it said nothing)."""
    said = " ".join(
        text for text in (cell_text(day_cell).strip(), cell_text(clock_cell).strip()) if text
    )
    if not said:
        return None, None
    first, second = when_of(day_cell), when_of(clock_cell)
    if first is None or second is None:
        return None, said
    day = first[0] if first[0] is not None else second[0]
    clock = second[1] if second[1] is not None else first[1]
    if day is None or clock is None:
        return None, said
    moment = datetime.combine(day, clock)
    return moment.isoformat(timespec="seconds") + offset_for(moment), None


def when_of(cell: Cell | None) -> tuple[date | None, time | None] | None:
    """What one cell says about when: (day, time of day), each None if it does
    not say. None if the cell holds something that is neither."""
    if cell is None:
        return None, None
    if cell.kind == "datetime":
        return (cell.value.date(), cell.value.time()) if plausible(cell.value) else None
    if cell.kind == "date":
        return (cell.value, None) if plausible(cell.value) else None
    if cell.kind == "time":
        return None, cell.value
    if cell.kind == "number":
        return from_number(cell.value)
    if cell.kind == "text":
        return from_text(cell.value)
    return None


def plausible(day: date) -> bool:
    return YEARS[0] <= day.year <= YEARS[1]


def from_number(number: float) -> tuple[date | None, time | None] | None:
    """A plain number read as Excel's count of days, when it can only be one:
    a fraction is a time of day; a day count must fall in the years allowed."""
    if 0 < number < 1:
        return None, (EPOCH_1900 + timedelta(seconds=round(number * 86_400))).time()
    if SERIALS[0] <= number < SERIALS[1]:
        moment = EPOCH_1900 + timedelta(seconds=round(number * 86_400))
        return moment.date(), (moment.time() if number % 1 else None)
    return None


def from_text(text: str) -> tuple[date | None, time | None] | None:
    text = " ".join(unicodedata.normalize("NFKC", text).split())
    for pattern, order in ((YEAR_FIRST, "ymd"), (CHINESE_DATE, "ymd"), (DAY_FIRST, "dmy")):
        match = pattern.match(text)
        if match is None:
            continue
        day = make_day(match.groups(), order)
        if day is None:
            return None
        rest = text[match.end():].lstrip("Tt").strip()
        if not rest:
            return day, None
        clock = read_clock(rest)
        return (day, clock) if clock is not None else None
    clock = read_clock(text)
    return (None, clock) if clock is not None else None


def make_day(groups: tuple[str, ...], order: str) -> date | None:
    first, second, third = (int(part) for part in groups)
    if order == "ymd":
        year, month, day = first, second, third
    else:
        year, month, day = third + (2000 if third < 100 else 0), second, first
    try:
        value = date(year, month, day)
    except ValueError:
        return None
    return value if plausible(value) else None


def read_clock(text: str) -> time | None:
    """A time of day written as 7:30, 07:30:15, 7.30pm, 7am, 下午3点, 3点半 ...
    Without am/pm or 下午, the hour is read on a 24-hour clock."""
    text = " ".join(unicodedata.normalize("NFKC", text).split()).lower()
    match = CLOCK.fullmatch(text)
    if match is None:
        return None
    part_of_day, hour, minute, second, chinese_minute, half, suffix = match.groups()
    if minute is None and "点" not in text and suffix is None:
        return None  # a bare number is not a time
    hours = int(hour)
    minutes = int(minute or chinese_minute or 0) + (30 if half else 0)
    seconds = int(second or 0)
    if suffix:
        if not 1 <= hours <= 12:
            return None
        hours = hours % 12 + (12 if suffix.startswith("p") else 0)
    elif part_of_day in ("下午", "晚上") and hours < 12:
        hours += 12
    elif part_of_day == "中午" and hours < 11:
        hours += 12
    if hours > 23 or minutes > 59 or seconds > 59:
        return None
    return time(hours, minutes, seconds)


def local_offset(moment: datetime) -> str:
    """This computer's UTC offset at a local date and time, as +HH:MM
    (daylight saving included)."""
    offset = moment.astimezone().utcoffset() or timedelta(0)
    minutes = round(offset.total_seconds() / 60)
    sign = "-" if minutes < 0 else "+"
    return f"{sign}{abs(minutes) // 60:02d}:{abs(minutes) % 60:02d}"


# ---- the waiting list -----------------------------------------------------------


class Inbox:
    """The waiting list: one JSON line per row brought in from a sheet."""

    def __init__(self, path: Path):
        self.path = path
        self.items: list[dict] = self.read() if path.exists() else []
        self.stamp = disk_stamp(path)

    def read(self) -> list[dict]:
        items: list[dict] = []
        seen: set[str] = set()
        text = self.path.read_text(encoding="utf-8")
        for lineno, raw in enumerate(text.split("\n"), start=1):
            if not raw.strip():
                continue
            where = f"{self.path.name} line {lineno}"
            try:
                item = json.loads(raw)
            except json.JSONDecodeError:
                raise Problem(
                    500,
                    f"{where} is not valid JSON. Fix or remove that line by hand; "
                    "nothing was changed.",
                ) from None
            if (
                not isinstance(item, dict)
                or not isinstance(item.get("id"), str)
                or item["id"] in seen
                or item.get("status") not in STATUSES
                or not isinstance(item.get("utterance"), str)
            ):
                raise Problem(
                    500, f"{where} is not a row this page wrote. Nothing was changed."
                )
            seen.add(item["id"])
            items.append(item)
        return items

    def waiting(self) -> list[dict]:
        return [item for item in self.items if item["status"] == "waiting"]

    def counts(self) -> dict[str, int]:
        found = Counter(item["status"] for item in self.items)
        return {status: found[status] for status in STATUSES}

    def keys(self) -> set[str]:
        """The text of every item not cleared: a row with one of them is not new."""
        return {
            text_key(item["utterance"]) for item in self.items if item["status"] != "cleared"
        }

    def add(self, rows: list[dict]) -> list[str]:
        if not rows:
            return []
        numbers = [
            int(match.group(1))
            for item in self.items
            if (match := ITEM_ID.fullmatch(item["id"]))
        ]
        start = max(numbers, default=0) + 1
        ids = [f"S-{start + i:04d}" for i in range(len(rows))]
        self.write(
            self.items
            + [{"id": item_id, "status": "waiting", **row} for item_id, row in zip(ids, rows, strict=True)]
        )
        return ids

    def find(self, item_id: str) -> int:
        """Where a waiting item is. Refused if it is not there or not waiting."""
        for index, item in enumerate(self.items):
            if item["id"] == item_id:
                if item["status"] != "waiting":
                    raise Problem(409, "表格里的这一条已经处理过了。刷新页面看看。")
                return index
        raise Problem(404, "表格里没有这一条。刷新页面看看。")

    def settle(self, item_id: str, status: str, saved_as: str | None = None) -> None:
        index = self.find(item_id)
        item = {**self.items[index], "status": status}
        if saved_as is not None:
            item["saved_as"] = saved_as
        items = self.items[:index] + [item] + self.items[index + 1 :]
        if saved_as is not None:
            # Its note is in the held-out set by now. Even if the list cannot be
            # written, the row must not come up again and be saved twice.
            self.items = items
        self.write(items)

    def clear(self) -> int:
        """Mark every waiting item cleared, so that it can be imported again."""
        cleared = len(self.waiting())
        if cleared:
            self.write([
                {**item, "status": "cleared"} if item["status"] == "waiting" else item
                for item in self.items
            ])
        return cleared

    def require_unchanged(self) -> None:
        if disk_stamp(self.path) != self.stamp:
            raise Problem(
                409,
                "表格导入的待处理清单在别处被改过，这次没保存。关掉命令窗口，"
                "重新运行命令，再做一次。",
            )

    def write(self, items: list[dict]) -> None:
        self.require_unchanged()
        text = "".join(json_line(item) for item in items)
        try:
            replace_text(self.path, text)
        except OSError:
            raise Problem(
                500, "待处理清单没能保存。它是不是在别的程序里开着？清单没变，再试一次。"
            ) from None
        self.items = items
        self.stamp = disk_stamp(self.path)


def json_line(item: dict) -> str:
    """One line of a JSONL file, whole for every reader."""
    return json.dumps(item, ensure_ascii=False).translate(LINE_ENDS) + "\n"


def disk_stamp(path: Path) -> tuple[int, int] | None:
    try:
        info = path.stat()
    except FileNotFoundError:
        return None
    return info.st_mtime_ns, info.st_size


def replace_text(path: Path, text: str) -> None:
    """Replace a file in one step: written beside it first, then swapped in."""
    handle, temp = tempfile.mkstemp(prefix=f"{path.name}.", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(handle, "w", encoding="utf-8", newline="\n") as out:
            out.write(text)
            out.flush()
            os.fsync(out.fileno())
        os.replace(temp, path)
    except BaseException:
        Path(temp).unlink(missing_ok=True)
        raise
