**Inside the studio server**

One Express process holds every route and every service, and keeps its state in its own database, data folder, object store and secret store.

Parts:

- api.ts, account-routes, brand/routes (over 100 routes), in HTTP routes (Express, api.ts)
- Apps and versions (apps.ts, umf.ts), in What the server does
- Sharing, teams, library (access, account, library), in What the server does
- Brand capture and kits (brand/\*), in What the server does
- Requirements document (prd.ts), in What the server does
- Releases and migrations (releases, migrate, data-steps), in What the server does
- Schedules and messages (schedules, notifications), in What the server does
- Usage, notices, lifecycle (usage, notices, lifecycle), in What the server does
- Catalog access (catalog/\*), in What the server does
- Needs and services (needs, services, host, batten), in What the server does
- App Expert support (agent/\*, attachments), in What the server does
- files.ts (data folder, copied to the db), in Where it keeps things
- db.ts (app schemas, studio tables), in Where it keeps things
- Secret store (host.ts), in Where it keeps things
- objects.ts (conversation files), in Where it keeps things

Connections:

- api.ts, account-routes, brand/routes → Apps and versions
- api.ts, account-routes, brand/routes → Sharing, teams, library
- api.ts, account-routes, brand/routes → Brand capture and kits
- api.ts, account-routes, brand/routes → Requirements document
- api.ts, account-routes, brand/routes → Releases and migrations
- api.ts, account-routes, brand/routes → Schedules and messages
- api.ts, account-routes, brand/routes → Usage, notices, lifecycle
- api.ts, account-routes, brand/routes → Catalog access
- api.ts, account-routes, brand/routes → Needs and services
- api.ts, account-routes, brand/routes → App Expert support
- Apps and versions → files.ts
- Sharing, teams, library → files.ts
- Brand capture and kits → files.ts
- Releases and migrations → db.ts
- Schedules and messages → db.ts
- Usage, notices, lifecycle → db.ts
- Needs and services → Secret store
- App Expert support → objects.ts
