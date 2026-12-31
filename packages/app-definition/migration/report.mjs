/* What changes in the Timesheets example under UMF's accepted lists: C-1 to C-14 for
   expressions (CONTRACT-091) and D-1 to D-16 for behaviour (CONTRACT-092). Both versions
   are evaluated on the app's own samples and compared, person by person.

     node packages/app-definition/migration/report.mjs          prints a summary
     node packages/app-definition/migration/report.mjs --write  records timesheets.json and
                                                                the tables in the document

   The new behaviour is worked out here from the contracts, not run by UMF, which doesn't
   implement them yet. A read-set response is taken to hold every row the person may see. */
import { readFileSync, writeFileSync } from "node:fs";
import { checkAction, evaluate, indexDefinition, literalValue, makeScope, memoryStore, parseRule, readSnapshot, refKey, runAction } from "../src/index.mjs";
import { accessTree, classify, tally } from "./classify.mjs";
import { ACCESS, MEMBERSHIPS, PRECONDITIONS } from "./plan.mjs";
import { byCodePoint, evaluate2, plain, typed } from "./expr2.mjs";

export const APP = new URL("../../../examples/apps/timesheets.umf.json", import.meta.url);
export const RECORDED = new URL("./timesheets.json", import.meta.url);
const CASES = new URL("../conformance/apps/timesheets.json", import.meta.url);
export const DOC = new URL("../../../docs/umf-app-change-report.md", import.meta.url);
const list = (v) => (Array.isArray(v) ? v : []);
const text = JSON.stringify;

/* ---------- the new semantics ---------- */

/* Rows with their fields' types and their derived values, each worked out when first read. */
function decorated(idx, raw, scopeOf, errors) {
  const out = {};
  for (const rec of idx.records.values()) {
    out[rec.id] = list(raw[rec.id]).map((r) => {
      const row = {};
      for (const f of rec.fields) row[f.name] = typed(f.scalarType, r[f.name]);
      Object.defineProperties(row, { $key: { value: String(r[rec.keyName]) }, $record: { value: rec.id } });
      for (const d of list(idx.derived.get(refKey(rec.ref)))) {
        let state = "todo", value = null;
        Object.defineProperty(row, d.name, { enumerable: true, get() {
          if (state === "doing") throw new Error(`APP_DERIVED_CYCLE at ${d.id}`);
          if (state === "todo") {
            state = "doing";
            try { value = evaluate2(parseRule(d.expression), { ...scopeOf(), row }); } catch (e) {
              if (!e.code) throw e;
              errors?.add(`${d.id}: ${e.code}`);
              value = null;
            }
            state = "done";
          }
          return value;
        } });
      }
      return row;
    }).sort((a, b) => byCodePoint(a.$key, b.$key));
  }
  return out;
}

function scope2(idx, rows, person, now) {
  const at = idx.record(idx.app.identity.record).id;
  const me = list(rows[at]).find((r) => r.$key === String(person.key)) ?? null;
  return {
    user: { key: person.key, roles: person.roles, groups: [], name: me?.name ?? null, email: me?.email ?? null, row: me },
    app: { name: idx.app.name },
    $now: now,
    $rows: (record) => list(rows[idx.recordById(record).id]),
    $related: (row, name) => relatedRows(idx, rows, row, name),
  };
}
function relatedRows(idx, rows, row, name) {
  if (!row) return [];
  const rec = idx.recordById(row.$record);
  const rel = idx.relationshipByName(rec.ref, name);
  const source = idx.record(rel.source), target = idx.record(rel.target);
  if (refKey(rel.source) === refKey(rec.ref)) return list(rows[target.id]).filter((r) => row[rel.fieldName] !== null && r.$key === String(row[rel.fieldName]));
  return list(rows[source.id]).filter((r) => r[rel.fieldName] !== null && String(r[rel.fieldName]) === row.$key);
}

/* The rows the row rules admit. A rule sees related rows under their own rules
   (CONTRACT-081), except those found through a declared membership. */
