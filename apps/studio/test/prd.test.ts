/* The app's requirements document, as the studio serves it:
   - as data for the Requirements document panel, with the app's checks run so
     it says which pass, and its gaps;
   - as Markdown in HELIX's PRD template, and as PDF (that Markdown printed by
     the studio's browser);
   - to the app's editors, the draft's or any release's; to anyone else it is
     shared with, only the release open to them; to nobody else at all. */
process.env.STUDIO_PG_MEMORY = "1";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signInAs, type Caller } from "./sign-in.ts";

const freePort = () => new Promise<number>((resolve) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => resolve(p)); }); });
const [apiPort, idpPort, catalogPort] = [await freePort(), await freePort(), await freePort()];
process.env.STUDIO_DATA_DIR = join(mkdtempSync(join(tmpdir(), "studio-prd-")), ".data");
process.env.STUDIO_AUTH = "local";
process.env.STUDIO_IDP_PORT = String(idpPort);
process.env.STUDIO_CATALOG_PORT = String(catalogPort);
process.env.STUDIO_PUBLIC_URL = `http://127.0.0.1:${apiPort}`;

const { createApi } = await import("../server/api.ts");
const { startOrganisation } = await import("../server/organisation.ts");
const org = await startOrganisation();
const server = createApi({ agent: null, auth: org.auth }).listen(apiPort, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const API = `http://127.0.0.1:${apiPort}`;
after(async () => { server.close(); await org.close(); });

let alex: Caller, casey: Caller, priya: Caller;
let id = "";

test("the document is made from the app: its product section, backlog and checks, with what it doesn't say yet", async () => {
  [alex, casey, priya] = [await signInAs(API, idpPort, "alex"), await signInAs(API, idpPort, "casey"), await signInAs(API, idpPort, "priya")];
  const made = await alex("POST", "/api/apps", { name: "Time Log", kind: "own-data" });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  id = made.body.definition.id;
  const ops = await alex("POST", `/api/apps/${id}/operations`, { summary: "build", operations: [
    { op: "addRecord", args: { id: "entry", fields: [{ name: "hours", type: "hours" }, { name: "narrative", type: "longtext" }] } },
    { op: "addAction", args: { id: "log", record: "entry", kind: "create", inputs: ["hours", "narrative"], roles: ["member"] } },
    { op: "setIdentities", args: { identities: [{ id: "lee", name: "Lee", roles: ["member"] }] } },
    { op: "putCheck", args: { id: "logs-time", title: "A member logs time", steps: [{ as: "lee", action: "log", params: { hours: 2, narrative: "Sync" } }] } },
    { op: "setProduct", args: { summary: "A time log for the firm's people.", problem: "Time is logged late and lost.", goals: ["Log time the day it is worked"], personas: [{ name: "Associate", role: "member", primary: true, goals: "Log time quickly" }] } },
    { op: "putBacklogItem", args: { id: "log-time", kind: "requirement", title: "Log time with a narrative", ref: "FR-3", area: "Time entry", priority: "now", status: "built", checks: ["logs-time"] } },
    { op: "putBacklogItem", args: { id: "export", kind: "requirement", title: "Export to payroll", priority: "next", status: "planned" } },
    { op: "putBacklogItem", args: { id: "q-deadline", kind: "question", title: "When is time due?", status: "open", assumed: "Friday at 5 pm", relates: ["export"] } },
  ] });
  assert.equal(ops.status, 200, JSON.stringify(ops.body));

  const r = await alex("GET", `/api/apps/${id}/prd`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const m = r.body.prd;
  assert.equal(m.kind, "product");
  assert.equal(m.app.name, "Time Log");
  assert.equal(m.app.release, null, "the draft's, until asked for a release");
  assert.equal(m.summary.text, "A time log for the firm's people.");
  assert.equal(m.personas[0].role.id, "member");
  assert.deepEqual(m.requirements.now.map((x: any) => [x.ref, x.refGiven, x.area]), [["FR-3", true, "Time entry"]]);
  assert.deepEqual(m.requirements.next.map((x: any) => [x.ref, x.refGiven]), [["FR-4", false]], "numbered after the app's own");
  assert.equal(m.acceptance[0].ok, true, "its checks ran, and say whether they pass");
  assert.deepEqual(m.acceptance[0].requirements.map((x: any) => x.ref), ["FR-3"]);
  assert.deepEqual(m.questions[0].blocks, ["FR-4"]);
  assert.deepEqual(m.successCriteria.checks, { ran: 1, passed: 1, failed: 0 });
  const gaps = m.gaps.map((g: any) => g.section);
  for (const s of ["Problem and Goals", "Functional Requirements", "Risks"]) assert.ok(gaps.includes(s), `a gap in ${s}`);
  assert.ok(!gaps.includes("Summary"), "the summary is there");
  assert.deepEqual(r.body.releases, []);
});

test("it downloads as Markdown in HELIX's template, and as PDF", async () => {
  const md = await alex.raw(`/api/apps/${id}/prd.md`);
  assert.equal(md.status, 200);
  assert.match(md.headers.get("content-type") ?? "", /^text\/markdown/);
  assert.match(md.headers.get("content-disposition") ?? "", new RegExp(`attachment; filename="${id}-requirements\\.md"`));
  const text = await md.text();
  assert.match(text, /^---\nddx:\n {2}id: prd\n/);
  assert.match(text, /^# Product Requirements Document: Time Log$/m);
  const order = ["## Summary", "## Problem and Goals", "## Users and Scope", "## Requirements", "## Functional Requirements", "## Acceptance Test Sketches", "## Technical Context", "## Constraints, Assumptions, Dependencies", "## Risks", "## Open Questions", "## Success Criteria"];
  const at = order.map((h) => text.indexOf(`\n${h}\n`));
  assert.ok(at.every((i) => i > 0), `every HELIX section: ${order.filter((_, i) => at[i] < 0).join(", ")}`);
  assert.deepEqual([...at].sort((a, b) => a - b), at, "in HELIX's order");
  assert.match(text, /- \*\*FR-3\*\*: Log time with a narrative/);

  const pdf = await alex.raw(`/api/apps/${id}/prd.pdf`);
  if (pdf.status === 503) {
    // A studio with no browser (STUDIO_BROWSER=none) says so, and points to the Markdown.
    const body = await pdf.json();
    assert.equal(body.code, "BROWSER_UNAVAILABLE");
    assert.match(body.message, /Markdown/);
    return;
  }
  assert.equal(pdf.status, 200, await pdf.clone().text());
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.match(pdf.headers.get("content-disposition") ?? "", /requirements\.pdf"/);
  const bytes = Buffer.from(await pdf.arrayBuffer());
  assert.equal(bytes.subarray(0, 5).toString("latin1"), "%PDF-");
  assert.ok(bytes.length > 5000, "a document, not an empty page");
});

test("only those who may use the app see it; others see only the release open to them", async () => {
  assert.equal((await casey("GET", `/api/apps/${id}/prd`)).status, 404, "not shared with Casey: there is no such app");
  assert.equal((await casey.raw(`/api/apps/${id}/prd.md`)).status, 404);
  const shared = await alex("PUT", `/api/apps/${id}/access`, { users: [`user:${(await casey("GET", "/api/account")).body.me.email}`] });
  assert.equal(shared.status, 200, JSON.stringify(shared.body));

  // Shared, but not published: Casey uses the draft, as with the app itself.
  assert.equal((await casey("GET", `/api/apps/${id}/prd`)).body.prd.app.release, null);

  const published = await alex("POST", `/api/apps/${id}/releases`, { note: "First", channel: "ga" });
  assert.equal(published.status, 201, JSON.stringify(published.body));
  await alex("POST", `/api/apps/${id}/operations`, { summary: "risk", operations: [{ op: "setProduct", args: { risks: [{ risk: "People forget", probability: "medium", impact: "high", mitigation: "A Friday reminder" }] } }] });

  const theirs = (await casey("GET", `/api/apps/${id}/prd`)).body;
  assert.equal(theirs.prd.app.release, 1, "the release open to Casey, not the draft");
  assert.deepEqual(theirs.prd.risks, [], "the release's document, without the draft's newer risk");
  assert.deepEqual(theirs.releases, [], "only editors choose a release");
  assert.equal((await casey("GET", `/api/apps/${id}/prd?release=2`)).body.code, "RELEASE_NOT_FOUND");

  const draft = (await alex("GET", `/api/apps/${id}/prd`)).body;
  assert.equal(draft.prd.app.release, null);
  assert.equal(draft.prd.risks[0].risk, "People forget");
  assert.deepEqual(draft.releases.map((x: any) => x.release), [1]);
  const first = (await alex("GET", `/api/apps/${id}/prd?release=1`)).body.prd;
  assert.equal(first.app.release, 1);
  assert.deepEqual(first.risks, []);
  assert.equal((await alex("GET", `/api/apps/${id}/prd?release=9`)).body.code, "RELEASE_NOT_FOUND");
  assert.equal((await alex("GET", `/api/apps/${id}/prd?release=x`)).body.code, "RELEASE_INVALID");
  const file = await alex.raw(`/api/apps/${id}/prd.md?release=1`);
  assert.match(file.headers.get("content-disposition") ?? "", /requirements-release-1\.md"/);
  assert.equal((await priya("GET", `/api/apps/${id}/prd`)).status, 404, "Priya builds apps, but this one isn't shared with her");
});
