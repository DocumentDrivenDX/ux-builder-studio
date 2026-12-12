**On Batten: publishing a release**

Steps:

1. Studio UI → Batten host (studio): POST /api/operations/publish
2. Batten host (studio) → publish hook: hook(call, context, proceed)
3. publish hook → publish hook: build the bundle: exact UMF bytes, prepared engine
4. publish hook → Platform assets: plan the deployment of release n
5. Platform assets → Operator / approver: approve the plan (permission ledger)
6. Platform assets → Batten host (the app): apply: migrate live tables with data steps
7. Platform assets → Batten host (the app): put release n on alpha, beta or GA
8. Batten host (the app) → Studio UI: people use release n on Batten

Not shown: Gaps: migrations with data steps, alpha/beta/GA channels, one host serving many apps, and the platform-assets call a hook would make. Bundles already run on the local host and on Databricks Apps (Batten #13), and a release whose actions make several changes needs the studio to prepare it for Batten's profile /2 (#35, #36, merged).
