"""The app definition's expression language ("umf.app.expr", version 1).

The Python counterpart of packages/app-definition/src/expr.mjs, where the language is
described. Both are held to the shared cases in packages/app-definition/conformance.
"""

from __future__ import annotations

import math
import re
from collections.abc import Callable, Iterable, Mapping
from functools import lru_cache
from typing import Any

from . import js
from .js import NAN, UNDEFINED, blank, nullish, prop, to_text, truthy

EXPR_LANGUAGE = "umf.app.expr"
EXPR_VERSION = "1"

# Operators and how many arguments each takes: (least, most), most -1 for any number.
OPERATORS: dict[str, tuple[int, int]] = {
    "var": (1, 2), "==": (2, 2), "!=": (2, 2), "<": (2, 2), "<=": (2, 2), ">": (2, 2), ">=": (2, 2),
    "and": (1, -1), "or": (1, -1), "not": (1, 1), "if": (3, -1), "in": (2, 2),
    "+": (1, -1), "-": (1, 2), "*": (2, -1), "/": (2, 2), "round": (1, 2),
    "cat": (1, -1), "coalesce": (1, -1), "present": (1, 1),
    "related": (1, 2), "rows": (1, 2), "filter": (2, 2), "map": (2, 2), "sum": (1, 2), "count": (1, 2),
    "first": (1, 1), "last": (1, 1), "distinct": (1, 1), "lower": (1, 1), "join": (1, 2), "short-date": (1, 1),
    "min": (1, 2), "max": (1, 2), "some": (2, 2), "all": (2, 2),
    "today": (0, 0), "now": (0, 0), "date": (1, 1), "add-days": (2, 2), "start-of-week": (1, 1),
    "start-of-month": (1, 1), "month": (1, 1), "hours": (2, 2),
    "trim": (1, 1), "number": (1, 1), "duration-hours": (1, 1), "parse-date": (1, 2), "split": (2, 2),
}  # fmt: skip


class ExprError(Exception):
    def __init__(self, code: str, message: str, path: str = "") -> None:
        super().__init__(message)
        self.code, self.path = code, path


@lru_cache(maxsize=8192)
def _parse(expression: str) -> Any:
    try:
        return js.loads(expression)
    except (ValueError, RecursionError) as e:
        raise ExprError("EXPR_JSON", f"Expression is not valid JSON: {e}") from e


def parse_rule(rule: Any) -> Any:
    """A rule's expression as a tree; a tree passes through. The tree is shared: do not change it."""
    if nullish(rule):
        return None
    if isinstance(rule, dict) and isinstance(rule.get("expression"), str):
        language, version = rule.get("language", UNDEFINED), rule.get("version", UNDEFINED)
        if language != EXPR_LANGUAGE:
            raise ExprError("EXPR_LANGUAGE", f"Unsupported expression language {to_text(language)}@{to_text(version)}; expected {EXPR_LANGUAGE}@{EXPR_VERSION}")
        if version != EXPR_VERSION:
            raise ExprError("EXPR_VERSION", f"Unsupported {EXPR_LANGUAGE} version {to_text(version)}")
        return _parse(rule["expression"])
    return rule


def check_expression(tree: Any, *, vars: Iterable[str] | None = None, path: str = "") -> list[dict[str, str]]:
    """Every operator is known and has a valid number of arguments: [{path, message}], empty when valid."""
    out: list[dict[str, str]] = []
    known = None if vars is None else list(vars)

    def walk(node: Any, at: str) -> None:
        def problem(message: str) -> None:
            out.append({"path": at, "message": message})

        if isinstance(node, list):
            for i, n in enumerate(node):
                walk(n, f"{at}/{i}")
            return
        if not isinstance(node, dict):
            return
        if len(node) != 1:
            return problem(f"An operator object needs exactly one key, found {len(node)}")
        ((op, raw),) = node.items()
        if op not in OPERATORS:
            return problem(f'Unknown operator "{op}"')
        args = raw if isinstance(raw, list) else [raw]
        n = 0 if raw is None and op != "var" else len(args)
        least, most = OPERATORS[op]
        if op in ("today", "now"):
            pass
        elif n < least or (most != -1 and n > most):
            takes = f"{least}+" if most == -1 else f"{least}" if most == least else f"{least}–{most}"
            problem(f'"{op}" takes {takes} argument(s), got {n}')
        elif op == "if" and n % 2 == 0:
            problem(f'"if" takes condition/value pairs and then an else value (an odd number of arguments), got {n}')
        if op == "var" and known is not None and args and isinstance(args[0], str):
            head = args[0].split(".")[0]
            if head not in known:
                problem(f'Unknown variable "{head}" (available: {", ".join(known)})')
        for i, a in enumerate(args):
            walk(a, f"{at}/{op}/{i}")

    walk(tree, path)
    return out


