/* Profile umf.app.local-postgres/2: actions that change several rows and send
   messages in one transaction, against Batten's host contract (CONTRACT-911..913). */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { apply, indexDefinition, replayRecording } from "@ux-builder/app-definition";
import TIME_TRACKER from "../fixtures/recordings/time-tracker.json" with { type: "json" };
import { starterDefinition } from "../server/apps.ts";
import { prepareLocalApp } from "../../../packages/app-definition/src/local-postgres-program.mjs";
import { foldEffects, multiReply } from "../../../packages/app-definition/src/local-postgres-reply.mjs";

const WORKER = new URL("../../../packages/app-definition/src/local-postgres-worker.mjs", import.meta.url).pathname;

const one = replayRecording(apply, starterDefinition({ id: "app.time-tracker-local", name: TIME_TRACKER.app.name }), TIME_TRACKER);

const short = { "<": [{ sum: [{ filter: [{ rows: ["entry"] }, { "==": [{ var: "row.person_id" }, { var: "outer.id" }] }] }, "hours"] }, 40] };
const ops: [string, any][] = [
  ["addRole", { id: "admin", name: "Administrator" }],
  ["addRecord", { id: "person", fields: [{ name: "name" }, { name: "email", type: "email" }] }],
  ["addRecord", { id: "entry", fields: [{ name: "person_id" }, { name: "day", type: "date" }, { name: "hours", type: "hours" }] }],
  ["putChannel", { id: "reminders", kind: "email", title: "Reminders", templates: [{ id: "short-week", subject: "Your timesheet", text: "Hi $name, you have $hours hours." }] }],
  ["addAction", { id: "remind-and-note", name: "Remind and note", record: "person", kind: "steps", roles: ["admin"], steps: [
    { id: "note", do: "create", record: "entry", values: { id: "note-1", person_id: "p-sam", day: "2026-12-07", hours: 0 } },
    { id: "fix", do: "update", record: "entry", row: "note", values: { hours: 1 } },
    { id: "remind", do: "notify", record: "person", where: short, channel: "reminders", template: "short-week", to: { var: "row.email" }, values: { name: { var: "row.name" }, hours: { sum: [{ filter: [{ rows: ["entry"] }, { "==": [{ var: "row.person_id" }, { var: "outer.id" }] }] }, "hours"] } } },
  ] }],
  ["setSamples", { record: "person", rows: [{ id: "p-lee", name: "Lee", email: "lee@example.com" }, { id: "p-sam", name: "Sam", email: "sam@example.com" }] }],
  ["setSamples", { record: "entry", rows: [{ id: "e1", person_id: "p-lee", day: "2026-12-07", hours: 40 }, { id: "e2", person_id: "p-sam", day: "2026-12-07", hours: 8 }] }],
  ["setIdentities", { record: "person", clock: "2026-12-11T15:00:00Z", identities: [{ id: "ada", name: "Ada", email: "ada@example.com", roles: ["admin"] }, { id: "lee", name: "Lee", email: "lee@example.com", key: "p-lee", roles: ["member"] }] }],
];
let multi: any = starterDefinition({ id: "app.reminders-local", name: "Reminders" });
for (const [op, args] of ops) multi = apply(multi, op, args);
const multiSource = JSON.stringify(multi);

const run = (source: string, request: object) => {
  const dir = mkdtempSync(join(tmpdir(), "lp2-"));
  const file = join(dir, "app.umf.json");
  writeFileSync(file, source);
  const done = spawnSync("node", [WORKER, file], { input: JSON.stringify(request), encoding: "utf8" });
  assert.equal(done.status, 0, done.stderr);
  return JSON.parse(done.stdout);
};
const rows = (source: string) => prepareLocalApp(source).seed.map(({ record, rows }: any) => ({ record: record.element, rows }));

