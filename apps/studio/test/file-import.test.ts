/* Files people bring into an app (umf.connect imports with file): a
   spreadsheet saved as CSV and a calendar exported as .ics become rows through
   the same map, where and key as an import from a service. No connection, no
   secret: the same on sample data and live. Nothing in the studio knows the
   tool the file came from. */
process.env.STUDIO_PG_MEMORY = "1";
import test from "node:test";
import assert from "node:assert/strict";
import { apply, connectorHandlers, fileItemsOf, fileParts, handlerTarget, indexDefinition, memoryStore, readSnapshot, runAction, runActionEach, runChecks } from "@ux-builder/app-definition";
import { starterDefinition } from "../server/apps.ts";
import { validateDefinition } from "../server/umf.ts";

const v = (n: string) => ({ var: n });
const keyOf = (record: string, field: string, column: string) => ({
  first: [{ map: [{ rows: [record, { "==": [{ lower: { trim: v(`row.${field}`) } }, { lower: { trim: v(`outer.${column}`) } }] }] }, v("row.id")] }],
});

const CSV = [
  "Date,Member,Project,Task,Time,Note",
  "12/07/2026,Ada Lovelace,Acme rollout,Design,1:30,\"Workshop, notes\"",
  "12/08/2026,ada lovelace ,Acme rollout,Build,45m,",
  "12/08/2026,Someone Else,Acme rollout,Build,2,Not in the app",
].join("\r\n");

const ICS = `BEGIN:VCALENDAR
X-WR-TIMEZONE:America/New_York
BEGIN:VEVENT
DTSTART;TZID=America/New_York:20261207T090000
DTEND;TZID=America/New_York:20261207T091500
RRULE:FREQ=DAILY;COUNT=10
UID:standup
SUMMARY:Standup
END:VEVENT
BEGIN:VEVENT
DTSTART:20261208T190000Z
DTEND:20261208T200000Z
UID:review
SUMMARY:Acme design review
ATTENDEE;PARTSTAT=DECLINED:mailto:ada@example.com
END:VEVENT
END:VCALENDAR`;

function build() {
  let doc: any = starterDefinition({ id: "app.file-test", name: "Files" });
  const ops: Array<[string, any]> = [
    ["addRole", { id: "admin", name: "Administrator" }],
    ["addRecord", { id: "person", title: "Person", fields: [{ name: "name" }, { name: "email", type: "email" }] }],
    ["addRecord", { id: "project", title: "Project", fields: [{ name: "name" }] }],
    ["addRecord", { id: "entry", title: "Entry", fields: [{ name: "person" }, { name: "project", required: false }, { name: "day", type: "date" }, { name: "hours", type: "hours" }, { name: "note", required: false }] }],
    ["addRecord", { id: "meeting", title: "Meeting", fields: [{ name: "title" }, { name: "starts", type: "datetime" }, { name: "ends", type: "datetime" }, { name: "hours", type: "hours" }, { name: "week", type: "date", required: false }] }],
    ["putImport", { id: "old-time", title: "Time from the old tool", file: { formats: ["csv"], title: "The old tool's time export (CSV)" }, record: "entry", key: "id", map: {
      id: { cat: [v("item.date"), "-", v("item.member"), "-", v("item.task")] },
      person: keyOf("person", "name", "member"),
      project: keyOf("project", "name", "project"),
      day: { "parse-date": [v("item.Date")] },
      hours: { "duration-hours": [v("item.Time")] },
      note: { trim: v("item.Note") },
    }, where: { present: keyOf("person", "name", "member") } }],
    ["putImport", { id: "calendar", title: "Meetings from your calendar", file: { formats: ["ics"], range: { from: v("params.week"), to: { "add-days": [v("params.week"), 6] } } }, record: "meeting", key: "id", map: {
      id: v("item.id"), title: v("item.summary"), starts: v("item.start"), ends: v("item.end"), hours: v("item.hours"), week: v("params.week"),
    }, where: { not: { some: [v("item.attendees"), { and: [{ "==": [v("row.email"), v("user.email")] }, { "==": [v("row.response"), "declined"] }] }] } } }],
    ["addConnectorAction", { id: "bring-time", name: "Bring in old time", record: "entry", run: "import:old-time", roles: ["admin"] }],
    ["addConnectorAction", { id: "bring-meetings", name: "Bring in meetings", record: "meeting", run: "import:calendar", inputs: ["week"], roles: ["admin", "member"] }],
    ["setSamples", { record: "person", rows: [{ id: "p-ada", name: "Ada Lovelace", email: "ada@example.com" }] }],
    ["setSamples", { record: "project", rows: [{ id: "pr-acme", name: "Acme rollout" }] }],
    ["setIdentities", { identities: [{ id: "ada", name: "Ada", email: "ada@example.com", roles: ["admin"] }, { id: "mel", name: "Mel", roles: ["member"] }], clock: "2026-12-09T12:00:00Z" }],
    ["putCheck", { id: "old-time-arrives", title: "An administrator brings in the old tool's time; nobody else can", steps: [
      { as: "mel", action: "bring-time", params: { file: { name: "time.csv", text: CSV } }, outcome: "FORBIDDEN" },
      { as: "ada", action: "bring-time", params: { file: { name: "time.csv", text: CSV } } },
      { as: "ada", note: "Two rows for the person the app knows, none for the other", assert: { "==": [{ sum: [{ rows: ["entry"] }, "hours"] }, 2.25] } },
    ] }],
  ];
  for (const [op, args] of ops) doc = apply(doc, op, args);
  return doc;
}

