**A reporting app reads as whoever opens it**

Steps:

1. App user → Studio API: opens the reporting app
2. Studio API → Unity Catalog and SQL warehouse: SQL statement with the person's own token
3. Unity Catalog and SQL warehouse → Studio API: rows after grants, row filters and column masks
4. Studio API → App user: the same rows, nothing added
