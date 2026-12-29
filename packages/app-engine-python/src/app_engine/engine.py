"""What an app definition means at run time, wherever its rows live.

The Python counterpart of packages/app-definition/src/engine.mjs: derived values, access
rules, and actions (umf.actions recipes and umf.app steps) carried out against a Store.
Both engines are held to the shared cases in packages/app-definition/conformance.
"""

from __future__ import annotations

import itertools
import math
import re
import secrets
import time
from collections.abc import Awaitable, Callable, Iterable, Mapping
from dataclasses import dataclass
from typing import Any, Protocol, TypeVar

from . import js
from .expr import ExprError, evaluate, holds, parse_rule
from .js import UNDEFINED, blank, prop, to_text
from .model import APP, Field, Index, Json, Record, items, literal_value, ref_key
from .notify import MAX_RECIPIENTS, message_value, recipients_of

# The most rows one action step, and one release data step, may touch.
MAX_STEP_ROWS = 256
MAX_DATA_STEP_ROWS = 10_000
# How many times derived values are worked out, so that they may read each other.
PASSES = 3

T = TypeVar("T")
Row = dict[str, Any]
Rows = dict[str, list[Row]]


class Store(Protocol):
    """Where an app's rows live, keyed by field name. `transaction` undoes everything `work`
    did when it raises. Numbers are int or float (never Decimal), dates and times ISO text."""

    async def all(self, record: str) -> list[Row]: ...
    async def insert(self, record: str, row: Row) -> None: ...
    async def update(self, record: str, key: str, values: Row) -> None: ...
    async def remove(self, record: str, key: str) -> None: ...
    async def transaction(self, work: Callable[[], Awaitable[T]]) -> T: ...


class EngineError(Exception):
    def __init__(self, code: str, message: str, field: str | None = None) -> None:
        super().__init__(message)
        self.code, self.field = code, field


class Refusal(EngineError):
    """The action may not be done as asked. Raised inside the transaction, so all of it is undone."""


Handler = Callable[..., Awaitable[Json]]


def _refused(e: Refusal) -> Json:
    return {"ok": False, "code": e.code, "message": str(e), **({"field": e.field} if e.field else {})}


# ---------- reading ----------


@dataclass(frozen=True)
class Snapshot:
    records: Rows  # what the person may see
    all: Rows
    now: str


async def read_snapshot(idx: Index, store: Store, identity: Json | None, *, now: str | None = None) -> Snapshot:
    """Every row with its derived values, and those the person may see, by record id. Access
    comes last: a derived total may count rows the person can't list."""
    stored: Rows = {rec.id: await store.all(rec.id) for rec in idx.records.values()}
    scope = make_scope(idx, stored, identity, now)
    rows: Rows = {rec.id: [_decorate(idx, rec, row, scope) for row in stored[rec.id]] for rec in idx.records.values()}
    # Derived values may read other rows' derived values, so they are worked out twice more. In
    # these passes a record reads what the same pass made of the records before it.
    for _ in range(PASSES - 1):
        found = _Rows(rows)
        scope = _scope(idx, found, identity, now)
        for rec in idx.records.values():
            found.replace(rec.id, [_decorate(idx, rec, row, scope) for row in rows[rec.id]])
    scope = make_scope(idx, rows, identity, now)
    visible = {rec.id: [row for row in rows[rec.id] if can_see(idx, rec, row, identity, scope)] for rec in idx.records.values()}
    return Snapshot(visible, rows, scope["$now"])


def _decorate(idx: Index, rec: Record, row: Row, scope: Json) -> Row:
    out = {**row, "$key": to_text(prop(row, rec.key_name)), "$record": rec.id}
    inner = {**scope, "row": out}
    for d in idx.derived.get(rec.key, ()):
        try:
            out[d["name"]] = evaluate(parse_rule(d["expression"]), inner)
        except ExprError:
            out[d["name"]] = None
    return out


class _Rows:
    """Rows by the text of one field's value, worked out once for each field asked about."""

    def __init__(self, rows: Rows) -> None:
        self.rows = rows
        self._by: dict[tuple[str, str], dict[str, list[Row]]] = {}

    def where(self, record: str, name: str, value: Any) -> list[Row]:
        by = self._by.get((record, name))
        if by is None:
            by = self._by[record, name] = {}
            for r in self.rows.get(record, ()):
                by.setdefault(to_text(prop(r, name)), []).append(r)
        return by.get(to_text(value), [])

    def replace(self, record: str, rows: list[Row]) -> None:
        self.rows[record] = rows
        self._by = {k: v for k, v in self._by.items() if k[0] != record}


