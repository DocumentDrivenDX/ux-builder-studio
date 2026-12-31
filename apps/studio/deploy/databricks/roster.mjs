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
   own roles (deploy/studio-records.mjs). The studio's server is the host's companion
   (Batten SD-023): it calls the host over a private socket in the app (`socket`), as
   itself, with the `service` role. */

import { COMPANION } from "../studio-records.mjs";

/* Where the records host serves the studio's server; the server finds it at the same
   place (server/records.ts COMPANION_SOCKET, or STUDIO_RECORDS_COMPANION_SOCKET for both). */
export const COMPANION_SOCKET = process.env.STUDIO_RECORDS_COMPANION_SOCKET || "/tmp/studio-records/studio-server.sock";

/* `people`: [{ id: SCIM user id, email, groups: [group display names] }]. */
export function studioRoster({ people, workspaceId, builderGroups = "*", socket = COMPANION_SOCKET }) {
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
  if (!socket.startsWith("/") || Buffer.byteLength(socket) > 100) throw new Error(`The companion's socket must be an absolute path of at most 100 bytes, not ${JSON.stringify(socket)}`);
  return {
    identityBindings: bindings,
    roles: [{ role: "builder", principals: roles.builder }, { role: "person", principals: roles.person }, { role: "service", principals: [`companion:${COMPANION}`] }],
    companions: [{ id: COMPANION, socket }],
  };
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

/** People named by hand, for a deployer who may not list the workspace's people: a JSON
   list of { email, id, groups? }. `id` is the workspace's own number for the person, which
   the running studio shows them at /api/me. A damaged entry stops the deploy: left out
   quietly, that person would find the studio closed.
   @param {string} text */
export function namedPeople(text) {
  let given;
  try { given = JSON.parse(text); } catch { throw new Error("The people file is not JSON"); }
  if (!Array.isArray(given)) throw new Error("The people file must be a list of { email, id }");
  const seen = new Set();
  return given.map((p, i) => {
    const email = String(p?.email ?? "").trim().toLowerCase();
    const id = String(p?.id ?? "").trim();
    if (!/^[^\s@,:]+@[^\s@,:]+$/.test(email)) throw new Error(`The people file's entry ${i + 1} has no email address`);
    if (!/^[0-9]+$/.test(id)) throw new Error(`The people file's entry ${i + 1} needs the person's id in the workspace, a number (they find it at /api/me in the studio)`);
    if (seen.has(email)) throw new Error(`The people file names entry ${i + 1}'s email twice`);
    seen.add(email);
    if (p.groups !== undefined && !(Array.isArray(p.groups) && p.groups.every((g) => typeof g === "string"))) throw new Error(`The people file's entry ${i + 1} has groups that are not a list of names`);
    return { id, email, groups: p.groups ?? [] };
  });
}