function visibleTo(idx, all, person, now, { closed = false } = {}) {
  const known = new Map();
  const rules = new Map([...idx.records.values()].map((r) => [r.id, list(idx.app.access).filter((a) => refKey(a.record) === refKey(r.ref))]));
  const sees = (row) => {
    if (!known.has(row)) {
      known.set(row, false);
      const own = rules.get(row.$record);
      known.set(row, own.length ? own.some((a) => a.roles.some((x) => person.roles.includes(x)) && (!a.when || evaluate2(accessTree(idx, a), { ...scope, row }) === true)) : !closed);
    }
    return known.get(row);
  };
  const base = scope2(idx, all, person, now);
  const scope = { ...base, $rows: (r) => base.$rows(r).filter(sees), $related: (row, name) => base.$related(row, name).filter((r) => MEMBERSHIPS[name] || sees(r)) };
  return Object.fromEntries(Object.entries(all).map(([id, rows]) => [id, rows.filter(sees)]));
}

/* What a person is shown: {rows, scope}, with derived values over `over` (all rows, or
   only the visible ones). */
function snapshot2(idx, raw, person, now, { closed = false, over = "visible", errors } = {}) {
  let rows, scope;
  const all = decorated(idx, raw, () => allScope);
  const allScope = scope2(idx, all, person, now);
  const keys = Object.fromEntries(Object.entries(visibleTo(idx, all, person, now, { closed })).map(([id, r]) => [id, new Set(r.map((x) => x.$key))]));
  const only = (from) => Object.fromEntries(Object.entries(from).map(([id, r]) => [id, r.filter((x) => keys[id].has(x.$key ?? String(x[idx.recordById(id).keyName])))]));
  if (over === "all") { rows = only(all); scope = allScope; }
  else { rows = decorated(idx, only(raw), () => scope, errors); scope = scope2(idx, rows, person, now); }
  return { rows, scope };
}
const flat = (rows) => Object.fromEntries(Object.entries(rows).map(([id, r]) => [id, r.map((x) => ({ ...plain(x), $key: x.$key, $record: id }))]));

/* ---------- actions under the new semantics ---------- */

const withoutPreconditions = (doc) => {
  const d = structuredClone(doc);
  for (const m of d.modules) for (const a of list(m.extensions?.["umf.actions"]?.actions)) a.preconditions = [];
  return d;
};
async function act2(ctx, store, person, action, params, now) {
  const { idx, bare } = ctx;
  const a = idx.actions.get(action);
  const raw = {};
  for (const r of idx.records.values()) raw[r.id] = await store.all(r.id);
  const snap = ctx.cached?.(person) ?? snapshot2(idx, raw, person, now, { closed: ctx.closed });
  // app.bind has no data, so every input is checked before a hidden row is noticed.
  const any = Object.fromEntries([...idx.records.keys()].map((k) => [idx.record(k).id, list(a?.parameters).map((x) => ({ $key: String(params[x.id]) }))]));
  const bound = await checkAction(bare, store, person, action, params, { now, snapshot: { records: any, all: any, now } });
  if (bound) return bound.code;
  // An assert on a row the person can't see fails with the precondition's code, before any effect.
  const resolved = {};
  for (const p of list(a.parameters)) resolved[p.id] = p.kind === "entity" ? list(snap.rows[idx.record(p.target).id]).find((r) => r.$key === String(params[p.id])) ?? null : params[p.id] === "" ? null : typed(idx.field(p.field).scalarType, coerced(idx.field(p.field), params[p.id]));
  for (const c of list(a.preconditions)) {
    let ok = false;
    try { ok = evaluate2(parseRule(c.rule), { ...snap.scope, params: resolved }) === true; } catch (e) { if (!e.code) throw e; ctx.errors?.add(`${a.id} ${c.failure.code}: ${e.code}`); }
    if (!ok) return c.failure.code;
  }
  if (list(a.parameters).some((p) => p.kind === "entity" && !resolved[p.id])) return "NOT_FOUND";
  if (ctx.dry) return "ok";
  const r = await runAction(bare, store, person, action, params, { now });
  return r.ok ? "ok" : r.code;
}
const coerced = (f, x) => (x === undefined || x === null ? null : f.scalarType === "boolean" ? x === true || x === "true" : ["decimal", "integer"].includes(f.scalarType) ? Number(x) : x);