def make_scope(idx: Index, rows: Rows, identity: Json | None, now: str | None = None) -> Json:
    """What an expression may read: the person, the app, the clock and these rows."""
    return _scope(idx, _Rows(rows), identity, now)


def _scope(idx: Index, found: _Rows, identity: Json | None, now: str | None) -> Json:
    rows = found.rows
    user = None
    if identity:
        key = identity.get("key")
        person = idx.record((idx.app.get("identity") or {}).get("record"))
        mine = found.where(person.id, person.key_name, key) if person and key is not None else []
        named = {k: identity.get(k, UNDEFINED) for k in ("id", "name", "email", "roles")}
        user = {**named, "key": key, **(identity.get("attributes") or {}), "row": mine[0] if mine else None}

    def all_of(record: Any) -> list[Row]:
        rec = idx.record_by_id(record)
        return rows.get(rec.id if rec else record, []) if rec or isinstance(record, str) else []

    clock = (idx.app.get("samples") or {}).get("clock")
    return {
        "user": user,
        "app": {"name": idx.app.get("name", UNDEFINED)},
        "$now": next((t for t in (now, clock) if t is not None), None) or js.now_iso(),
        "$rows": all_of,
        "$related": lambda row, name: _related(idx, found, row, name),
    }


def _related(idx: Index, found: _Rows, row: Any, name: Any) -> list[Row]:
    """Rows related to `row` through a relationship (by id or name), in either direction."""
    if not isinstance(row, dict):
        return []
    rec = idx.record_by_id(row.get("$record")) or next((r for r in idx.records.values() if all(f.name in row for f in r.fields)), None)
    rel = idx.relationship_by_name(rec, name) if rec else None
    if not rec or not rel or not rel.field_name:
        return []
    source, target = idx.records[rel.source], idx.records[rel.target]
    if source is rec:
        return found.where(target.id, target.key_name, prop(row, rel.field_name))
    return found.where(source.id, rel.field_name, prop(row, rec.key_name))


def _has_role(identity: Json | None, roles: Iterable[str]) -> bool:
    mine = items((identity or {}).get("roles"))
    return any(r in mine for r in roles)


def can_see(idx: Index, rec: Record, row: Row, identity: Json | None, scope: Json) -> bool:
    rules = [a for a in items(idx.app.get("access")) if ref_key(a["record"]) == rec.key]
    return not rules or any(_has_role(identity, a["roles"]) and (not a.get("when") or _holds(a["when"], {**scope, "row": row})) for a in rules)


def _holds(rule: Any, scope: Json) -> bool:
    try:
        return holds(rule, scope)
    except ExprError:
        return False


# ---------- acting ----------


def may_run(idx: Index, action_id: str, identity: Json | None) -> bool:
    """Can the person run the action at all (authorization only)?"""
    auth = (idx.actions.get(action_id) or {}).get("authorization") or {}
    return auth.get("kind") == "roles" and _has_role(identity, items(auth.get("roles")))


def _parameters(action: Json) -> list[Json]:
    return items(action.get("parameters"))


def _effects(action: Json) -> list[Json]:
    return items((action.get("binding") or {}).get("effects"))


def _created_record(idx: Index, action: Json) -> Record | None:
    create = next((e for e in _effects(action) if e["kind"] == "create"), None)
    return idx.record(create["record"]) if create else None


def _is_key_param(idx: Index, action: Json, parameter: Json) -> bool:
    rec, f = _created_record(idx, action), idx.field(parameter.get("field"))
    return bool(rec and f and f.name == rec.key_name)


