"""An app's change history, as a person may read it (packages/app-definition/src/history.mjs)."""

from __future__ import annotations

import math
from typing import Any

from . import js
from .model import Index, Json, items


class HistoryRefused(Exception):
    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.code = "NO_HISTORY"


def _allows(roles: Any, identity: Json | None) -> bool:
    return not items(roles) or any(r in items((identity or {}).get("roles")) for r in roles)


def history_records(idx: Index, identity: Json | None) -> set[str]:
    """The records whose history this person may read: those a history region shows them."""
    out = set()
    for screen in idx.screens.values():
        if not _allows(screen.get("roles"), identity):
            continue
        for region in items(screen.get("regions")):
            if region.get("kind") == "history" and _allows(region.get("roles"), identity):
                rec = idx.record(region.get("record") or (screen.get("param") or {}).get("record"))
                if rec:
                    out.add(rec.id)
    return out


def visible_history(idx: Index, identity: Json | None, records: dict[str, list[Json]], entries: list[Json], *, record: Any = None, key: Any = None, limit: Any = 50) -> list[Json]:
    """The entries this person may read, newest first: only of rows they may see now."""
    allowed = history_records(idx, identity)
    asked = None
    if record:
        rec = idx.record_by_id(record) if isinstance(record, str) else idx.record(record)
        asked = rec.id if rec else js.to_text(record)
    if not allowed:
        raise HistoryRefused("This app shows you no history")
    if asked and asked not in allowed:
        raise HistoryRefused(f"This app shows you no history of {asked}")
    seen = {id: {js.to_text(r["$key"]) for r in items(records.get(id))} for id in allowed}
    n = js.to_number(limit)
    most = max(1, min(500, math.trunc(n) if n and math.isfinite(n) else 500 if n == math.inf else 1 if n == -math.inf else 50))
    kept = [
        e
        for e in entries
        if (not asked or e["record"] == asked) and (key is None or js.to_text(e["key"]) == js.to_text(key)) and js.to_text(e["key"]) in seen.get(e["record"], ())
    ]
    return sorted(kept, key=lambda e: js.text_order(e["at"]), reverse=True)[:most]