# ---------- values ----------


def num(v: Any) -> int | float:
    if isinstance(v, bool):
        return int(v)
    if isinstance(v, (int, float)):
        return v
    if isinstance(v, str):
        return js.parse_number(v) if v.strip(js.WHITESPACE) else NAN
    return 0 if nullish(v) else NAN


_NUMERIC = re.compile(r"-?[0-9]+(\.[0-9]+)?")


def norm(v: Any) -> Any:
    return js.parse_number(v) if isinstance(v, str) and _NUMERIC.fullmatch(v) else v


def get(obj: Any, path: Any) -> Any:
    cur = obj
    for part in to_text(path).split("."):
        if nullish(cur):
            return UNDEFINED
        cur = prop(cur, part)
    return cur


def to_date(v: Any) -> float:
    return js.parse_time(to_text(v))


def _items(v: Any) -> list[Any]:
    if nullish(v):
        return []
    if not isinstance(v, list):
        raise ExprError("EXPR_TYPE", "expected a list")
    return v


_WS = "[" + js.WHITESPACE + "]"
_MARKS = re.compile("[" + js.WHITESPACE + "$€£¥%]")
_COMMA_DECIMALS = re.compile(r"-?[0-9]{1,3}(\.[0-9]{3})+(,[0-9]+)?|-?[0-9]+,[0-9]{1,2}")
_CLOCK = re.compile(r"(-)?([0-9]+):([0-9]{1,2})(?::([0-9]{1,2}))?")
_UNITS = re.compile(
    rf"(?:([0-9]+(?:[.,][0-9]+)?){_WS}*(?:h|hr|hrs|hour|hours))?{_WS}*"
    rf"(?:([0-9]+(?:[.,][0-9]+)?){_WS}*(?:m|min|mins|minute|minutes))?{_WS}*"
    rf"(?:([0-9]+){_WS}*(?:s|sec|secs|seconds?))?"
)
_ISO_START = re.compile(r"([0-9]{4})-([0-9]{2})-([0-9]{2})")
_PARTS = re.compile(r"([0-9]{1,4})[/.\-]([0-9]{1,2})[/.\-]([0-9]{1,4})")


def to_number(v: Any) -> int | float | None:
    """Text as a number, as people write it, or None."""
    if js.is_number(v):
        return v if math.isfinite(v) else None
    if nullish(v) or isinstance(v, bool):
        return None
    s = _MARKS.sub("", to_text(v))
    negative = len(s) >= 2 and s[0] == "(" and s[-1] == ")"
    if negative:
        s = s[1:-1]
    s = s.replace(".", "").replace(",", ".", 1) if _COMMA_DECIMALS.fullmatch(s) else s.replace(",", "")
    n = js.parse_number(s) if s else NAN
    if js.is_nan(n):
        return None
    return -n if negative else n


def duration_hours(v: Any) -> int | float | None:
    """A length of time as decimal hours, or None."""
    if js.is_number(v):
        return v if math.isfinite(v) else None
    if nullish(v):
        return None
    s = to_text(v).strip(js.WHITESPACE).lower()
    if not s:
        return None

    def part(text: str | None) -> float:
        return float((text or "0").replace(",", "."))

    def rounded(hours: float) -> int | float:
        return js.number(js.math_round(hours * 10000) / 10000)

    if m := _CLOCK.fullmatch(s):
        return rounded((part(m[2]) + part(m[3]) / 60 + part(m[4]) / 3600) * (-1 if m[1] else 1))
    if (m := _UNITS.fullmatch(s)) and (m[1] or m[2] or m[3]):
        return rounded(part(m[1]) + part(m[2]) / 60 + part(m[3]) / 3600)
    return to_number(s)


