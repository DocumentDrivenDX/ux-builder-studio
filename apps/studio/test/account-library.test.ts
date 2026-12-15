/* The account and the library, with the sample organisation signed in.
   - Studio roles: admins run the organisation (to start with, the builder
     group), builders make apps, members use them; an admin can't lock
     everyone out. Admins and teams are changed on Batten (here, the same
     rules in memory: test/records-memory.ts), and the studio reads them.
   - Teams: whoever makes one runs it; its builders change its apps, its
     members use them, and nobody else sees them. A team with apps or library
     items can't be removed.
   - The library: each item is kept for a person, a team or everyone, and seen
     only by them; a connection never carries a secret's value; brand kits
     kept before the library had owners become the organisation's.
   - An admin can give an app whose owner has left to someone else. */
process.env.STUDIO_PG_MEMORY = "1";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signInAs, type Caller } from "./sign-in.ts";
import { shareAs, useMemoryRecords } from "./records-memory.ts";

const freePort = () => new Promise<number>((resolve) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => resolve(p)); }); });
const [apiPort, idpPort, catalogPort] = [await freePort(), await freePort(), await freePort()];
const DATA = join(mkdtempSync(join(tmpdir(), "studio-account-")), ".data");
process.env.STUDIO_DATA_DIR = DATA;
process.env.STUDIO_AUTH = "local";
process.env.STUDIO_IDP_PORT = String(idpPort);
process.env.STUDIO_CATALOG_PORT = String(catalogPort);
process.env.STUDIO_PUBLIC_URL = `http://127.0.0.1:${apiPort}`;

// A brand kit kept the old way, before the library had owners.
const LEGACY = join(DATA, "brand", "kits");
mkdirSync(LEGACY, { recursive: true });
writeFileSync(join(LEGACY, "old-kit.json"), JSON.stringify({ id: "old-kit", name: "Old kit", createdAt: "2026-01-01T00:00:00.000Z", source: null, designSystem: "material", option: { id: "o1", title: "Calm", description: "", strategy: "brand", settings: {} }, brand: { appearances: { light: { color: {} }, dark: { color: {} } } }, colours: [], findings: [] }));

// The studio's records (admins, teams), changed as the browser changes them on Batten.
const records = useMemoryRecords();
const as = (person: string) => (action: string, inputs: Record<string, unknown>) => records.run(person, action, inputs);
const { createApi } = await import("../server/api.ts");
const { startOrganisation } = await import("../server/organisation.ts");
const org = await startOrganisation();
const api = createApi({ agent: null, auth: org.auth }).listen(apiPort, "127.0.0.1");
await new Promise((r) => api.once("listening", r));
const API = `http://127.0.0.1:${apiPort}`;
after(async () => { api.close(); await org.close(); });


const signIn = (person: string) => signInAs(API, idpPort, person);

let alex: Caller, priya: Caller, sam: Caller, jordan: Caller, casey: Caller;
const emails: Record<string, string> = {};
test("everyone who signs in is in the organisation; the builder groups start as its admins", async () => {
  [alex, priya, sam, jordan, casey] = await Promise.all(["alex", "priya", "sam", "jordan", "casey"].map(signIn));
  for (const [n, c] of Object.entries({ alex, priya, sam, jordan, casey })) emails[n] = (await c("GET", "/api/account")).body.me.email;
  const a = (await alex("GET", "/api/account")).body;
  assert.equal(a.organisation.solo, false);
  assert.deepEqual(a.me.roles, { admin: true, builder: true });
  assert.deepEqual(a.admins, ["group:studio-builders", "user:owner@localhost"]);
  assert.deepEqual(a.teamRoles, ["admin", "builder", "member"]);
  const c = (await casey("GET", "/api/account")).body;
  assert.deepEqual(c.me.roles, { admin: false, builder: false });
  assert.equal(c.admins, undefined, "only admins see who the admins are");
});

