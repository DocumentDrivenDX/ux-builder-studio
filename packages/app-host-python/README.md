# An app on Batten with no Node

Runs an app definition on the local host of current Batten, with the [Python app engine](../app-engine-python/)
where Batten would start its Node worker. The host is one Python process and PostgreSQL.

```sh
(cd <batten checkout> && uv sync --frozen --all-packages)    # a branch that has SD-050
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

- It needs Batten's `AppEngine` (Batten's SD-050), which is proposed and not on Batten's main branch yet.
- The tables' SQL comes from a private Batten function (`compile_install_statements`).
- Every call reads all of the app's rows, at most 1,000 a table and 4 MB in all.
- Only the local host, with the sample people and the date the samples are set in.
