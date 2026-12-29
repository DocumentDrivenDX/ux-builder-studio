"""Batten's prepared app on PostgreSQL, with the app's logic worked out in this process.

Batten's AppWorkerPostgres already does everything around an action in Python: who may call,
one serializable transaction with the rows read, the changes, the messages and the receipt,
and replay by key. It asks a Node worker one question, what the call comes to on these rows
(`_evaluate`). This class answers that with the Python engine, and changes nothing else.

It overrides a private method and stands in for a private function of a class Batten will
remove (SD-037), so it is a proof, not where this should end up.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any
from unittest.mock import patch

import app_engine
import psycopg
from batten.contracts import OperationCall
from batten.umf_postgres.local import _snapshot, app_worker
from batten.umf_postgres.local._effects import Reply, parse_reply
from batten.umf_postgres.local.prepared import PreparedCommand


class AppEnginePostgres(app_worker.AppWorkerPostgres):
    def __init__(self, data: Path, command: PreparedCommand, definition: dict[str, Any]) -> None:
        # Batten looks for a Node executable here; there is nothing to run with one.
        with patch.object(app_worker, "locate", lambda *_, **__: None):
            super().__init__(data, command, data, data)
        self.index = app_engine.index_definition(definition)

    def _evaluate(self, connection: psycopg.Connection[Any], call: OperationCall) -> Reply:
        # Times as text in UTC, wherever the database runs: rules take the date of a time from its text.
        connection.execute("SET LOCAL timezone = 'UTC'")
        # Batten's own read of the rows, with its limits on how many and how large.
        given = app_engine.loads(
            _snapshot.payload(connection, self.records.values(), {**self._identity_input(call), "inputs": dict(call.inputs)})
        )
        reply = asyncio.run(
            app_engine.answer(
                self.index,
                self._person(given),
                call.operation,
                given["inputs"],
                [(table["record"], table["rows"]) for table in given["records"]],
                now=given.get("now"),
            )
        )
        if len(json.dumps(reply).encode()) > _snapshot.MAX_MESSAGE:
            raise ValueError("the app's answer exceeds the limit")
        return parse_reply(reply, self.records, multi=self.multi, channels=self.channels, snapshot=call.operation in self.queries)

    def _person(self, given: dict[str, Any]) -> dict[str, Any]:
        """The sample person signed in on the local host."""
        person: dict[str, Any] = self.command.actors[given["actor"]]
        return person