const ada = { id: "ada", name: "Ada", email: "ada@example.com", roles: ["admin"] };

test("file imports are valid UMF, with no connection or secret", async () => {
  const doc = build();
  const verdict = await validateDefinition(doc);
  assert.deepEqual(verdict.errors.map((e: any) => `${e.code} ${e.path} ${e.message}`), []);
  const imp = doc.extensions["umf.connect"].imports.find((i: any) => i.id === "old-time");
  assert.equal(imp.connection, undefined);
  assert.deepEqual(imp.file.formats, ["csv"]);
  assert.equal(doc.extensions["umf.connect"].secrets, undefined);
});

test("a check brings a CSV file in on the sample data", async () => {
  const r = await runChecks(build(), { handlers: connectorHandlers({ mode: "sample" }) });
  assert.equal(r.passed, 1, JSON.stringify(r.checks, null, 1));
});

test("CSV rows are read by heading, with written values parsed, rows looked up by name and others left out", async () => {
  const idx = indexDefinition(build());
  const store = memoryStore(idx);
  const ok: any = await runAction(idx, store, ada, "bring-time", { file: { name: "time.csv", text: CSV } }, { handlers: connectorHandlers() });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual(ok.imported, { created: 2, updated: 0, skipped: 1 });
  const rows = (await readSnapshot(idx, store, ada)).records.entry.map((r: any) => [r.person, r.project, r.day, r.hours, r.note]).sort();
  assert.deepEqual(rows, [["p-ada", "pr-acme", "2026-12-07", 1.5, "Workshop, notes"], ["p-ada", "pr-acme", "2026-12-08", 0.75, null]]);
  const again: any = await runAction(idx, store, ada, "bring-time", { file: { name: "time.csv", text: CSV } }, { handlers: connectorHandlers() });
  assert.deepEqual(again.imported, { created: 0, updated: 2, skipped: 1 }, "bringing the same file in again changes nothing new");
});

test("a calendar file brings in each time a meeting happens in the week, minus the ones the person declined", async () => {
  const idx = indexDefinition(build());
  const store = memoryStore(idx);
  const ok: any = await runAction(idx, store, ada, "bring-meetings", { week: "2026-12-07", file: { name: "cal.ics", text: ICS } }, { handlers: connectorHandlers() });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual(ok.imported, { created: 7, updated: 0, skipped: 1 }, "seven standups in the week; the declined review left out");
  const rows = (await readSnapshot(idx, store, ada)).records.meeting;
  assert.equal(rows[0].starts.slice(11, 16), "09:00", "wall-clock time in the calendar's zone");
  assert.equal(rows[0].hours, 0.25);
  const mel = { id: "mel", name: "Mel", roles: ["member"] };
  const theirs: any = await runAction(idx, memoryStore(idx), mel, "bring-meetings", { week: "2026-12-07", file: { name: "cal.ics", text: ICS } }, { handlers: connectorHandlers() });
  assert.deepEqual(theirs.imported, { created: 8, updated: 0, skipped: 0 }, "someone who didn't decline gets the review too");
});

test("a large file is sent in parts, all in one change, and a bad file is refused in plain words", async () => {
  const doc = build();
  const idx = indexDefinition(doc);
  const store = memoryStore(idx);
  const lines = ["Date,Member,Project,Task,Time,Note"];
  for (let i = 0; i < 600; i++) lines.push(`12/0${1 + (i % 9)}/2026,Ada Lovelace,Acme rollout,Task ${i},0:15,`);
  const imp = handlerTarget(idx.connect, "import:old-time").imp;
  const items = fileItemsOf(idx, imp, { name: "big.csv", text: lines.join("\n") }, { identity: ada });
  assert.equal(items.length, 600);
  const parts = fileParts(items);
  assert.deepEqual(parts.map((p: any[]) => p.length), [256, 256, 88]);
  const whole: any = await runAction(idx, store, ada, "bring-time", { file: { name: "big.csv", text: lines.join("\n") } }, { handlers: connectorHandlers() });
  assert.equal(whole.code, "FILE_TOO_LARGE");
  const each: any = await runActionEach(idx, store, ada, "bring-time", parts.map((p: any[]) => ({ file: { name: "big.csv", items: p } })), { handlers: connectorHandlers() });
  assert.equal(each.ok, true, JSON.stringify(each));
  assert.deepEqual(each.imported, { created: 600, updated: 0, skipped: 0 });
  const bad: any = await runAction(idx, memoryStore(idx), ada, "bring-meetings", { week: "2026-12-07", file: { name: "cal.ics", text: "hello" } }, { handlers: connectorHandlers() });
  assert.equal(bad.code, "FILE_INVALID");
  assert.match(bad.message, /calendar file/);
  const none: any = await runAction(idx, memoryStore(idx), ada, "bring-time", {}, { handlers: connectorHandlers() });
  assert.equal(none.code, "FILE_INVALID");
});

test("an import reads a file or a service, never both", async () => {
  let doc: any = build();
  doc.extensions["umf.connect"].imports[0].connection = "nowhere";
  const codes = (await validateDefinition(doc)).errors.map((e: any) => e.code);
  assert.ok(codes.includes("CONNECT_IMPORT_SOURCE") || codes.includes("EXTENSION_STRUCTURE"), codes.join(", "));
  assert.throws(() => apply(build(), "putImport", { id: "x", file: { formats: ["csv"] }, connection: "c", operation: "o", record: "entry", map: { person: "x" } }), /either a file or a connection/);
});
