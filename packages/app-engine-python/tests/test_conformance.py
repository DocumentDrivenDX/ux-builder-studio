"""The Python engine gives the answers recorded from the JavaScript engine."""

from __future__ import annotations

import asyncio
import json
import os
import re
import unittest
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import Any

import app_engine as engine
from app_engine import UNDEFINED, MemoryStore, js
from app_engine.expr import OPERATORS

CASES = Path(__file__).parents[2] / "app-definition" / "conformance"
WORKERS = min(6, os.cpu_count() or 1)
MADE = re.compile(r"-[0-9a-z]{12,}$")


def read(name: str) -> Any:
    return js.loads((CASES / name).read_text("utf-8"))


def plain(v: Any) -> Any:
    """A value as the recorder writes it, one number type throughout."""
    if v is UNDEFINED:
        return {"$": "undefined"}
    if isinstance(v, float) and v - v != 0:
        return {"$": js.to_text(v)}
    if isinstance(v, list):
        return [plain(x) for x in v]
    if isinstance(v, dict):
        return {k: plain(x) for k, x in v.items()}
    return v


def text(v: Any) -> str:
    """Values as text, so that true and 1 differ, and 1 and 1.0 do not."""
    return json.dumps(plain(v), sort_keys=True, ensure_ascii=False, default=repr)


class Expressions(unittest.TestCase):
    def test_every_expression_comes_to_the_same(self) -> None:
        recorded = read("expressions.json")
        scopes = []
        for given in recorded["scopes"]:
            data = given.pop("data", None)
            if data:
                given |= {"$rows": lambda id, d=data: d["rows"].get(id), "$related": lambda _, id, d=data: d["related"].get(id)}
            scopes.append(given)
        for c in recorded["cases"]:
            with self.subTest(tree=json.dumps(c["tree"])):
                try:
                    got = text(engine.evaluate(c["tree"], scopes[c["scope"]]))
                except engine.ExprError:
                    got = "fails"
                self.assertEqual(got, "fails" if c.get("fails") else json.dumps(c["result"], sort_keys=True, ensure_ascii=False))

    def test_the_static_check_finds_the_same_problems(self) -> None:
        for c in read("expressions.json")["checked"]:
            with self.subTest(tree=json.dumps(c["tree"])):
                self.assertEqual(engine.check_expression(c["tree"], vars=c["vars"]), c["problems"])

    def test_every_operator_is_built(self) -> None:
        from app_engine.expr import _OPS

        self.assertEqual(set(_OPS), set(OPERATORS))


class App:
    def __init__(self, name: str) -> None:
        self.cases = read(f"apps/{name}.json")
        self.doc = self.cases.get("definition") or js.loads((CASES / self.cases["document"]).read_text("utf-8"))
        self.idx = engine.index_definition(self.doc)
        self.samples = self.idx.app["samples"]
        self.people = {p["id"]: p for p in self.samples["identities"]}

    def outcome(self, before: dict[str, list[Any]], store: MemoryStore, result: Any, given: list[Any]) -> str:
        known = {r["id"] for rows in before.values() for r in rows} | {g for g in given if isinstance(g, str)}
        made = [r["id"] for after in store.data.values() for r in after if r["id"] not in known and MADE.search(r["id"])]
        rows: dict[str, dict[str, Any]] = {}
        for id, after in store.data.items():
            key = self.idx.record_by_id(id).key_name
            was = {js.to_text(r[key]): r for r in before[id]}
            now = {js.to_text(r[key]): r for r in after}
            changed = {k: r for k, r in now.items() if k not in was or text(was[k]) != text(r)} | {k: None for k in was if k not in now}
            if changed:
                rows[id] = changed
        out = text({"result": result, "rows": rows})
        for i, k in enumerate(made):
            out = out.replace(k, f"made-{i + 1}")
        return out


    def recorded(self, c: Any) -> str:
        return json.dumps({"result": c["result"], "rows": c["rows"]}, sort_keys=True, ensure_ascii=False)


def run_actions(part: tuple[str, int, int]) -> list[tuple[str, str, str]]:
    """One share of an app's action cases: those whose answer differs, as (asked, got, want)."""
    name, first, step = part
    app = App(name)
    before, now, out = MemoryStore(app.idx).data, app.samples["clock"], []
    for c in (app.cases["actions"] + app.cases["several"])[first::step]:
        store, who = MemoryStore(app.idx), app.people[c["as"]]
        if "each" in c:
            work = engine.run_action_each(app.idx, store, who, c["action"], c["each"], now=now)
        else:
            work = engine.run_action(app.idx, store, who, c["action"], c["params"], now=now)
        got = app.outcome(before, store, asyncio.run(work), list(c.get("params", {}).values()))
        if got != app.recorded(c):
            out.append((f"{c['as']} {c['action']} {c.get('params')}", got, app.recorded(c)))
    return out


