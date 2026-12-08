**On Batten: running an app's checks**

Steps:

1. Studio UI → Batten host: POST /api/operations/run-checks
2. Batten host → run-checks hook: hook(call, context, proceed)
3. run-checks hook → Background runs: start a run (idempotent by key)
4. Background runs → App engine: run the checks on sample data
5. App engine → Background runs: results, kept with the run
6. Background runs → Realtime: publish: the run finished
7. Realtime → Studio UI: results

Not shown: Gap: a hook and a run's function are Python, and the engine that runs an app's actions is JavaScript. Batten already runs that engine as a bundled worker for an app's own actions, but that worker can't be started as a run or call capabilities.