/* The app's own checks. A step that only fails because it compares a date with text is
   listed under `dates`, and then read with that put right. */
async function checks2(doc, idx, closed) {
  const out = [];
  const bare = indexDefinition(withoutPreconditions(doc));
  for (const c of list(idx.app.checks)) {
    const store = memoryStore(idx);
    const now = c.clock ?? idx.app.samples.clock;
    const failed = [], dates = [];
    for (const [i, s] of c.steps.entries()) {
      const person = idx.app.samples.identities.find((p) => p.id === s.as);
      const raw = {};
      for (const r of idx.records.values()) raw[r.id] = await store.all(r.id);
      const { scope } = snapshot2(idx, raw, person, now, { closed });
      const value = (r) => {
        try { return evaluate2(parseRule(r), { ...scope, row: null }); } catch (e) {
          if (e.code !== "EXPR_TYPE") throw e;
          if (!dates.includes(i + 1)) dates.push(i + 1);
          return evaluate2(parseRule(r), { ...scope, row: null, $dates: true });
        }
      };
      if (s.assert) {
        if (value(s.assert) !== true) failed.push({ step: i + 1, as: s.as, note: s.note });
        continue;
      }
      const params = { ...(s.params ?? {}) };
      for (const [k, r] of Object.entries(s.bind ?? {})) params[k] = plain(value(r));
      const got = await act2({ idx, bare, closed }, store, person, s.action, params, now);
      const want = s.outcome ?? "ok";
      if (want === "refused" ? got === "ok" : got !== want) failed.push({ step: i + 1, as: s.as, note: s.note, action: s.action, expected: want, got });
    }
    out.push({ id: c.id, steps: c.steps.length, failed, dates });
  }
  return out;
}

/* ---------- what screens show ---------- */

/* Everything a person reads on their screens, as {place: value}: the cells of each listed
   row, tiles, notices, charts, menu labels and the choices of each form. Screens keep
   version 1 expressions, because umf.ux stays with the studio. */