async def run_check(app: App, check: Any) -> str:
    """One of the app's own checks: what each step came to, and the rows it leaves."""
    before, store, steps = MemoryStore(app.idx).data, MemoryStore(app.idx), []
    now = check.get("clock") or app.samples["clock"]
    for s in check["steps"]:
        who = app.people[s["as"]]
        snap = await engine.read_snapshot(app.idx, store, who, now=now)
        scope = engine.make_scope(app.idx, snap.records, who, snap.now)
        if s.get("assert"):
            steps.append(engine.holds(s["assert"], scope))
            continue
        bound = {k: engine.evaluate(engine.parse_rule(r), scope) for k, r in (s.get("bind") or {}).items()}
        r = await engine.run_action(app.idx, store, who, s["action"], {**(s.get("params") or {}), **bound}, now=now)
        steps.append("ok" if r["ok"] else r["code"])
    return app.outcome(before, store, {"ok": True, "steps": steps}, [])


class Apps(unittest.TestCase):
    maxDiff = 4000

    def each_app(self) -> list[App]:
        return [App("timesheets"), App("crew")]

    def test_everyone_sees_the_same_rows_and_values(self) -> None:
        for app in self.each_app():
            first = None
            for id, recorded in app.cases["snapshots"].items():
                snap = asyncio.run(engine.read_snapshot(app.idx, MemoryStore(app.idx), app.people[id]))
                first = first or snap.all
                for rec, rows in snap.all.items():
                    differs = rows if first is snap.all else [r for r, b in zip(rows, first[rec], strict=True) if text(r) != text(b)]
                    self.assertEqual([text(r) for r in differs], [json.dumps(r, sort_keys=True, ensure_ascii=False) for r in recorded["all"][rec]], f"{id} {rec}")
                    self.assertEqual([r["$key"] for r in snap.records[rec]], recorded["sees"][rec], f"{id} {rec}")

    def test_every_action_does_the_same(self) -> None:
        # Over a thousand runs, each on fresh sample data: shared out over a few processes.
        parts = [(name, i, WORKERS) for name in ("timesheets", "crew") for i in range(WORKERS)]
        with ProcessPoolExecutor(WORKERS) as pool:
            for differing in pool.map(run_actions, parts):
                for asked, got, want in differing:
                    with self.subTest(asked):
                        self.assertEqual(got, want)

    def test_the_apps_own_checks_do_the_same(self) -> None:
        for app in self.each_app():
            for check, recorded in zip(app.idx.app.get("checks") or [], app.cases["checks"], strict=True):
                with self.subTest(check=check["id"]):
                    self.assertTrue(recorded["result"]["ok"])
                    self.assertEqual(asyncio.run(run_check(app, check)), app.recorded(recorded))

    def test_a_host_is_told_to_make_the_same_changes(self) -> None:
        app = App("crew")
        for c in app.cases["replies"]:
            rows = [(id, [dict(r) for r in rs]) for id, rs in MemoryStore(app.idx).data.items()]
            reply = asyncio.run(engine.answer(app.idx, app.people[c["as"]], c["action"], c["params"], rows, now=app.samples["clock"]))
            got = text(reply)
            for i, k in enumerate([e["values"]["id"] for e in reply["effects"] if e["kind"] == "insert" and MADE.search(e["values"]["id"])]):
                got = got.replace(k, f"made-{i + 1}")
            with self.subTest(who=c["as"], action=c["action"], params=str(c["params"])):
                self.assertEqual(got, json.dumps(c["reply"], sort_keys=True, ensure_ascii=False))

    def test_people_read_the_same_history(self) -> None:
        app = App("crew")
        history = app.cases["history"]
        store = MemoryStore(app.idx, list(history["rows"].items()))
        for c in history["asks"]:
            who = app.people[c["as"]]
            snap = asyncio.run(engine.read_snapshot(app.idx, store, who))
            with self.subTest(who=c["as"], query=str(c["query"])):
                try:
                    got = {"ids": [e["id"] for e in engine.visible_history(app.idx, who, snap.records, history["entries"], **c["query"])]}
                except engine.HistoryRefused as e:
                    got = {"refused": str(e)}
                self.assertEqual(got, {k: c[k] for k in ("ids", "refused") if k in c})


if __name__ == "__main__":
    unittest.main()
