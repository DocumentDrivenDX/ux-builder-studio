/* The app cases both engines must agree on: definitions, and what is asked of them.
   record.mjs records what the JavaScript engine answers in apps/<name>.json. */
import { readFileSync } from "node:fs";
import { addAccess, addAction, addDerived, addRecord, addRelationship, createApp, indexDefinition, mayRun, putChannel, putScreen, setIdentities, setSamples } from "../src/index.mjs";

export const TIMESHEETS = "../../../examples/apps/timesheets.umf.json";

const v = (path) => ({ var: path });
const MODULE = "crew";
const ref = (element) => ({ module: MODULE, element });

/* What Timesheets doesn't use: steps of each kind, messages, links, history, and a
   refusal part way through. */
export function crewDefinition() {
  let doc = createApp({ id: "conformance.crew", name: "Crew", module: MODULE, roles: [{ id: "member", name: "Member" }, { id: "admin", name: "Administrator" }] });
  doc = addRecord(doc, { id: "person", title: "Person", fields: [{ name: "name" }, { name: "email", type: "email", required: false }] });
  doc = addRecord(doc, { id: "job", title: "Job", fields: [{ name: "title" }, { name: "size", type: "integer", required: false }, { name: "state", type: "choice", values: ["open", "closed"] }, { name: "urgent", type: "boolean", required: false }, { name: "due", type: "date", required: false }, { name: "seen_at", type: "datetime", required: false }, { name: "by", required: false }] });
  doc = addRelationship(doc, { from: "job", to: "person", field: "person_id", required: false });
  doc = addDerived(doc, { record: "person", name: "open_jobs", type: "integer", expression: { count: [{ related: ["job_person_id", { "==": [v("row.state"), "open"] }] }] } });
  doc = addDerived(doc, { record: "job", name: "label", type: "text", expression: { cat: [v("row.title"), " (", { map: [{ related: "job_person_id" }, { cat: [v("row.name"), " ", v("row.open_jobs")] }] }, ")"] } });
  doc = addDerived(doc, { record: "job", name: "mine", type: "boolean", expression: { "==": [v("row.person_id"), v("user.key")] } });
  doc = addAccess(doc, { record: "job", roles: ["member"], when: { or: [{ "==": [v("row.person_id"), v("user.key")] }, { not: { present: [v("row.person_id")] } }] } });
  doc = addAccess(doc, { record: "job", roles: ["admin"] });
  doc = putChannel(doc, { id: "mail", kind: "email", title: "Mail", templates: [{ id: "jobs", subject: "Jobs", text: "Hi $name, you have $n open jobs." }] });
  const steps = (id, name, roles, list, more = {}) => { doc = addAction(doc, { id, name, record: "job", kind: "steps", roles, steps: list, ...more }); };
  doc = addAction(doc, { id: "add-job", name: "Add job", record: "job", kind: "create", roles: ["member", "admin"], inputs: ["title", "size", "due", "urgent", "person_id"], optional: ["size", "due", "urgent", "person_id"], compute: { state: "open", by: v("user.name"), seen_at: { now: [] } } });
  doc = addAction(doc, { id: "change-job", name: "Change job", record: "job", kind: "update", roles: ["admin"], inputs: ["title", "size"], optional: ["title", "size"], compute: { by: v("user.email") } });
  steps("close-all", "Close all", ["member", "admin"], [{ do: "update", record: "job", where: { "==": [v("row.state"), "open"] }, values: { state: "closed" } }]);
  steps("clear-closed", "Clear closed", ["admin"], [{ do: "delete", record: "job", where: { "==": [v("row.state"), "closed"] } }]);
  steps("one-each", "One job each", ["admin"], [{ id: "make", do: "create", record: "job", from: "person", values: { id: { cat: ["new-", v("row.id")] }, title: { cat: ["Welcome ", v("row.name")] }, state: "open", person_id: v("row.id") } }, { do: "update", record: "job", row: "make", values: { urgent: true, title: { cat: [v("row.title"), "!"] } } }]);
  steps("add-minted", "Add two", ["admin"], [{ id: "one", do: "create", record: "job", values: { title: "One", state: "open" } }, { do: "create", record: "job", values: { title: { cat: ["After ", v("created.one.title")] }, state: "open" } }]);
  steps("set-sizes", "Set sizes", ["admin"], [{ do: "update", record: "job", where: true, values: { size: 9 } }, { do: "update", record: "job", where: true, values: { size: { "/": [1, 2] } } }]);
  steps("empty-title", "Empty a title", ["admin"], [{ do: "delete", record: "job", where: { "==": [v("row.state"), "closed"] } }, { do: "update", record: "job", where: true, values: { title: v("row.by") } }]);
  steps("bad-state", "Set a bad state", ["admin"], [{ do: "update", record: "job", where: true, values: { state: { cat: ["o", "dd"] } } }]);
  steps("not-a-number", "Work out nonsense", ["admin"], [{ do: "update", record: "job", where: true, values: { size: { "+": ["x", 1] } } }]);
  steps("replace", "Replace", ["admin"], [{ do: "delete", record: "job", where: { "==": [v("row.id"), "j2"] } }, { do: "create", record: "job", values: { id: "j2", title: "Sand again", state: "open" } }]);
  steps("make-and-drop", "Make and drop", ["admin"], [{ id: "made", do: "create", record: "job", values: { id: "brief", title: "Brief", state: "open" } }, { do: "delete", record: "job", row: "made" }]);
  steps("remind", "Remind", ["admin"], [{ id: "tell", do: "notify", record: "person", where: { ">": [v("row.open_jobs"), 0] }, channel: "mail", template: "jobs", to: v("row.email"), values: { name: v("row.name"), n: v("row.open_jobs") } }]);
  steps("remind-badly", "Remind badly", ["admin"], [{ id: "tell", do: "notify", record: "person", where: true, channel: "mail", template: "jobs", to: [{ rows: ["person"] }], values: { name: { rows: ["job"] }, n: 1 } }]);
  doc = putScreen(doc, { id: "jobs", title: "Jobs", pattern: "collection", regions: [{ id: "list", kind: "collection", record: ref("job"), columns: [{ field: ref("job__title") }], empty: { title: "None" } }, { id: "changes", kind: "history", record: ref("job"), roles: ["admin"], title: "Changes" }] });
  doc = setSamples(doc, { record: "person", rows: [{ id: "ana", name: "Ana", email: "ana@example.test" }, { id: "bo", name: "Bo", email: "bo@example.test" }, { id: "cy", name: "Cy" }] });
  doc = setSamples(doc, { record: "job", rows: [
    { id: "j1", title: "Paint", size: 2, state: "open", person_id: "ana" }, { id: "j2", title: "Sand", state: "closed", person_id: "ana", urgent: true, due: "2026-11-30" },
    { id: "j3", title: "Sweep", size: 1, state: "open", person_id: "bo" }, { id: "j4", title: "Order wood", state: "open" }, { id: "j5", title: "Call", state: "open", person_id: "cy" },
  ] });
  doc = setIdentities(doc, { record: "person", clock: "2026-11-25T15:00:00Z", identities: [{ id: "ana", name: "Ana", email: "ana@example.test", roles: ["member"], key: "ana" }, { id: "bo", name: "Bo", email: "bo@example.test", roles: ["member", "admin"], key: "bo" }, { id: "vi", name: "Visitor", roles: [] }] });
  // Recipes the operations don't write but the format allows: links between rows.
  const actions = doc.modules[0].extensions["umf.actions"].actions;
  const guard = { authorization: { kind: "roles", profile: { id: "umf.app.roles", version: "1" }, roles: ["admin"] }, preconditions: [], postconditions: [], atomicity: "single-store" };
  const entity = (id, element) => ({ id, kind: "entity", required: true, target: { ...ref(element), key: "pk" } });
  const link = (kind) => ({ id: "give", kind, relationship: { module: MODULE, relationship: "job_person_id" }, source: { parameter: "job" }, target: { parameter: "person" } });
  for (const kind of ["link", "unlink"]) {
    actions.push({ ...guard, id: `${kind}-job`, name: `${kind} job`, parameters: [entity("job", "job"), entity("person", "person")], binding: { kind: "recipe", profile: { id: "graph-write", version: "1" }, effects: [link(kind)] } });
  }
  return doc;
}