test("admins choose the admins on Batten, and can't leave the organisation without one or lock themselves out", async () => {
  const code = async (r: Promise<any>) => { const x = await r; return x.ok ? "ok" : x.code; };
  assert.equal(await code(as("casey")("add-admin", { id: "c", principal: `user:${emails.casey}` })), "NOT_ADMIN");
  assert.equal(await code(as("alex")("add-admin", { id: "e", principal: "everyone" })), "ADMINS_EVERYONE", "everyone who signs in is never an admin");
  assert.equal(await code(as("alex")("add-admin", { id: "partners", principal: "group:partners" })), "ok");
  assert.equal(await code(as("alex")("remove-admin", { target: "admins-builders" })), "ok");
  assert.equal(await code(as("alex")("remove-admin", { target: "admins-owner" })), "ok");
  assert.equal(await code(as("alex")("remove-admin", { target: "partners" })), "ADMINS_REQUIRED");
  assert.deepEqual((await alex("GET", "/api/account")).body.admins, ["group:partners"]);
  assert.equal((await priya("GET", "/api/account")).body.me.roles.admin, false, "Priya builds, but no longer runs the organisation");
  assert.equal((await alex("GET", "/api/account/apps")).status, 200);
  assert.equal((await priya("GET", "/api/account/apps")).body.code, "NOT_ADMIN");
});

let team: any;
test("a builder makes a team on Batten and runs it; its members have the roles they're given", async () => {
  const code = async (r: Promise<any>) => { const x = await r; return x.ok ? "ok" : x.code; };
  assert.equal(await code(as("casey")("create-team", { id: "nope", name: "Nope" })), "NOT_A_BUILDER");
  assert.equal(await code(as("priya")("create-team", { id: "litigation-tools", name: "Litigation tools", description: "Apps for the litigation group" })), "ok");
  assert.equal(await code(as("priya")("add-team-member", { id: "m-sam", team: "litigation-tools", principal: `user:${emails.sam}`, role: "builder" })), "ok");
  assert.equal(await code(as("priya")("add-team-member", { id: "m-corp", team: "litigation-tools", principal: "group:corporate", role: "member" })), "ok");
  assert.equal(await code(as("priya")("add-team-member", { id: "m-bad", team: "litigation-tools", principal: "nonsense", role: "admin" })), "PRINCIPAL_INVALID");
  assert.equal(await code(as("priya")("create-team", { id: "again", name: "litigation TOOLS" })), "TEAM_EXISTS");
  assert.equal(await code(as("sam")("change-team", { target: "litigation-tools", name: "Mine" })), "NOT_TEAM_ADMIN");
  const p = (await priya("GET", "/api/account")).body.teams;
  assert.equal(p.length, 1);
  team = p[0];
  assert.equal(team.id, "litigation-tools");
  assert.equal(team.myRole, "admin");
  assert.deepEqual(team.members.map((m: any) => [m.principal, m.role]), [[`user:${emails.priya}`, "admin"], [`user:${emails.sam}`, "builder"], ["group:corporate", "member"]], "whoever makes it runs it");
  const mine = team.members.find((m: any) => m.role === "admin").id;
  assert.equal(await code(as("priya")("remove-team-member", { target: mine })), "TEAM_ADMIN_REQUIRED");
  assert.equal(await code(as("priya")("change-team-member", { target: "m-sam", role: "admin" })), "ok");
  assert.equal(await code(as("priya")("change-team-member", { target: mine, role: "builder" })), "ADMIN_SELF", "an admin doesn't step down on their own");
  assert.equal(await code(as("sam")("change-team-member", { target: mine, role: "builder" })), "ok", "another admin may do it");
  assert.equal(await code(as("priya")("change-team", { target: team.id, name: "Mine" })), "NOT_TEAM_ADMIN");
  assert.equal(await code(as("sam")("change-team-member", { target: mine, role: "admin" })), "ok");
  assert.equal(await code(as("priya")("change-team-member", { target: "m-sam", role: "builder" })), "ok");
  const c = (await casey("GET", "/api/account")).body;
  assert.deepEqual(c.teams.map((t: any) => [t.id, t.myRole, t.mayManage]), [[team.id, "member", false]], "Casey is in it through the corporate group");
  assert.deepEqual((await jordan("GET", "/api/account")).body.teams, [], "Jordan isn't in it, and doesn't see it");
  assert.equal((await alex("GET", "/api/account")).body.teams.length, 1, "an admin sees every team");
});

