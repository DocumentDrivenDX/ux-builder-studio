/* Changed releases of Timesheets, for finding out which changes keep an installed app's rows
   (test_changes.py). `keeps` ones are complete changes; the rest only need to reach Batten. */
import { addAction, addDerived, addField, addRecord, addRelationship, addRole, removeField, updateField } from "../../app-definition/src/ops.mjs";

const edit = (doc, change) => { const d = structuredClone(doc); change(d); return d; };
const action = (d, id) => d.modules[0].extensions["umf.actions"].actions.find((a) => a.id === id);
const each = (x, see) => { if (x && typeof x === "object") { see(x); Object.values(x).forEach((v) => each(v, see)); } };

/* Where the work was done: an optional field on a time entry, asked for when logging time and shown in its lists. */
const place = (doc) => edit(addField(doc, { record: "time_entry", field: { name: "place", title: "Where", required: false } }), (d) => {
  const field = { module: "app", element: "time_entry__place" };
  const log = action(d, "log-time");
  log.parameters.push({ id: "place", kind: "value", field, required: false });
  log.writes[0].fields.push(field);
  log.binding.effects[0].values.push({ field, value: { parameter: "place" } });
  each(d.extensions["umf.ux"], (x) => {
    if (x.action === "log-time" && x.inputs?.some((i) => i.parameter === "note")) x.inputs.splice(-1, 0, { parameter: "place", label: "Where" });
    if (x.columns?.some?.((c) => c.derived === "time_entry_billable_label")) x.columns.splice(-1, 0, { field, label: "Where" });
  });
});

/* The most hours one entry may have, 24 before. */
const shorterDays = (doc) => edit(doc, (d) => {
  const rule = action(d, "log-time").preconditions.find((p) => p.id === "positive-hours").rule;
  rule.expression = rule.expression.replace("24", "12");
});

/* A new role, a new calculated value and a new action that uses the fields there are. */
const more = (doc) => addAction(addDerived(addRole(doc, { id: "auditor", name: "Auditor" }), { id: "time_entry_minutes", record: "time_entry", name: "minutes", expression: { "*": [{ var: "row.hours" }, 60] } }),
  { id: "clear-note", record: "time_entry", kind: "update", set: { note: null }, roles: ["member"], preconditions: [{ id: "own", when: { "==": [{ var: "params.target.person_id" }, { var: "user.key" }] }, message: "Only your own." }] });

export const changes = {
  more,
  rules: shorterDays,
  place,
  "place-and-rules": (doc) => shorterDays(place(doc)),
  "new-choice": (doc) => addField(doc, { record: "time_entry", field: { name: "place", type: "choice", required: false, values: ["office", "home"] } }),
  "one-more-choice": (doc) => updateField(doc, { record: "project", name: "status", changes: { type: "choice", values: ["active", "on_hold", "closed", "planned"] } }),
  "sample-rows": (doc) => edit(doc, (d) => { d.extensions["umf.app"].samples.records.find((r) => r.record.element === "client").rows.pop(); }),
  "required-field": (doc) => addField(doc, { record: "time_entry", field: { name: "place", title: "Where" } }),
  "new-record": (doc) => addRecord(doc, { id: "holiday", fields: [{ name: "day", type: "date" }] }),
  "new-link": (doc) => addRelationship(doc, { id: "entry_client", from: "time_entry", to: "client", field: "client_id", required: false }),
  "rename-field": (doc) => addField(removeField(doc, { record: "budget", name: "note" }), { record: "budget", field: { name: "remark", required: false } }),
  "remove-field": (doc) => removeField(doc, { record: "budget", name: "note" }),
  "bigger-number": (doc) => updateField(doc, { record: "time_entry", name: "hours", changes: { precision: 9 } }),
  "now-required": (doc) => updateField(doc, { record: "time_entry", name: "note", changes: { required: true } }),
  "now-optional": (doc) => updateField(doc, { record: "client", name: "code", changes: { required: false } }),
};
