"""The Python app engine, as the engine a Batten host asks (Batten's SD-050).

Batten signs the person in, reads the rows, applies the changes and records the receipt, all in one
transaction. This answers its one question: what does this call come to, on these rows?
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Mapping
from typing import Any

import app_engine
from batten.umf_postgres.local.app_engine import AppAnswer, AppCall


class DefinitionEngine:
    def __init__(self, definition: Mapping[str, Any]) -> None:
        # Read again as the engine reads numbers, so 2.0 is 2 as it is in the browser.
        self.index = app_engine.index_definition(app_engine.loads(json.dumps(definition)))

    def answer(self, call: AppCall) -> AppAnswer:
        given = app_engine.loads(json.dumps({"inputs": dict(call.inputs), "records": call.records}))
        # The local host has only the sample rows and people, so it keeps the date the samples are set in.
        # A host with real data passes now=call.now.
        reply = asyncio.run(app_engine.answer(self.index, dict(call.person), call.operation, given["inputs"], list(given["records"].items())))
        return AppAnswer(reply["outcome"], reply["effects"], reply.get("messages", ()))
