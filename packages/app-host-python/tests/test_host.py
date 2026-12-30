"""Timesheets on Batten's local host with no Node, asked over HTTP as its page asks it.

Run with `npm run test:batten-python -- --batten <checkout of Batten's main>`.
"""

from __future__ import annotations

import json
import os
import re
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from http.client import HTTPConnection
from pathlib import Path
from typing import Any

import app_engine as engine
from app_engine import js

CASES = Path(__file__).parents[2] / "app-definition" / "conformance"
RECORDED = js.loads((CASES / "apps/timesheets.json").read_text("utf-8"))
DOC = js.loads((CASES / RECORDED["document"]).read_text("utf-8"))
IDX = engine.index_definition(DOC)
PEOPLE = {p["id"]: p for p in IDX.app["samples"]["identities"]}
TIME = re.compile(r"(?<=\d\d:\d\d:\d\d)\+00:00")
BUNDLE = os.environ["APP_BUNDLE"]


def instant(ago: timedelta = timedelta()) -> str:
    """A time as the page writes it."""
    return (datetime.now(UTC) - ago).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class Host:
    """The host on a store of its own, new unless one is given."""

    def __init__(self, data: Path, bundle: str = BUNDLE, *more: str) -> None:
        self.data, self.bundle, self.more = data, bundle, more
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        self.start()

    def start(self) -> None:
        self.log = tempfile.TemporaryFile("w+")  # noqa: SIM115
        self.process = subprocess.Popen(
            [sys.executable, "-m", "app_host", self.bundle, "--data", str(self.data), "--port", str(self.port), *self.more], stdout=self.log, stderr=subprocess.STDOUT
        )
        for _ in range(600):
            try:
                self.ask("anyone", "GET", "/")
                return
            except OSError:
                if self.process.poll() is not None:
                    break
                time.sleep(0.1)
        self.log.seek(0)
        said = self.log.read()
        self.log.close()
        raise RuntimeError(said)

    def stop(self, how: int = signal.SIGTERM) -> None:
        self.process.send_signal(how)
        self.process.wait(30)
        self.log.close()

    def ask(self, cookie: str, method: str, path: str, body: Any = None) -> tuple[int, Any, str]:
        c = HTTPConnection("127.0.0.1", self.port, timeout=60)
        headers = {"Cookie": cookie, "Origin": f"http://127.0.0.1:{self.port}", "Content-Type": "application/json"}
        c.request(method, path, None if body is None else json.dumps(body), headers)
        r = c.getresponse()
        text = r.read().decode()
        c.close()
        found = js.loads(text) if "json" in (r.getheader("Content-Type") or "") else text
        return r.status, found, (r.getheader("Set-Cookie") or "").split(";")[0]

    def sign_in(self, person: str) -> Person:
        _, _, cookie = self.ask("", "POST", "/api/local-session", {"actor": person})
        return Person(self, person, cookie)


class Person:
    def __init__(self, host: Host, id: str, cookie: str) -> None:
        self.host, self.id, self.cookie = host, id, cookie

    def call(self, action: str, params: Any, **more: Any) -> Any:
        keyed = {"key": str(uuid.uuid4()), "phase": "invoke", "issued_at": instant()}
        return self.host.ask(self.cookie, "POST", f"/api/operations/{action}", {"inputs": params, **keyed, **more})[1]

    def sees(self) -> Any:
        return self.host.ask(self.cookie, "POST", "/api/operations/snapshot", {"inputs": {}})[1]["result"]


def code(answer: Any) -> str:
    return "ok" if answer["status"] == "succeeded" else answer["code"]



