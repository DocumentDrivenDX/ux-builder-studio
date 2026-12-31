# An app on Batten with no Node

Runs an app definition on the local host of current Batten, with the [Python app engine](../app-engine-python/)
in Batten's place for one. The host is one Python process and PostgreSQL.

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

## Changing an app that has data

An app's store outlives its builds. A changed app doesn't start on it until it's told to:

```sh
npm run batten:python -- app.umf.json --batten <batten checkout> --update
```

Every row and receipt is kept, or Batten says what it can't carry out and leaves the store as it was
(`tests/test_changes.py`, on Timesheets).

| Change | On an app with data |
|---|---|
| Rules, roles, actions, calculated values, screens | Carried out |
| A new optional field | Carried out; old rows have it empty |
| Sample rows | Ignored: samples are only for a new store |
| A new optional field that is a choice from a list, or a link to another record | Carried out |
| One more choice on a field that has them | Carried out |
| A new record | Carried out; it starts empty, without its samples |
| A new required field | Refused: the definition has no default to give old rows |
| Renaming, removing or resizing a field, or making it required or optional | Refused |
| Going back to the build before a new field | Refused, as removing a field. Its other changes can be undone in a build that keeps the field |

## What stands in the way of using this for real

- It needs Batten's `AppEngine` (Batten's SD-050) and its release formats `batten.bundle/3` and `umf.app.postgres/1`, which are proposed and not on Batten's main branch yet. New records, links and choices on an app with data need one more Batten change, also proposed. The studio's own `vendor/batten` still runs the Node worker and the older formats.
- The tables' SQL comes from a private Batten function (`compile_install_statements`).
- Every call reads all of the app's rows, at most 1,000 a table and 4 MB in all.
- Only the local host, with the sample people and the date the samples are set in.

## On Databricks, for review

`scripts/batten-review.mjs` builds an app into the source folder of a Databricks App of its own, with
its own Lakebase database and no Node or studio. Everyone in one workspace group is let in, and a bar
over the app lets them use it as any of its sample people (`review.py`). So it's for sample data only.

It's a stand-in until UMF's `umf-app` runs apps on Batten: the engine's place in the host is on a branch
of Batten, not its main. Reminder emails and schedules are left out, and steps that need a connection or
a model are refused. The App needs the database as its `postgres` resource and one user authorization
scope, so that Databricks forwards the person's token.

A new build has a new digest, so the database is set up again for it, from the samples. The script's
`operator.txt` lists what that needs; run `python -P -m batten.hosting.databricks app.bab deployment
--provision <the App's service principal> --seed-fixtures` from the App folder, then deploy it.
