# An app on Batten with no Node

Runs an app definition on the local host of current Batten, with the [Python app engine](../app-engine-python/)
where Batten would start its Node worker. The host is one Python process and PostgreSQL.

```sh
git -C <batten checkout> switch main && (cd <batten checkout> && uv sync --frozen --all-packages)
npm run batten:python -- --batten <batten checkout>         # Timesheets, at http://127.0.0.1:8830/
npm run test:batten-python -- --batten <batten checkout>    # its tests, over HTTP
```

Building the page still uses Node and bun, on the machine that builds. The bundle holds no program
for the host, and the host is started with no path to Node.

## What Batten does and what the engine does

Batten signs the person in, checks that their roles may call the action, and opens one serializable
transaction. In it, Batten reads the rows and asks the engine what the call comes to, then applies
the row changes and records the receipt. A repeated call gets the first answer. So the rules are
checked against the same rows the change is made to, and nobody reaches a table except through an action.

## What stands in the way of using this for real

- It overrides a private method of Batten's prepared worker class (`AppWorkerPostgres._evaluate`),
  which Batten's SD-037 removes. Batten needs a supported place for an engine in the host's process.
- Batten's UMF tables, its Node-free path today, commit one table command at a time. An app's
  action needs its rules and all its changes in one transaction.
- Every call reads all of the app's rows, at most 1,000 a table and 4 MB in all.
- Only the local host, with the sample people. Only new stores: a changed app starts from its samples.