def parse_date(v: Any, order: Any = "MDY") -> str | None:
    """A written date as YYYY-MM-DD, or None."""
    if blank(v):
        return None
    s = to_text(v).strip(js.WHITESPACE)
    if m := _ISO_START.match(s):
        return m[0]
    m = _PARTS.match(s)
    if not m:
        ms = js.parse_time(s)
        return None if js.is_nan(ms) else js.iso_date(ms)
    a, b, c = m.groups()
    o = "MDY" if nullish(order) else to_text(order).upper()
    if len(a) == 4 or o == "YMD":
        y, mo, d = a, b, c
    elif o == "DMY":
        d, mo, y = a, b, c
    else:
        mo, d, y = a, b, c
    if len(y) == 2:
        y = f"20{y}"
    if not (1 <= int(mo) <= 12 and 1 <= int(d) <= 31):
        return None
    ms = js.days_from_civil(int(y), int(mo), int(d)) * js.DAY
    return f"{int(y):04d}-{int(mo):02d}-{int(d):02d}" if js.civil(ms) == (int(y), int(mo), int(d)) else None


# ---------- evaluating ----------

Scope = Mapping[str, Any]
Args = list[Any]
_Op = Callable[[Args, Scope], Any]


def _arg(args: Args, i: int, sc: Scope) -> Any:
    return _ev(args[i], sc) if i < len(args) else UNDEFINED


def _with_row(sc: Scope, row: Any) -> dict[str, Any]:
    return {**sc, "row": row, "item": row, "outer": sc.get("row", UNDEFINED)}


def _keep(items: list[Any], test: Any, sc: Scope) -> list[Any]:
    return [x for x in items if truthy(_ev(test, _with_row(sc, x)))]


def _field(items: Any, args: Args, sc: Scope) -> list[Any]:
    rows = _items(items)
    if len(args) < 2 or args[1] is None:
        return rows
    f = args[1]
    return [get(x, f) if isinstance(f, str) else _ev(f, _with_row(sc, x)) for x in rows]


def _var(args: Args, sc: Scope) -> Any:
    v = get(sc, _arg(args, 0, sc))
    return _ev(args[1], sc) if v is UNDEFINED and len(args) > 1 else v


def _compare(test: Callable[[Any, Any], bool]) -> _Op:
    def op(args: Args, sc: Scope) -> bool:
        a, b = _arg(args, 0, sc), _arg(args, 1, sc)
        if isinstance(a, str) and isinstance(b, str):
            return test(js.text_order(a), js.text_order(b))
        return test(num(a), num(b))

    return op


def _and(args: Args, sc: Scope) -> Any:
    v: Any = True
    for a in args:
        v = _ev(a, sc)
        if not truthy(v):
            return v
    return v


def _or(args: Args, sc: Scope) -> Any:
    v: Any = False
    for a in args:
        v = _ev(a, sc)
        if truthy(v):
            return v
    return v


def _if(args: Args, sc: Scope) -> Any:
    i = 0
    while i + 1 < len(args):
        if truthy(_ev(args[i], sc)):
            return _ev(args[i + 1], sc)
        i += 2
    return _arg(args, i, sc)


def _in(args: Args, sc: Scope) -> bool:
    b, a = _arg(args, 1, sc), _arg(args, 0, sc)
    if isinstance(b, list):
        return js.includes([norm(x) for x in b], norm(a))
    return isinstance(b, str) and to_text(a) in b


def _sum(values: Iterable[Any]) -> int | float:
    total = 0.0
    for v in values:
        total += float(num(v))
    return js.number(total)


def _product(args: Args, sc: Scope) -> int | float:
    total: float = 1
    for a in args:
        total = float(total) * float(num(_ev(a, sc)))
    return js.number(total)


def _minus(args: Args, sc: Scope) -> int | float:
    a = float(num(_arg(args, 0, sc)))
    return js.number(-a if len(args) == 1 else a - float(num(_arg(args, 1, sc))))


def _divide(args: Args, sc: Scope) -> int | float | None:
    d = float(num(_arg(args, 1, sc)))
    return None if d == 0 else js.number(float(num(_arg(args, 0, sc))) / d)


def _round(args: Args, sc: Scope) -> int | float:
    places = num(_arg(args, 1, sc)) if len(args) > 1 else 0
    try:
        p = 10.0**places
    except OverflowError:
        p = math.inf
    scaled = js.math_round((float(num(_arg(args, 0, sc))) + 2.220446049250313e-16) * p)
    if p == 0:
        return NAN if scaled == 0 or js.is_nan(scaled) else math.copysign(math.inf, scaled)
    return js.number(scaled / p)


