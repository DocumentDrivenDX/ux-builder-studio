/* The builder's status strip: where an app stands, in plain facts, and the
   one next step, in the order a builder meets them: make it work, prove it,
   let others try it, set up what it needs, publish, then it is live. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nextStep, statusFacts, type AppStatus } from "../src/status-strip.ts";

process.env.STUDIO_PG_MEMORY = "1";
process.env.STUDIO_DATA_DIR = mkdtempSync(join(tmpdir(), "studio-status-"));
const { applyOperations, createAppRecord, getApp } = await import("../server/apps.ts");
const { publish } = await import("../server/releases.ts");
const { appStatus, sharingOf } = await import("../server/status.ts");

const ready: AppStatus = {
  version: 4, renderable: true, problems: 0, warnings: 0,
  checks: { ran: 14, passed: 14, failed: 0 },
  services: { ready: true, missing: [] },
  release: null, upToDate: false,
  sharing: { shared: false, principals: 0, team: false },
  people: 0,
};
const may = { share: true };
const labels = (s: AppStatus) => statusFacts(s).map((f) => `${f.label} (${f.tone})`);

test("a new draft that works says so, and asks to be shared for review", () => {
  assert.deepEqual(labels(ready), ["Draft (neutral)", "14 of 14 checks pass (good)", "Services ready (good)", "Not shared yet (warn)", "0 people this month (neutral)"]);
  assert.deepEqual(nextStep(ready, may), { says: "Next: try it as each person, then share it for review", button: { label: "Share for review", go: "share" } });
});

test("the next step is the first thing in the way", () => {
  assert.equal(nextStep({ ...ready, problems: 2, renderable: false }, may).button?.go, "rules");
  assert.match(labels({ ...ready, problems: 2 })[1], /^2 problems \(bad\)$/);
  const failing = { ...ready, checks: { ran: 14, passed: 12, failed: 2 } };
  assert.equal(labels(failing)[1], "12 of 14 checks pass (bad)");
  assert.deepEqual(nextStep(failing, may), { says: "Next: fix the 2 failing checks, or ask the App Expert to", button: { label: "See the checks", go: "rules" } });
  // Someone who may not share it skips that step.
  assert.equal(nextStep(ready, { share: false }).button?.go, "releases");
  const shared = { ...ready, sharing: { shared: true, principals: 2, team: false } };
  assert.equal(labels(shared)[3], "Shared with 2 people or groups (good)");
  const needs = { ...shared, services: { ready: false, missing: ["Secret: Everhour API key"] } };
  assert.equal(labels(needs)[2], "1 service to set up (warn)");
  assert.equal(nextStep(needs, may).button?.go, "services");
  assert.deepEqual(nextStep(shared, may).button, { label: "Publish", go: "releases" });
});

test("once published, it says whether the draft has changed since", () => {
  const live = { ...ready, sharing: { shared: true, principals: 0, team: true }, release: { release: 3, version: 4, at: "" }, upToDate: true, people: 1 };
  assert.deepEqual(labels(live), ["Release 3 is live (good)", "14 of 14 checks pass (good)", "Services ready (good)", "Shared with its team (good)", "1 person this month (neutral)"]);
  assert.deepEqual(nextStep(live, may), { says: "Live and up to date", button: { label: "Open the app", go: "open" } });
  const changed = { ...live, upToDate: false };
  assert.equal(labels(changed)[0], "Changed since release 3 (neutral)");
  assert.equal(nextStep(changed, may).says, "Next: publish these changes; people still use release 3");
  assert.equal(labels({ ...ready, checks: null })[1], "No checks yet (warn)");
});

test("sharing counts everyone but the owner", () => {
  assert.deepEqual(sharingOf({ owner: "wes@example.com", editors: ["user:wes@example.com"], users: ["user:wes@example.com"] }), { shared: false, principals: 0, team: false });
  assert.deepEqual(sharingOf({ owner: "wes@example.com", editors: [], users: ["group:staff", "user:ana@example.com"] }), { shared: true, principals: 2, team: false });
  assert.deepEqual(sharingOf({ owner: "wes@example.com", editors: [], users: [], team: "team.ops" }), { shared: true, principals: 0, team: true });
});

test("the server's status follows the app from draft to release", async () => {
  const ID = "app.status";
  await createAppRecord({ id: ID, name: "Status", kind: "own-data" });
  await applyOperations(ID, [{ op: "addRecord", args: { id: "entry", title: "Entry", fields: [{ name: "hours", type: "hours" }] } }]);
  const access = { owner: "wes@example.com", editors: [], users: [] };
  const draft = await appStatus(ID, await getApp(ID), access, 0);
  assert.equal(draft.release, null);
  assert.equal(draft.upToDate, false);
  assert.equal(draft.checks, null, "an app with no checks says so");
  assert.equal(draft.sharing.shared, false);
  await publish(ID, { by: "wes@example.com" });
  const live = await appStatus(ID, await getApp(ID), access, 3);
  assert.equal(live.release?.release, 1);
  assert.equal(live.upToDate, true);
  assert.equal(live.people, 3);
  await applyOperations(ID, [{ op: "addRecord", args: { id: "project", title: "Project", fields: [{ name: "name" }] } }]);
  assert.equal((await appStatus(ID, await getApp(ID), access, 3)).upToDate, false);
});