function shown(idx, rows, person, now) {
  const out = new Map();
  const may = (x) => !x?.roles || x.roles.some((r) => person.roles.includes(r));
  const base = makeScope(idx, rows, person, now);
  const say = (e, sc) => { if (e === undefined || e === null || typeof e !== "object") return e ?? null; try { return evaluate(parseRule(e), sc) ?? null; } catch { return null; } };
  const nameOf = (c) => (c.derived ? list(idx.app.derived).find((d) => d.id === c.derived).name : idx.field(c.field).name);
  const cell = (c, row, sc) => (c.value !== undefined ? say(c.value, { ...sc, row }) : row[nameOf(c)] ?? null);
  const put = (where, v) => out.set(where, v);
  const inputs = (at, a, sc) => {
    if (!may(a)) return;
    for (const i of list(a.inputs)) if (i.options?.record) put(`${at} › ${a.label ?? a.action} › choices for ${i.label ?? i.parameter}`, rows[idx.record(i.options.record).id].filter((r) => !i.options.filter || say(i.options.filter, { ...sc, row: r })).map((r) => r[idx.field(i.options.label).name]).sort());
  };
  for (const n of list(idx.ux.shell?.navigation)) if (may(n) && typeof n.label === "object") put(`menu › ${n.id}`, say(n.label, base));
  for (const s of list(idx.ux.screens)) {
    if (!may(s)) continue;
    for (const record of s.param ? rows[idx.record(s.param.record).id] : [null]) {
      const at = s.title && typeof s.title === "string" ? s.title : `${s.id} (one ${idx.record(s.param.record).title.toLowerCase()})`;
      const sc = { ...base, record, row: record, params: {} };
      const on = record ? `${at} [${record.$key}]` : at;
      if (record && typeof s.title === "object") put(`${on} › title`, say(s.title, sc));
      list(s.actions).forEach((a) => inputs(on, a, sc));
      for (const g of s.regions) {
        if (!may(g)) continue;
        const here = `${on} › ${typeof g.title === "string" ? g.title : g.id}`;
        if (g.kind === "notice") { if (!g.when || say(g.when, sc)) put(`${here} › notice`, say(g.message, sc)); continue; }
        if (g.when && !say(g.when, sc)) continue;
        for (const t of list(g.tiles)) put(`${here} › ${t.label}`, say(t.value, sc));
        for (const f of list(g.fields)) put(`${here} › ${f.label}`, cell(f, record, sc));
        let listed = null;
        if (g.kind === "related") {
          const rel = idx.relationshipByName(idx.record(s.param.record).ref, g.relationship);
          listed = rows[idx.record(rel.source).id].filter((r) => String(r[rel.fieldName]) === record.$key);
        } else if (g.record) listed = rows[idx.record(g.record).id];
        if (!listed) continue;
        listed = listed.filter((r) => !g.filter || say(g.filter, { ...sc, row: r, item: r }));
        if (g.kind === "chart") {
          const groups = {};
          for (const r of listed) { const k = g.bucket ? "all" : String(cell(g.groupBy, r, sc)); groups[k] = Math.round(((groups[k] ?? 0) + Number(cell(g.measure, r, sc) ?? 0)) * 100) / 100; }
          put(here, Object.fromEntries(Object.entries(groups).sort(([a], [b]) => (a < b ? -1 : 1))));
          continue;
        }
        put(`${here} › rows`, listed.map((r) => r.$key).sort());
        for (const t of list(g.totals)) put(`${here} › total ${t.label}`, Math.round(listed.reduce((n, r) => n + Number(cell(t, r, sc) ?? 0), 0) * 100) / 100);
        for (const r of listed) {
          for (const c of list(g.columns)) {
            put(`${here} › ${c.label} [${r.$key}]`, cell(c, r, sc));
            if (c.secondary) put(`${here} › under ${c.label} [${r.$key}]`, say(c.secondary, { ...sc, row: r }));
          }
          for (const a of list(g.rowActions)) if (may(a) && a.when) put(`${here} › may ${a.label ?? a.action} [${r.$key}]`, !!say(a.when, { ...sc, row: r }));
        }
      }
    }
  }
  return out;
}

const differences = (before, after) => {
  const out = [];
  for (const k of new Set([...before.keys(), ...after.keys()])) if (text(before.get(k) ?? null) !== text(after.get(k) ?? null)) out.push({ where: k, before: before.get(k) ?? null, after: after.get(k) ?? null });
  return out;
};
/* Derived values and fields that differ, on rows both versions show. */
const valueDifferences = (before, after) => {
  const out = {};
  for (const [record, rows] of Object.entries(before)) {
    const next = new Map(after[record].map((r) => [r.$key, r]));
    for (const r of rows) for (const k of Object.keys(r)) if (next.has(r.$key) && text(r[k] ?? null) !== text(next.get(r.$key)[k] ?? null)) (out[`${record}.${k}`] ??= []).push({ key: r.$key, before: r[k] ?? null, after: next.get(r.$key)[k] ?? null });
  }
  return out;
};
const rowDifferences = (before, after) => Object.fromEntries(Object.entries(before).map(([id, rows]) => [id, { lost: rows.filter((r) => !after[id].some((x) => x.$key === r.$key)).length, gained: after[id].filter((r) => !rows.some((x) => x.$key === r.$key)).length }]).filter(([, d]) => d.lost || d.gained));

