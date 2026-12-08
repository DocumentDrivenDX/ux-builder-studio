**Today: running an app's checks**

Steps:

1. Studio UI → Studio server: POST /api/apps/:id/checks
2. Studio server → App engine: runChecks(definition)
3. App engine → App engine: each step as a sample person, on sample data, in memory
4. App engine → Sample answers: a connection call answers with its sample
5. App engine → Studio server: which checks pass, step by step
6. Studio server → Studio UI: results