async def check_action(
    idx: Index, store: Store, identity: Json | None, action_id: str, params: Json | None,
    *, now: str | None = None, snapshot: Snapshot | None = None,
) -> Json | None:  # fmt: skip
    """None when the action would run, or why not: {code, message, field?}."""
    a = idx.actions.get(action_id)
    if not a:
        return {"code": "ACTION_UNKNOWN", "message": f"There is no action {action_id}"}
    if not may_run(idx, action_id, identity):
        who = (identity or {}).get("name")
        return {"code": "FORBIDDEN", "message": f"{'You' if who is None else who} may not {a['name'].lower()}"}
    snap = snapshot or await read_snapshot(idx, store, identity, now=now)
    resolved: Json = {}
    for p in _parameters(a):
        v = (params or {}).get(p["id"], UNDEFINED)
        if p["kind"] == "entity":
            rec = _need(idx.record(p["target"]), p["id"])
            row = _by_key(snap.records[rec.id], to_text(v))
            if row is None:
                return {"code": "NOT_FOUND", "message": f"That {rec.title.lower()} is not available", "field": p["id"]}
            resolved[p["id"]] = row
            continue
        f = idx.field(p.get("field"))
        if p.get("required") and blank(v) and not _is_key_param(idx, a, p):
            return {"code": "REQUIRED", "message": f"Enter {f.title.lower() if f else p['id']}", "field": p["id"]}
        if not blank(v) and f and (bad := _type_error(f, v)):
            return {"code": "INVALID", "message": bad, "field": p["id"]}
        resolved[p["id"]] = v
    scope = {**make_scope(idx, snap.all, identity, snap.now), "params": resolved, "param": resolved}
    for c in items(a.get("preconditions")):
        if not _holds(c["rule"], scope):
            failure = c.get("failure") or {}
            return {"code": failure.get("code", "PRECONDITION"), "message": failure.get("message", f"{a['name']} is not possible now")}
    return None


def _need(rec: Record | None, what: str) -> Record:
    if rec is None:
        raise EngineError("ENGINE_RECORD", f"{what} names a record the definition does not have")
    return rec


def _by_key(rows: list[Row], key: str) -> Row | None:
    return next((r for r in rows if r["$key"] == key), None)


_DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")


def _type_error(f: Field, v: Any) -> str | None:
    match f.scalar_type:
        case "decimal" | "float" | "integer":
            n = js.to_number(v)
            if js.is_nan(n):
                return f"{f.title} must be a number"
            if f.scalar_type == "integer" and not float(n).is_integer():
                return f"{f.title} must be a whole number"
            span = f.facets.get("range") or {}
            least = literal_value(span.get("min"))
            if least is not None and (n <= least if span.get("minInclusive") is False else n < least):
                return f"{f.title} must be more than {to_text(least)}"
            return None
        case "date":
            return None if _DATE.fullmatch(to_text(v)) else f"{f.title} must be a date"
        case "timestamp":
            return f"{f.title} must be a date and time" if js.is_nan(js.parse_time(to_text(v))) else None
        case "boolean":
            return None if isinstance(v, bool) or v in ("true", "false") else f"{f.title} must be yes or no"
    if f.allowed_values and not js.includes(f.allowed_values, v):
        return f"{f.title} must be one of {', '.join(map(to_text, f.allowed_values))}"
    return None


def _coerce(f: Field | None, v: Any) -> Any:
    if blank(v):
        return None
    match f.scalar_type if f else None:
        case "decimal" | "float":
            return js.to_number(v)
        case "integer":
            n = js.to_number(v)
            return js.number(float(math.trunc(n))) if math.isfinite(n) else n
        case "boolean":
            return v is True or v == "true"
    return v


_minted = itertools.count()


def new_key(prefix: str = "r") -> str:
    return f"{prefix}-{_base36(time.time_ns() // 1_000_000)}{_base36(next(_minted))}{_base36(secrets.randbelow(36**4)).rjust(4, '0')}"


def _base36(n: int) -> str:
    out = ""
    while True:
        n, d = divmod(n, 36)
        out = "0123456789abcdefghijklmnopqrstuvwxyz"[d] + out
        if not n:
            return out


def _is_steps(action: Json) -> bool:
    binding = action.get("binding") or {}
    return binding.get("kind") == "handler" and (binding.get("profile") or {}).get("id") == APP


