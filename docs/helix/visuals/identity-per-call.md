**Which identity each call uses**

Two of six calls already act as the person; the rest are the work ADR-002 sets.

|  | Who the person is | Catalog and SQL | App Expert model calls | Start-up model health check | Connection secret writes | Lakebase connection |
|---|---|---|---|---|---|---|
| Identity today | The person (forwarded token, SCIM /Me) | The person | Service principal | Service principal, no person | Service principal | Service principal |
| ADR-002 requires | The person | The person | The person | None: no call without a person | The person, or a listed exception | Exception M1 (proposed) |