def _coalesce(args: Args, sc: Scope) -> Any:
    for a in args:
        v = _ev(a, sc)
        if not blank(v):
            return v
    return None


def _present(args: Args, sc: Scope) -> bool:
    v = _arg(args, 0, sc)
    return not blank(v) and v != []


def _data(name: str) -> _Op:
    def op(args: Args, sc: Scope) -> Any:
        source = sc.get(f"${name}")
        if not callable(source):
            raise ExprError("EXPR_SCOPE", f"{name} needs a data scope")
        what = _arg(args, 0, sc)
        rows = source(sc.get("row", UNDEFINED), what) if name == "related" else source(what)
        return _keep(rows or [], args[1], sc) if len(args) > 1 else rows or []

    return op


def _count(args: Args, sc: Scope) -> Any:
    v = _arg(args, 0, sc)
    if len(args) > 1:
        return len(_keep(_items(v), args[1], sc))
    return 0 if nullish(v) else prop(v, "length")


def _end(i: int) -> _Op:
    def op(args: Args, sc: Scope) -> Any:
        a = _arg(args, 0, sc)
        return a[i] if isinstance(a, list) and a else None

    return op


def _distinct(args: Args, sc: Scope) -> list[Any]:
    seen: set[Any] = set()
    out: list[Any] = []
    for v in _items(_arg(args, 0, sc)):
        if isinstance(v, (dict, list)):
            v = js.stringify(v)
        key = ("nan",) if js.is_nan(v) else (type(v).__name__ if isinstance(v, bool) or not js.is_number(v) else "number", v)
        if key not in seen:
            seen.add(key)
            out.append(v)
    return [js.loads(v) if isinstance(v, str) and v[:1] in ("[", "{") else v for v in out]


def _join(args: Args, sc: Scope) -> str:
    values = [to_text(v) for v in _items(_arg(args, 0, sc)) if not blank(v)]
    return (to_text(_arg(args, 1, sc)) if len(args) > 1 else ", ").join(values)


def _lower(args: Args, sc: Scope) -> Any:
    v = _arg(args, 0, sc)
    return v if nullish(v) else to_text(v).lower()


def _now(sc: Scope) -> str:
    now = sc.get("$now")
    return js.now_iso() if nullish(now) else to_text(now)


def _short_date(args: Args, sc: Scope) -> str | None:
    v = _arg(args, 0, sc)
    if blank(v):
        return None
    ms = to_date(to_text(v)[:10])
    if js.is_nan(ms):
        return "NaN undefined NaN"
    y, m, d = js.civil(ms)
    return f"{d} {js.MONTHS[m - 1]}" + ("" if str(y) == _now(sc)[:4] else f" {y}")


def _extreme(pick: Callable[..., Any]) -> _Op:
    def op(args: Args, sc: Scope) -> Any:
        raw = [v for v in _field(_arg(args, 0, sc), args, sc) if not blank(v)]
        if raw and all(isinstance(v, str) and js.is_nan(js.parse_number(v)) for v in raw):
            return pick(raw, key=js.text_order)  # Dates and times compare as text.
        values = [n for n in map(num, raw) if not js.is_nan(n)]
        return pick(values) if values else None

    return op


def _head(n: int, suffix: str = "", *, empty_is_null: bool = True) -> _Op:
    def op(args: Args, sc: Scope) -> str | None:
        v = _arg(args, 0, sc)
        return None if nullish(v) or (empty_is_null and v == "") else to_text(v)[:n] + suffix

    return op


def _add_days(args: Args, sc: Scope) -> str:
    ms, n = to_date(_arg(args, 0, sc)), num(_arg(args, 1, sc))
    if js.is_nan(ms) or not math.isfinite(n):
        return js.iso_date(NAN)
    day = js.civil(ms)[2]
    return js.iso_date(js.valid_ms(ms + (math.trunc(day + n) - day) * js.DAY))