async def run_action(
    idx: Index, store: Store, identity: Json | None, action_id: str, params: Json | None = None,
    *, now: str | None = None, handlers: Mapping[str, Handler] | None = None,
) -> Json:  # fmt: skip
    """Run an action, in the store's transaction: {ok: True, created?, changed, notifications?},
    or {ok: False, code, message, field?} with nothing changed."""
    a = idx.actions.get(action_id)
    if not a:
        return {"ok": False, "code": "ACTION_UNKNOWN", "message": f"There is no action {action_id}"}

    async def work() -> Json:
        return _done(await _perform(idx, store, identity, a, params or {}, now, handlers))

    try:
        return await store.transaction(work)
    except Refusal as e:
        return _refused(e)


def _done(result: Json) -> Json:
    if not result["ok"]:
        raise Refusal(result["code"], result["message"], result.get("field"))
    return result


async def run_action_each(
    idx: Index, store: Store, identity: Json | None, action_id: str, each: list[Json],
    *, now: str | None = None, handlers: Mapping[str, Handler] | None = None,
) -> Json:  # fmt: skip
    """Run one action for each of several parameter sets, all or nothing."""
    a = idx.actions.get(action_id)
    if not a:
        return {"ok": False, "code": "ACTION_UNKNOWN", "message": f"There is no action {action_id}"}
    if not isinstance(each, list) or not each:
        return {"ok": False, "code": "REQUIRED", "message": "Choose the rows to act on"}
    if len(each) > MAX_STEP_ROWS:
        return {"ok": False, "code": "TOO_MANY_ROWS", "message": f"{a['name']} can run on at most {MAX_STEP_ROWS} rows at once; choose fewer"}

    async def work() -> Json:
        out: Json = {"ok": True, "changed": []}
        notifications: list[Json] = []
        for i, params in enumerate(each):
            r = await _perform(idx, store, identity, a, params or {}, now, handlers)
            if not r["ok"]:
                part = "part" if "imported" in r or (params or {}).get("file") else "row"
                message = f"Nothing was changed: {r['message']} ({part} {i + 1} of {len(each)})" if len(each) > 1 else r["message"]
                raise Refusal(r["code"], message, r.get("field"))
            out["changed"] += items(r.get("changed"))
            notifications += items(r.get("notifications"))
            if r.get("created"):
                out.setdefault("created", r["created"])
            if r.get("imported"):
                total = out.setdefault("imported", {"created": 0, "updated": 0, "skipped": 0})
                for k in total:
                    total[k] += r["imported"].get(k) or 0
        return {**out, **({"notifications": notifications} if notifications else {}), "runs": len(each)}

    try:
        return await store.transaction(work)
    except Refusal as e:
        return _refused(e)


async def _perform(idx: Index, store: Store, identity: Json | None, a: Json, params: Json, now: str | None, handlers: Mapping[str, Handler] | None) -> Json:
    """One run of an action, inside whatever transaction the caller holds."""
    p = dict(params)
    # A create's key is made here when nobody gave one.
    for prm in _parameters(a):
        if prm["kind"] == "value" and _is_key_param(idx, a, prm) and blank(p.get(prm["id"])):
            p[prm["id"]] = new_key(_need(_created_record(idx, a), a["id"]).id)
    if problem := await check_action(idx, store, identity, a["id"], p, now=now):
        return {"ok": False, **problem}
    if _is_steps(a):
        steps: list[Json] = next((s["steps"] for s in items(idx.app.get("actionSteps")) if s["action"] == a["id"]), [])
        try:
            return await _Steps(idx, store, identity, a["name"], _parameters(a), p, now).run(items(steps))
        except Refusal as e:
            return _refused(e)
    binding = a.get("binding") or {}
    if binding.get("kind") == "handler":
        profile = (binding.get("profile") or {}).get("id") or ""
        handler = (handlers or {}).get(profile)
        if not handler:
            return {"ok": False, "code": "CONNECTOR_UNBOUND", "message": f"{a['name']} needs {profile or 'a handler'}, which is not available here"}
        return await handler(idx=idx, store=store, identity=identity, action=a, params=p, now=now)
    return await _run_recipe(idx, store, a, p)


