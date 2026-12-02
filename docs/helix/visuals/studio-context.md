**The studio and what it talks to**

The studio calls four of the organisation's own services: sign-in, catalog, model and database.

Parts:

- Builder / app user
- Studio UI (Vite build, ux-builder widgets)
- API server (Node 22, server/main)
- Realtime server (rooms, Valkey/Redis)
- Agent worker (the App Expert's turns)
- UMF worker (validates, deploys app tables)
- PostgreSQL / Lakebase (studio state, app data)
- Unity Catalog (through a SQL warehouse)
- Model serving endpoint
- Workspace sign-in (or the organisation's identity provider)

Connections:

- Builder / app user → Studio UI: HTTPS
- Studio UI → API server: HTTPS
- Studio UI → Realtime server: WebSocket
- Realtime server → Agent worker: turns, tool calls
- Agent worker → Model serving endpoint: OpenAI-compatible API
- API server → UMF worker
- API server → PostgreSQL / Lakebase: Postgres
- API server → Unity Catalog: SQL, as the person
- API server → Workspace sign-in: who is this person
