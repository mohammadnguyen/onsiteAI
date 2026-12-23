"""Taking amounts of money out of a flag's suggested wording.

A flag is not a price (DEC-PV-001). The prompt already tells the model to
leave amounts out; this is the second net under it. Each cut leaves "…", so
that a gap is seen, and the item as the model returned it is stored beside
the wording.

Only what is plainly money goes. The hard case is 块: the spoken word for a
dollar, and also the counter for tiles, boards and panes. "加 25 块瓷砖" must
keep its number, so a number with 块 stays whenever it may be a count. What
is left in by that rule is still only the note's own words on a card that a
person reads before adding.
"""

from __future__ import annotations

import re

# A number starts where its digits start and is taken whole (``(?<!…)``,
# ``++``): without that the search slows down with the square of the length.
_DIGITS = (
    r"(?<!\d)\d++(?:,\d{3})*(?:\.\d++)?"
    r"(?:\s?(?:(?:k|m|hundred|thousand|million)(?![a-z])|[百千万亿]++))?"
)
_NUMERALS = "零〇一二两三四五六七八九十百千万亿几"
_CHINESE = rf"(?<![{_NUMERALS}])[{_NUMERALS}]++"
_NUMBER = rf"(?:{_DIGITS}|{_CHINESE})(?:多|来)?"
_RANGE = r"\s?[-–—~～到至]\s?"

_SIGN = r"(?:(?:au|a|us|nz)?\$|(?<![a-z])(?:aud|usd|rmb)|[¥￥€£]|澳币|澳元|人民币)"
_UNIT = (
    r"(?:(?:dollars?|bucks?|grand|aud|usd|rmb)(?![a-z])"
    r"|澳币|澳元|澳刀|人民币|块钱|元(?![件素旦])|刀(?![切片具把架]))"
)
# "plus GST", "ex GST", "含 GST", "+GST"
_GST = (
    r"\s?(?:\+|plus|加|(?:exc?l?|incl?)\.?|excluding|including|不含|未含|含)\s?gst(?![a-z])"
)

_MONEY = re.compile(
    rf"{_SIGN}\s?{_NUMBER}(?:{_RANGE}(?:{_SIGN}\s?)?{_NUMBER})?(?:\s?{_UNIT})?(?:{_GST})?"
    rf"|{_NUMBER}(?:{_RANGE}{_NUMBER})?\s?{_UNIT}(?:{_GST})?"
    rf"|{_NUMBER}{_GST}",
    re.IGNORECASE,
)

_KUAI = re.compile(rf"(?P<number>{_NUMBER}(?:{_RANGE}{_NUMBER})?)\s?块(?:{_GST})?", re.IGNORECASE)
_COUNTED_IN_KUAI = "砖|板|瓦|玻璃|石|木|毯|草皮|镜"
_COUNT_FOLLOWS = re.compile(rf"\s?[^\s，。；、,.;:：]{{0,3}}?(?:{_COUNTED_IN_KUAI})")
_PRICE_WORD = re.compile("贵|便宜|价|钱|费|付|多收|赔")

_CUT = "…"


def _is_a_hundred_or_more(number: str) -> bool:
    if re.search("[百千万亿]|hundred|thousand|million|[km]", number, re.IGNORECASE):
        return True
    digits = re.search(r"\d[\d,]*", number)
    # Three digits or more. Not int(): it refuses a number of absurd length.
    return digits is not None and len(digits.group().replace(",", "").lstrip("0")) >= 3


def _cut_kuai(text: str) -> str:
    """块 after a number is money from a hundred up, unless it counts
    something: a thing counted in 块 follows, or stands anywhere in the text
    and no word about price does."""
    about_counts = re.search(_COUNTED_IN_KUAI, text) and not _PRICE_WORD.search(text)

    def decide(found: re.Match[str]) -> str:
        is_a_count = (
            about_counts
            or not _is_a_hundred_or_more(found["number"])
            or _COUNT_FOLLOWS.match(text, found.end())
        )
        return found.group() if is_a_count else _CUT

    return _KUAI.sub(decide, text)


def without_amounts(text: str) -> str:
    return _cut_kuai(_MONEY.sub(_CUT, text))
