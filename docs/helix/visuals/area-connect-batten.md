**On Batten: an app's connection and its secret**

Steps:

1. Operator → Secrets: bind the purpose to a key, and approve the host
2. App user → Batten host: run the app's action (operation)
3. Batten host → Declared effect: the action's call to the connection
4. Declared effect → Secrets: resolve the secret, by purpose
5. Declared effect → Egress: request: path only, the host adds the credential
6. Egress → The service: HTTPS, approved host only
7. The service → Egress: the answer
8. Declared effect → Batten host: import the answer into rows
9. Batten host → App user: outcome

Not shown: Gaps: an app with no code needs declared effects (CONTRACT-030, proposed) to call a connection and import its answer; today only a hook can. A person setting a secret's value from the app is not in Batten: values are the operator's to bind.
