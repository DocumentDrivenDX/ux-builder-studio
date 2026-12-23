/* What changed between two versions of a definition, in plain words, for the
   person who asked for the change: what was added, changed or removed (a
   record and its fields, an action, a screen and its regions, the menu, a
   check, a schedule, the sample data, the look), and where to see it in the
   preview. It compares the parts themselves, not the operations, so it says
   the same thing however the change was made. */

import { indexDefinition, refKey } from "./model.mjs";
import { describeWhen } from "./schedule.mjs";

const list = (v) => (Array.isArray(v) ? v : []);
const same = (a, b) => { try { return JSON.stringify(a) === JSON.stringify(b); } catch { return a === b; } };
const quote = (s) => `“${s}”`;

const REGION_WORDS = {
  collection: "list", related: "related list", record: "details", form: "form", stats: "figures", notice: "notice",
  chart: "chart", graph: "network diagram", board: "board", queue: "review queue", "week-grid": "week grid", schedule: "calendar", actions: "buttons", document: "document",
};
const humanize = (id) => String(id ?? "").replace(/[-_]+/g, " ").trim();
/* A screen's name: its title, or its id when the title is worked out per row (an expression). */
const screenName = (s) => (typeof s.title === "string" && s.title ? s.title : humanize(s.id));
/* A region in words: its kind and title, or its id when that says more than the kind (never "the list (list)"). */
const regionName = (r) => {
  const kind = REGION_WORDS[r.kind] ?? humanize(r.kind);
  if (typeof r.title === "string" && r.title) return `${kind} ${quote(r.title)}`;
  const id = humanize(r.id);
  return id.toLowerCase() === kind.toLowerCase() || id.toLowerCase() === humanize(r.kind).toLowerCase() ? kind : `${kind} (${id})`;
};

/* Compare two lists of parts by id: added, removed, and (when both have it and it differs) changed. */
function byId(before, after, idOf = (x) => x.id) {
  const was = new Map(list(before).map((x) => [idOf(x), x]));
  const now = new Map(list(after).map((x) => [idOf(x), x]));
  const out = { added: [], removed: [], changed: [] };
  for (const [id, x] of now) { const old = was.get(id); if (!old) out.added.push(x); else if (!same(old, x)) out.changed.push([old, x]); }
  for (const [id, x] of was) if (!now.has(id)) out.removed.push(x);
  return out;
}

/**
 * The changes from one definition to the next.
 * @returns {{ items: Array<{ change: "added"|"changed"|"removed", what: string, area: string, screen?: string, region?: string }>, show: { screen: string, regions: Record<string, "added"|"changed"> } | null }}
 */
