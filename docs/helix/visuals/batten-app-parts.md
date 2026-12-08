**What an app is, to Batten**

The app brings declarations only. Code (hooks) and the real services come from the operator's side, so a release can never install code or choose its own credentials.

Parts:

- UMF document (records, tables, row rules, operations), in The app's release (portable)
- Batten composition (capabilities it needs, with settings; hook names per operation), in The app's release (portable)
- Host profile (which provider answers each need), in The operator's side (per host)
- Environment (people, grants, which release), in The operator's side (per host)
- Hook code (installed and reviewed; never from the release), in The operator's side (per host)
- Batten host (admits the app, serves its operations), in Running
- Providers (PostgreSQL, secret source, egress, object store, jobs, mail…), in Running

Connections:

- UMF document → Batten host
- Batten composition → Batten host
- Host profile → Batten host: binds
- Environment → Batten host
- Hook code → Batten host: per operation
- Batten host → Providers: uses
