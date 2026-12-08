**On Batten: saving a change to an app**

Steps:

1. Studio UI → Batten host: POST /api/operations/save-version
2. Batten host → Batten host: identity, permission, audit
3. Batten host → save-version hook: hook(call, context, proceed)
4. save-version hook → save-version hook: apply the typed operations
5. save-version hook → UMF validation: validate the definition
6. save-version hook → Platform assets: set up the draft's tables now
7. save-version hook → Batten host: proceed()
8. Batten host → Studio's tables: insert the version row
9. Batten host → Studio UI: outcome

Not shown: Gaps: batten.umf, Batten's UMF validation module, is designed in Batten's architecture.md and ADR-003 but not built, and it is planned for the host's own checks, not as a capability a hook can call. Batten also applies table deployments only as an operator's planned step, never on every change to a draft.
