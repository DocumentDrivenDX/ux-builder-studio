/* Who the studio's records host on Databricks admits, and as what: the roster
   Batten's Databricks host reads (its identities file: identityBindings and
   roles; vendor/batten examples/time-tracker/databricks/identities.example.json).

   Batten's Databricks host admits only the people its reviewed deployment names,
   each by the email and the subject (`<user id>@<workspace id>`) the Databricks
   Apps proxy forwards. Admitting by workspace group as people sign in (R11) and
   giving the worker each person's groups are not built in Batten yet (SD-022,
   https://github.com/DocumentDrivenDX/batten/pull/155), so the roster is made from
   the workspace's people and groups when the studio is deployed
   (scripts/deploy-databricks.mjs). Someone who joins the workspace, or a group,
   after that is admitted after the next deploy.

   Each person is a `builder` when one of their groups is a builder group
   (STUDIO_BUILDER_GROUPS, "*" for everyone), else a `person`: the studio records'
   own roles (deploy/studio-records.mjs). The studio's server (`service`) has no
   entry: it can't call the host over HTTP as itself (SD-023,
   https://github.com/DocumentDrivenDX/batten/pull/156). */

/* `people`: [{ id: SCIM user id, email, groups: [group display names] }]. */
export function studioRoster({ people, workspaceId, builderGroups = "*" }) {
  if (!/^[0-9]+$/.test(String(workspaceId ?? ""))) throw new Error(`The workspace id must be its number (the adb-<number> in the workspace's address), not ${JSON.stringify(workspaceId)}`);
  const builders = builderGroups === "*" ? null : new Set(String(builderGroups).split(",").map((g) => g.trim().toLowerCase()).filter(Boolean));
  const seen = new Set();
  const bindings = [];
  const roles = { builder: [], person: [] };
  for (const p of people) {
    const email = String(p.email ?? "").trim().toLowerCase();
    // Batten admits a forwarded person (user:<email>, subject <digits>@<digits>) and nothing else.
    if (!/^[^\s@,:]+@[^\s@,:]+$/.test(email) || !/^[0-9]+$/.test(String(p.id ?? "")) || seen.has(email)) continue;
    seen.add(email);
    const principal = `user:${email}`;
    bindings.push({ principal, subject: `${p.id}@${workspaceId}`, key: email });
    const builder = !builders || (p.groups ?? []).some((g) => builders.has(String(g).toLowerCase()));
    roles[builder ? "builder" : "person"].push(principal);
  }
  if (!bindings.length) throw new Error("Nobody in the workspace would be admitted to the studio's records host: the roster is empty");
  return { identityBindings: bindings, roles: [{ role: "builder", principals: roles.builder }, { role: "person", principals: roles.person }] };
}

/** The workspace's people as `databricks users list -o json` lists them (SCIM Users).
   @param {any} users
   @param {{ groups?: string[] | null }} [options] */
export function peopleFromScim(users, { groups = null } = {}) {
  const only = groups ? new Set(groups.map((g) => g.toLowerCase())) : null;
  return (Array.isArray(users) ? users : users?.Resources ?? [])
    .filter((u) => u.active !== false)
    .map((u) => ({ id: String(u.id), email: String(u.userName ?? ""), groups: (u.groups ?? []).map((g) => String(g.display ?? "")) }))
    .filter((u) => !only || u.groups.some((g) => only.has(g.toLowerCase())));
}
