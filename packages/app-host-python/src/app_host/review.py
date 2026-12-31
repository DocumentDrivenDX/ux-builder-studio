"""An app put up for review, on its sample data, where any reviewer may act as any sample person.

A reviewer signs in as themselves, but the app's people are the samples'. So the review page
(packages/app-runtime/src/review-postgres.tsx) sends whom the reviewer chose with each action, and the
app answers as that person, with only that person's roles. Batten's receipt keeps who really called.
Batten lets a read carry no inputs, so a snapshot has every sample person's view, and the page shows
the chosen one's.

This lets one reviewer pass for anyone: never use it on an app with real data.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import replace
from threading import Lock
from typing import Any

from batten.umf_postgres.local.app_engine import AppAnswer, AppCall

from .provider import DefinitionEngine

REVIEW_AS = "review_as"
SNAPSHOT = "snapshot"


class ReviewEngine(DefinitionEngine):
    def __init__(self, definition: Mapping[str, Any]) -> None:
        super().__init__(definition)
        self.people = {p["id"]: p for p in definition["extensions"]["umf.app"]["samples"]["identities"]}
        self._working = Lock()
        self._kept: tuple[str, dict[str, Any]] | None = None

    def _views(self, call: AppCall) -> dict[str, Any]:
        # Seven people's views take over a second on an App, so they're kept until a row changes.
        # A sample's date never moves (provider.py), so nothing else in them can.
        rows = json.dumps(call.records)
        with self._working:  # one call works them out, and the others that came with it wait
            if self._kept is None or self._kept[0] != rows:
                self._kept = (rows, {key: dict(super(ReviewEngine, self).answer(replace(call, person=p)).outcome) for key, p in self.people.items()})
            return self._kept[1]

    def answer(self, call: AppCall) -> AppAnswer:
        if call.operation == SNAPSHOT:
            return AppAnswer({"ok": True, "views": self._views(call)})
        inputs = dict(call.inputs)
        chosen = inputs.pop(REVIEW_AS, None)
        person = self.people.get(chosen) if isinstance(chosen, str) else None
        if person is None:
            return AppAnswer({"ok": False, "code": "NO_REVIEW_PERSON", "message": "Choose which sample person to review the app as"})
        return super().answer(replace(call, person=person, inputs=inputs))