async def _run_recipe(idx: Index, store: Store, a: Json, p: Json) -> Json:
    changed: list[Json] = []
    created: Json | None = None
    created_keys: dict[str, tuple[Record, str]] = {}
    parameters = {x["id"]: x for x in _parameters(a)}
    skips_omitted = (a["binding"].get("profile") or {}).get("version") == "2"

    def omitted(assignment: Json) -> bool:
        name: str = assignment["value"].get("parameter", "")
        return skips_omitted and name != "" and name not in p and (parameters.get(name) or {}).get("required") is False

    def values(effect: Json, *, creating: bool) -> Row:
        out: Row = {}
        for assignment in items(effect.get("values")):
            if not creating and omitted(assignment):
                continue
            f, v = _need_field(idx, assignment["field"]), assignment["value"]
            out[f.name] = _coerce(f, p.get(v["parameter"]) if "parameter" in v else literal_value(v.get("literal")))
        return out

    def end(entity: Json | None) -> tuple[Record, str]:
        """The row an effect names: an earlier create's, or a parameter's."""
        entity = entity or {}
        if name := entity.get("parameter"):
            return _need(idx.record(parameters[name]["target"]), name), to_text(p.get(name))
        if entity.get("created") not in created_keys:
            raise EngineError("ENGINE_EFFECT", f"{a['name']} changes a row nothing before it created")
        return created_keys[entity["created"]]

    for e in _effects(a):
        kind = e["kind"]
        if kind == "create":
            rec = _need(idx.record(e["record"]), e["id"])
            row = {**{f.name: None for f in rec.fields}, **values(e, creating=True)}
            await store.insert(rec.id, row)
            key = to_text(row[rec.key_name])
            created_keys[e["id"]] = rec, key
            created = {"record": rec.id, "key": key}
            changed.append(created)
        elif kind in ("set", "delete"):
            rec, key = end(e.get("entity"))
            if kind == "delete":
                await store.remove(rec.id, key)
            else:
                await store.update(rec.id, key, values(e, creating=False))
            changed.append({"record": rec.id, "key": key})
        elif kind in ("link", "unlink"):
            name: str = (e.get("relationship") or {}).get("relationship", "")
            rel = idx.relationships.get(name)
            if not rel or not rel.field_name:
                raise EngineError("ENGINE_LINK", f"Relationship {name} has no foreign key field")
            key = end(e.get("source"))[1]
            source = idx.records[rel.source]
            await store.update(source.id, key, {rel.field_name: end(e.get("target"))[1] if kind == "link" else None})
            changed.append({"record": source.id, "key": key})
        else:
            raise EngineError("ENGINE_EFFECT", f"Effect kind {kind} is not supported by app profile 0.1")
    return {"ok": True, **({"created": created} if created else {}), "changed": changed}


def _need_field(idx: Index, ref: Any) -> Field:
    f = idx.field(ref)
    if f is None:
        raise EngineError("ENGINE_FIELD", f"There is no field {ref_key(ref)}")
    return f


# ---------- action steps ----------

_INPUT = re.compile(r"params?\.([^.]+)")


async def run_data_step(idx: Index, store: Store, identity: Json | None, data_step: Json, *, now: str | None = None) -> Json:
    """Carry out a release's data step on every row, not only those the person may see. The
    caller holds the transaction; a refusal is raised."""
    name = next((data_step[k] for k in ("name", "id") if data_step.get(k) is not None), "Data step")
    return await _Steps(idx, store, identity, name, [], {}, now, every_row=True).run(items(data_step.get("steps")))