test("one-change apps stay on profile /1, with no channels or deferred keys", () => {
  const prepared: any = prepareLocalApp(JSON.stringify(one));
  assert.equal(prepared.format, "umf.app.local-postgres/1");
  assert.equal("channels" in prepared, false);
  const fks = prepared.physical.modules[0].extensions["umf.tables"].tables.flatMap((t: any) => t.foreignKeys);
  assert.ok(fks.length && fks.every((fk: any) => fk.deferrable === false));
  const reply = run(JSON.stringify(one), { actor: "nobody", operation: "x", inputs: {}, records: [] });
  assert.deepEqual(Object.keys(reply), ["outcome", "effects"]);
});

test("a multi-change action with messages prepares as /2 with channels and deferred keys", () => {
  const prepared: any = prepareLocalApp(multiSource);
  assert.equal(prepared.format, "umf.app.local-postgres/2");
  assert.equal(prepared.max_messages_per_action, 256);
  assert.deepEqual(prepared.channels, { reminders: { resource: "reminders", mode: "queue", subscriptions: ["work"], profile: "json" } });
  assert.deepEqual(prepared.operations, ["remind-and-note"]);
  const fks = prepared.physical.modules[0].extensions["umf.tables"].tables.flatMap((t: any) => t.foreignKeys);
  assert.ok(fks.every((fk: any) => fk.deferrable === "deferred"));
});

test("the /2 worker replies {outcome, effects, messages}: one effect per row, no id fields", () => {
  const request = { actor: "ada", operation: "remind-and-note", inputs: {}, records: rows(multiSource) };
  const reply = run(multiSource, request);
  assert.deepEqual(Object.keys(reply).sort(), ["effects", "messages", "outcome"]);
  assert.equal(reply.outcome.ok, true, JSON.stringify(reply.outcome));
  assert.equal("notifications" in reply.outcome, false);
  // The created row's later update is folded into its insert.
  assert.equal(reply.effects.length, 1);
  assert.equal(reply.effects[0].kind, "insert");
  assert.equal(reply.effects[0].values.hours, 1);
  assert.equal(reply.messages.length, 1);
  const [message] = reply.messages;
  assert.deepEqual(Object.keys(message).sort(), ["channel", "id", "payload"]);
  assert.equal(message.channel, "reminders");
  assert.match(message.id, /^[A-Za-z0-9][A-Za-z0-9._-]*$/);
  assert.ok(Object.keys(message.payload).length);
  assert.doesNotMatch(JSON.stringify(reply), /message_id|causation_id/);
});

test("a refusal carries no effects or messages, and an unknown actor too", () => {
  const forbidden = run(multiSource, { actor: "lee", operation: "remind-and-note", inputs: {}, records: rows(multiSource) });
  assert.equal(forbidden.outcome.ok, false);
  assert.deepEqual([forbidden.effects, forbidden.messages], [[], []]);
  const unknown = run(multiSource, { actor: "nobody", operation: "remind-and-note", inputs: {}, records: [] });
  assert.deepEqual(unknown, { outcome: { ok: false, code: "FORBIDDEN", message: "Unknown actor" }, effects: [], messages: [] });
});

test("effects fold to one per row, and the limits refuse whole", () => {
  const idx = indexDefinition(multi);
  const key = idx.recordById("entry").keyName;
  const base = { record: "entry" };
  assert.deepEqual(foldEffects(idx, [
    { ...base, kind: "update", key: "e1", values: { hours: 1 } },
    { ...base, kind: "update", key: "e1", values: { day: "2026-12-08" } },
    { ...base, kind: "insert", values: { [key]: "n", hours: 2 } },
    { ...base, kind: "delete", key: "n" },
    { ...base, kind: "delete", key: "e2" },
    { ...base, kind: "insert", values: { [key]: "e2", hours: 3, day: "2026-12-09" } },
  ]), [
    { record: "entry", kind: "update", key: "e1", values: { hours: 1, day: "2026-12-08" } },
    { record: "entry", kind: "update", key: "e2", values: { hours: 3, day: "2026-12-09" } },
  ]);
  const many = Array.from({ length: 257 }, (_, i) => ({ ...base, kind: "insert", values: { [key]: `k${i}` } }));
  const tooMany = multiReply(idx, { outcome: { ok: true, changed: [] }, effects: many });
  assert.equal(tooMany.outcome.ok, false);
  assert.deepEqual([tooMany.effects, tooMany.messages], [[], []]);
  const tooManyTogether = multiReply(idx, {
    outcome: { ok: true, changed: [], notifications: [{ step: "s", channel: "reminders", template: "t", to: ["p1"] }] },
    effects: many.slice(0, 256),
  } as any);
  assert.equal(tooManyTogether.outcome.code, "TOO_MANY_ROWS");
  assert.deepEqual([tooManyTogether.effects, tooManyTogether.messages], [[], []]);
  const notifications = [{ step: "s", channel: "reminders", template: "t", to: Array.from({ length: 257 }, (_, i) => `p${i}`) }];
  assert.equal(multiReply(idx, { outcome: { ok: true, notifications }, effects: [] }).outcome.code, "TOO_MANY_ROWS");
});

