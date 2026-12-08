**How Batten serves one operation**

The host does identity, permission and audit on every call. With no hook, it goes straight to the declared command. A hook is the only place code runs, and the only way it reaches a capability is the context the host hands it.

Steps:

1. The app's UI → Batten host: POST /api/operations/<name> {inputs, key}
2. Batten host → Batten host: who is this? (session) · is the operation declared?
3. Batten host → Permission ledger: may this person call it? approved capabilities?
4. Batten host → Batten host: open the audit record
5. Batten host → Hook (optional): hook(call, context, proceed)
6. Hook (optional) → Capabilities: context.secrets() / egress() / models() / jobs() …
7. Hook (optional) → Batten host: proceed()
8. Batten host → Table provider: run the declared UMF command: row policy, write, receipt
9. Table provider → Batten host: rows changed, or a refusal
10. Batten host → The app's UI: outcome: succeeded, denied, invalid, uncertain

Not shown: Today the Databricks host opens a scope for each call, so a hook runs on a browser's call there. The local host's HTTP route opens none, so it refuses a hooked operation (no\_scope); there, hooks run only from background runs.