/* One line for each kind of change, with the first as an example. */
const brief = (changes) => {
  const out = {};
  for (const d of changes) { const k = d.where.replace(/ \[[^\]]+\]/g, ""); (out[k] ??= { count: 0, before: d.before, after: d.after }).count += 1; }
  return out;
};
const briefValues = (v) => Object.fromEntries(Object.entries(v).map(([k, l]) => [k, { count: l.length, ...l[0] }]));

/* Calls the recorded cases don't include, that the change could reach. */
const PROBES = [
  { title: "A team member logs time to a task", as: "alex", action: "log-time", params: { person_id: "alex", day: "2026-11-25", project_id: "nwh-dp", task_id: "nwh-dp-build", hours: 1, billable: true } },
  { title: "A team member logs time in a locked month", as: "alex", action: "log-time", params: { person_id: "alex", day: "2026-10-07", project_id: "nwh-dp", hours: 1, billable: true } },
  { title: "Finance locks a month that is locked already", as: "jordan", action: "lock-month", params: { month: "2026-10", locked_on: "2026-11-25", locked_by: "Finance" } },
];

/* ---------- are the rewritten rules the same rules? ---------- */

function rewrites(doc, idx, raw, cases, now) {
  const wrong = [];
  let compared = 0;
  const person = (id) => idx.app.samples.identities.find((p) => p.id === id);
  for (const a of list(idx.app.access).filter((x) => x.when)) for (const p of idx.app.samples.identities) {
    let s;
    const all = decorated(idx, raw, () => s);
    s = scope2(idx, all, p, now);
    for (const row of all[idx.record(a.record).id]) {
      compared += 1;
      if ((evaluate2(parseRule(a.when), { ...s, row }) === true) !== (evaluate2(accessTree(idx, a), { ...s, row }) === true)) wrong.push(`access ${a.id} for ${row.$key}`);
    }
  }
  const everyone = new Map(idx.app.samples.identities.map((p) => { let s; const all = decorated(idx, raw, () => s); s = scope2(idx, all, p, now); return [p.id, { all, s }]; }));
  const narrower = new Set();
  for (const c of cases) {
    const a = idx.actions.get(c.action);
    if (["FORBIDDEN", "REQUIRED", "INVALID", "NOT_FOUND"].includes(c.result.code)) continue;
    // A foreign key refuses these in a database, whatever the preconditions say.
    if (list(a.parameters).some((p) => p.kind === "value" && c.params[p.id] && [...idx.relationships.values()].some((r) => refKey(r.source) === refKey(idx.field(p.field).record) && r.fieldName === idx.field(p.field).name && !raw[idx.record(r.target).id].some((x) => String(x[idx.record(r.target).keyName]) === String(c.params[p.id]))))) continue;
    const { all, s } = everyone.get(c.as);
    const params = {};
    for (const p of list(a.parameters)) params[p.id] = p.kind === "entity" ? all[idx.record(p.target).id].find((r) => r.$key === String(c.params[p.id])) : typed(idx.field(p.field).scalarType, coerced(idx.field(p.field), c.params[p.id] === "" ? null : c.params[p.id]));
    // The row an action writes: what a constraint checks.
    const effect = list(a.binding.effects).find((e) => e.kind === "create" || e.kind === "set");
    const row = effect?.kind === "set" ? { ...params[effect.entity.parameter] } : {};
    for (const as of list(effect?.values)) row[idx.field(as.field).name] = as.value.parameter ? params[as.value.parameter] ?? null : typed(idx.field(as.field).scalarType, literalValue(as.value.literal));
    for (const pre of list(a.preconditions)) {
      const plan = PRECONDITIONS[a.id][pre.failure.code];
      if (plan.route === "handler") continue;
      const today = evaluate2(parseRule(pre.rule), { ...s, params }) === true;
      const record = plan.record && all[plan.record];
      const then = plan.route === "bind" ? true
        : plan.route === "row-rule" ? row[plan.field] === person(c.as).key
        : plan.unique ? !record.some((r) => plan.unique.every((f) => text(plain(r[f])) === text(plain(row[f]))))
        : plan.check ? evaluate2(plan.check, { ...s, row }) !== false
        : record.some((r) => evaluate2(plan.where, { ...s, params, row: r }) === true) === (plan.expect === "some");
      compared += 1;
      if (today !== then) { if (plan.narrower && today) narrower.add(`${a.id} ${pre.failure.code}`); else wrong.push(`${a.id} ${pre.failure.code} as ${c.as} with ${text(c.params)}`); }
      if (!today) break; // the first refusal is the answer
    }
  }
  // Rows already stored must meet the constraints too.
  const { all, s } = [...everyone.values()][0];
  for (const [action, codes] of Object.entries(PRECONDITIONS)) for (const [code, plan] of Object.entries(codes)) if (plan.check) for (const row of all[plan.record]) { compared += 1; if (evaluate2(plan.check, { ...s, row }) === false) wrong.push(`${action} ${code}: the sample row ${row.$key} breaks the constraint`); }
  return { compared, wrong: [...new Set(wrong)], narrower: [...narrower] };
}

