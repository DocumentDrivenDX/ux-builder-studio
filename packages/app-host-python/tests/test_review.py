"""The review engine answers as the chosen sample person, and as nobody else."""

import json
import os
import unittest
from dataclasses import replace
from zipfile import ZipFile

from app_host.provider import DefinitionEngine
from app_host.review import ReviewEngine
from batten.umf_postgres.local.app_engine import AppCall

with ZipFile(os.environ["APP_BUNDLE"]) as archive:
    DOC = json.loads(archive.read("application.umf.json"))
SAMPLES = DOC["extensions"]["umf.app"]["samples"]
ROWS = {r["record"]["element"]: r["rows"] for r in SAMPLES["records"]}
GUEST = {"id": "1", "name": "reviewer", "key": "workspace-user:1", "roles": [r["id"] for r in DOC["extensions"]["umf.app"]["roles"]]}


def call(operation, inputs, person=GUEST):
    return AppCall(operation, person, inputs, ROWS, "2026-01-01T00:00:00+00:00")


class Review(unittest.TestCase):
    def test_a_read_has_each_sample_persons_own_view(self):
        views = ReviewEngine(DOC).answer(call("snapshot", {})).outcome["views"]
        self.assertEqual(set(views), {p["id"] for p in SAMPLES["identities"]})
        for person in SAMPLES["identities"]:
            with self.subTest(person["id"]):
                self.assertEqual(views[person["id"]], DefinitionEngine(DOC).answer(call("snapshot", {}, person)).outcome)

    def test_a_changed_row_changes_the_next_read(self):
        engine = ReviewEngine(DOC)
        before = engine.answer(call("snapshot", {})).outcome["views"]
        rows = {**ROWS, "entry" if "entry" in ROWS else next(iter(ROWS)): []}
        after = engine.answer(replace(call("snapshot", {}), records=rows)).outcome["views"]
        self.assertNotEqual(before, after)
        self.assertEqual(after, ReviewEngine(DOC).answer(replace(call("snapshot", {}), records=rows)).outcome["views"])
        self.assertEqual(before, engine.answer(call("snapshot", {})).outcome["views"])

    def test_an_action_is_the_chosen_persons_and_not_the_guests(self):
        actions = [a["id"] for m in DOC["modules"] for a in m.get("extensions", {}).get("umf.actions", {}).get("actions", [])]
        for person in SAMPLES["identities"]:
            for action in actions:
                with self.subTest(person=person["id"], action=action):
                    chosen = ReviewEngine(DOC).answer(call(action, {"review_as": person["id"]})).outcome
                    own = DefinitionEngine(DOC).answer(call(action, {}, person)).outcome
                    self.assertEqual((chosen["ok"], chosen.get("code")), (own["ok"], own.get("code")))

    def test_refuses_an_action_that_names_no_sample_person(self):
        for inputs in ({}, {"review_as": "nobody"}, {"review_as": ["ana"]}, {"review_as": None}):
            with self.subTest(inputs):
                self.assertEqual(ReviewEngine(DOC).answer(call("anything", inputs)).outcome["code"], "NO_REVIEW_PERSON")


if __name__ == "__main__":
    unittest.main()
