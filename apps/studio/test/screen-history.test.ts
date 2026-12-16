/* A history region (umf.ux kind history), through the studio's API: a person reads
   the changes to a record only when a history region shows it to them, and only to
   rows they may see now; the log names who made each change, by which action, and
   the values before and after. Also the app checks for filters people choose,
   rows opened beside a list, and history regions. */
process.env.STUDIO_PG_MEMORY = "1";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signInAs } from "./sign-in.ts";
import { rule } from "@ux-builder/app-definition";

const freePort = () => new Promise<number>((resolve) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => resolve(p)); }); });
const [apiPort, idpPort, catalogPort] = [await freePort(), await freePort(), await freePort()];
process.env.STUDIO_DATA_DIR = join(mkdtempSync(join(tmpdir(), "studio-history-")), ".data");
process.env.STUDIO_AUTH = "local";
process.env.STUDIO_IDP_PORT = String(idpPort);
process.env.STUDIO_CATALOG_PORT = String(catalogPort);
process.env.STUDIO_PUBLIC_URL = `http://127.0.0.1:${apiPort}`;
const { useMemoryRecords } = await import("./records-memory.ts");
useMemoryRecords();
const { createApi } = await import("../server/api.ts");
const { startOrganisation } = await import("../server/organisation.ts");
const org = await startOrganisation();
const api = createApi({ agent: null, auth: org.auth }).listen(apiPort, "127.0.0.1");
await new Promise((r) => api.once("listening", r));
const API = `http://127.0.0.1:${apiPort}`;
after(async () => { api.close(); await org.close(); });

const alex = await signInAs(API, idpPort, "alex");
const ref = (element: string) => ({ module: "app", element });
const mine = { "==": [{ var: "row.owner" }, { var: "user.email" }] };

let ID = "";
async function build(name: string, extra: unknown[] = []) {
  const made = await alex("POST", "/api/apps", { name, kind: "own-data" });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.body.definition.id;
  const ops = [
    { op: "addRole", args: { id: "lead", name: "Lead" } },
    { op: "addRecord", args: { id: "note", fields: [{ name: "title" }, { name: "status", type: "choice", values: ["open", "done"] }, { name: "owner", type: "email" }, { name: "day", type: "date" }] } },
    { op: "addRecord", args: { id: "desk", fields: [{ name: "name" }] } },
    { op: "addAccess", args: { record: "note", roles: ["member"], when: mine } },
    { op: "addAccess", args: { record: "note", roles: ["lead"] } },
    { op: "addAccess", args: { record: "desk", roles: ["member", "lead"] } },
    { op: "addAction", args: { id: "add-note", name: "Add a note", record: "note", kind: "create", inputs: ["title", "owner", "day"], set: { status: "open" }, roles: ["member", "lead"] } },
    { op: "addAction", args: { id: "finish", name: "Finish", record: "note", kind: "update", set: { status: "done" }, roles: ["member", "lead"] } },
    { op: "addAction", args: { id: "add-desk", name: "Add a desk", record: "desk", kind: "create", inputs: ["name"], roles: ["member", "lead"] } },
    { op: "setIdentities", args: { identities: [{ id: "mo", name: "Mo", email: "mo@example.test", roles: ["member"] }, { id: "jo", name: "Jo", email: "jo@example.test", roles: ["member"] }, { id: "lee", name: "Lee", email: "lee@example.test", roles: ["lead"] }] } },
    { op: "putScreen", args: { id: "notes", title: "Notes", pattern: "collection", regions: [
      { id: "list", kind: "collection", record: ref("note"), columns: [{ field: ref("note__title") }, { field: ref("note__status") }], empty: { title: "No notes" },
        filterBy: [{ field: ref("note__status") }, { field: ref("note__day") }], rowLink: { screen: "note", param: rule({ var: "row.id" }) }, openBeside: true },
      { id: "log", kind: "history", title: "Changes to notes", record: ref("note"), roles: ["member"] },
    ] } },
    { op: "putScreen", args: { id: "note", title: "Note", pattern: "record", param: { id: "note", record: ref("note") }, back: { screen: "notes" }, regions: [{ id: "facts", kind: "record", fields: [{ field: ref("note__title") }] }, { id: "changes", kind: "history" }] } },
    { op: "putScreen", args: { id: "desks", title: "Desks", pattern: "collection", regions: [{ id: "list", kind: "collection", record: ref("desk"), columns: [{ field: ref("desk__name") }], empty: { title: "No desks" } }] } },
    { op: "setNavigation", args: { navigation: [{ id: "notes", label: "Notes", screen: "notes" }, { id: "desks", label: "Desks", screen: "desks" }] } },
    ...extra,
  ];
  const saved = await alex("POST", `/api/apps/${id}/operations`, { operations: ops });
  return { id, saved };
}

