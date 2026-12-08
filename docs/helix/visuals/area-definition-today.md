**Today: saving a change to an app**

Steps:

1. Studio UI → Studio server: POST /api/apps/:id/operations
2. Studio server → Studio server: apply the typed operations (app-definition)
3. Studio server → UMF worker: validate the definition
4. UMF worker → Studio server: verdict
5. Studio server → PostgreSQL: data model changed: redeploy the draft schema from UMF's SQL
6. Studio server → Data folder: write the new version
7. Studio server → Studio UI: version, verdict, checks