class _Steps:
    """Carries out umf.app steps in order. Each reads the data as the steps before it left it,
    as the person, so its `where` only keeps rows they may see. A refusal is raised."""

    def __init__(self, idx: Index, store: Store, identity: Json | None, name: str, parameters: list[Json], p: Json, now: str | None, *, every_row: bool = False) -> None:
        self.idx, self.store, self.identity, self.name = idx, store, identity, name
        self.parameters, self.p, self.now, self.every_row = parameters, p, now, every_row
        self.optional = {x["id"] for x in parameters if x["kind"] == "value" and x.get("required") is False}
        self.created: dict[str, Row] = {}
        self.first: Json | None = None
        self.changed: list[Json] = []
        self.notifications: list[Json] = []

    async def run(self, steps: list[Json]) -> Json:
        if not steps:
            raise Refusal("STEP_INVALID", f"{self.name} has no steps to carry out")
        for step in steps:
            await self._step(step)
        return {
            "ok": True,
            **({"created": self.first} if self.first else {}),
            "changed": self.changed,
            **({"notifications": self.notifications} if self.notifications else {}),
        }

    async def _step(self, st: Json) -> None:
        idx = self.idx
        rec = idx.record(st["record"])
        if not rec:
            raise Refusal("STEP_INVALID", f"{self.name}: step {st['id']} works on a record that does not exist")
        snap = await read_snapshot(idx, self.store, self.identity, now=self.now)
        seen = snap.all if self.every_row else snap.records
        params: Json = {}
        for prm in self.parameters:
            v = self.p.get(prm["id"], UNDEFINED)
            params[prm["id"]] = _by_key(seen[_need(idx.record(prm["target"]), prm["id"]).id], to_text(v)) if prm["kind"] == "entity" else v
        scope = {**make_scope(idx, snap.all, self.identity, snap.now), "params": params, "param": params, "created": self.created}

        def kept(rows: list[Row]) -> list[Row]:
            where = st.get("where")
            return [row for row in rows if _holds(where, {**scope, "row": row})] if where else list(rows)

        if st["kind"] == "create":
            origin = idx.record(st["from"]) if st.get("from") else None
            sources: list[Row | None] = list(kept(seen[origin.id])) if origin else [None]
            self._bound(len(sources), rec)
            for source in sources:
                await self._create(st, rec, scope, source)
            return
        targets = self._targets(st, rec, params, snap, kept, seen)
        self._bound(len(targets), rec)
        for t in targets:
            if st["kind"] == "notify":
                self._notify(st, rec, scope, t)
                continue
            if st["kind"] == "delete":
                await self.store.remove(rec.id, t["$key"])
            else:
                await self.store.update(rec.id, t["$key"], self._values(st, rec, scope, t, creating=False))
            self.changed.append({"record": rec.id, "key": t["$key"]})

    def _targets(self, st: Json, rec: Record, params: Json, snap: Snapshot, kept: Callable[[list[Row]], list[Row]], seen: Rows) -> list[Row]:
        named = st.get("row") or {}
        if name := named.get("parameter"):
            if not params.get(name):
                raise Refusal("NOT_FOUND", f"That {rec.title.lower()} is not available", name)
            return [params[name]]
        if named.get("created"):
            made = self.created.get(named["created"])
            row = _by_key(snap.all[rec.id], made["$key"]) if made else None
            return [row] if row else []
        return kept(seen[rec.id])

    def _bound(self, n: int, rec: Record) -> None:
        most = MAX_DATA_STEP_ROWS if self.every_row else MAX_STEP_ROWS
        if n > most:
            kind = "a data step" if self.every_row else "an action"
            raise Refusal("TOO_MANY_ROWS", f"{self.name} would change {n} {rec.title.lower()} rows at once; {kind} changes at most {most}")

    def _values(self, st: Json, rec: Record, scope: Json, row: Row | None, *, creating: bool) -> Row:
        out: Row = {}
        for v in items(st.get("values")):
            f = self.idx.field(v["field"])
            if not f:
                raise Refusal("STEP_INVALID", f"{self.name}: step {st['id']} sets a field that does not exist")
            tree = parse_rule(v["value"])
            # An optional input the person left out leaves its field as it is.
            path = tree.get("var") if isinstance(tree, dict) else None
            given = _INPUT.fullmatch(path) if isinstance(path, str) else None
            if not creating and given and given[1] in self.optional and given[1] not in self.p:
                continue
            label = f.title.lower()
            try:
                value = _coerce(f, evaluate(tree, {**scope, "row": row}))
            except ExprError as e:
                raise Refusal("STEP_INVALID", f"{self.name} could not work out {label}: {e}") from e
            if js.is_nan(value):
                raise Refusal("STEP_INVALID", f"{self.name} worked out {label} as something that is not a number")
            if value is not None and (bad := _type_error(f, value)):
                raise Refusal("STEP_INVALID", f"{self.name}: {bad}", f.name)
            if value is None and f.nullability == "required" and not (creating and f.name == rec.key_name):
                raise Refusal("REQUIRED", f"{self.name} leaves {label} empty", f.name)
            out[f.name] = value
        return out

    async def _create(self, st: Json, rec: Record, scope: Json, source: Row | None) -> None:
        row = self._values(st, rec, scope, source, creating=True)
        if blank(row.get(rec.key_name)):
            row[rec.key_name] = new_key(rec.id)
        for f in rec.fields:
            if row.setdefault(f.name, None) is None and f.nullability == "required":
                raise Refusal("REQUIRED", f"{self.name} leaves {f.title.lower()} empty", f.name)
        await self.store.insert(rec.id, row)
        made = {"record": rec.id, "key": to_text(row[rec.key_name])}
        self.created.setdefault(st["id"], {**row, "$key": made["key"], "$record": rec.id})
        self.first = self.first or made
        self.changed.append(made)

    def _notify(self, st: Json, rec: Record, scope: Json, row: Row) -> None:
        if self.every_row:
            raise Refusal("STEP_INVALID", f"{self.name}: a data step changes rows; it sends no messages")
        n, inner = st.get("notify") or {}, {**scope, "row": row}
        values: Json = {}
        try:
            to = recipients_of(evaluate(parse_rule(n.get("to")), inner))
            for v in items(n.get("values")):
                values[v["name"]], problem = message_value(evaluate(parse_rule(v["value"]), inner))
                if problem:
                    raise ExprError("NOTIFY_INVALID", f"its {v['name']} {problem}")
        except ExprError as e:
            raise Refusal("STEP_INVALID", f"{self.name} could not work out a message: {e}") from e
        if len(to) > MAX_RECIPIENTS:
            raise Refusal("TOO_MANY_ROWS", f"{self.name} would message {len(to)} people about one {rec.title.lower()}; a message goes to at most {MAX_RECIPIENTS}")
        if to:
            about = {"record": rec.id, "key": row["$key"]}
            self.notifications.append({"step": st["id"], "channel": n.get("channel"), "template": n.get("template"), "to": to, "values": values, "about": about})


