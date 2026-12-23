"""Taking amounts of money out of a flag's suggested wording.

A flag is not a price (DEC-PV-001). The prompt already tells the model to
leave amounts out; this is the second net under it. Each cut leaves "…", so
that a gap is seen, and the item as the model returned it is stored beside
the wording.

Only what is plainly money goes. The hard case is 块: the spoken word for a
dollar, and also the counter for tiles, boards and panes. "加 25 块瓷砖" must
keep its number and "换玻璃门加 800 块" must not, so the words right beside the
number decide. What slips through is still only the note's own words on a card
that a person reads before adding.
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
# "three hundred", "a couple of thousand". At most eight words, for the same
# reason as above.
_WORD = (
    r"(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve"
    r"|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty"
    r"|hundred|thousand|couple|few|half)"
)
_SPELLED = rf"(?<![a-z]){_WORD}(?:[\s-](?:{_WORD}|of|and)){{0,7}}"

_SIGN = r"(?:(?:au|a|us|nz)?[$＄]|(?<![a-z])(?:aud|usd|nzd|rmb)|[¥￥€£]|澳币|澳元|人民币)"
# "3 grand" and "two grand for the door", not "12 Grand Ave" or "a grand stair".
_SPOKEN_UNIT = (
    r"(?:(?:(?:us|nz|aussie|australian)\s)?dollars?(?![a-z])|bucks?(?![a-z])"
    r"|grand(?=\s?(?:$|[^\sa-z]|(?:extra|more|plus|for|or|and|to|each)(?![a-z]))))"
)
_UNIT = (
    rf"(?:{_SPOKEN_UNIT}|(?:aud|usd|nzd|rmb)(?![a-z])|[$＄€£](?!\s?\d)"
    r"|[澳美纽欧]元|[澳美纽]币|[澳美]刀|美金|人民币|块钱|元(?![件素旦])|刀(?![切片具把架]))"
)
# "plus GST", "ex GST", "含 GST", "+GST"
_GST = (
    r"\s?(?:\+|plus|加|(?:exc?l?|incl?)\.?|excluding|including|不含|未含|含)\s?gst(?![a-z])"
)

_MONEY = re.compile(
    rf"{_SIGN}\s?{_NUMBER}(?:{_RANGE}(?:{_SIGN}\s?)?{_NUMBER})?(?:\s?{_UNIT})?(?:{_GST})?"
    rf"|{_NUMBER}(?:{_RANGE}{_NUMBER})?\s?{_UNIT}(?:{_GST})?"
    rf"|{_NUMBER}{_GST}"
    rf"|{_SPELLED}\s{_SPOKEN_UNIT}(?:{_GST})?",
    re.IGNORECASE,
)

_KUAI = re.compile(rf"(?P<number>{_NUMBER}(?:{_RANGE}{_NUMBER})?)\s?块(?:{_GST})?", re.IGNORECASE)
# Counted in 块, unless it is about the work, the price or the door made of it.
_THING = (
    r"(?:砖|板|瓦|玻璃|石(?!膏)[材头]?+|木(?!匠)[料头方]?+|毯|草皮|镜子?+|棉|砌块)"
    r"(?!的?[钱费价工门窗])"
)
_ENGLISH_THING = r"[a-z]*(?:tile|brick|board|sheet|panel|paver|slab|block|batt|pane)s?(?![a-z])"
# "120 块灰色地砖", "120 块 grey tiles", but not "800 块换玻璃" or "500 块 for the tiles".
_THING_AFTER = re.compile(
    rf"\s?[^\s，。；、,.;:：换改做装给用买修拆送把让就]{{0,3}}?{_THING}"
    rf"|\s?(?:(?!(?:for|per|on|to|of|the|in|and|or)\s)[a-z]+\s)?{_ENGLISH_THING}",
    re.IGNORECASE,
)
# "地板砖再要 120 块", "保温棉还差 200 块".
_THING_BEFORE = re.compile(rf"{_THING}\s?[再多还又只共差少缺补买订要][加要了补买订差]{{0,2}}\s?$")
# "多收 80 块", "贵了 50 块".
_PRICE_BEFORE = re.compile(r"(?:贵|便宜|价|钱|费用?|付|收|赔|花)[了是要约再多]{0,3}\s?$")
_BESIDE = 12

_CUT = "…"


def _is_a_hundred_or_more(number: str) -> bool:
    if re.search("[百千万亿]|hundred|thousand|million|[km]", number, re.IGNORECASE):
        return True
    digits = re.search(r"\d[\d,]*", number)
    # Three digits or more. Not int(): it refuses a number of absurd length.
    return digits is not None and len(digits.group().replace(",", "").lstrip("0")) >= 3


def _cut_kuai(text: str) -> str:
    """块 after a number: a count when a thing that is counted so stands right
    after it; money when a word about price stands right before it; otherwise
    money from a hundred up, unless such a thing stands right before it."""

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
