/* Apps as artifacts. An app made with the studio is its UMF document and
   nothing else: no code. Two configuration forms carry one between places:

   - the document itself (an export of what the studio stores), which a
     studio builds back up in the order an app is designed (documentBatches),
     each batch a version that UMF validates;
   - a recording: what the App Expert sent to build it (its operation
     batches, as data), which the scripted builder replays through the real
     agent, rooms and validation (replayRecording).

   Neither knows anything about any particular app. */

const list = (v) => (Array.isArray(v) ? v : []);
const clone = (v) => (typeof structuredClone === "function" ? structuredClone(v) : JSON.parse(JSON.stringify(v)));

/* A recording's request matcher, and its operation batches applied in order. */
export const recordingMatcher = (r) => new RegExp(r.match.source, r.match.flags ?? "i");
export const recordingBatches = (r) => list(r.steps).filter((s) => s.action === "app_apply_operations").map((s) => s.input);
export function replayRecording(apply, starter, recording) {
  let doc = starter;
  for (const batch of recordingBatches(recording)) for (const o of batch.operations) doc = apply(doc, o.op, o.args);
  return doc;
}

/* An exported document as the batches a builder would make it in: the data
   model, then roles and rules, actions, screens, sample data, connections,
   and checks last (they run the actions on the samples). Each batch is one
   applyPatch operation list on the document before it; a starter document
   (one module, no records) is the first base. The app's id is the target's. */
export function documentBatches(doc) {
  const d = clone(doc);
  const app = d.extensions?.["umf.app"] ?? {};
  // Steps and schedules name actions, and the backlog names checks: each comes with what it names.
  const { samples, checks, actionSteps, schedules, backlog, ...rules } = app;
  const modules = list(d.modules).map((m) => ({ ...m, extensions: { ...(m.extensions ?? {}), "umf.actions": { actions: [] } } }));
  const actions = list(d.modules).map((m, i) => ({ op: "add", path: `/modules/${i}/extensions/umf.actions`, value: m.extensions?.["umf.actions"] ?? { actions: [] } }));
  const batches = [
    { summary: "Records and relationships", operations: [{ op: "add", path: "/modules", value: modules }, { op: "add", path: "/extensions/umf.app/foreignKeys", value: app.foreignKeys ?? [] }, { op: "add", path: "/extensions/umf.app/fieldTypes", value: app.fieldTypes ?? {} }] },
    { summary: "Roles, derived values and access", operations: [{ op: "add", path: "/extensions/umf.app", value: { ...rules, samples: { identities: [], records: [] } } }] },
  ];
  if (d.extensions?.["umf.connect"]) batches.push({ summary: "Connections to other services", operations: [{ op: "add", path: "/vocabularies/umf.connect", value: d.vocabularies["umf.connect"] }, { op: "add", path: "/extensions/umf.connect", value: d.extensions["umf.connect"] }] });
  const named = (key, value) => (value === undefined ? [] : [{ op: "add", path: `/extensions/umf.app/${key}`, value }]);
  batches.push({ summary: "Actions", operations: [...actions, ...named("actionSteps", actionSteps), ...named("schedules", schedules)] });
  batches.push({ summary: "Screens and navigation", operations: [{ op: "add", path: "/extensions/umf.ux", value: d.extensions?.["umf.ux"] }] });
  if (samples) batches.push({ summary: "Sample data and people to preview as", operations: [{ op: "add", path: "/extensions/umf.app/samples", value: samples }] });
  if (list(checks).length) batches.push({ summary: `Checks: ${checks.length} scenario${checks.length === 1 ? "" : "s"} on the sample data`, operations: [{ op: "add", path: "/extensions/umf.app/checks", value: checks }, ...named("backlog", backlog)] });
  else if (backlog !== undefined) batches.push({ summary: "Backlog", operations: named("backlog", backlog) });
  return batches;
}

/* The document for a new id (an export imported elsewhere, or a test copy). */
export function withId(doc, id, name) {
  const d = clone(doc);
  d.id = id;
  if (name) {
    d.extensions["umf.app"].name = name;
    if (d.extensions["umf.ux"]?.shell) d.extensions["umf.ux"].shell.title = name;
  }
  return d;
}