# ---------- sample data and a memory store ----------


def sample_rows(idx: Index) -> list[tuple[str, list[Row]]]:
    """The definition's sample rows, those a row points at before it."""
    given = {ref_key(s["record"]): s["rows"] for s in items((idx.app.get("samples") or {}).get("records"))}
    order: list[Record] = []
    seen: set[str] = set()

    def visit(rec: Record) -> None:
        if rec.key in seen:
            return
        seen.add(rec.key)
        for rel in idx.relationships.values():
            if rel.source == rec.key and rel.target in idx.records:
                visit(idx.records[rel.target])
        order.append(rec)

    for rec in idx.records.values():
        visit(rec)
    # A catalog source's rows are the catalog's, never samples.
    return [(rec.id, [{f.name: _coerce(f, r.get(f.name)) for f in rec.fields} for r in given.get(rec.key, [])]) for rec in order if rec.id not in idx.sources]


class MemoryStore:
    """Rows in memory, for tests and previews."""

    def __init__(self, idx: Index, seed: list[tuple[str, list[Row]]] | None = None) -> None:
        self._keys = {r.id: r.key_name for r in idx.records.values()}
        self.data: Rows = {id: [] for id in self._keys}
        for id, rows in sample_rows(idx) if seed is None else seed:
            self.data[id] = [dict(r) for r in rows]

    def key_name(self, record: str) -> str:
        return self._keys[record]

    def _is(self, record: str, row: Row, key: Any) -> bool:
        return to_text(prop(row, self._keys[record])) == to_text(key)

    async def all(self, record: str) -> list[Row]:
        return [dict(r) for r in self.data[record]]

    async def insert(self, record: str, row: Row) -> None:
        key = row[self._keys[record]]
        if any(self._is(record, r, key) for r in self.data[record]):
            raise EngineError("DUPLICATE_KEY", f"{record} {to_text(key)} already exists")
        self.data[record].append(dict(row))

    async def update(self, record: str, key: str, values: Row) -> None:
        row = next((r for r in self.data[record] if self._is(record, r, key)), None)
        if row is None:
            raise EngineError("NOT_FOUND", f"{record} {key} does not exist")
        row.update(values)

    async def remove(self, record: str, key: str) -> None:
        self.data[record] = [r for r in self.data[record] if not self._is(record, r, key)]

    async def transaction(self, work: Callable[[], Awaitable[T]]) -> T:
        backup = {k: [dict(r) for r in v] for k, v in self.data.items()}
        try:
            return await work()
        except BaseException:
            self.data = backup
            raise