const crewRuns = [
  ["ana", "add-job", { title: "Fix door" }], ["ana", "add-job", { id: "j9", title: "Fix door", size: "3", due: "2026-12-01", urgent: "true", person_id: "ana" }], ["ana", "add-job", {}], ["ana", "add-job", { title: "x", size: 1.5 }], ["ana", "add-job", { title: "x", size: "many" }], ["ana", "add-job", { title: "x", due: "tomorrow" }], ["ana", "add-job", { title: "x", urgent: "maybe" }],
  ["bo", "change-job", { target: "j1", title: "Paint twice" }], ["bo", "change-job", { target: "j1", size: null }], ["bo", "change-job", { target: "j1", title: "" }], ["bo", "change-job", { target: "nope" }], ["bo", "change-job", {}], ["ana", "change-job", { target: "j1" }],
  ["ana", "close-all", {}], ["bo", "close-all", {}], ["vi", "close-all", {}], ["bo", "clear-closed", {}], ["bo", "one-each", {}], ["bo", "add-minted", {}], ["bo", "set-sizes", {}], ["bo", "empty-title", {}], ["bo", "bad-state", {}], ["bo", "not-a-number", {}], ["bo", "replace", {}], ["bo", "make-and-drop", {}], ["bo", "remind", {}], ["bo", "remind-badly", {}],
  ["bo", "link-job", { job: "j4", person: "ana" }], ["bo", "link-job", { job: "j4", person: "nobody" }], ["bo", "unlink-job", { job: "j1", person: "ana" }], ["bo", "missing-action", {}],
].map(([as, action, params]) => ({ as, action, params }));
const crewEach = [
  { as: "bo", action: "change-job", each: [{ target: "j1", size: 5 }, { target: "j2", size: 6 }] },
  { as: "bo", action: "change-job", each: [{ target: "j1", size: 5 }, { target: "nope", size: 6 }] },
  { as: "bo", action: "change-job", each: [{ target: "nope" }] }, { as: "bo", action: "change-job", each: [] },
  { as: "bo", action: "change-job", each: Array.from({ length: 257 }, () => ({ target: "j1" })) }, { as: "bo", action: "nothing", each: [{}] },
];

