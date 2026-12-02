**How the features depend on each other**

Sign-in is the root: everything that acts for a person needs it.

Parts:

- FEAT-001 Sign-in
- FEAT-002 App Expert
- FEAT-003 Definitions and checks
- FEAT-004 Catalog apps
- FEAT-005 Sharing
- FEAT-006 Releases
- FEAT-007 Connections
- FEAT-010 Deployment
- FEAT-011 Lifecycle

Connections:

- FEAT-002 App Expert → FEAT-001 Sign-in
- FEAT-002 App Expert → FEAT-003 Definitions and checks
- FEAT-004 Catalog apps → FEAT-001 Sign-in
- FEAT-005 Sharing → FEAT-001 Sign-in
- FEAT-006 Releases → FEAT-003 Definitions and checks
- FEAT-006 Releases → FEAT-005 Sharing
- FEAT-007 Connections → FEAT-003 Definitions and checks
- FEAT-007 Connections → FEAT-006 Releases
- FEAT-010 Deployment → FEAT-001 Sign-in
- FEAT-010 Deployment → FEAT-002 App Expert
- FEAT-010 Deployment → FEAT-004 Catalog apps
- FEAT-011 Lifecycle → FEAT-003 Definitions and checks
- FEAT-011 Lifecycle → FEAT-005 Sharing
- FEAT-011 Lifecycle → FEAT-006 Releases

Not shown: FEAT-008 (history) and FEAT-009 (brand) are left out: FEAT-008 depends on FEAT-001 and FEAT-002 only, FEAT-009 on ux-builder only.
