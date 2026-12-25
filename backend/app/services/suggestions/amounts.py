"""Taking amounts of money out of a flag's suggested wording.

A flag is not a price (DEC-PV-001). The prompt already tells the model to
leave amounts out; this is the second net under it. Each cut leaves "…", so
that a gap is seen, and the item as the model returned it is stored beside
the wording.

Only what is plainly money goes, because most of what comes by here holds none
and a quantity must not vanish from it. The hard case is 块, the spoken word for
a dollar and also the counter for tiles, boards and panes. "加 120 块 10mm
石膏板" must keep its number and "换玻璃门加 800 块" must not, so the words around
the number decide. What slips through is still only the note's own words on a
card that a person reads before adding.
"""

from __future__ import annotations

import re

# A number starts where its digits start and is taken whole (``(?<!…)``,
# ``++``): without that the search slows down with the square of the length.
_DIGITS = (
    r"(?<!\d)\d++(?:,\d{3}){0,6}(?:\.\d++)?"
    r"(?:\s?(?:(?:k|m|hundred|thousand|million)(?![a-z])|[百千万亿]++))?"
)
_NUMERALS = "零〇一二两三四五六七八九十百千万亿几"
_CHINESE = rf"(?<![{_NUMERALS}])[{_NUMERALS}]++"
_NUMBER = rf"(?:{_DIGITS}|{_CHINESE})(?:多|来)?"
_RANGE = r"\s?[-–—~～到至]\s?"
# "three hundred", "a couple of thousand". At most eight words, for the same
# reason as above.
_WORD = (
    r"(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve"
    r"|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty"
    r"|hundred|thousand|million|couple|few|half)"
)
_SPELLED = rf"(?<![a-z]){_WORD}(?:[\s-](?:{_WORD}|of|and)){{0,7}}"

_SIGN = r"(?:(?:au|a|us|nz)?[$＄]|(?<![a-z])(?:aud|usd|nzd|rmb)|[¥￥€£]|澳币|澳元|人民币)"
_DOLLARS = r"(?:(?:us|au|nz|aussie|australian)\s)?dollars?(?![a-z])|bucks?(?![a-z])"
# "5 grand all up", but not "12 Grand Ave" or "3 grand columns".
_UNIT = (
    rf"(?:{_DOLLARS}|(?:aud|usd|nzd|rmb)(?![a-z])|[$＄€£](?!\s?\d)"
    r"|(?-i:grand)(?![a-z])"
    r"(?!\s?[a-z-]*(?:stair|entr|piano|hall|foyer|opening|column|design))"
    r"|[澳美纽欧]元|[澳美纽]币|[澳美]刀|美金|人民币|块钱|元(?![件素旦])"
    # "五百刀" is money, "再批两刀" is two coats of filler.
    r"|(?<![一二两三四五六七八九几])刀(?![切片具把架]))"
)
# After a word "grand" may be praise: "two grand extra", but not "a grand stair".
_UNIT_AFTER_WORDS = (
    rf"(?:{_DOLLARS}|grand(?=\s?(?:$|[^\sa-z]|(?:extra|more|less|plus|for|from|or|and|to|on|in|all"
    r"|per|each|if|incl?|ex|cash)(?![a-z]))))"
)
# "plus GST", "ex GST", "含 GST", "+GST"
_GST = (
    r"\s?(?:\+|plus|加|(?:exc?l?|incl?)\.?|excluding|including|不含|未含|含)\s?gst(?![a-z])"
)

_MONEY = re.compile(
    rf"{_SIGN}\s?{_NUMBER}(?:{_RANGE}(?:{_SIGN}\s?)?{_NUMBER})?(?:\s?{_UNIT})?(?:{_GST})?"
    rf"|{_NUMBER}(?:{_RANGE}{_NUMBER})?\s?{_UNIT}(?:{_GST})?"
    rf"|{_NUMBER}{_GST}"
    rf"|{_SPELLED}\s{_UNIT_AFTER_WORDS}(?:{_GST})?",
    re.IGNORECASE,
)

_KUAI = re.compile(rf"(?P<number>{_NUMBER}(?:{_RANGE}{_NUMBER})?)\s?块(?:{_GST})?", re.IGNORECASE)
_STOPS = "，。；、,.;:："
# What is counted in 块. Not the work on it, its price, or something made of it:
# 贴砖工, 玻璃安装费, 木门, 石材台面.
_THING = (
    r"(?:砖|板|瓦|玻璃|石(?!膏)[材头]?+|木(?!匠)[料头方]?+|毯|草皮|镜子?+|棉|砌块)"
    r"(?!的?(?:推拉|平开|折叠|移)?(?:[钱费价工门窗台栏柜]|楼?梯))"
    rf"(?![^\s{_STOPS}]{{1,4}}[钱费价])"
)
_ENGLISH_THING = (
    r"[a-z]*(?:tile|brick|board|sheet|panel|paver|slab|block|batt|pane|gyprock|hebel)s?(?![a-z])"
)
_LENGTH = r"\d[\d.]*\s?(?:mm|cm|m|毫米|厘米|公分|米)?"
_SIZE = rf"(?:{_LENGTH}(?:\s?[x×*乘]\s?{_LENGTH}){{0,2}}\s?)?"
# "120 块 600x600 浅灰色地砖", "120 块 light grey tiles". A verb or a preposition
# in between makes it money: "800 块换玻璃", "500 块 for the tiles".
_THING_AFTER = re.compile(
    rf"\s?{_SIZE}[^\s{_STOPS}换改做装给用买修拆送把让就贴铺升包含因工费价钱]{{0,6}}?{_THING}"
    rf"|\s?{_SIZE}(?:(?!(?:for|per|on|to|of|the|in|and|or|replace|fix|lay|move|remove|install"
    rf"|upgrade|supply)\s)[a-z]++\s){{0,3}}?{_ENGLISH_THING}",
    re.IGNORECASE,
)
# "地板砖再要 120 块", "瓷砖不够，还差 120 块".
_THING_BEFORE = re.compile(
    rf"{_THING}(?:[^\s{_STOPS}]{{0,2}}[，,])?\s?"
    r"[再多还又只共差少缺补买订要][加要了补买订差用再]{0,2}\s?$"
)
# "多收 80 块", "贵了 50 块", but not "天花多 3 块".
_PRICE_BEFORE = re.compile(
    r"(?:贵|便宜|价|钱|费用?|付|收|赔|(?<!天)花)[了是要约再多]{0,3}\s?$"
)
_BESIDE = 12

_CUT = "…"


def _is_a_hundred_or_more(number: str) -> bool:
    if re.search("[百千万亿]|hundred|thousand|million|[km]", number, re.IGNORECASE):
        return True
    digits = re.search(r"\d[\d,]*", number)
    # Three digits or more. Not int(): it refuses a number of absurd length.
    return digits is not None and len(digits.group().replace(",", "").lstrip("0")) >= 3


def _cut_kuai(text: str) -> str:
    """块 after a number: a count when what is counted follows; money when a
    word about price stands right before it; otherwise money from a hundred
    up, unless what is counted stands right before it."""

    def is_a_count(found: re.Match[str]) -> bool:
        if _THING_AFTER.match(text, found.end()):
            return True
        before = text[max(0, found.start() - _BESIDE) : found.start()]
        if _PRICE_BEFORE.search(before):
            return False
        return not _is_a_hundred_or_more(found["number"]) or bool(_THING_BEFORE.search(before))

    return _KUAI.sub(lambda found: found.group() if is_a_count(found) else _CUT, text)


def without_amounts(text: str) -> str:
    return _cut_kuai(_MONEY.sub(_CUT, text))