/* ---------- the report ---------- */

export async function build(doc = JSON.parse(readFileSync(APP, "utf8"))) {
  const idx = indexDefinition(doc);
  const now = idx.app.samples.clock;
  const classes = classify(doc);
  const cases = JSON.parse(readFileSync(CASES, "utf8")).actions;
  const store = memoryStore(idx);
  const raw = {};
  for (const r of idx.records.values()) raw[r.id] = await store.all(r.id);
  const bare = indexDefinition(withoutPreconditions(doc));
  const people = {};
  const errors = new Set();
  const probes = [];
  const outcomes = { compared: 0, changed: [], ifClosed: [] };
  for (const p of idx.app.samples.identities) {
    const before = Object.fromEntries(Object.entries((await readSnapshot(idx, store, p, { now })).records).map(([id, rows]) => [id, rows.map((r) => ({ ...Object.fromEntries(Object.entries(r).map(([k, x]) => [k, x ?? null])) }))]));
    const c = flat(snapshot2(idx, raw, p, now, { over: "all" }).rows);
    const open = snapshot2(idx, raw, p, now, { errors });
    const d2 = flat(open.rows), shut = snapshot2(idx, raw, p, now, { closed: true }), d1 = flat(shut.rows);
    const screens = (rows) => shown(idx, rows, p, now);
    const S = [before, c, d2, d1].map(screens);
    people[p.id] = {
      roles: p.roles,
      screens: list(idx.ux.screens).filter((s) => !s.roles || s.roles.some((r) => p.roles.includes(r))).length,
      places: S[0].size,
      rows: rowDifferences(before, d2),
      expressions: { values: briefValues(valueDifferences(before, c)), shown: brief(differences(S[0], S[1])) },
      visibleOnly: { values: briefValues(valueDifferences(c, d2)), shown: brief(differences(S[1], S[2])) },
      ifClosed: { rows: rowDifferences(d2, d1), values: briefValues(valueDifferences(d2, d1)), shown: brief(differences(S[2], S[3])) },
    };
    const dry = { idx, bare, errors, dry: true, cached: () => open };
    for (const k of PROBES.filter((x) => x.as === p.id)) {
      const fresh = await runAction(idx, memoryStore(idx), p, k.action, k.params, { now });
      const open2 = await act2(dry, store, p, k.action, k.params, now), shut2 = await act2({ ...dry, cached: () => shut }, store, p, k.action, k.params, now);
      probes.push({ title: k.title, before: fresh.ok ? "ok" : fresh.code, after: open2, ifClosed: shut2 });
    }
    for (const k of cases.filter((x) => x.as === p.id)) {
      const was = k.result.ok ? "ok" : k.result.code;
      const is = await act2(dry, store, p, k.action, k.params, now);
      outcomes.compared += 1;
      const hidden = await act2({ ...dry, closed: true, cached: () => shut }, store, p, k.action, k.params, now);
      if (is !== hidden) outcomes.ifClosed.push({ as: p.id, action: k.action, before: is, after: hidden });
      if (was !== is) outcomes.changed.push({ as: p.id, action: k.action, before: was, after: is });
    }
  }
  const group = (changed) => { const grouped = {}; for (const { as, action, before, after } of changed) { const k = `${action}: ${before} → ${after}`; (grouped[k] ??= { count: 0, as: [] }).count += 1; if (!grouped[k].as.includes(as)) grouped[k].as.push(as); } return grouped; };
  return {
    classes, counts: Object.fromEntries(["access", "derived", "actions", "preconditions", "checks"].map((k) => [k, tally(classes[k])])),
    rewrites: rewrites(doc, idx, raw, cases, now),
    expressionErrors: [...errors].sort(),
    people,
    probes,
    actions: { compared: outcomes.compared, changed: group(outcomes.changed), ifClosed: group(outcomes.ifClosed) },
    checks: { open: await checks2(doc, idx, false), closed: await checks2(doc, idx, true) },
  };
}
/* ---------- the document's tables ---------- */