let teamApp: string;
test("a team's app: its builders change it, its members use it, nobody else sees it", async () => {
  assert.equal((await jordan("POST", "/api/apps", { name: "Sneaky", team: team.id })).body.code, "NOT_TEAM_BUILDER");
  const r = await priya("POST", "/api/apps", { name: "Deadlines", team: team.id });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  teamApp = r.body.definition.id;
  assert.deepEqual(r.body.access.team, { id: team.id, name: "Litigation tools" });
  const change = (c: Caller) => c("POST", `/api/apps/${teamApp}/operations`, { operations: [{ op: "setShell", args: { title: "Deadlines" } }], summary: "title" });
  assert.equal((await change(sam)).status, 200, "Sam builds in the team");
  const listed = (await sam("GET", "/api/apps")).body.apps.find((a: any) => a.id === teamApp);
  assert.deepEqual([listed.access.edit, listed.access.mine, listed.access.team?.id], [true, false, team.id]);
  assert.equal((await casey("GET", `/api/apps/${teamApp}`)).status, 200, "Casey uses it");
  assert.equal((await change(casey)).status, 403, "but doesn't change it");
  assert.equal((await jordan("GET", `/api/apps/${teamApp}`)).status, 404, "Jordan doesn't see it");
  assert.equal((await shareAs(records, "sam", teamApp, { users: ["everyone"] }) as any).code, "NOT_OWNER", "a team builder doesn't share it beyond the team");
  const variant = await sam("POST", `/api/apps/${teamApp}/variants`, { name: "Deadlines for finance" });
  assert.equal(variant.status, 201, JSON.stringify(variant.body));
  assert.equal(variant.body.access.team?.id, team.id, "a variant stays in the team when its maker builds there");
  assert.equal((await sam("DELETE", `/api/apps/${variant.body.definition.id}`)).status, 204);
});

