/* The account and the library, with the sample organisation signed in.
   - Studio roles: admins run the organisation (a builder
     chooses the first), builders make apps, members use them; an admin can't lock
     everyone out.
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
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signInAs, type Caller } from "./sign-in.ts";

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

// Something was kept here before, so this studio is new only because its record says so.
writeFileSync(join(DATA, "account.json"), JSON.stringify({ admins: [], chosen: false, teams: [] }));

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
test("everyone who signs in is in the organisation; in a new studio any builder may choose the first admin, and nothing more", async () => {
  [alex, priya, sam, jordan, casey] = await Promise.all(["alex", "priya", "sam", "jordan", "casey"].map(signIn));
  for (const [n, c] of Object.entries({ alex, priya, sam, jordan, casey })) emails[n] = (await c("GET", "/api/account")).body.me.email;
  const a = (await alex("GET", "/api/account")).body;
  assert.equal(a.organisation.solo, false);
  assert.deepEqual([a.me.roles, a.mayChooseAdmins, a.adminsChosen], [{ admin: false, builder: true }, true, false]);
  assert.equal((await alex("GET", "/api/account/apps")).body.code, "NOT_ADMIN");
  assert.deepEqual(a.teamRoles, ["admin", "builder", "member"]);
  const c = (await casey("GET", "/api/account")).body;
  assert.deepEqual(c.me.roles, { admin: false, builder: false });
  assert.equal(c.mayChooseAdmins, false);
  assert.equal(c.admins, undefined, "only admins see who the admins are");
});

test("in a record from before choosing was marked, only those it lists may choose the admins, and are none yet", async () => {
  const file = join(DATA, "account.json");
  const whole = readFileSync(file, "utf8");
  const choose = (c: Caller, who: string) => c("PUT", "/api/account/admins", { admins: [`user:${emails[who]}`] });
  const standing = async (c: Caller) => { const a = (await c("GET", "/api/account")).body; return [a.me.roles.admin, a.mayChooseAdmins, a.adminsChosen]; };
  writeFileSync(file, JSON.stringify({ admins: [`user:${emails.sam}`], teams: [] }));
  assert.deepEqual(await standing(priya), [false, false, false], "a builder who isn't listed");
  assert.equal((await choose(priya, "priya")).body.code, "NOT_ADMIN");
  // Making a team writes the record again, and changes nothing of this.
  assert.equal((await priya("POST", "/api/teams", { name: "Before any admin" })).status, 201);
  assert.equal((await choose(priya, "priya")).body.code, "NOT_ADMIN");
  assert.deepEqual(await standing(sam), [false, true, false]);
  assert.equal((await sam("GET", "/api/account/apps")).body.code, "NOT_ADMIN");
  assert.equal((await choose(sam, "sam")).status, 200);
  assert.deepEqual(await standing(sam), [true, true, true]);
  // One that lists nobody leaves it to the studio's settings.
  writeFileSync(file, JSON.stringify({ teams: [] }));
  assert.deepEqual(await standing(priya), [false, false, false]);
  writeFileSync(file, whole);
});

test("admins choose the admins, and can't leave the organisation without one or lock themselves out", async () => {
  assert.equal((await casey("PUT", "/api/account/admins", { admins: ["user:" + emails.casey] })).body.code, "NOT_ADMIN");
  assert.equal((await alex("PUT", "/api/account/admins", { admins: [] })).body.code, "ADMINS_REQUIRED");
  assert.equal((await alex("PUT", "/api/account/admins", { admins: ["group:finance"] })).body.code, "ADMIN_SELF");
  const r = await alex("PUT", "/api/account/admins", { admins: ["group:partners"] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await priya("GET", "/api/account")).body.me.roles.admin, false, "Priya builds, but no longer runs the organisation");
  assert.equal((await alex("GET", "/api/account/apps")).status, 200);
  assert.equal((await priya("GET", "/api/account/apps")).body.code, "NOT_ADMIN");
});

let team: any;
test("a builder makes a team and runs it; its members have the roles they're given", async () => {
  assert.equal((await casey("POST", "/api/teams", { name: "Nope" })).body.code, "NOT_A_BUILDER");
  const r = await priya("POST", "/api/teams", { name: "Litigation tools", description: "Apps for the litigation group", members: [{ principal: `user:${emails.sam}`, role: "builder" }, { principal: "group:corporate", role: "member" }, { principal: "nonsense", role: "admin" }] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  team = r.body;
  assert.equal(team.myRole, "admin");
  assert.deepEqual(team.members, [{ principal: `user:${emails.priya}`, role: "admin" }, { principal: `user:${emails.sam}`, role: "builder" }, { principal: "group:corporate", role: "member" }], "whoever makes it runs it; an invalid member is dropped");
  assert.equal((await priya("POST", "/api/teams", { name: "litigation TOOLS" })).body.code, "TEAM_EXISTS");
  assert.equal((await sam("PUT", `/api/teams/${team.id}`, { name: "Mine" })).body.code, "NOT_TEAM_ADMIN");
  assert.equal((await priya("PUT", `/api/teams/${team.id}`, { members: [{ principal: `user:${emails.sam}`, role: "builder" }] })).body.code, "TEAM_ADMIN_REQUIRED");
  assert.equal((await priya("PUT", `/api/teams/${team.id}`, { members: [{ principal: `user:${emails.sam}`, role: "admin" }] })).body.code, "ADMIN_SELF");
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
  assert.equal((await sam("PUT", `/api/apps/${teamApp}/access`, { users: ["everyone"] })).body.code, "NOT_OWNER", "a team builder doesn't share it beyond the team");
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
  const blocked = await priya("DELETE", `/api/teams/${team.id}`);
  assert.equal(blocked.body.code, "TEAM_IN_USE");
  assert.match(blocked.body.message, /1 app \(Deadlines\) and 2 library items/);
  assert.equal((await priya("PUT", `/api/apps/${teamApp}/access`, { team: null })).status, 200);
  assert.equal((await sam("GET", `/api/apps/${teamApp}`)).status, 404, "out of the team, it is Priya's alone");
  for (const id of [channel.id, connection.id]) assert.equal((await priya("PUT", `/api/library/${id}`, { scope: { kind: "personal" } })).status, 200);
  assert.equal((await priya("DELETE", `/api/teams/${team.id}`)).status, 200);
  assert.deepEqual((await priya("GET", "/api/account")).body.teams, []);
});

test("an admin gives an app whose owner has left to someone else", async () => {
  const all = (await alex("GET", "/api/account/apps")).body.apps;
  assert.deepEqual(all.find((a: any) => a.id === teamApp), { id: teamApp, name: "Deadlines", owner: emails.priya, team: null, teamName: null, updatedAt: all.find((a: any) => a.id === teamApp).updatedAt });
  assert.equal((await jordan("PUT", `/api/apps/${teamApp}/access`, { owner: emails.jordan })).status, 404);
  const r = await alex("PUT", `/api/apps/${teamApp}/access`, { owner: emails.jordan });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.access.owner, emails.jordan);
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

test("a team made again under an old name is another team", async () => {
  const make = async () => (await priya("POST", "/api/teams", { name: "Came back" })).body.id;
  const first = await make();
  assert.equal((await priya("DELETE", `/api/teams/${first}`)).status, 200);
  const second = await make();
  assert.notEqual(second, first);
  await priya("DELETE", `/api/teams/${second}`);
});

test("a studio that still has library items or captures isn't new", async () => {
  const home = process.env.STUDIO_DATA_DIR;
  const isNew = async (kept?: string) => {
    process.env.STUDIO_DATA_DIR = join(mkdtempSync(join(tmpdir(), "studio-kept-")), ".data");
    if (kept) mkdirSync(join(process.env.STUDIO_DATA_DIR, kept, "one"), { recursive: true });
    const a = (await priya("GET", "/api/account")).body;
    return a.mayChooseAdmins && !a.damaged;
  };
  try {
    assert.deepEqual([await isNew(), await isNew("library"), await isNew("brand/kits"), await isNew("brand/captures")], [true, false, false, false]);
  } finally { process.env.STUDIO_DATA_DIR = home; }
});

test("with the record of admins and teams damaged or gone, only the admins the studio's settings name are admins, and the account says so", async () => {
  const file = join(DATA, "account.json");
  const whole = readFileSync(file, "utf8");
  after(() => { delete process.env.STUDIO_ADMIN_GROUPS; });
  for (const damaged of [null, "", "{}", whole.slice(0, whole.length / 2), JSON.stringify({ ...JSON.parse(whole), admins: "everyone" })]) {
    delete process.env.STUDIO_ADMIN_GROUPS;
    if (damaged === null) rmSync(file);
    else writeFileSync(file, damaged);
    for (const c of [alex, priya]) {
      const a = (await c("GET", "/api/account")).body;
      assert.deepEqual([a.me.roles.admin, a.mayChooseAdmins, a.damaged, a.teams], [false, false, true, []], String(damaged));
      assert.equal((await c("PUT", "/api/account/admins", { admins: [`user:${emails.alex}`, `user:${emails.priya}`] })).body.code, "NOT_ADMIN");
      assert.equal((await c("POST", "/api/teams", { name: "Over it" })).body.code, "ACCOUNT_DAMAGED");
    }
    process.env.STUDIO_ADMIN_GROUPS = "partners";
    assert.equal((await alex("GET", "/api/account")).body.me.roles.admin, true);
    assert.equal((await priya("GET", "/api/account")).body.me.roles.admin, false);
  }
  assert.equal((await alex("PUT", "/api/account/admins", { admins: [`user:${emails.alex}`] })).status, 200);
  assert.equal((await alex("GET", "/api/account")).body.damaged, undefined, "choosing the admins starts the record again");
  assert.ok(readdirSync(DATA).some((f) => /^account\.damaged-/.test(f)), "what was left of it is kept");
});