class TimesheetsOnBatten(unittest.TestCase):
    def host(self) -> Host:
        folder = tempfile.TemporaryDirectory(prefix="ah-")
        self.addCleanup(folder.cleanup)
        host = Host(Path(folder.name) / "d")
        self.addCleanup(lambda: host.process.poll() is None and host.stop())
        return host

    def test_everyone_sees_what_they_should(self) -> None:
        host = self.host()
        everything = {id: {r["$key"]: r for r in rows} for id, rows in RECORDED["snapshots"][next(iter(PEOPLE))]["all"].items()}
        for id, recorded in RECORDED["snapshots"].items():
            own = {rec: {r["$key"]: r for r in rows} for rec, rows in recorded["all"].items()}
            records = host.sign_in(id).sees()["records"]
            for rec, keys in recorded["sees"].items():
                self.assertEqual(sorted(r["$key"] for r in records[rec]), sorted(keys), f"{id} {rec}")
                for row in records[rec]:
                    want = own[rec].get(row["$key"], everything[rec][row["$key"]])
                    for name, v in want.items():
                        got = row.get(name)
                        # PostgreSQL writes a UTC time as +00:00 where the samples have Z.
                        self.assertEqual(TIME.sub("Z", js.stringify(got)), js.stringify(v), f"{id} {rec} {row['$key']} {name}")

    def test_the_apps_own_checks_pass(self) -> None:
        checks = [c for c in IDX.app["checks"] if (c.get("clock") or IDX.app["samples"]["clock"]) == IDX.app["samples"]["clock"]]
        self.assertGreaterEqual(len(checks), 5)
        recorded = {c["id"]: c["result"]["steps"] for c in RECORDED["checks"]}

        def run(check: Any) -> list[Any]:
            host, out = self.host(), []
            for s in check["steps"]:
                who = host.sign_in(s["as"])
                snap = who.sees()
                scope = engine.make_scope(IDX, snap["records"], PEOPLE[s["as"]], snap["now"])
                if s.get("assert"):
                    out.append(engine.holds(s["assert"], scope))
                    continue
                bound = {k: engine.evaluate(engine.parse_rule(r), scope) for k, r in (s.get("bind") or {}).items()}
                out.append(code(who.call(s["action"], {**(s.get("params") or {}), **bound})))
            host.stop()
            return out

        with ThreadPoolExecutor(4) as pool:
            for check, got in zip(checks, pool.map(run, checks), strict=True):
                with self.subTest(check=check["id"]):
                    # Batten refuses an action a person's roles don't allow before the app is asked, in its own words.
                    said = ["FORBIDDEN" if g == "denied" else g for g in got]
                    self.assertEqual(said, recorded[check["id"]])

    def test_calls_repeat_collide_and_survive_a_restart(self) -> None:
        host = self.host()
        ok = next(s for c in IDX.app["checks"] if c["id"] == "logging-rules" for s in c["steps"] if s.get("action") and s.get("outcome", "ok") == "ok")
        who = host.sign_in(ok["as"])

        def entries() -> int:
            return len(who.sees()["records"]["time_entry"])

        start = entries()
        keyed = {"key": str(uuid.uuid4()), "issued_at": instant()}
        first, again = who.call("log-time", ok["params"], **keyed), who.call("log-time", ok["params"], **keyed)
        self.assertEqual((code(first), code(again)), ("ok", "ok"))
        self.assertEqual(first["result"]["created"], again["result"]["created"])
        self.assertEqual(again["result"]["status"], "recovered")
        self.assertEqual(entries(), start + 1)
        # The same key for something else is refused.
        self.assertEqual(code(who.call("log-time", {**ok["params"], "note": "Something else"}, **keyed)), "invocation_conflict")
        old = instant(timedelta(days=3))
        self.assertNotEqual(code(who.call("log-time", ok["params"], issued_at=old)), "ok")
        self.assertEqual(entries(), start + 1)

        # Twelve people at once can't get past the most hours a day may have.
        with ThreadPoolExecutor(12) as pool:
            answers = [code(a) for a in pool.map(lambda _: who.call("log-time", {**ok["params"], "hours": 4}), range(12))]
        fields = {f.name for f in IDX.record_by_id("time_entry").fields}
        day = next(k for k in ok["params"] if k in fields and str(ok["params"][k]).startswith("2026-"))
        hours = sum(r["hours"] for r in who.sees()["records"]["time_entry"] if r[day] == ok["params"][day] and r["person_id"] == PEOPLE[ok["as"]]["key"])
        self.assertLessEqual(hours, 24, answers)
        self.assertIn("ok", answers)
        self.assertIn("DAY_LIMIT", answers)

        # Killed outright and started again: nothing is lost, and the first call is still remembered.
        kept = entries()
        host.stop(signal.SIGKILL)
        host.start()
        who = host.sign_in(ok["as"])
        self.assertEqual(entries(), kept)
        self.assertEqual(who.call("log-time", ok["params"], **keyed)["result"]["status"], "recovered")

    def test_the_rules_cannot_be_got_around(self) -> None:
        host = self.host()
        alex = host.sign_in("alex")
        for action in ("lock-month", "add-person", "change-budget"):
            self.assertEqual(alex.call(action, {})["status"], "denied", action)
        others = [r for r in RECORDED["snapshots"]["alex"]["all"]["time_entry"] if r["$key"] not in RECORDED["snapshots"]["alex"]["sees"]["time_entry"]]
        self.assertEqual(code(alex.call("remove-entry", {"target": others[0]["$key"]})), "NOT_FOUND")
        self.assertNotIn("person_id", json.dumps(alex.call("remove-entry", {"target": others[0]["$key"]})))
        # There is no way to the tables but through the app's actions.
        for path in ("tables.time_entry", "tables.select_time_entry", "time_entry", "no-such-action"):
            status, answer, _ = host.ask(alex.cookie, "POST", f"/api/operations/{path}", {"inputs": {}})
            self.assertFalse(status == 200 and answer.get("status") == "succeeded", path)
        # Nobody signed in, or another site asking: nothing.
        self.assertGreaterEqual(host.ask("", "POST", "/api/operations/snapshot", {"inputs": {}})[0], 400)
        # The page's copy of the definition holds no sample rows.
        self.assertNotIn("samples", host.ask(alex.cookie, "GET", "/assets/definition.json")[1]["extensions"]["umf.app"])

    def test_no_other_program_runs(self) -> None:
        host = self.host()
        host.sign_in("alex").sees()
        listed = subprocess.run(["/bin/ps", "-axo", "pid=,ppid=,comm="], capture_output=True, text=True, check=True).stdout
        rows = [line.split(None, 2) for line in listed.splitlines()]
        mine, grew = {str(host.process.pid)}, True
        while grew:
            more = {pid for pid, ppid, _ in rows if ppid in mine} - mine
            grew, mine = bool(more), mine | more
        names = {Path(comm).name for pid, _, comm in rows if pid in mine and pid != str(host.process.pid)}
        self.assertTrue(all("postgres" in n for n in names), names)


if __name__ == "__main__":
    unittest.main()
