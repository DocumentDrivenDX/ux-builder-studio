**Today: an app's connection and its secret**

Steps:

1. App owner → Studio server: set the secret, by purpose (Services panel)
2. Studio server → Secret store: write it for the app
3. App user → Studio server: run the app's action
4. Studio server → Secret store: read the secret
5. Studio server → The service: HTTPS to the connection's host only
6. The service → Studio server: the answer
7. Studio server → App user: rows imported, outcome
