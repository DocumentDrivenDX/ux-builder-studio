/* The app's backlog (umf.app backlog): what the app is for and where it
   stands, kept with the app. Items are put and updated by the App Expert's
   operations; their references to checks and to each other must hold; a
   requirement marked built with nothing proving it is a warning; it shows in
   the summary the App Expert reads; and it changes nothing the app does, so a
   draft that differs from its release only in its backlog has nothing to
   publish. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.STUDIO_PG_MEMORY = "1";
process.env.STUDIO_DATA_DIR = mkdtempSync(join(tmpdir(), "studio-backlog-"));
const { applyOperations, createAppRecord, getApp } = await import("../server/apps.ts");
const { planRelease, publish } = await import("../server/releases.ts");
const { describePart, summarize } = await import("@ux-builder/app-definition");

const ID = "app.backlog";
const codes = (list: any[]) => list.map((d) => d.code);
const refused = async (ops: any[]) => {
  try {
    await applyOperations(ID, ops);
  } catch (e: any) {
    return e;
  }
  assert.fail("the change was saved");
};

test("a backlog keeps requirements, questions and decisions with the app", async () => {
  await createAppRecord({ id: ID, name: "Backlog", kind: "own-data" });
  const built: any = await applyOperations(ID, [
    { op: "addRecord", args: { id: "entry", fields: [{ name: "hours", type: "hours" }, { name: "narrative", type: "longtext" }] } },
    { op: "addAction", args: { id: "log", record: "entry", kind: "create", inputs: ["hours", "narrative"], roles: ["member"] } },
    { op: "setIdentities", args: { identities: [{ id: "lee", name: "Lee", roles: ["member"] }] } },
    { op: "putCheck", args: { id: "logs-time", title: "A member logs time", steps: [{ as: "lee", action: "log", params: { hours: 2, narrative: "Sync" } }] } },
    { op: "putBacklogItem", args: { id: "fr-10", kind: "requirement", title: "Every entry has a narrative", source: "PRD FR-10", priority: "now", status: "planned" } },
    { op: "putBacklogItem", args: { id: "q-deadline", kind: "question", title: "What is the weekly deadline?", status: "open", assumed: "Friday at 5 pm" } },
    { op: "putBacklogItem", args: { id: "d-no-timer", kind: "decision", title: "No timer", status: "decided", answer: "The CEO withdrew FR-8", relates: ["fr-10"] } },
  ]);
  assert.deepEqual(built.verdict.errors, []);
  const { definition } = await getApp(ID);
  const lines = summarize(definition).backlog;
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^fr-10 requirement now planned: Every entry has a narrative <PRD FR-10>$/);
  assert.match(lines[1], /assumed meanwhile: Friday at 5 pm/);
  assert.equal(describePart(definition, { part: "backlog", id: "q-deadline" }).assumed, "Friday at 5 pm");
  assert.equal(describePart(definition, { part: "backlog", id: "*" }).length, 3);
});

test("updating an item keeps what isn't given; a built requirement needs a check to prove it", async () => {
  const unproven: any = await applyOperations(ID, [{ op: "putBacklogItem", args: { id: "fr-10", status: "built" } }]);
  assert.ok(codes(unproven.verdict.warnings).includes("APP_BACKLOG_UNPROVEN"));
  const proven: any = await applyOperations(ID, [
    { op: "putBacklogItem", args: { id: "fr-10", checks: ["logs-time"] } },
    { op: "putBacklogItem", args: { id: "q-deadline", status: "answered", answer: "Monday at noon" } },
  ]);
  assert.ok(!codes(proven.verdict.warnings).includes("APP_BACKLOG_UNPROVEN"));
  const items = (await getApp(ID)).definition.extensions["umf.app"].backlog;
  const fr10 = items.find((x: any) => x.id === "fr-10");
  assert.equal(fr10.title, "Every entry has a narrative");
  assert.equal(fr10.source, "PRD FR-10");
  assert.deepEqual(fr10.checks, ["logs-time"]);
  const q = items.find((x: any) => x.id === "q-deadline");
  assert.equal(q.answer, "Monday at noon");
});

test("a backlog item's status suits its kind, its checks exist, and a blocked requirement says why", async () => {
  const wrongStatus = await refused([{ op: "putBacklogItem", args: { id: "q-x", kind: "question", title: "Who approves partners?", status: "built" } }]);
  assert.equal(wrongStatus.code, "OP_BACKLOG");
  const noWhy = await refused([{ op: "putBacklogItem", args: { id: "fr-14", kind: "requirement", title: "Reminders", status: "blocked" } }]);
  assert.equal(noWhy.code, "OP_BACKLOG");
  const unknownCheck = await refused([{ op: "putBacklogItem", args: { id: "fr-11", kind: "requirement", title: "Quarter hours", status: "built", checks: ["no-such-check"] } }]);
  assert.equal(unknownCheck.code, "DEFINITION_INVALID");
  assert.ok(codes(unknownCheck.details?.errors ?? unknownCheck.body?.errors ?? []).includes("APP_BACKLOG_CHECK") || /no-such-check/.test(JSON.stringify(unknownCheck)));
  const blocked: any = await applyOperations(ID, [{ op: "putBacklogItem", args: { id: "fr-14", kind: "requirement", title: "Reminders before the deadline", status: "blocked", priority: "now", blocked: { why: "Needs scheduled jobs and notifications", service: "scheduled-jobs" } } }]);
  assert.deepEqual(blocked.verdict.errors, []);
  // Unblocking clears why it was blocked.
  await applyOperations(ID, [{ op: "putBacklogItem", args: { id: "fr-14", status: "planned" } }]);
  const fr14 = (await getApp(ID)).definition.extensions["umf.app"].backlog.find((x: any) => x.id === "fr-14");
  assert.equal(fr14.blocked, undefined);
  // Removing an item removes what pointed at it.
  await applyOperations(ID, [{ op: "removeBacklogItem", args: { id: "fr-10" } }]);
  const d = (await getApp(ID)).definition.extensions["umf.app"].backlog.find((x: any) => x.id === "d-no-timer");
  assert.equal(d.relates, undefined);
});

test("a change only to the backlog leaves nothing to publish", async () => {
  await publish(ID, { by: "lee@example.com" });
  const before = await planRelease(ID);
  assert.equal(before.upToDate, true);
  await applyOperations(ID, [{ op: "putBacklogItem", args: { id: "q-partners", kind: "question", title: "Who approves a partner's time?", status: "open" } }]);
  const after = await planRelease(ID);
  assert.notEqual(after.version, after.latest?.version);
  assert.equal(after.upToDate, true);
  await applyOperations(ID, [{ op: "addField", args: { record: "entry", field: { name: "project", required: false } } }]);
  assert.equal((await planRelease(ID)).upToDate, false);
});

test("the App Expert can find a check by its id, and a change that changes nothing saves no version", async () => {
  const { definition, version } = await getApp(ID);
  assert.deepEqual(describePart(definition, { part: "check", id: "*" }), [{ id: "logs-time", title: "A member logs time", steps: 1 }]);
  assert.ok(summarize(definition).checks.includes("logs-time: A member logs time"), "the summary names each check by id");
  assert.throws(() => describePart(definition, { part: "check", id: "narrative-blocks" }), /checks: logs-time \("A member logs time"\)/);
  const probe = await refused([{ op: "applyPatch", args: [{ op: "remove", path: "/extensions/umf.app/checks/0/nothing" }] }]);
  assert.equal(probe.code, "OP_PATCH", "removing what isn't there is refused");
  const same: any = await applyOperations(ID, [{ op: "putBacklogItem", args: describePart(definition, { part: "backlog", id: "q-deadline" }) }]);
  assert.equal(same.unchanged, true);
  assert.equal((await getApp(ID)).version, version, "no empty version in the history");
});
