**How the studio learns who you are**

Steps:

1. Browser → Workspace proxy: opens the app address
2. Workspace proxy → Studio API: forwards it with the person's token and email
3. Studio API → Workspace identity (SCIM): GET /Me with the person's token
4. Workspace identity (SCIM) → Studio API: name, email, groups
5. Studio API → Studio API: builder if a group is in STUDIO\_BUILDER\_GROUPS (kept ten minutes)
6. Studio API → Browser: answers as that person

Not shown: Databricks App mode only; the other sign-in modes (oidc, databricks-cli, local, none) are not drawn.