def _start_of_week(args: Args, sc: Scope) -> str:
    ms = to_date(_arg(args, 0, sc))
    # 1970-01-01 was a Thursday, three days after a Monday.
    return js.iso_date(ms if js.is_nan(ms) else ms - ((ms // js.DAY + 3) % 7) * js.DAY)


def _hours(args: Args, sc: Scope) -> int | float:
    a, b = to_date(_arg(args, 0, sc)), to_date(_arg(args, 1, sc))
    return js.number(js.math_round((b - a) / 36e5 * 100) / 100)


def _trim(args: Args, sc: Scope) -> Any:
    v = _arg(args, 0, sc)
    return v if nullish(v) else to_text(v).strip(js.WHITESPACE)


def _split(args: Args, sc: Scope) -> list[str]:
    v = _arg(args, 0, sc)
    if blank(v):
        return []
    text, sep = to_text(v), to_text(_arg(args, 1, sc))
    parts = [x.strip(js.WHITESPACE) for x in (text.split(sep) if sep else list(text))]
    return [x for x in parts if x]


_OPS: dict[str, _Op] = {
    "var": _var,
    "==": lambda a, s: js.same(norm(_arg(a, 0, s)), norm(_arg(a, 1, s))),
    "!=": lambda a, s: not js.same(norm(_arg(a, 0, s)), norm(_arg(a, 1, s))),
    "<": _compare(lambda a, b: a < b),
    "<=": _compare(lambda a, b: a <= b),
    ">": _compare(lambda a, b: a > b),
    ">=": _compare(lambda a, b: a >= b),
    "and": _and,
    "or": _or,
    "not": lambda a, s: not truthy(_arg(a, 0, s)),
    "if": _if,
    "in": _in,
    "+": lambda a, s: _sum(_ev(x, s) for x in a),
    "-": _minus,
    "*": _product,
    "/": _divide,
    "round": _round,
    "cat": lambda a, s: "".join("" if nullish(v) else to_text(v) for v in (_ev(x, s) for x in a)),
    "coalesce": _coalesce,
    "present": _present,
    "related": _data("related"),
    "rows": _data("rows"),
    "filter": lambda a, s: _keep(_items(_arg(a, 0, s)), a[1] if len(a) > 1 else UNDEFINED, s),
    "map": lambda a, s: [_ev(a[1] if len(a) > 1 else UNDEFINED, _with_row(s, x)) for x in _items(_arg(a, 0, s))],
    "sum": lambda a, s: _sum(_field(_arg(a, 0, s), a, s)),
    "count": _count,
    "first": _end(0),
    "last": _end(-1),
    "distinct": _distinct,
    "join": _join,
    "lower": _lower,
    "short-date": _short_date,
    "min": _extreme(min),
    "max": _extreme(max),
    "some": lambda a, s: any(truthy(_ev(a[1] if len(a) > 1 else UNDEFINED, _with_row(s, x))) for x in _items(_arg(a, 0, s))),
    "all": lambda a, s: all(truthy(_ev(a[1] if len(a) > 1 else UNDEFINED, _with_row(s, x))) for x in _items(_arg(a, 0, s))),
    "today": lambda a, s: _now(s)[:10],
    "now": lambda a, s: _now(s),
    "date": _head(10, empty_is_null=False),
    "add-days": _add_days,
    "start-of-week": _start_of_week,
    "start-of-month": _head(7, "-01"),
    "month": _head(7),
    "hours": _hours,
    "trim": _trim,
    "number": lambda a, s: to_number(_arg(a, 0, s)),
    "duration-hours": lambda a, s: duration_hours(_arg(a, 0, s)),
    "parse-date": lambda a, s: parse_date(_arg(a, 0, s), _arg(a, 1, s) if len(a) > 1 else "MDY"),
    "split": _split,
}


def _ev(node: Any, sc: Scope) -> Any:
    if isinstance(node, list):
        return [_ev(n, sc) for n in node]
    if not isinstance(node, dict):
        return node
    op = next(iter(node), "undefined")
    fn = _OPS.get(op)
    if fn is None:
        raise ExprError("EXPR_OPERATOR", f'Unknown operator "{op}"')
    raw = node[op]
    return fn(raw if isinstance(raw, list) else [] if raw is None else [raw], sc)


def evaluate(tree: Any, scope: Scope | None = None) -> Any:
    """What an expression comes to. `scope` holds named values (row, user, params…), plus
    $related(row, relationship) and $rows(record id) for data, and $now for the clock."""
    try:
        return _ev(tree, scope or {})
    except (ArithmeticError, TypeError, ValueError, RecursionError) as e:
        raise ExprError("EXPR_TYPE", str(e)) from e


def holds(rule: Any, scope: Scope) -> bool:
    return truthy(evaluate(parse_rule(rule), scope))
