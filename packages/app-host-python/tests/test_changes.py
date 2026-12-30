"""Changing Timesheets and deploying it again over its rows: what Batten carries out and what it refuses.

Every case starts from the installed app with work in it that isn't in the samples.
"""

from __future__ import annotations

import os
import signal
import tempfile
import unittest
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from test_host import BUNDLE, IDX, Host, Person, code, instant

CHANGES = Path(os.environ["APP_CHANGES"])
OK = next(s for c in IDX.app["checks"] if c["id"] == "logging-rules" for s in c["steps"] if s.get("action") and s.get("outcome", "ok") == "ok")
LOG = {**OK["params"], "hours": 0.25, "note": "Logged before the change"}
KEYED = {"key": "11111111-1111-4111-8111-111111111111"}

# What Batten says of each change it can't carry out.
REFUSED = {
    "required-field": "time_entry.place: new required field has no default",
    "rename-field": "budget.note: field was removed or renamed",
    "remove-field": "budget.note: field was removed or renamed",
    "bigger-number": "time_entry.hours: key or constraint changed",
    "now-required": "time_entry.note: field type, default or rule changed",
    "now-optional": "client.code: field type, default or rule changed",
}


def rows(host: Host) -> dict[str, Any]:
    """Every row anyone sees, with only what is stored of it."""
    stored = {r.id: [f.name for f in r.fields] for r in IDX.records.values()}
    found: dict[str, Any] = {id: {} for id in stored}
    for person in ("alex", "priya", *(p["id"] for p in IDX.app["samples"]["identities"])):
        for id, seen in host.sign_in(person).sees()["records"].items():
            # A record that a change adds starts empty.
            if id not in found:
                assert not seen, (id, seen)
            for row in seen:
                found[id].setdefault(row["$key"], {}).update({n: row.get(n) for n in stored[id] if row.get(n) is not None})
    return found


class Changes(unittest.TestCase):
    def installed(self) -> tuple[Path, dict[str, Any], str]:
        folder = tempfile.TemporaryDirectory(prefix="ah-")
        self.addCleanup(folder.cleanup)
        host = self.start(Path(folder.name) / "d")
        at = instant()
        self.assertEqual(code(host.sign_in(OK["as"]).call("log-time", LOG, issued_at=at, **KEYED)), "ok")
        before = rows(host)
        self.assertEqual(sum(r.get("note") == LOG["note"] for r in before["time_entry"].values()), 1)
        host.stop()
        return host.data, before, at

    def start(self, data: Path, bundle: str | Path = BUNDLE, *more: str) -> Host:
        host = Host(data, str(bundle), *more)
        self.addCleanup(lambda: host.process.poll() is None and host.stop())
        return host

    def updated(self, change: str, then: Callable[[Host, Person, str], None]) -> None:
        """The change keeps every row, and the app works on it, also when it's started again."""
        data, before, at = self.installed()
        bundle = CHANGES / f"{change}.zip"
        # Never by accident: the changed app doesn't start on the store until it's told to update it.
        with self.assertRaisesRegex(RuntimeError, "installed release digest differs"):
            self.start(data, bundle)
        host = self.start(data, bundle, "--update")
        self.assertEqual(rows(host), before)
        then(host, host.sign_in(OK["as"]), at)
        after = rows(host)
        host.stop(signal.SIGKILL)
        self.assertEqual(rows(self.start(data, bundle)), after)

    def test_a_rule(self) -> None:
        def then(host: Host, who: Person, at: str) -> None:
            self.assertEqual(code(who.call("log-time", {**LOG, "hours": 12.25})), "POSITIVE_HOURS")
            # A call sent before the change and repeated after it isn't carried out twice.
            again = who.call("log-time", LOG, issued_at=at, **KEYED)
            self.assertEqual(again["result"]["status"], "recovered")

        self.updated("rules", then)

    def test_a_role_a_calculated_value_and_an_action(self) -> None:
        def then(host: Host, who: Person, at: str) -> None:
            entry = next(r for r in who.sees()["records"]["time_entry"] if r.get("note") == LOG["note"])
            self.assertEqual(code(who.call("clear-note", {"target": entry["$key"]})), "ok")
            entry = next(r for r in who.sees()["records"]["time_entry"] if r["$key"] == entry["$key"])
            self.assertIsNone(entry.get("note"))

        self.updated("more", then)

    def test_an_optional_field(self) -> None:
        def then(host: Host, who: Person, at: str) -> None:
            # A page left open from before doesn't send the new field.
            self.assertEqual(code(who.call("log-time", LOG)), "ok")
            self.assertEqual(code(who.call("log-time", {**LOG, "place": "home"})), "ok")
            places = [r.get("place") for r in who.sees()["records"]["time_entry"]]
            self.assertEqual(places.count("home"), 1)
            self.assertGreater(places.count(None), 1)

        self.updated("place", then)

    def test_a_new_record_a_link_and_choices(self) -> None:
        def then(host: Host, who: Person, at: str) -> None:
            self.assertEqual(code(who.call("log-time", LOG)), "ok")

        for change in ("new-record", "new-link", "new-choice", "one-more-choice"):
            with self.subTest(change=change):
                self.updated(change, then)

    def test_sample_rows_stay_out_of_an_installed_app(self) -> None:
        self.updated("sample-rows", lambda host, who, at: None)

    def test_refused_changes_leave_the_app_as_it_was(self) -> None:
        def one(item: tuple[str, str]) -> None:
            change, why = item
            data, before, _ = self.installed()
            with self.assertRaisesRegex(RuntimeError, f"cannot readmit {why}"):
                self.start(data, CHANGES / f"{change}.zip", "--update")
            self.assertEqual(rows(self.start(data)), before)

        with ThreadPoolExecutor(4) as pool:
            jobs = {change: pool.submit(one, (change, why)) for change, why in REFUSED.items()}
        for change, job in jobs.items():
            with self.subTest(change=change):
                job.result()

    def test_there_is_no_way_back_from_a_new_field(self) -> None:
        data, _, _ = self.installed()
        host = self.start(data, CHANGES / "place.zip", "--update")
        after = rows(host)
        host.stop()
        with self.assertRaisesRegex(RuntimeError, "time_entry.place: field was removed"):
            self.start(data, BUNDLE, "--update")
        # Changing the rules back is possible, with the field still there.
        host = self.start(data, CHANGES / "place-and-rules.zip", "--update")
        host.stop()
        self.assertEqual(rows(self.start(data, CHANGES / "place.zip", "--update")), after)


if __name__ == "__main__":
    unittest.main()
