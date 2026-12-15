/* The studio's own records, as a studio app: the data the studio keeps for
   itself (not the apps it builds), served by a Batten host like any app the
   studio publishes. It is built from the same typed operations the App Expert
   uses (@ux-builder/app-definition), so the studio is built with its own tools.

   Records move here from the studio server one area at a time
   (docs/helix/02-design/studio-on-batten-plan.md). Each one here has no route
   left on the studio server.

   People: Batten's local host signs in its sample identities (loopback only).
   These are the studio's local people: the owner of a studio with no sign-in,
   and the sample organisation's people (server/org/sample-org.ts), each a
   builder when their groups make them one there. */
import { apply, createApp } from "../../../packages/app-definition/src/index.mjs";

export const STUDIO_RECORDS_ID = "studio.records";

/* The studio's local people, with the same ids the studio's own sign-in gives them,
   and their groups in the sample organisation (server/org/sample-org.ts), which
   rules read as user.groups. "studio-server" is the studio's own server, which
   reads the records its routes still check (server/records.ts); it changes nothing. */
const person = (id, name, email, roles, groups, note) => ({ id, name, email, roles, attributes: { groups }, note });
export const STUDIO_PEOPLE = [
  person("owner", "Studio owner", "owner@localhost", ["builder"], [], "A studio with no sign-in"),
  person("alex", "Alex Morgan", "alex.morgan@harborvale.example", ["builder"], ["partners", "studio-builders"], "Sample organisation: managing partner"),
  person("priya", "Priya Shah", "priya.shah@harborvale.example", ["builder"], ["litigation", "studio-builders"], "Sample organisation: litigation associate"),
  person("sam", "Sam Okafor", "sam.okafor@harborvale.example", ["builder"], ["finance", "data-stewards", "studio-builders"], "Sample organisation: finance operations"),
  person("jordan", "Jordan Lee", "jordan.lee@harborvale.example", ["builder"], ["hr", "studio-builders"], "Sample organisation: head of people"),
  person("casey", "Casey Brooks", "casey.brooks@harborvale.example", ["person"], ["corporate"], "Sample organisation: not a builder"),
  { id: "studio-server", name: "The studio's server", email: "studio-server@localhost", roles: ["service"], note: "Reads what the studio's routes still check" },
];

/* ---------- rules about people, as umf.app expressions ---------- */

const v = (path) => ({ var: path });
const rows = (record) => ({ rows: [record] });
const or = (...a) => ({ or: a });
const and = (...a) => ({ and: a });
const not = (a) => ({ not: [a] });
const eq = (a, b) => ({ "==": [a, b] });
const ne = (a, b) => ({ "!=": [a, b] });
const lower = (a) => ({ lower: [a] });
const some = (list, cond) => ({ some: [list, cond] });

/* Does a principal ("everyone", "user:<email>" or "group:<id>") name the person using the app? */
export const names = (principal) => or(
  eq(principal, "everyone"),
  eq(lower(principal), { cat: ["user:", lower(v("user.email"))] }),
  { in: [principal, { map: [v("user.groups"), { cat: ["group:", v("row")] }] }] },
);
/* Is the person one of the organisation's admins? */
const isAdmin = some(rows("studio_admin"), names(v("row.principal")));
/* Is the person an admin of the team with this id? */
const teamAdmin = (team) => some(rows("team_member"), and(eq(v("row.team"), team), eq(v("row.role"), "admin"), names(v("row.principal"))));
/* May the person run the team: its admins, and the organisation's. */
const mayManage = (team) => or(isAdmin, teamAdmin(team));
/* Another admin membership of the team than this one. */
const otherAdmin = (team, member, mine = false) => some(rows("team_member"), and(eq(v("row.team"), team), ne(v("row.id"), member), eq(v("row.role"), "admin"), ...(mine ? [names(v("row.principal"))] : [])));
/* Does the person have this studio role (from their identity)? */
const hasRole = (role) => ({ in: [role, v("user.roles")] });
/* May the person make apps in this team: a studio builder who is its builder or admin. */
const buildsIn = (team) => and(hasRole("builder"), some(rows("team_member"), and(eq(v("row.team"), team), or(eq(v("row.role"), "builder"), eq(v("row.role"), "admin")), names(v("row.principal")))));
/* May the person share the app: its owner, any builder for an app with no owner (made
   before sign-in), its team's admins, the organisation's admins, or the studio's server.
   `app` is read inside the scan of the app rows (where `row` is the app), so a caller
   names the app it means from there: params.<x>, or outer.<field> in an access rule. */
