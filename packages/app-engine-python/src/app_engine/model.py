"""An app definition (a UMF document) as an index the engine works from.

The Python counterpart of packages/app-definition/src/model.mjs. Nothing here changes the
document. A row is a dict keyed by field name, which is unique within its record.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from . import js

UX, APP, ACTIONS = "umf.ux", "umf.app", "umf.actions"
Json = dict[str, Any]


def items(v: Any) -> list[Any]:
    return v if isinstance(v, list) else []


def ref_key(ref: Any) -> str:
    if not isinstance(ref, dict) or not ref.get("module") or not ref.get("element"):
        return ""
    return f"{ref['module']}/{ref['element']}"


@dataclass(frozen=True)
class Field:
    ref: Json
    id: str
    name: str
    title: str
    scalar_type: str
    nullability: str
    allowed_values: list[Any]
    facets: Json
    record: Json


@dataclass(frozen=True)
class Record:
    ref: Json
    id: str
    name: str
    title: str
    fields: list[Field]
    key_name: str

    @property
    def key(self) -> str:
        return ref_key(self.ref)


@dataclass
class Relationship:
    id: str
    name: str | None
    source: str
    target: str
    field_name: str | None = None


@dataclass
class Index:
    doc: Json
    app: Json
    ux: Json
    records: dict[str, Record] = field(default_factory=dict)
    fields: dict[str, Field] = field(default_factory=dict)
    relationships: dict[str, Relationship] = field(default_factory=dict)
    actions: dict[str, Json] = field(default_factory=dict)
    derived: dict[str, list[Json]] = field(default_factory=dict)
    screens: dict[str, Json] = field(default_factory=dict)
    sources: set[str] = field(default_factory=set)

    def record(self, ref: Any) -> Record | None:
        return self.records.get(ref if isinstance(ref, str) else ref_key(ref))

    def field(self, ref: Any) -> Field | None:
        return self.fields.get(ref if isinstance(ref, str) else ref_key(ref))

    def record_by_id(self, id: Any) -> Record | None:
        return next((r for r in self.records.values() if id in (r.id, r.name)), None)

    def relationship_by_name(self, record: Record, name: Any) -> Relationship | None:
        if isinstance(name, str) and name in self.relationships:
            return self.relationships[name]
        return next((r for r in self.relationships.values() if r.name == name and record.key in (r.source, r.target)), None)


def index_definition(doc: Json) -> Index:
    extensions = doc.get("extensions") or {}
    app, modules = extensions.get(APP) or {}, items(doc.get("modules"))
    idx = Index(doc=doc, app=app, ux=extensions.get(UX) or {})
    elements = {f"{m['id']}/{e['id']}": e for m in modules for e in items(m.get("elements"))}
    for m in modules:
        for e in items(m.get("elements")):
            if e.get("kind") == "record":
                _add_record(idx, elements, m["id"], e)
        for r in items(m.get("relationships")):
            ends = [ref_key((items(r.get(end)) or [None])[0]) for end in ("source", "target")]
            idx.relationships[r["id"]] = Relationship(r["id"], r.get("name"), *ends)
        for a in items(((m.get("extensions") or {}).get(ACTIONS) or {}).get("actions")):
            idx.actions[a["id"]] = {**a, "module": m["id"]}
    for fk in items(app.get("foreignKeys")):
        rel, f = idx.relationships.get(fk["relationship"]), idx.field(fk["field"])
        if rel and f:
            rel.field_name = f.name
    for d in items(app.get("derived")):
        idx.derived.setdefault(ref_key(d["record"]), []).append(d)
    idx.sources = {s["record"]["element"] for s in items(app.get("sources"))}
    idx.screens = {s["id"]: s for s in items(idx.ux.get("screens"))}
    return idx


def _add_record(idx: Index, elements: dict[str, Json], module: str, e: Json) -> None:
    ref = {"module": module, "element": e["id"]}
    members = []
    for mr in items(e.get("members")):
        fe = elements.get(ref_key(mr), {})
        name = fe.get("name") or mr["element"]
        f = Field(
            ref={"module": mr["module"], "element": mr["element"]},
            id=mr["element"],
            name=name,
            title=fe["title"] if fe.get("title") is not None else humanize(name),
            scalar_type=fe.get("scalarType") or "string",
            nullability=fe.get("nullability") or "unspecified",
            allowed_values=[literal_value(v) for v in items(fe.get("allowedValues"))],
            facets=fe.get("facets") or {},
            record=ref,
        )
        idx.fields[ref_key(mr)] = f
        members.append(f)
    keys = items(e.get("keys"))
    pk = next((k for k in keys if k.get("primary")), keys[0] if keys else None)
    key_field = idx.field(pk["fields"][0]) if pk else members[0] if members else None
    title = next((v for v in (e.get("title"), e.get("name")) if v is not None), None)
    idx.records[ref_key(ref)] = Record(
        ref, e["id"], e.get("name") or e["id"], title if title is not None else humanize(e["id"]), members, key_field.name if key_field else "id"
    )


def literal_value(lit: Any) -> Any:
    """A UMF literal ({"string": "x"}, {"integerToken": "3"}, …) as a value."""
    if not isinstance(lit, dict):
        return None if js.nullish(lit) else lit
    for kind in ("string", "boolean"):
        if kind in lit:
            return lit[kind]
    for kind in ("integerToken", "decimalToken", "floatToken"):
        if kind in lit:
            return js.to_number(lit[kind])
    return next((lit[kind] for kind in ("date", "timestamp", "time", "uuid") if kind in lit), None)


def humanize(id: Any) -> str:
    s = re.sub(r"([a-z])([A-Z])", r"\1 \2", re.sub(r"[_-]+", " ", js.to_text(id or ""))).strip()
    return s[:1].upper() + s[1:]