const LABEL = { alex: "Team member, data platform", sam: "Team member, forecasting", priya: "Project lead", jordan: "Finance", casey: "Leadership and admin" };
export function tables(r, doc = JSON.parse(readFileSync(APP, "utf8"))) {
  const names = doc.extensions["umf.app"].samples.identities.map((p) => [p.name, LABEL[p.id].toLowerCase()]);
  const say = (v) => {
    let t = v === null ? "nothing" : Array.isArray(v) ? (v.length ? v.join(", ") : "none") : typeof v === "object" ? Object.entries(v).map(([k, x]) => `${k} ${x}`).join(", ") : v === true ? "yes" : v === false ? "no" : String(v);
    for (const [n, l] of names) t = t.replaceAll(n, `[${l}]`);
    for (const [id, l] of Object.entries(LABEL)) t = t.replace(new RegExp(`\\b${id}\\b`, "g"), `[${l.toLowerCase()}]`);
    return t === "" ? "nothing" : t.replaceAll("|", "\\|");
  };
  const table = (head, rows) => [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((x) => `| ${x.join(" | ")} |`)].join("\n");
  const c = r.classes;
  const WHERE = { database: "Database rule", handler: "Handler", "read-rows": "Computed on the rows read", refused: "Doesn't lower" };
  const ROUTE = { bind: "`REQUIRED` already refuses it", "row-rule": "Row rule", constraint: "Constraint", assert: "`assert`", handler: "Handler" };
  const cell = (rows, k) => rows[k] ?? 0;
  const places = (key) => Object.entries(r.people).flatMap(([id, p]) => Object.entries(p[key].shown).map(([w, d]) => [LABEL[id], say(w.replaceAll(" › ", " > ")), d.count, say(d.before), say(d.after)]));
  const closed = {};
  for (const [id, p] of Object.entries(r.people)) for (const [w, d] of Object.entries(p.ifClosed.shown)) ((closed[w] ??= { ...d, who: [] }).who.push(LABEL[id]));
  const values = (key) => Object.entries(r.people).flatMap(([id, p]) => Object.entries(p[key].values).map(([f, d]) => [LABEL[id], `\`${f}\``, d.count, say(d.before), say(d.after)]));
  return {
    counts: table(["", "Database rule", "Computed on the rows read", "Handler", "Doesn't lower"], [["access", "Access rules"], ["derived", "Derived values"], ["preconditions", "Preconditions"], ["actions", "Actions"], ["checks", "Checks"]].map(([k, l]) => [l, cell(r.counts[k], "database"), cell(r.counts[k], "read-rows"), cell(r.counts[k], "handler"), cell(r.counts[k], "refused")])),
    handlers: table(["Action", "Because of", "Records it reads"], c.actions.filter((a) => a.category === "handler").map((a) => [`\`${a.id}\``, a.because.map((x) => `\`${x}\``).join(", "), a.reads.map((x) => `\`${x}\``).join(", ")])),
    why: table(["Precondition", "Actions", "Why it can't be a database rule", "What would let it"], Object.values(c.preconditions.filter((p) => p.route === "handler").reduce((g, p) => { (g[p.code + p.why] ??= { ...p, in: [] }).in.push(`\`${p.action}\``); return g; }, {})).map((p) => [`\`${p.code}\``, p.in.join(", "), p.why, p.instead ?? "nothing yet"])),
    shown: table(["Who", "Where", "Places", "Today", "After"], places("visibleOnly")),
    values: table(["Who", "Value", "Rows", "Today", "After"], values("visibleOnly")),
    closed: table(["Where", "Who", "Today", "After"], Object.entries(closed).map(([w, d]) => [say(w.replaceAll(" › ", " > ")), d.who.length === 5 ? "Everyone" : d.who.join("; "), say(d.before), say(d.after)])),
    probes: table(["Call", "Today", "If `allow`", "If nobody"], r.probes.map((p) => [p.title, `\`${p.before}\``, `\`${p.after}\``, `\`${p.ifClosed}\``])),
    outcomes: table(["Action", "Today", "After", "Cases"], Object.entries(r.actions.changed).map(([k, d]) => { const [a, x] = k.split(": "); const [b, e] = x.split(" → "); return [`\`${a}\``, `\`${b}\``, `\`${e}\``, d.count]; })),
    access: table(["Rule", "Record", "Goes to", "As written", "Clause"], c.access.map((a) => [`\`${a.id}\``, `\`${a.record}\``, WHERE[a.category], a.asWritten ? "yes" : `no: ${a.outside.join(", ")}`, a.clause])),
    preconditions: table(["Action", "Precondition", "Goes to", "Clause"], c.preconditions.map((p) => [`\`${p.action}\``, `\`${p.code}\``, ROUTE[p.route] + (p.route === "constraint" || p.route === "assert" ? ` on \`${p.record}\`` : ""), p.clause])),
    derived: table(["What it reads", "How many", "Values"], ["its own row", "looks up another row", "summarises other rows"].map((k) => { const l = c.derived.filter((d) => d.reads === k); return [k[0].toUpperCase() + k.slice(1), l.length, l.map((d) => `\`${d.id}\``).join(", ")]; })),
    checks: table(["Check", "Steps", "Handler actions it needs", "Steps with a date written as text", "Steps that no longer hold"], c.checks.map((x, i) => [`\`${x.id}\``, x.steps, list(x.because).map((a) => `\`${a}\``).join(", ") || "none", r.checks.open[i].dates.join(", ") || "none", r.checks.open[i].failed.map((f) => `${f.step}: \`${f.expected ?? "holds"}\` becomes \`${f.got ?? "doesn't hold"}\``).join("; ") || "none"])),
  };
}
/* The document with its tables brought up to date. */
export function withTables(markdown, r) {
  return Object.entries(tables(r)).reduce((m, [name, t]) => {
    const [a, b] = [`<!-- ${name} -->`, `<!-- /${name} -->`];
    if (!m.includes(a) || !m.includes(b)) throw new Error(`The document has no place for the ${name} table`);
    return `${m.slice(0, m.indexOf(a) + a.length)}\n${t}\n${m.slice(m.indexOf(b))}`;
  }, markdown);
}
export const recordedText = (r) => `${JSON.stringify(r, null, 1)}\n`;

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const r = await build();
  if (process.argv.includes("--write")) {
    writeFileSync(RECORDED, recordedText(r));
    writeFileSync(DOC, withTables(readFileSync(DOC, "utf8"), r));
  }
  for (const p of r.classes.problems) console.log("problem:", p);
  for (const p of r.rewrites.wrong) console.log("rewrite differs:", p);
  for (const [name, t] of Object.entries(tables(r))) if (!["access", "preconditions", "derived"].includes(name)) console.log(`\n${name}\n${t}`);
}