export function describeChanges(beforeDoc, afterDoc) {
  const items = [];
  const push = (change, what, area, at = {}) => items.push({ change, what, area, ...at });
  const a = indexDefinition(beforeDoc);
  const b = indexDefinition(afterDoc);

  if (a.app.name !== b.app.name) push("changed", `the app's name, to ${quote(b.app.name)}`, "overview");
  if (!same(a.app.description, b.app.description) || !same(a.app.useCase, b.app.useCase)) push("changed", "what the app is for", "overview");
  const roles = byId(a.app.roles, b.app.roles);
  for (const r of roles.added) push("added", `the role ${quote(r.name ?? r.id)}`, "people");
  for (const r of roles.removed) push("removed", `the role ${quote(r.name ?? r.id)}`, "people");
  for (const [, r] of roles.changed) push("changed", `the role ${quote(r.name ?? r.id)}`, "people");

  // Records, their fields and calculated values.
  const recs = byId([...a.records.values()], [...b.records.values()]);
  const derivedOf = (idx, r) => list(idx.derived.get(refKey(r?.ref))).map((d) => d.name);
  for (const r of recs.added) push("added", `the record ${quote(r.title ?? r.id)}${r.fields.length ? ` (${r.fields.map((f) => f.name).join(", ")})` : ""}`, "data");
  for (const r of recs.removed) push("removed", `the record ${quote(r.title ?? r.id)}`, "data");
  for (const [old, r] of recs.changed) {
    const f = byId(old.fields, r.fields, (x) => x.name);
    for (const x of f.added) push("added", `the field ${quote(x.name)} on ${r.title ?? r.id}`, "data");
    for (const x of f.removed) push("removed", `the field ${quote(x.name)} on ${r.title ?? r.id}`, "data");
    for (const [, x] of f.changed) push("changed", `the field ${quote(x.name)} on ${r.title ?? r.id}`, "data");
    if (!f.added.length && !f.removed.length && !f.changed.length) push("changed", `the record ${quote(r.title ?? r.id)}`, "data");
  }
  for (const r of [...b.records.values()]) {
    const old = [...a.records.values()].find((y) => y.id === r.id);
    if (!old) continue;
    const was = new Set(derivedOf(a, old)), now = new Set(derivedOf(b, r));
    for (const n of now) if (!was.has(n)) push("added", `the calculated value ${quote(n)} on ${r.title ?? r.id}`, "data");
    for (const n of was) if (!now.has(n)) push("removed", `the calculated value ${quote(n)} on ${r.title ?? r.id}`, "data");
  }
  const derivedDecl = byId(a.app.derived, b.app.derived, (d) => `${d.record?.element ?? ""}/${d.name ?? d.id}`);
  for (const [, d] of derivedDecl.changed) push("changed", `the calculated value ${quote(d.name ?? d.id)}`, "data");
  const rels = byId([...a.relationships.values()], [...b.relationships.values()], (r) => `${r.source?.element}.${r.fieldName}`);
  for (const r of rels.added) push("added", `a link from ${r.source?.element} to ${r.target?.element} (${r.fieldName})`, "data");
  for (const r of rels.removed) push("removed", `the link from ${r.source?.element} to ${r.target?.element} (${r.fieldName})`, "data");
  if (!same(a.app.access, b.app.access)) push("changed", "who may see which rows", "rules");

  // Actions.
  const acts = byId([...a.actions.values()], [...b.actions.values()]);
  for (const x of acts.added) push("added", `the action ${quote(x.name ?? x.id)}`, "actions");
  for (const x of acts.removed) push("removed", `the action ${quote(x.name ?? x.id)}`, "actions");
  for (const [, x] of acts.changed) push("changed", `the action ${quote(x.name ?? x.id)}`, "actions");
  if (!same(a.app.actionSteps, b.app.actionSteps) && !acts.changed.length && !acts.added.length) push("changed", "what the actions do", "actions");

  // Screens and their regions: the first one touched is where "Show me" goes.
  let show = null;
  const mark = (screen, region, change) => {
    if (!show) show = { screen, regions: {} };
    if (show.screen === screen && region) show.regions[region] = change;
  };
  const screens = byId(a.ux.screens, b.ux.screens);
  for (const s of screens.added) { push("added", `the screen ${quote(screenName(s))}`, "screens", { screen: s.id }); mark(s.id, null, "added"); }
  for (const s of screens.removed) push("removed", `the screen ${quote(screenName(s))}`, "screens");
  for (const [old, s] of screens.changed) {
    const regions = byId(old.regions, s.regions);
    const on = ` on ${quote(screenName(s))}`;
    for (const r of regions.added) { push("added", `a ${regionName(r)}${on}`, "screens", { screen: s.id, region: r.id }); mark(s.id, r.id, "added"); }
    for (const r of regions.removed) push("removed", `the ${regionName(r)}${on}`, "screens", { screen: s.id });
    for (const [, r] of regions.changed) { push("changed", `the ${regionName(r)}${on}`, "screens", { screen: s.id, region: r.id }); mark(s.id, r.id, "changed"); }
    const rest = (x) => ({ ...x, regions: undefined });
    if (!same(rest(old), rest(s)) || (!regions.added.length && !regions.removed.length && !regions.changed.length && !same(list(old.regions).map((r) => r.id), list(s.regions).map((r) => r.id)))) {
      push("changed", `the screen ${quote(screenName(s))}`, "screens", { screen: s.id });
      mark(s.id, null, "changed");
    }
  }
  const nav = byId(a.ux.shell?.navigation, b.ux.shell?.navigation);
  for (const n of nav.added) push("added", `${quote(n.label)} to the menu`, "screens");
  for (const n of nav.removed) push("removed", `${quote(n.label)} from the menu`, "screens");
  for (const [, n] of nav.changed) push("changed", `the menu item ${quote(n.label)}`, "screens");
  const shellRest = (x) => ({ ...(x ?? {}), navigation: undefined });
  if (!same(shellRest(a.ux.shell), shellRest(b.ux.shell))) push("changed", "the app's frame", "screens");
  if (!same(a.ux.look, b.ux.look)) push("changed", "the brand and style", "look");

  // Rules people can read: checks, schedules, messages, data steps.
  const checks = byId(a.app.checks, b.app.checks);
  for (const c of checks.added) push("added", `the check ${quote(c.title ?? c.id)}`, "checks");
  for (const c of checks.removed) push("removed", `the check ${quote(c.title ?? c.id)}`, "checks");
  for (const [, c] of checks.changed) push("changed", `the check ${quote(c.title ?? c.id)}`, "checks");
  const when = (x) => { try { return describeWhen(x.when, x.timezone); } catch { return String(x.when ?? ""); } };
  const sched = byId(a.app.schedules, b.app.schedules);
  for (const x of sched.added) push("added", `the schedule ${quote(x.title ?? x.id)} (${when(x)})`, "schedules");
  for (const x of sched.removed) push("removed", `the schedule ${quote(x.title ?? x.id)}`, "schedules");
  for (const [, x] of sched.changed) push("changed", `the schedule ${quote(x.title ?? x.id)} (${when(x)})`, "schedules");
  const ch = byId(a.app.channels, b.app.channels);
  for (const x of ch.added) push("added", `the message channel ${quote(x.title ?? x.id)}`, "schedules");
  for (const x of ch.removed) push("removed", `the message channel ${quote(x.title ?? x.id)}`, "schedules");
  for (const [, x] of ch.changed) push("changed", `the messages sent by ${quote(x.title ?? x.id)}`, "schedules");
  const steps = byId(a.app.dataSteps, b.app.dataSteps);
  for (const x of steps.added) push("added", `the data step ${quote(x.name ?? x.id)}`, "data");
  for (const x of steps.removed) push("removed", `the data step ${quote(x.name ?? x.id)}`, "data");
  for (const [, x] of steps.changed) push("changed", `the data step ${quote(x.name ?? x.id)}`, "data");

  // The sample people and rows.
  const counts = (idx) => new Map(list(idx.app.samples?.records).map((s) => [s.record?.element, s]));
  const sa = counts(a), sb = counts(b);
  for (const [rec, s] of sb) {
    const old = sa.get(rec);
    const title = [...b.records.values()].find((r) => r.id === rec)?.title ?? rec;
    if (!old) push("added", `${s.rows.length} sample ${title} row${s.rows.length === 1 ? "" : "s"}`, "samples");
    else if (!same(old, s)) push("changed", `the sample ${title} rows${old.rows.length !== s.rows.length ? ` (${old.rows.length} → ${s.rows.length})` : ""}`, "samples");
  }
  for (const [rec] of sa) if (!sb.has(rec)) push("removed", `the sample ${rec} rows`, "samples");
  if (!same(a.app.identity, b.app.identity) || !same(a.app.samples?.identities, b.app.samples?.identities)) push("changed", "the sample people", "samples");

  // The backlog and the requirements document.
  const back = byId(a.app.backlog, b.app.backlog);
  for (const x of back.added) push("added", `${x.kind ?? "item"} ${quote(x.title ?? x.id)} to the backlog`, "backlog");
  for (const x of back.removed) push("removed", `${quote(x.title ?? x.id)} from the backlog`, "backlog");
  for (const [old, x] of back.changed) push("changed", old.status !== x.status ? `${quote(x.title ?? x.id)}: now ${x.status}` : `the backlog item ${quote(x.title ?? x.id)}`, "backlog");
  if (!same(a.app.product, b.app.product)) push("changed", "the requirements document", "overview");

  // Anything else (a part these words don't name yet) still says something changed.
  if (!items.length && !same(beforeDoc, afterDoc)) push("changed", "details of the definition", "overview");
  return { items, show };
}
