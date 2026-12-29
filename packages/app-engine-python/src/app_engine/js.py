"""The few JavaScript value rules the expression language is defined by.

An app definition is evaluated in the browser and on the host, and both must agree, so
numbers, text, equality and dates follow JavaScript here: every number is a double, "3" and
3 compare as umf.app.expr says, and a missing value (UNDEFINED) is not null.
"""

from __future__ import annotations

import json
import math
import re
from collections.abc import Mapping
from datetime import UTC, datetime
from typing import Any, Final


class Undefined:
    """JavaScript's undefined: a value that is not there, as opposed to None (null)."""

    _one: Undefined | None = None

    def __new__(cls) -> Undefined:
        if cls._one is None:
            cls._one = super().__new__(cls)
        return cls._one

    def __bool__(self) -> bool:
        return False

    def __repr__(self) -> str:
        return "UNDEFINED"


UNDEFINED: Final = Undefined()
NAN: Final = math.nan
WHITESPACE = "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
_DECIMAL = re.compile(r"[+-]?(?:[0-9]+\.?[0-9]*(?:[eE][+-]?[0-9]+)?|\.[0-9]+(?:[eE][+-]?[0-9]+)?)")
_RADIX = re.compile(r"0(?:[xX][0-9a-fA-F]+|[oO][0-7]+|[bB][01]+)")
_EXACT = 2**53


def nullish(v: Any) -> bool:
    return v is None or v is UNDEFINED


def blank(v: Any) -> bool:
    return nullish(v) or (isinstance(v, str) and v == "")


def is_number(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def number(v: float) -> int | float:
    """A double, kept as an int when it is a whole number a double holds exactly."""
    if isinstance(v, float) and v.is_integer() and abs(v) <= _EXACT:
        return int(v)
    return float(v) if isinstance(v, int) and abs(v) > _EXACT else v


def is_nan(v: Any) -> bool:
    return isinstance(v, float) and math.isnan(v)


def parse_number(text: str) -> int | float:
    """Number(text)."""
    s = text.strip(WHITESPACE)
    if s == "":
        return 0
    if _RADIX.fullmatch(s):
        return number(float(int(s, 0)))
    if s.lstrip("+-") == "Infinity" and len(s) <= 9:
        return -math.inf if s[0] == "-" else math.inf
    return number(float(s)) if _DECIMAL.fullmatch(s) else NAN


def to_number(v: Any) -> int | float:
    """Number(v)."""
    if v is UNDEFINED:
        return NAN
    if v is None:
        return 0
    if isinstance(v, bool):
        return int(v)
    if is_number(v):
        return number(v)
    if isinstance(v, str):
        return parse_number(v)
    return parse_number(to_text(v)) if isinstance(v, list) else NAN


def to_text(v: Any) -> str:
    """String(v)."""
    if isinstance(v, str):
        return v
    if v is None:
        return "null"
    if v is UNDEFINED:
        return "undefined"
    if isinstance(v, bool):
        return "true" if v else "false"
    if is_number(v):
        return _number_text(v)
    if isinstance(v, list):
        return ",".join("" if nullish(x) else to_text(x) for x in v)
    return "[object Object]"


def _number_text(v: float) -> str:
    v = number(v)
    if isinstance(v, int):
        return str(v)
    if math.isnan(v):
        return "NaN"
    if math.isinf(v):
        return "Infinity" if v > 0 else "-Infinity"
    sign = "-" if v < 0 else ""
    mantissa, _, exponent = repr(abs(v)).partition("e")
    whole, _, fraction = mantissa.partition(".")
    fraction = "" if fraction == "0" else fraction
    digits = (whole + fraction).lstrip("0")
    # The position of the decimal point, counted from the first significant digit.
    point = len(whole) + int(exponent or 0) - (len(whole + fraction) - len(digits))
    digits = digits.rstrip("0")
    k = len(digits)
    if k <= point <= 21:
        return sign + digits + "0" * (point - k)
    if 0 < point <= 21:
        return f"{sign}{digits[:point]}.{digits[point:]}"
    if -6 < point <= 0:
        return f"{sign}0.{'0' * -point}{digits}"
    e = point - 1
    return f"{sign}{digits[0]}{'.' + digits[1:] if k > 1 else ''}e{'+' if e >= 0 else '-'}{abs(e)}"


def truthy(v: Any) -> bool:
    """umf.app.expr's truth: JavaScript's, except that an empty list is false."""
    if isinstance(v, dict):
        return True
    return not is_nan(v) and bool(v)


def same(a: Any, b: Any) -> bool:
    """a === b."""
    if isinstance(a, bool) or isinstance(b, bool):
        return a is b
    if is_number(a) and is_number(b):
        return float(a) == float(b)
    if isinstance(a, str) and isinstance(b, str):
        return a == b
    return a is b


def includes(items: list[Any], v: Any) -> bool:
    """items.includes(v): like same, except that NaN is found."""
    return any(same(x, v) or (is_nan(x) and is_nan(v)) for x in items)


def text_order(s: str) -> bytes:
    """A key that sorts text as JavaScript does (by UTF-16 code unit)."""
    return s.encode("utf-16-be", "surrogatepass")


def text_length(s: str) -> int:
    return len(text_order(s)) // 2


def prop(row: Any, name: str) -> Any:
    """row[name] for a row, a list or text."""
    if isinstance(row, Mapping):
        return row.get(name, UNDEFINED)
    if isinstance(row, (list, str)):
        if name == "length":
            return text_length(row) if isinstance(row, str) else len(row)
        if re.fullmatch(r"0|[1-9][0-9]*", name) and int(name) < len(row):
            return row[int(name)]
    return UNDEFINED


def math_round(v: float) -> int | float:
    """Math.round: halves go up."""
    if not math.isfinite(v):
        return v
    low = math.floor(v)
    return number(float(low + 1 if v - low >= 0.5 else low))


def _refuse_constant(name: str) -> Any:
    raise ValueError(f"{name} is not JSON")


def loads(text: str | bytes) -> Any:
    """JSON.parse: every number is a double."""
    return json.loads(
        text,
        parse_float=lambda s: number(float(s)),
        parse_int=lambda s: number(int(s)),
        parse_constant=_refuse_constant,
    )


def stringify(v: Any) -> str:
    """JSON.stringify."""
    if v is None or v is UNDEFINED or (isinstance(v, float) and not math.isfinite(v)):
        return "null"
    if is_number(v) or isinstance(v, bool):
        return to_text(v)
    if isinstance(v, str):
        return json.dumps(v, ensure_ascii=False)
    if isinstance(v, list):
        return "[" + ",".join(stringify(x) for x in v) + "]"
    return "{" + ",".join(f"{json.dumps(k, ensure_ascii=False)}:{stringify(x)}" for k, x in v.items() if x is not UNDEFINED) + "}"


# ---------- dates, as milliseconds since 1970 in UTC (NaN when invalid) ----------

DAY: Final = 86_400_000
_LIMIT: Final = 8.64e15
_ISO = re.compile(
    r"([0-9]{4})(?:-([0-9]{2})(?:-([0-9]{2}))?)?"
    r"(?:[T ]([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:[.,]([0-9]+))?)?\s*(Z|[+-][0-9]{2}(?::?[0-9]{2})?)?)?",
    re.IGNORECASE,
)
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
_WEEKDAY = r"(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+)?"
_TIME = r"(?:,?\s+([0-9]{1,2}):([0-9]{2})(?::([0-9]{2}))?\s*(am|pm)?\s*(z|utc|gmt)?)?"
_DAY_FIRST = re.compile(_WEEKDAY + r"([0-9]{1,2})[\s-]+([a-z]{3,9})\.?,?[\s-]+([0-9]{4})" + _TIME, re.IGNORECASE)
_MONTH_FIRST = re.compile(_WEEKDAY + r"([a-z]{3,9})\.?\s+([0-9]{1,2}),?\s+([0-9]{4})" + _TIME, re.IGNORECASE)
_FULL_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]