test("filters people choose, a row opened beside its list, and history regions are a valid app", async () => {
  const { id, saved } = await build("Desk notes");
  assert.equal(saved.status, 200, JSON.stringify(saved.body?.problems ?? saved.body).slice(0, 2000));
  ID = id;
});

test("a person reads the history of the rows they may see, as a history region shows it to them", async () => {
  const run = (as: string, action: string, params: unknown) => alex("POST", `/api/apps/${ID}/runtime/actions/${action}`, { as, params });
  const mo = await run("mo", "add-note", { id: "n1", title: "Wobbly chair", owner: "mo@example.test", day: "2026-12-08" });
  assert.equal(mo.status, 200, JSON.stringify(mo.body));
  assert.equal((await run("jo", "add-note", { id: "n2", title: "Lamp out", owner: "jo@example.test", day: "2026-12-09" })).status, 200);
  assert.equal((await run("mo", "finish", { target: "n1" })).status, 200);
  assert.equal((await run("mo", "add-desk", { id: "d1", name: "D1" })).status, 200);

  const read = (as: string, q = "") => alex("GET", `/api/apps/${ID}/runtime/history?as=${as}${q}`);
  const moSees = await read("mo", "&record=note");
  assert.equal(moSees.status, 200, JSON.stringify(moSees.body));
  assert.deepEqual(moSees.body.entries.map((e: any) => [e.key, e.change, e.action]), [["n1", "update", "finish"], ["n1", "insert", "add-note"]], "only Mo's note, newest first");
  const [finished] = moSees.body.entries;
  assert.equal(finished.before.status, "open");
  assert.equal(finished.after.status, "done");
  assert.match(finished.actor.name, /Mo/);
  assert.equal(finished.actor.roles, undefined, "who changed it, not their roles");

  const one = await read("mo", "&record=note&key=n1&limit=1");
  assert.deepEqual(one.body.entries.map((e: any) => e.change), ["update"]);
  assert.deepEqual((await read("mo", "&record=note&key=n2")).body.entries, [], "Jo's note is not Mo's to read");

  // Desks have no history region: nobody reads their history.
  const desks = await read("mo", "&record=desk");
  assert.equal(desks.status, 403);
  assert.equal(desks.body.code, "NO_HISTORY");
  // The lead sees every note, and the note screen's own history shows it to them (that region has no roles).
  const lee = await read("lee", "&record=note");
  assert.deepEqual(lee.body.entries.map((e: any) => e.key).sort(), ["n1", "n1", "n2"]);
});

test("the app checks refuse filters, open-beside and history regions that can't work", async () => {
  const bad = await build("Broken notes", [
    { op: "putScreen", args: { id: "broken", title: "Broken", pattern: "collection", regions: [
      { id: "list", kind: "collection", record: ref("desk"), columns: [{ field: ref("desk__name") }], empty: { title: "None" }, filterBy: [{ field: ref("note__status") }], openBeside: true },
      { id: "log", kind: "history" },
    ] } },
    { op: "setNavigation", args: { navigation: [{ id: "notes", label: "Notes", screen: "notes" }, { id: "broken", label: "Broken", screen: "broken" }] } },
  ]);
  assert.equal(bad.saved.status, 422);
  const codes = JSON.stringify(bad.saved.body);
  for (const code of ["UX_FILTER", "UX_OPEN_BESIDE", "UX_REGION_RECORD"]) assert.match(codes, new RegExp(code), code);
});
