"""An app's answer to one call, for a host that applies the changes itself.

A host reads the rows, asks here what a call comes to, and applies the changes in its own
transaction. The Python counterpart of packages/app-definition/src/postgres-worker.mjs and
local-postgres-reply.mjs, which explain the reply's shape: {outcome, effects, messages}.
"""

from __future__ import annotations

import math
from typing import Any

from . import js
from .engine import EngineError, MemoryStore, Row, read_snapshot, run_action
from .model import Index, Json

# The most changes and messages one call may ask for together.
MAX_EFFECTS = 256
SNAPSHOT = "snapshot"


class _Recorder(MemoryStore):
    """Rows in memory that notes each change made to them."""

    def __init__(self, idx: Index, seed: list[tuple[str, list[Row]]]) -> None:
        super().__init__(idx, seed)
        self.changes: list[tuple[str, str, str, Row]] = []

    async def insert(self, record: str, row: Row) -> None:
        await super().insert(record, row)
        self.changes.append(("insert", record, js.to_text(row[self.key_name(record)]), row))

    async def update(self, record: str, key: str, values: Row) -> None:
        await super().update(record, key, values)
        self.changes.append(("update", record, key, values))

    async def remove(self, record: str, key: str) -> None:
        await super().remove(record, key)
        self.changes.append(("delete", record, key, {}))


async def answer(idx: Index, identity: Json, operation: str, inputs: Json, rows: list[tuple[str, list[Row]]], *, now: str | None = None) -> Json:
    """What a call comes to on these rows. `operation` is an action's id, or "snapshot" for
    everything the person may see. The rows given are not changed."""
    store = _Recorder(idx, rows)
    if operation == SNAPSHOT:
        snap = await read_snapshot(idx, store, identity, now=now)
        return _reply({"ok": True, "records": snap.records, "now": snap.now})
    try:
        outcome = await run_action(idx, store, identity, operation, inputs, now=now)
    except EngineError as e:
        return _reply({"ok": False, "code": e.code, "message": str(e)})
    if not outcome["ok"]:
        return _reply(outcome)
    effects = _folded(idx, store.changes)
    messages = _messages(outcome.pop("notifications", []))
    if len(effects) + len(messages) > MAX_EFFECTS:
        message = f"This would return {len(effects)} effects and {len(messages)} messages at once; an action returns at most {MAX_EFFECTS} effects and messages"
        return _reply({"ok": False, "code": "TOO_MANY_ROWS", "message": message})
    return _reply(outcome, effects, messages)


def _folded(idx: Index, changes: list[tuple[str, str, str, Row]]) -> list[Json]:
    """One effect for each row changed, where its first change was."""
    states: dict[tuple[str, str], tuple[str, Row]] = {}
    state: tuple[str, Row]
    for kind, record, key, values in changes:
        before = states.get((record, key))
        if kind == "delete":
            # A row made and removed in one action never reaches the database.
            state = ("none" if before and before[0] == "insert" else "delete", {})
        elif kind == "insert" and before and before[0] == "delete":
            rec = idx.record_by_id(record)
            state = ("update", {k: v for k, v in values.items() if not rec or k != rec.key_name})
        elif kind == "update" and before:
            state = (before[0], {**before[1], **values})
        else:
            state = (kind, dict(values))
        states[record, key] = state
    effects: list[Json] = []
    for (record, key), (kind, values) in states.items():
        values = {k: None if v is js.UNDEFINED else v for k, v in values.items()}
        if kind == "delete":
            effects.append({"record": record, "kind": kind, "key": key})
        elif kind == "insert" and values:
            effects.append({"record": record, "kind": kind, "values": values})
        elif kind == "update" and values:
            effects.append({"record": record, "kind": kind, "key": key, "values": values})
    return effects


def _messages(notifications: list[Json]) -> list[Json]:
    """One message for each person each notification goes to."""
    pairs = [(n, to) for n in notifications for to in n["to"]]
    return [
        {"id": f"m{i}", "channel": n["channel"], "payload": {"template": n["template"], "to": to, "values": n["values"], "about": n["about"], "step": n["step"]}}
        for i, (n, to) in enumerate(pairs, 1)
    ]


def _reply(outcome: Json, effects: list[Json] | None = None, messages: list[Json] | None = None) -> Json:
    reply: Json = _json({"outcome": outcome, "effects": effects or [], "messages": messages or []})
    return reply


def _json(v: Any) -> Any:
    """A value as JSON.stringify would send it: what is missing left out, what is not a number null."""
    if isinstance(v, dict):
        return {k: _json(x) for k, x in v.items() if x is not js.UNDEFINED}
    if isinstance(v, list):
        return [_json(x) for x in v]
    return None if v is js.UNDEFINED or (isinstance(v, float) and not math.isfinite(v)) else v