def days_from_civil(y: int, m: int, d: int) -> int:
    y -= m <= 2
    era = y // 400
    yoe = y - era * 400
    doy = (153 * (m + (-3 if m > 2 else 9)) + 2) // 5 + d - 1
    return era * 146_097 + yoe * 365 + yoe // 4 - yoe // 100 + doy - 719_468


def civil(ms: float) -> tuple[int, int, int]:
    z = int(ms // DAY) + 719_468
    era = z // 146_097
    doe = z - era * 146_097
    yoe = (doe - doe // 1460 + doe // 36_524 - doe // 146_096) // 365
    doy = doe - (365 * yoe + yoe // 4 - yoe // 100)
    mp = (5 * doy + 2) // 153
    m = mp + 3 if mp < 10 else mp - 9
    return yoe + era * 400 + (m <= 2), m, doy - (153 * mp + 2) // 5 + 1


def valid_ms(ms: float) -> float:
    return ms if abs(ms) <= _LIMIT else NAN


def iso_date(ms: float) -> str:
    """YYYY-MM-DD, or the text JavaScript's parts make of an invalid date."""
    if is_nan(ms):
        return "NaN-NaN-NaN"
    y, m, d = civil(ms)
    return f"{y}-{m:02d}-{d:02d}"


def _at(y: int, m: int, d: int, h: int = 0, mi: int = 0, s: int = 0, ms: int = 0) -> float:
    if not (1 <= m <= 12 and 1 <= d <= 31 and mi <= 59 and s <= 59):
        return NAN
    if h > 24 or (h == 24 and (mi or s or ms)):
        return NAN
    return days_from_civil(y, m, d) * DAY + h * 3_600_000 + mi * 60_000 + s * 1000 + ms


def parse_time(text: str) -> float:
    """Date.parse for ISO dates and times and for dates written with a month's name.

    A time with no zone is read as UTC: a host has no local time of its own. Other text is
    not a date here, although some JavaScript engines guess at it ("Project 1" is 2001).
    """
    s = text.strip(WHITESPACE)
    if m := _ISO.fullmatch(s):
        y, mo, d, h, mi, sec, frac, zone = m.groups()
        ms = _at(int(y), int(mo or 1), int(d or 1), int(h or 0), int(mi or 0), int(sec or 0), int((frac or "0")[:3].ljust(3, "0")))
        if zone and zone.upper() != "Z":
            digits = zone[1:].replace(":", "").ljust(4, "0")
            ms -= (1 if zone[0] == "+" else -1) * (int(digits[:2]) * 60 + int(digits[2:])) * 60_000
        return ms
    if m := _DAY_FIRST.fullmatch(s):
        day, name, year = m.group(1), m.group(2), m.group(3)
    elif m := _MONTH_FIRST.fullmatch(s):
        name, day, year = m.group(1), m.group(2), m.group(3)
    else:
        return NAN
    month = next((i + 1 for i, full in enumerate(_FULL_MONTHS) if full.startswith(name.lower())), 0)
    h = int(m.group(4) or 0)
    if half := (m.group(7) or "").lower():
        if not 1 <= h <= 12:
            return NAN
        h = h % 12 + (12 if half == "pm" else 0)
    return _at(int(year), month, int(day), h, int(m.group(5) or 0), int(m.group(6) or 0))


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
