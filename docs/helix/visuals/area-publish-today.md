**Today: publishing a release**

Steps:

1. Studio UI → Studio server: POST /api/apps/:id/releases
2. Studio server → Studio server: release plan: needs ready, checks pass, migration
3. Studio server → PostgreSQL: migrate the live schema (keeps every row) and make data steps
4. Studio server → Data folder: write release n and its channel
5. Studio server → Studio UI: release n on alpha
6. Studio UI → Studio server: later: people open the app; the studio serves release n itself
