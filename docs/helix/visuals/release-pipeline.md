**From draft to everyone**

A release can sit on one channel while an older one stays on another; migrations only add, so both keep working.

Parts:

- Edit the draft (previewed on sample data)
- Run checks (a failing check blocks)
- Release plan (needs, checks, migration)
- Publish release n (migration keeps every row)
- Alpha (alpha people and editors)
- Beta (beta people)
- GA (everyone the app is shared with)

Connections:

- Edit the draft → Run checks
- Run checks → Release plan
- Release plan → Publish release n
- Publish release n → Alpha
- Alpha → Beta: promote
- Beta → GA: promote
