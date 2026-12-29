"""What the shared cases can't cover: this engine's own store, keys and known differences."""

from __future__ import annotations

import asyncio
import copy
import unittest

import app_engine as engine
from app_engine import MemoryStore, js
from test_conformance import App


class Engine(unittest.TestCase):
    def test_a_recipe_may_change_the_row_it_just_made(self) -> None:
        # The JavaScript engine fails here (it looks the new row's record up by the wrong name).
        app = App("crew")
        doc = copy.deepcopy(app.doc)
        actions = doc["modules"][0]["extensions"]["umf.actions"]["actions"]
        ref = {"module": "crew", "element": "job"}

        def title(text: str) -> dict:
            return {"field": {**ref, "element": "job__title"}, "value": {"literal": {"string": text}}}

        key = {"field": {**ref, "element": "job__id"}, "value": {"literal": {"string": "here"}}}
        make = {"id": "make", "kind": "create", "record": ref, "values": [key, title("First")]}
        change = {"id": "set", "kind": "set", "entity": {"created": "make"}, "values": [title("Second")]}
        link = next(a for a in actions if a["id"] == "link-job")
        actions.append({**link, "id": "both", "name": "Both", "parameters": [], "binding": {**link["binding"], "effects": [make, change]}})
        idx = engine.index_definition(doc)
        store = MemoryStore(idx)
        self.assertTrue(asyncio.run(engine.run_action(idx, store, app.people["bo"], "both"))["ok"])
        self.assertEqual([r["title"] for r in store.data["job"] if r["id"] == "here"], ["Second"])

    def test_a_failure_part_way_leaves_the_store_as_it_was(self) -> None:
        app = App("crew")
        store = MemoryStore(app.idx)
        before = copy.deepcopy(store.data)

        async def work() -> None:
            await store.remove("job", "j1")
            raise engine.Refusal("NO", "no")

        with self.assertRaises(engine.Refusal):
            asyncio.run(store.transaction(work))
        self.assertEqual(store.data, before)

    def test_new_keys_are_never_repeated(self) -> None:
        self.assertEqual(len({engine.new_key("job") for _ in range(10_000)}), 10_000)

    def test_text_that_is_not_a_date_is_not_guessed_at(self) -> None:
        # Some JavaScript engines read "Project 1" as 1 January 2001.
        for s in ("Project 1", "12", "0.1"):
            self.assertTrue(js.is_nan(js.parse_time(s)), s)


if __name__ == "__main__":
    unittest.main()
