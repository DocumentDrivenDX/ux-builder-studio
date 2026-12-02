**How an app's secret reaches the service**

Steps:

1. Builder → Studio server: sets the secret, named by purpose
2. Studio server → Host secret store: writes it, per app and purpose
3. Studio server → Host secret store: on live data: reads it
4. Studio server → The service: calls that service's host only, with it
5. The service → Studio server: the answer, imported into a record

Not shown: On sample data no call is made: the sample answer is used. The secret value is never returned to a browser or kept in the definition.
