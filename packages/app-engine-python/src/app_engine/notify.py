"""Messages an app's notify steps ask for (packages/app-definition/src/notify.mjs)."""

from __future__ import annotations

import math
from typing import Any

from . import js

MAX_VALUE_LENGTH = 1024
MAX_RECIPIENTS = 256


def message_value(v: Any) -> tuple[Any, str | None]:
    """A value a message may carry, or the reason it may not: (value, problem)."""
    if js.nullish(v):
        return "", None
    if isinstance(v, bool):
        return v, None
    if js.is_number(v):
        return (v, None) if math.isfinite(v) else (None, "is not a number")
    if isinstance(v, str):
        return (None, f"is longer than {MAX_VALUE_LENGTH} characters") if js.text_length(v) > MAX_VALUE_LENGTH else (v, None)
    return None, "is a list or a row, not one value"


def recipients_of(v: Any) -> list[str]:
    """The people a message goes to: one, or a list (blank ones dropped, each once)."""
    flat = [y for x in v for y in (x if isinstance(x, list) else [x])] if isinstance(v, list) else [v]
    out: list[str] = []
    for x in flat:
        if isinstance(x, dict):
            x = x["email"] if not js.nullish(x.get("email")) else x.get("$key")
        if js.blank(x):
            continue
        r = js.to_text(x).strip(js.WHITESPACE)
        if r and r not in out:
            out.append(r)
    return out