/* Every action of an app, asked by every sample person of rows they may and may not act
   on, with inputs that are right, missing, blank and of the wrong kind. */
export function everyAction(doc) {
  const idx = indexDefinition(doc);
  const rows = new Map(idx.app.samples.records.map((s) => [s.record.element, s.rows]));
  const out = [];
  for (const { id: as } of idx.app.samples.identities) {
    for (const a of idx.actions.values()) {
      if (!mayRun(idx, a.id, idx.app.samples.identities.find((p) => p.id === as))) {
        out.push({ as, action: a.id, params: {} });
        continue;
      }
      const entity = a.parameters.find((p) => p.kind === "entity");
      const good = {};
      for (const p of a.parameters.filter((x) => x.kind === "value")) {
        const f = idx.field(p.field);
        const samples = (rows.get(f.record.element) ?? []).map((r) => r[f.name]).filter((x) => x != null);
        good[p.id] = samples.at(-1) ?? { date: "2026-11-24", decimal: 1.5, integer: 2, boolean: true, timestamp: "2026-11-24T10:00:00Z" }[f.scalarType] ?? f.allowedValues[0] ?? "Something new";
      }
      // A create's key is given, so that both engines name the row alike.
      const key = a.parameters.find((p) => p.kind === "value" && p.id === "id");
      if (key) good[key.id] = "conformance-row";
      const targets = entity ? pick((rows.get(entity.target.element) ?? []).map((r) => String(r[idx.record(entity.target).keyName])), 5) : [undefined];
      const ask = (params) => out.push({ as, action: a.id, params });
      for (const t of targets) ask({ ...(entity ? { [entity.id]: t } : {}), ...good });
      const at = entity ? { [entity.id]: targets[0] } : {};
      if (entity) ask({ [entity.id]: "no-such-row", ...good });
      ask(at);
      for (const p of Object.keys(good)) for (const wrong of ["", "not this"]) ask({ ...at, ...good, [p]: wrong });
    }
  }
  return out;
}
const pick = (list, n) => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.floor((i * (list.length - 1)) / (n - 1))]));

export const APPS = [
  { name: "timesheets", document: TIMESHEETS, read: () => JSON.parse(readFileSync(new URL(TIMESHEETS, import.meta.url), "utf8")), runs: everyAction, each: () => [] },
  { name: "crew", read: crewDefinition, runs: () => crewRuns, each: () => crewEach },
];