let channel: any, connection: any, everyone: any;
test("the library: kept for a person, a team or everyone, and seen only by them", async () => {
  const ch = { channel: { id: "deadlines", kind: "email", title: "Deadline reminders", templates: [{ id: "due", subject: "$matter is due", text: "Hi $name, $matter is due on $date." }] } };
  const r = await priya("POST", "/api/library", { kind: "channel", name: "Deadline reminders", scope: { kind: "team", team: team.id }, content: ch, madeIn: { app: teamApp, name: "Deadlines" } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  channel = r.body;
  assert.equal(channel.kept, "Team: Litigation tools");
  assert.deepEqual(channel.channel.templates.map((t: any) => t.id), ["due"]);
  const seen = async (c: Caller) => (await c("GET", "/api/library")).body.items.map((i: any) => i.id);
  assert.ok((await seen(sam)).includes(channel.id));
  const asCasey = (await casey("GET", "/api/library")).body.items.find((i: any) => i.id === channel.id);
  assert.equal(asCasey.rights.change, false, "a team member uses it, but doesn't change it");
  assert.ok(!(await seen(jordan)).includes(channel.id));
  assert.equal((await jordan("GET", `/api/library/${channel.id}`)).status, 404);
  assert.equal((await jordan("POST", "/api/library", { kind: "channel", name: "x", scope: { kind: "team", team: team.id }, content: ch })).body.code, "LIBRARY_DENIED");

  const conn = { connection: { id: "docket", title: "Court docket", baseUrl: "https://docket.example", auth: { kind: "bearer", secret: "docket-token" }, operations: [{ id: "list", path: "/cases" }] }, secrets: [{ id: "docket-token", title: "Docket API token" }] };
  assert.equal((await priya("POST", "/api/library", { kind: "connection", name: "Docket", scope: { kind: "personal" }, content: { ...conn, secrets: [{ id: "docket-token", value: "hunter2" }] } })).body.code, "ASSET_CONTENT", "a secret's value is never kept");
  const c = await priya("POST", "/api/library", { kind: "connection", name: "Docket", scope: { kind: "personal" }, content: conn });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  connection = c.body;
  assert.equal(connection.kept, `Personal (${emails.priya})`);
  assert.deepEqual(connection.connection.secrets, [{ id: "docket-token", title: "Docket API token" }]);
  assert.ok(!(await seen(sam)).includes(connection.id), "a personal item is its owner's alone");
  assert.equal((await alex("GET", `/api/library/${connection.id}`)).status, 404, "even an admin doesn't see someone's personal library");

  assert.equal((await priya("POST", "/api/library", { kind: "channel", name: "For all", scope: { kind: "organisation" }, content: ch })).body.code, "LIBRARY_DENIED", "only admins keep things for everyone");
  const e = await alex("POST", "/api/library", { kind: "channel", name: "Firm announcements", scope: { kind: "organisation" }, content: { channel: { ...ch.channel, id: "firm" } } });
  assert.equal(e.status, 201, JSON.stringify(e.body));
  everyone = e.body;
  assert.ok((await seen(casey)).includes(everyone.id) && (await seen(jordan)).includes(everyone.id));

  // Sharing a personal item with the team moves it; only its owner may.
  assert.equal((await sam("PUT", `/api/library/${connection.id}`, { scope: { kind: "team", team: team.id } })).status, 404);
  const moved = await priya("PUT", `/api/library/${connection.id}`, { scope: { kind: "team", team: team.id } });
  assert.equal(moved.body.kept, "Team: Litigation tools");
  assert.ok((await seen(sam)).includes(connection.id));
  // A new version, and the same content again adds none.
  const v2 = await sam("POST", `/api/library/${connection.id}/versions`, { content: { ...conn, connection: { ...conn.connection, timeoutMs: 5000 } }, note: "slower docket" });
  assert.equal(v2.body.latestVersion, 2);
  const same = await sam("POST", `/api/library/${connection.id}/versions`, { content: { ...conn, connection: { ...conn.connection, timeoutMs: 5000 } } });
  assert.equal(same.body.existing, true);
  assert.equal(same.body.latestVersion, 2);
});

test("a library connection added to an app is the app's own copy, with the secrets it needs declared", async () => {
  const item = (await sam("GET", `/api/library/${connection.id}`)).body;
  const ops = [...item.content.secrets.map((s: any) => ({ op: "putSecret", args: { id: s.id, title: s.title } })), { op: "putConnection", args: item.content.connection }];
  const r = await sam("POST", `/api/apps/${teamApp}/operations`, { operations: ops, summary: "From the library" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const connect = r.body.definition.extensions["umf.connect"];
  assert.equal(connect.connections[0].id, "docket");
  assert.deepEqual(connect.secrets.map((s: any) => s.id), ["docket-token"]);
});

test("a team with apps or library items can't be removed until they move", async () => {
  const use = await priya("GET", `/api/teams/${team.id}/use`);
  assert.deepEqual([use.body.apps, [...use.body.library].sort()], [["Deadlines"], ["Deadline reminders", "Docket"]]);
  assert.equal((await jordan("GET", `/api/teams/${team.id}/use`)).status, 404, "someone outside the team doesn't see it");
  assert.equal((await shareAs(records, "priya", teamApp, { team: null })).ok, true);
  assert.equal((await sam("GET", `/api/apps/${teamApp}`)).status, 404, "out of the team, it is Priya's alone");
  for (const id of [channel.id, connection.id]) assert.equal((await priya("PUT", `/api/library/${id}`, { scope: { kind: "personal" } })).status, 200);
  assert.deepEqual((await priya("GET", `/api/teams/${team.id}/use`)).body, { apps: [], library: [] });
  const r = await as("priya")("remove-team", { target: team.id });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual((await priya("GET", "/api/account")).body.teams, []);
});

test("an admin gives an app whose owner has left to someone else", async () => {
  const all = (await alex("GET", "/api/account/apps")).body.apps;
  assert.deepEqual(all.find((a: any) => a.id === teamApp), { id: teamApp, name: "Deadlines", owner: emails.priya, team: null, teamName: null, updatedAt: all.find((a: any) => a.id === teamApp).updatedAt });
  assert.equal((await shareAs(records, "jordan", teamApp, { owner: emails.jordan }) as any).code, "NOT_OWNER");
  const r = await shareAs(records, "alex", teamApp, { owner: emails.jordan });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal((await alex("GET", `/api/apps/${teamApp}/access`)).body.access.owner, emails.jordan);
  assert.equal((await jordan("GET", `/api/apps/${teamApp}`)).body.access.mine, true);
});

test("brand kits kept before the library had owners are the organisation's, for every app that wears one", async () => {
  const old = (await casey("GET", "/api/library?kind=brand-kit")).body.items.find((i: any) => i.id === "old-kit");
  assert.ok(old, "everyone sees it");
  assert.equal(old.kept, "Organisation");
  assert.equal(old.rights.change, false);
  assert.equal((await alex("GET", "/api/library/old-kit")).body.rights.change, true, "an admin tidies it");
  assert.equal(existsSync(join(LEGACY, "old-kit.json")), false, "the old file is gone once moved");
});