/* Set-selecting effects (CONTRACT-912). */
const setOps: [string, any][] = [
  ["addRole", { id: "admin", name: "Administrator" }],
  ["addRecord", { id: "person", fields: [{ name: "name" }] }],
  ["addRecord", { id: "entry", fields: [{ name: "person_id" }, { name: "day", type: "date" }, { name: "hours", type: "hours" }] }],
  ["addAction", { id: "move-sam", name: "Move Sam's days", record: "person", kind: "steps", roles: ["admin"], steps: [
    { id: "move", do: "update", record: "entry", where: { "==": [{ var: "row.person_id" }, "p-sam"] }, values: { day: "2026-12-14" } },
  ] }],
  ["addAction", { id: "clear-short", name: "Clear short days", record: "person", kind: "steps", roles: ["admin"], steps: [
    { id: "clear", do: "delete", record: "entry", where: { "<": [{ var: "row.hours" }, 5] } },
  ] }],
  ["addAction", { id: "drop-sam", name: "Drop Sam's days", record: "person", kind: "steps", roles: ["admin"], steps: [
    { id: "drop", do: "delete", record: "entry", where: { and: [{ "==": [{ var: "row.person_id" }, "p-sam"] }, { ">=": [{ var: "row.hours" }, 1] }] } },
  ] }],
  ["setSamples", { record: "person", rows: [{ id: "p-lee", name: "Lee" }, { id: "p-sam", name: "Sam" }] }],
  ["setSamples", { record: "entry", rows: [{ id: "e1", person_id: "p-lee", day: "2026-12-07", hours: 40 }, { id: "e2", person_id: "p-sam", day: "2026-12-07", hours: 8 }, { id: "e3", person_id: "p-sam", day: "2026-12-08", hours: 3 }] }],
  ["setIdentities", { record: "person", clock: "2026-12-11T15:00:00Z", identities: [{ id: "ada", name: "Ada", email: "ada@example.com", roles: ["admin"] }] }],
];
let sets: any = starterDefinition({ id: "app.sets-local", name: "Sets" });
for (const [op, args] of setOps) sets = apply(sets, op, args);
const setsSource = JSON.stringify(sets);
const call = (operation: string, records = rows(setsSource)) => run(setsSource, { actor: "ada", operation, inputs: {}, records });

test("a step on every row a condition keeps becomes one selector effect, with the index declared", () => {
  const prepared: any = prepareLocalApp(setsSource);
  assert.equal(prepared.format, "umf.app.local-postgres/2");
  assert.deepEqual(prepared.records.find((r: any) => r.id === "entry").indexed, ["person_id"]);
  assert.equal(prepared.records.find((r: any) => r.id === "person").indexed, undefined);
  const table = prepared.physical.modules[0].extensions["umf.tables"].tables.find((t: any) => t.id === "entry");
  assert.equal(table.indexes.length, 1);
  assert.equal(table.indexes[0].unique, false);

  const moved = call("move-sam");
  assert.equal(moved.outcome.ok, true, JSON.stringify(moved.outcome));
  assert.deepEqual(moved.effects, [{
    record: "entry", kind: "set", id: "move", limit: 256,
    where: { eq: ["person_id", "p-sam"] }, values: { day: "2026-12-14" },
  }]);

  const dropped = call("drop-sam");
  assert.deepEqual(dropped.effects, [{
    record: "entry", kind: "delete", id: "drop", limit: 256,
    where: { and: [{ eq: ["person_id", "p-sam"] }, { gte: ["hours", 1] }] },
  }]);
});

