# App engine for Python

Runs an app definition (a UMF document with the `umf.app` vocabulary) in Python, with no Node: the
values it works out, who sees which rows, whether an action may be done, and what it changes. It
gives the same results as the JavaScript engine in [app-definition](../app-definition/), which the
browser uses. It has no dependencies.

```python
import app_engine as engine

idx = engine.index_definition(engine.loads(text))
snapshot = await engine.read_snapshot(idx, store, person)       # snapshot.records: what they may see
result = await engine.run_action(idx, store, person, "log-time", {"hours": 1.5})
```

A host that applies the changes itself asks `engine.answer` for one call's outcome, row changes and
messages, on rows it has read. Otherwise a host supplies the `Store` (read all of a record's rows, insert, update, remove, and a
transaction that undoes everything when it fails). `MemoryStore` serves tests.

## How the two engines stay the same

`packages/app-definition/conformance` holds cases for both: over a thousand expressions, every
action of the Timesheets example asked by every sample person, that app's own checks, and a small
app for what Timesheets doesn't use (steps, messages, links, history). `record.mjs` writes down what
the JavaScript engine answers. A test on each side fails when an engine and the record disagree, so
a change to one engine is not finished until the other follows.

```sh
node packages/app-definition/conformance/record.mjs   # after changing the JavaScript engine or the cases
npm run test:python                                   # needs uv
```

## Known differences

- A time written without a zone is read as UTC. JavaScript reads it in the machine's own zone.
- Text that isn't a date is refused. JavaScript guesses at some (`"Project 1"` is 1 January 2001).
- A recipe may change or delete a row it created itself. The JavaScript engine fails on that today.
- The wording differs when an expression can't be worked out at all.

## Not here yet

- A deployed host. [app-host-python](../app-host-python/) runs an app on Batten's local host.
- Connections to outside services (`umf.connect`: imports, calls and asks), undo and file reading. An
  action that needs a connection is refused with `CONNECTOR_UNBOUND` unless the host gives a handler.
- Validating a definition. A host runs definitions that were checked when they were released.