const mayShare = (app) => or(
  hasRole("service"),
  isAdmin,
  some(rows("app"), and(eq(v("row.id"), app), or(
    eq(lower(v("row.owner")), lower(v("user.email"))),
    and(eq(v("row.owner"), null), hasRole("builder")),
    teamAdmin(v("outer.team")),
  ))),
);
/* A person or a group of the organisation; "everyone" is never a team member or an admin. */
const validPrincipal = (p) => and(ne(p, "everyone"), or(and({ in: ["user:", p] }, { in: ["@", p] }), { in: ["group:", p] }));

const steps = [
  ["setIdentities", { identities: STUDIO_PEOPLE }],

  /* What people asked the App Expert for that the studio could not build:
     noted in the person's words so the studio's builders see what to add next
     (the Services page). Anyone may note one; only builders read them.

     Who noted it and when are worked out by the host when the action runs (the
     person Batten signed in, and the worker's clock), so the page can't set them. */
  ["addRecord", {
    id: "gap",
    title: "Studio gap",
    description: "Something a person needed that the studio can't build yet, as the App Expert noted it",
    fields: [
      { name: "need", type: "longtext", title: "What was needed" },
      { name: "why", type: "longtext", title: "Why the studio can't build it" },
      { name: "service", type: "text", title: "Batten service it would need", required: false },
      { name: "app_id", type: "text", title: "App", required: false },
      { name: "item", type: "text", title: "Backlog item it blocks", required: false },
      { name: "by", type: "email", title: "Noted by" },
      { name: "at", type: "datetime", title: "Noted at" },
    ],
  }],
  ["addAccess", { id: "gap_builders", record: "gap", roles: ["builder"], description: "Only builders see what the studio can't build yet" }],
  ["addAction", {
    id: "note-gap",
    name: "Note a gap",
    record: "gap",
    kind: "create",
    inputs: ["id", "need", "why", "service", "app_id", "item"],
    optional: ["service", "app_id", "item"],
    compute: { by: { var: "user.email" }, at: { now: [] } },
    preconditions: [
      { id: "need_given", when: { "!=": [{ var: "params.need" }, ""] }, message: "Say what was needed" },
      { id: "why_given", when: { "!=": [{ var: "params.why" }, ""] }, message: "Say why the studio can't build it" },
    ],
    roles: ["builder", "person"],
  }],

  /* ---------- the organisation: its admins and teams (formerly server/account.ts) ----------

     Studio roles, separate from the roles inside each app: the organisation's
     admins run its admins, every team, and the sharing of any app; builders make
     apps; everyone else uses the apps shared with them. A team is people and
     groups working together: each member is a team admin (runs the team), a
     builder (changes its apps) or a member (uses them). */
  ["addRecord", {
    id: "studio_admin",
    title: "Organisation admin",
    description: "A person or group who runs the organisation",
    fields: [{ name: "principal", type: "text", title: "Person or group", description: "user:<email> or group:<id>" }],
  }],
  ["addAccess", { id: "admins_seen", record: "studio_admin", roles: ["builder", "person"], when: isAdmin, description: "Only the organisation's admins see who its admins are" }],
  ["addAccess", { id: "admins_server", record: "studio_admin", roles: ["service"], description: "The studio's server checks who the admins are" }],
  ["setSamples", { record: "studio_admin", rows: [
    { id: "admins-builders", principal: "group:studio-builders" },
    { id: "admins-owner", principal: "user:owner@localhost" },
  ] }],
  ["addAction", {
    id: "add-admin", name: "Add an admin", record: "studio_admin", kind: "create",
    inputs: ["id", "principal"], roles: ["builder", "person"],
    preconditions: [
      { id: "not_admin", when: isAdmin, message: "Only the organisation's admins may change who its admins are" },
      { id: "admins_everyone", when: ne(v("params.principal"), "everyone"), message: "Everyone who signs in can't be an admin: name the people or groups who run the organisation" },
      { id: "principal_invalid", when: validPrincipal(v("params.principal")), message: "An admin is a person (user:<email>) or a group (group:<id>)" },
      { id: "admin_exists", when: not(some(rows("studio_admin"), eq(lower(v("row.principal")), lower(v("params.principal"))))), message: "They are already an admin" },
    ],
  }],
  ["addAction", {
    id: "remove-admin", name: "Remove an admin", record: "studio_admin", kind: "delete", roles: ["builder", "person"],
    preconditions: [
      { id: "not_admin", when: isAdmin, message: "Only the organisation's admins may change who its admins are" },
      { id: "admins_required", when: { ">": [{ count: [rows("studio_admin")] }, 1] }, message: "The organisation needs at least one admin" },
      { id: "admin_self", when: some(rows("studio_admin"), and(ne(v("row.id"), v("params.target.id")), names(v("row.principal")))), message: "You would no longer be an admin: keep yourself, or a group you are in, on the list" },
    ],
  }],

  ["addRecord", {
    id: "team",
    title: "Team",
    description: "People and groups working together; its apps and library belong to it",
    fields: [
      { name: "name", type: "text", title: "Name" },
      { name: "description", type: "longtext", title: "Description", required: false },
      { name: "created_by", type: "email", title: "Made by" },
      { name: "created_at", type: "datetime", title: "Made at" },
    ],
  }],
  ["addRecord", {
    id: "team_member",
    title: "Team member",
    description: "A person or group in a team, with their role there",
    fields: [
      { name: "principal", type: "text", title: "Person or group", description: "user:<email> or group:<id>" },
      { name: "role", type: "text", title: "Role in the team", values: ["admin", "builder", "member"] },
    ],
  }],
  ["addRelationship", { from: "team_member", to: "team", field: "team", name: "members" }],
  /* A team with no members is one being removed (remove-team takes its members
     out first, as the database requires, then the team): whoever is removing
     it must still see it for that last step. */
  ["addAccess", { id: "team_seen", record: "team", roles: ["builder", "person"], when: or(isAdmin, some(rows("team_member"), and(eq(v("row.team"), v("outer.id")), names(v("row.principal")))), not(some(rows("team_member"), eq(v("row.team"), v("outer.id"))))), description: "A team is seen by its members and the organisation's admins" }],
  ["addAccess", { id: "team_member_seen", record: "team_member", roles: ["builder", "person"], when: or(isAdmin, some(rows("team_member"), and(eq(v("row.team"), v("outer.team")), names(v("row.principal"))))), description: "A team's members are seen by its members and the organisation's admins" }],
  ["addAccess", { id: "team_server", record: "team", roles: ["service"], description: "The studio's server checks team roles" }],
  ["addAccess", { id: "team_member_server", record: "team_member", roles: ["service"], description: "The studio's server checks team roles" }],
  ["addAction", {
    id: "create-team", name: "Make a team", record: "team", kind: "steps",
    inputs: ["id", "name", "description"], optional: ["description"], roles: ["builder", "person"],
    preconditions: [
      { id: "not_a_builder", when: or({ in: ["builder", v("user.roles")] }, isAdmin), message: "Only studio builders and admins may make teams" },
      { id: "name_required", when: { present: [v("params.name")] }, message: "Give the team a name" },
      { id: "team_exists", when: not(some(rows("team"), eq(lower(v("row.name")), lower(v("params.name"))))), message: "There is already a team with that name" },
    ],
    // Whoever makes the team runs it.
    steps: [
      { id: "team", do: "create", record: "team", values: { id: v("params.id"), name: v("params.name"), description: v("params.description"), created_by: v("user.email"), created_at: { now: [] } } },
      { id: "admin", do: "create", record: "team_member", values: { team: v("created.team.id"), principal: { cat: ["user:", lower(v("user.email"))] }, role: "admin" } },
    ],
  }],
  ["addAction", {
    id: "change-team", name: "Change a team", record: "team", kind: "update",
    inputs: ["name", "description"], optional: ["name", "description"], roles: ["builder", "person"],
    preconditions: [
      { id: "not_team_admin", when: mayManage(v("params.target.id")), message: "Only the team's admins (or the organisation's) may change the team" },
      { id: "name_required", when: or(eq(v("params.name"), null), { present: [v("params.name")] }), message: "Give the team a name" },
      { id: "team_exists", when: not(some(rows("team"), and(ne(v("row.id"), v("params.target.id")), eq(lower(v("row.name")), lower(v("params.name")))))), message: "There is already a team with that name" },
    ],
  }],
  ["addAction", {
    id: "remove-team", name: "Remove a team", record: "team", kind: "steps", target: "target", roles: ["builder", "person"],
    preconditions: [
      { id: "not_team_admin", when: mayManage(v("params.target.id")), message: "Only the team's admins (or the organisation's) may remove the team" },
      { id: "team_in_use", when: not(some(rows("app"), eq(v("row.team"), v("params.target.id")))), message: "The team still has apps; move them to someone or another team first" },
    ],
    steps: [
      { do: "delete", record: "team_member", where: eq(v("row.team"), v("params.target.id")) },
      { do: "delete", record: "team", row: "target" },
    ],
  }],
  ["addAction", {
    id: "add-team-member", name: "Add a team member", record: "team_member", kind: "create",
    inputs: ["id", "team", "principal", "role"], roles: ["builder", "person"],
    preconditions: [
      { id: "not_team_admin", when: mayManage(v("params.team")), message: "Only the team's admins (or the organisation's) may change the team" },
      { id: "principal_invalid", when: validPrincipal(v("params.principal")), message: "A member is a person (user:<email>) or a group (group:<id>); everyone can't be" },
      { id: "member_exists", when: not(some(rows("team_member"), and(eq(v("row.team"), v("params.team")), eq(lower(v("row.principal")), lower(v("params.principal")))))), message: "They are already in the team" },
    ],
  }],
  ["addAction", {
    id: "change-team-member", name: "Change a member's role", record: "team_member", kind: "update",
    inputs: ["role"], roles: ["builder", "person"],
    preconditions: [
      { id: "not_team_admin", when: mayManage(v("params.target.team")), message: "Only the team's admins (or the organisation's) may change the team" },
      { id: "team_admin_required", when: or(eq(v("params.role"), "admin"), otherAdmin(v("params.target.team"), v("params.target.id"))), message: "A team needs at least one admin" },
      { id: "admin_self", when: or(isAdmin, eq(v("params.role"), "admin"), not(names(v("params.target.principal"))), otherAdmin(v("params.target.team"), v("params.target.id"), true)), message: "You would no longer be this team's admin: keep yourself, or a group you are in, as an admin" },
    ],
  }],
  ["addAction", {
    id: "remove-team-member", name: "Remove a team member", record: "team_member", kind: "delete", roles: ["builder", "person"],
    preconditions: [
      { id: "not_team_admin", when: mayManage(v("params.target.team")), message: "Only the team's admins (or the organisation's) may change the team" },
      { id: "team_admin_required", when: or(ne(v("params.target.role"), "admin"), otherAdmin(v("params.target.team"), v("params.target.id"))), message: "A team needs at least one admin" },
      { id: "admin_self", when: or(isAdmin, not(names(v("params.target.principal"))), otherAdmin(v("params.target.team"), v("params.target.id"), true)), message: "You would no longer be this team's admin: keep yourself, or a group you are in, as an admin" },
    ],
  }],

  /* ---------- apps and who may use them (formerly server/access.ts, each app's access.json) ----------

     Each app the studio keeps is registered here by the studio's server, which makes and
     removes the apps themselves (their definitions are still the server's): its owner,
     and the team it belongs to, if any. Its owner (or its team's admins, or the
     organisation's) shares it: with editors, who change it; with users, who use it; and
     with people who have one of its roles when they use its live data. A share names a
     person ("user:<email>"), a group ("group:<id>") or everyone who signs in. An app with
     no owner was made before the studio had sign-in: any builder may share it. */
  ["addRecord", {
    id: "app",
    title: "App",
    description: "An app the studio keeps, with who owns it",
    fields: [{ name: "owner", type: "email", title: "Owner", required: false }],
  }],
  ["addRelationship", { from: "app", to: "team", field: "team", name: "team_apps", required: false }],
  ["addRecord", {
    id: "app_share",
    title: "App share",
    description: "Who an app is shared with, and as what",
    fields: [
      { name: "principal", type: "text", title: "Person or group", description: "user:<email>, group:<id> or everyone" },
      { name: "as", type: "text", title: "Shared as", values: ["editor", "user", "role"] },
      { name: "role", type: "text", title: "The app's role", required: false },
    ],
  }],
  ["addRelationship", { from: "app_share", to: "app", field: "app", name: "shares" }],
  ["addAccess", { id: "app_seen", record: "app", roles: ["builder", "person"], when: mayShare(v("outer.id")), description: "An app's registration is seen by those who may share it" }],
  ["addAccess", { id: "app_server", record: "app", roles: ["service"], description: "The studio's server checks who may use each app" }],
  ["addAccess", { id: "app_share_seen", record: "app_share", roles: ["builder", "person"], when: mayShare(v("outer.app")), description: "An app's shares are seen by those who may share it" }],
  ["addAccess", { id: "app_share_server", record: "app_share", roles: ["service"], description: "The studio's server checks who may use each app" }],
  ["addAction", {
    id: "register-app", name: "Register an app", record: "app", kind: "create",
    inputs: ["id", "owner", "team"], optional: ["owner", "team"], roles: ["service"],
  }],
  ["addAction", {
    id: "unregister-app", name: "Unregister an app", record: "app", kind: "steps", target: "target", roles: ["service"],
    steps: [
      { do: "delete", record: "app_share", where: eq(v("row.app"), v("params.target.id")) },
      { do: "delete", record: "app", row: "target" },
    ],
  }],
  ["addAction", {
    id: "share-app", name: "Share an app", record: "app_share", kind: "create",
    inputs: ["id", "app", "principal", "as", "role"], optional: ["role"], roles: ["builder", "person", "service"],
    preconditions: [
      { id: "not_owner", when: mayShare(v("params.app")), message: "Only the app's owner, its team's admins or the organisation's admins may share it" },
      { id: "principal_invalid", when: or(eq(v("params.principal"), "everyone"), and({ in: ["user:", v("params.principal")] }, { in: ["@", v("params.principal")] }), { in: ["group:", v("params.principal")] }), message: "Share with a person (user:<email>), a group (group:<id>) or everyone" },
      { id: "share_invalid", when: or(eq(v("params.as"), "editor"), eq(v("params.as"), "user"), and(eq(v("params.as"), "role"), { present: [v("params.role")] })), message: "Share it as an editor, a user, or one of the app's roles" },
      { id: "share_exists", when: not(some(rows("app_share"), and(eq(v("row.app"), v("params.app")), eq(lower(v("row.principal")), lower(v("params.principal"))), eq(v("row.as"), v("params.as")), eq({ var: ["row.role", null] }, { var: ["params.role", null] })))), message: "It is already shared with them like that" },
    ],
  }],
  ["addAction", {
    id: "unshare-app", name: "Stop sharing an app", record: "app_share", kind: "delete", roles: ["builder", "person", "service"],
    preconditions: [{ id: "not_owner", when: mayShare(v("params.target.app")), message: "Only the app's owner, its team's admins or the organisation's admins may share it" }],
  }],
  ["addAction", {
    id: "move-app", name: "Move an app to a team", record: "app", kind: "update",
    inputs: ["team"], optional: ["team"], roles: ["builder", "person"],
    preconditions: [
      { id: "not_owner", when: mayShare(v("params.target.id")), message: "Only the app's owner, its team's admins or the organisation's admins may move it" },
      { id: "team_not_found", when: or(eq({ var: ["params.team", null] }, null), some(rows("team"), eq(v("row.id"), v("params.team")))), message: "There is no such team" },
      { id: "not_team_builder", when: or(eq({ var: ["params.team", null] }, null), isAdmin, buildsIn(v("params.team"))), message: "Only the team's builders and admins may move an app into it" },
    ],
  }],
  ["addAction", {
    id: "give-app", name: "Give an app a new owner", record: "app", kind: "update",
    inputs: ["owner"], roles: ["builder", "person"],
    preconditions: [
      { id: "not_owner", when: or(isAdmin, eq(lower(v("params.target.owner")), lower(v("user.email")))), message: "Only the app's owner or the organisation's admins may give it a new owner" },
      { id: "owner_invalid", when: and({ in: ["@", v("params.owner")] }, not({ in: [" ", v("params.owner")] })), message: "The new owner is a person, by email" },
    ],
  }],
];

export function studioRecords() {
  let doc = createApp({
    id: STUDIO_RECORDS_ID,
    name: "UX Builder Studio records",
    description: "The data UX Builder Studio keeps for itself, served by Batten",
    roles: [
      { id: "builder", name: "Builder", description: "Builds apps in the studio" },
      { id: "person", name: "Person", description: "Uses apps shared with them" },
      { id: "service", name: "Studio server", description: "The studio's own server, reading what its routes check" },
    ],
  });
  for (const [op, args] of steps) doc = apply(doc, op, args);
  return doc;
}
