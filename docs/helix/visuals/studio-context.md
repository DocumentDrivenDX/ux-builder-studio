**What the studio runs, and where Batten is**

Every process in the studio is its own Node code. Batten's host runs only in development: it serves the studio's own records, and the local trial of a published app.

Parts:

- Builder / app user
- Studio UI (React, ux-builder widgets), in UX Builder Studio (Node, this repository)
- Studio server (Express: every route and service), in UX Builder Studio (Node, this repository)
- Realtime server (OUI rooms, Redis), in UX Builder Studio (Node, this repository)
- Agent worker (OUI: the App Expert's turns), in UX Builder Studio (Node, this repository)
- UMF worker (UMF SDK: validate, deploy tables), in UX Builder Studio (Node, this repository)
- Headless Chromium (Playwright: brand capture), in UX Builder Studio (Node, this repository)
- PostgreSQL (PGlite, Postgres or Lakebase), in UX Builder Studio (Node, this repository)
- Object storage (folder, or a UC volume), in UX Builder Studio (Node, this repository)
- Batten local host (records in dev, app trials), in Batten (Python)
- Sign-in and groups, in Databricks workspace (or local stand-ins)
- Unity Catalog (SQL warehouse, as the person), in Databricks workspace (or local stand-ins)
- Model serving, in Databricks workspace (or local stand-ins)
- Secret scope, in Databricks workspace (or local stand-ins)
- Other services (an app's connections)

Connections:

- Builder / app user → Studio UI: HTTPS
- Studio UI → Studio server: HTTP + SSE
- Studio UI → Realtime server: WebSocket
- Realtime server → Agent worker: turns, tools
- Agent worker → Model serving: model API
- Studio server → UMF worker
- Studio server → Headless Chromium
- Studio server → PostgreSQL: Postgres
- Studio server → Object storage
- Studio server → Sign-in and groups: who is this
- Studio server → Unity Catalog: SQL
- Studio server → Secret scope
- Studio server → Other services: HTTPS
- Builder / app user → Batten local host: npm run batten:local