test("a condition the host could not use an index for keeps one exact-key effect per row", () => {
  const cleared = call("clear-short");
  assert.equal(cleared.outcome.ok, true);
  assert.deepEqual(cleared.effects, [{ record: "entry", kind: "delete", key: "e3" }]);
});

test("a selector reply passes Batten's own checks", () => {
  // The rules Batten's host applies (CONTRACT-912): bounded predicate, index term, limit, declared fields.
  const prepared: any = prepareLocalApp(setsSource);
  const records = Object.fromEntries(prepared.records.map((r: any) => [r.id, r]));
  for (const operation of ["move-sam", "drop-sam"]) {
    for (const effect of call(operation).effects) {
      const record = records[effect.record];
      const [[op, args]] = Object.entries(effect.where) as any;
      const terms = op === "and" ? args : [effect.where];
      const indexed = new Set([record.key, ...(record.indexed ?? [])]);
      assert.ok(terms.some((t: any) => {
        const operands = Object.values(t)[0] as unknown[];
        return ["eq", "in"].includes(Object.keys(t)[0]) && indexed.has(operands[0] as string);
      }));
      assert.ok(Number.isInteger(effect.limit) && effect.limit >= 1 && effect.limit <= 1000);
      assert.ok(Object.keys(effect.values ?? {}).every((f) => record.fields.includes(f) && f !== record.key));
      assert.equal("message_id" in effect, false);
    }
  }
});

test("more rows than a step may change is refused whole, before any effect", () => {
  const many = rows(setsSource).map((r: any) => r.record === "entry"
    ? { ...r, rows: Array.from({ length: 257 }, (_, i) => ({ id: `x${i}`, person_id: "p-sam", day: "2026-12-07", hours: 8 })) }
    : r);
  const refused = call("move-sam", many);
  assert.equal(refused.outcome.ok, false);
  assert.equal(refused.outcome.code, "TOO_MANY_ROWS");
  assert.deepEqual([refused.effects, refused.messages], [[], []]);
});

const HOSTED = new URL("../../../packages/app-definition/src/hosted-postgres-worker.mjs", import.meta.url).pathname;
const hosted = (source: string, request: object) => {
  const file = join(mkdtempSync(join(tmpdir(), "hp2-")), "app.umf.json");
  writeFileSync(file, source);
  const done = spawnSync("node", [HOSTED, file], { input: JSON.stringify(request), encoding: "utf8" });
  assert.equal(done.status, 0, done.stderr);
  return JSON.parse(done.stdout);
};
const ada = { id: "ada", key: "ada", roles: ["admin"] };

test("the hosted worker replies in the same shapes: /2 with messages and selectors, /1 without", () => {
  const reply = hosted(setsSource, { identity: ada, now: "2026-12-11T15:00:00Z", operation: "move-sam", inputs: {}, records: rows(setsSource) });
  assert.deepEqual(Object.keys(reply).sort(), ["effects", "messages", "outcome"]);
  assert.equal(reply.effects[0].kind, "set");
  assert.deepEqual(hosted(setsSource, { identity: null, now: "x", operation: "move-sam", inputs: {}, records: [] }),
    { outcome: { ok: false, code: "FORBIDDEN" }, effects: [], messages: [] });
  const oneSource = JSON.stringify(one);
  assert.deepEqual(Object.keys(hosted(oneSource, { identity: null, operation: "x", inputs: {}, records: [] })), ["outcome", "effects"]);
});
