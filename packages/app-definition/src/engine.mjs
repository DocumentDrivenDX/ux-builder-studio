/* The app engine: what a definition means at run time, independent of where
   rows live. It computes umf.app derived values, applies umf.app access rules,
   and executes umf.actions recipes (authorization, preconditions, create / set
   / delete effects, link / unlink as foreign-key writes) against a store.

   A store is any object with these async methods (rows are keyed by field name):
     all(recordId)                 -> rows
     insert(recordId, row)         -> void
     update(recordId, key, values) -> void
     remove(recordId, key)         -> void
     transaction(fn)               -> fn's result (optional; atomic when present)
   The studio server's store is Postgres (tables deployed by UMF); the memory
   store below serves tests and in-browser previews. */

import { evaluate, holds, parseRule } from "./expr.mjs";
import { indexDefinition, literalValue, refKey } from "./model.mjs";
import { isStepsAction, MAX_STEP_ROWS, stepsOf } from "./steps.mjs";
import { MAX_RECIPIENTS, messageValue, recipientsOf } from "./notify.mjs";
import { historyStore, visibleHistory } from "./history.mjs";

const list = (v) => (Array.isArray(v) ? v : []);

export class EngineError extends Error {
  constructor(code, message, field) {
    super(message);
    this.code = code;
    this.field = field;
  }
}

/* ---------- reading ---------- */

/* Load every row, compute derived values, and return the rows the identity may
   see, keyed by record id. Derived values may use related(), so all rows are
   loaded before any is computed, and access is applied last (a derived value
   such as an invoice total sums lines the person may not list). */
export async function readSnapshot(idx, store, identity, { now } = {}) {
  const raw = {};
  for (const rec of idx.records.values()) raw[rec.id] = (await store.all(rec.id)).map((r) => ({ ...r }));
  const scope = makeScope(idx, raw, identity, now);
  const computed = {};
  for (const rec of idx.records.values()) computed[rec.id] = raw[rec.id].map((row) => decorate(idx, rec, row, scope));
  // Derived values can read other derived values of related rows: compute in passes until stable (max 3).
  for (let pass = 0; pass < 2; pass++) {
    const s = makeScope(idx, computed, identity, now);
    for (const rec of idx.records.values()) computed[rec.id] = computed[rec.id].map((row) => decorate(idx, rec, row, s));
  }
  const visible = {};
  const s = makeScope(idx, computed, identity, now);
  for (const rec of idx.records.values()) visible[rec.id] = computed[rec.id].filter((row) => canSee(idx, rec, row, identity, s));
  return { records: visible, all: computed, now: s.$now };
}

function decorate(idx, rec, row, scope) {
  const out = { ...row, $key: String(row[rec.keyName]), $record: rec.id };
  for (const d of list(idx.derived.get(refKey(rec.ref)))) {
    try {
      out[d.name] = evaluate(parseRule(d.expression), { ...scope, row: out });
    } catch {
      out[d.name] = null;
    }
  }
  return out;
}

export function makeScope(idx, rowsByRecord, identity, now) {
  const userRow = identity?.key != null && idx.app.identity ? list(rowsByRecord[idx.record(idx.app.identity.record)?.id]).find((r) => String(r[idx.record(idx.app.identity.record).keyName]) === String(identity.key)) : null;
  const user = identity ? { id: identity.id, name: identity.name, email: identity.email, roles: identity.roles, key: identity.key ?? null, ...(identity.attributes ?? {}), row: userRow ?? null } : null;
  return {
    user,
    app: { name: idx.app.name },
    $now: now ?? idx.app.samples?.clock ?? new Date().toISOString(),
    $rows: (recordId) => list(rowsByRecord[idx.recordById(recordId)?.id ?? recordId]),
    $related: (row, name) => related(idx, rowsByRecord, row, name),
  };
}

/* Rows related to `row` through a relationship (by id or name), in either direction. */
export function related(idx, rowsByRecord, row, name) {
  if (!row) return [];
  const rec = idx.recordById(row.$record) ?? [...idx.records.values()].find((r) => r.fields.every((f) => f.name in row));
  if (!rec) return [];
  const rel = idx.relationshipByName(rec.ref, name);
  if (!rel || !rel.fieldName) return [];
  const src = idx.record(rel.source);
  const tgt = idx.record(rel.target);
  if (refKey(rel.source) === refKey(rec.ref)) {
    // many-to-one: the one target row
    const key = row[rel.fieldName];
    return list(rowsByRecord[tgt.id]).filter((r) => String(r[tgt.keyName]) === String(key));
  }
  // one-to-many: source rows pointing at this row
  const key = row[rec.keyName];
  return list(rowsByRecord[src.id]).filter((r) => String(r[rel.fieldName]) === String(key));
}

export function canSee(idx, rec, row, identity, scope) {
  const rules = list(idx.app.access).filter((a) => refKey(a.record) === refKey(rec.ref));
  if (!rules.length) return true;
  const roles = list(identity?.roles);
  return rules.some((a) => a.roles.some((r) => roles.includes(r)) && (!a.when || safeHolds(a.when, { ...scope, row })));
}

const safeHolds = (r, scope) => {
  try {
    return holds(r, scope);
  } catch {
    return false;
  }
};

/* ---------- acting ---------- */

const value = (v) => (v && typeof v === "object" && "parameter" in v ? { parameter: v.parameter } : { literal: literalValue(v?.literal ?? null) });

/* Can the identity run the action at all (authorization only)? */
export function mayRun(idx, actionId, identity) {
  const a = idx.actions.get(actionId);
  if (!a) return false;
  const roles = a.authorization?.kind === "roles" ? list(a.authorization.roles) : [];
  return roles.some((r) => list(identity?.roles).includes(r));
}

/* Check an action without running it: authorization, parameters and
   preconditions. Returns null when it would run, or {code, message, field}. */
export async function checkAction(idx, store, identity, actionId, params, { now, snapshot } = {}) {
  const a = idx.actions.get(actionId);
  if (!a) return { code: "ACTION_UNKNOWN", message: `There is no action ${actionId}` };
  if (!mayRun(idx, actionId, identity)) return { code: "FORBIDDEN", message: `${identity?.name ?? "You"} may not ${a.name.toLowerCase()}` };
  const snap = snapshot ?? (await readSnapshot(idx, store, identity, { now }));
  const resolved = {};
  for (const p of list(a.parameters)) {
    const v = params?.[p.id];
    if (p.kind === "entity") {
      const rec = idx.record(p.target);
      const row = list(snap.records[rec.id]).find((r) => r.$key === String(v));
      if (!row) return { code: "NOT_FOUND", message: `That ${rec.title.toLowerCase()} is not available`, field: p.id };
      resolved[p.id] = row;
    } else {
      const f = idx.field(p.field);
      if (p.required && (v === undefined || v === null || v === "") && !(f && refKey(f.record) && isKeyParam(idx, a, p))) {
        return { code: "REQUIRED", message: `Enter ${f?.title?.toLowerCase() ?? p.id}`, field: p.id };
      }
      if (v != null && v !== "" && f) {
        const bad = typeError(f, v);
        if (bad) return { code: "INVALID", message: bad, field: p.id };
      }
      resolved[p.id] = v;
    }
  }
  const scope = { ...makeScope(idx, snap.all ?? snap.records, identity, snap.now), params: resolved, param: resolved };
  for (const c of list(a.preconditions)) {
    if (!safeHolds(c.rule, scope)) return { code: c.failure?.code ?? "PRECONDITION", message: c.failure?.message ?? `${a.name} is not possible now` };
  }
  return null;
}

const isKeyParam = (idx, a, p) => {
  const create = list(a.binding?.effects).find((e) => e.kind === "create");
  if (!create) return false;
  const rec = idx.record(create.record);
  const f = idx.field(p.field);
  return !!rec && !!f && f.name === rec.keyName;
};

function typeError(f, v) {
  const label = f.title ?? f.name;
  switch (f.scalarType) {
    case "decimal": case "float": case "integer": {
      const n = Number(v);
      if (Number.isNaN(n)) return `${label} must be a number`;
      if (f.scalarType === "integer" && !Number.isInteger(n)) return `${label} must be a whole number`;
      const min = f.facets?.range?.min != null ? literalValue(f.facets.range.min) : null;
      if (min != null && (f.facets.range.minInclusive === false ? n <= min : n < min)) return `${label} must be more than ${min}`;
      return null;
    }
    case "date": return /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? null : `${label} must be a date`;
    case "timestamp": return Number.isNaN(Date.parse(String(v))) ? `${label} must be a date and time` : null;
    case "boolean": return typeof v === "boolean" || v === "true" || v === "false" ? null : `${label} must be yes or no`;
    default:
      if (f.allowedValues.length && !f.allowedValues.includes(v)) return `${label} must be one of ${f.allowedValues.join(", ")}`;
      return null;
  }
}

const coerce = (f, v) => {
  if (v === undefined || v === null || v === "") return null;
  switch (f?.scalarType) {
    case "decimal": case "float": return Number(v);
    case "integer": return Math.trunc(Number(v));
    case "boolean": return v === true || v === "true";
    default: return v;
  }
};

let seq = 0;
export const newKey = (prefix = "r") => `${prefix}-${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/* A refusal raised inside an action's transaction, so that everything the
   action already changed is undone; runAction returns it as {ok:false}. */
export class Refusal extends Error {
  constructor(code, message, field) {
    super(message);
    this.code = code;
    this.field = field;
  }
}
const refused = (e) => ({ ok: false, code: e.code, message: e.message, ...(e.field ? { field: e.field } : {}) });

/* Run an action. Returns {ok:true, created?, changed} or {ok:false, code, message, field}.
   An action bound to a handler (umf.actions binding kind "handler") runs
   after the same authorization, parameter and precondition checks: the
   umf.app profile's steps run here (runSteps); any other profile (e.g. a
   umf.connect import or call) runs through `handlers[profile id]`, and a host
   that has no handler for it refuses with CONNECTOR_UNBOUND. Everything runs
   in the store's transaction: a refusal part way undoes all of it. */
export async function runAction(idx, store, identity, actionId, params = {}, { now, handlers } = {}) {
  const a = idx.actions.get(actionId);
  if (!a) return { ok: false, code: "ACTION_UNKNOWN", message: `There is no action ${actionId}` };
  const work = async () => {
    const r = await performAction(idx, store, identity, a, params, { now, handlers });
    if (!r.ok && isStepsAction(a)) throw new Refusal(r.code, r.message, r.field);
    return r;
  };
  try {
    return await (store.transaction ? store.transaction(work) : work());
  } catch (e) {
    if (e instanceof Refusal) return refused(e);
    throw e;
  }
}

/* Run one action for each of several parameter sets (a selection of rows),
   all or nothing: in one transaction, stopping at the first refusal, which
   undoes every run before it. At most MAX_STEP_ROWS runs. */
export async function runActionEach(idx, store, identity, actionId, each = [], { now, handlers } = {}) {
  const a = idx.actions.get(actionId);
  if (!a) return { ok: false, code: "ACTION_UNKNOWN", message: `There is no action ${actionId}` };
  if (!Array.isArray(each) || !each.length) return { ok: false, code: "REQUIRED", message: "Choose the rows to act on" };
  if (each.length > MAX_STEP_ROWS) return { ok: false, code: "TOO_MANY_ROWS", message: `${a.name} can run on at most ${MAX_STEP_ROWS} rows at once; choose fewer` };
  const work = async () => {
    const changed = [];
    const notifications = [];
    let created, imported;
    for (let i = 0; i < each.length; i++) {
      const r = await performAction(idx, store, identity, a, each[i] ?? {}, { now, handlers });
      if (!r.ok) throw new Refusal(r.code, each.length > 1 ? `Nothing was changed: ${r.message} (${r.imported !== undefined || each[i]?.file ? "part" : "row"} ${i + 1} of ${each.length})` : r.message, r.field);
      changed.push(...list(r.changed));
      notifications.push(...list(r.notifications));
      created ??= r.created;
      if (r.imported) {
        imported ??= { created: 0, updated: 0, skipped: 0 };
        for (const k of Object.keys(imported)) imported[k] += r.imported[k] ?? 0;
      }
    }
    return { ok: true, ...(created ? { created } : {}), changed, ...(notifications.length ? { notifications } : {}), ...(imported ? { imported } : {}), runs: each.length };
  };
  try {
    return await (store.transaction ? store.transaction(work) : work());
  } catch (e) {
    if (e instanceof Refusal) return refused(e);
    throw e;
  }
}

/* One run of an action, inside whatever transaction the caller holds. */
async function performAction(idx, store, identity, a, params, { now, handlers }) {
  const actionId = a.id;
  const p = { ...params };
  // Mint a create's key when nothing supplied it.
  for (const prm of list(a?.parameters)) {
    if (prm.kind === "value" && isKeyParam(idx, a, prm) && (p[prm.id] == null || p[prm.id] === "")) {
      p[prm.id] = newKey(idx.record(list(a.binding.effects).find((e) => e.kind === "create").record).id);
    }
  }
  {
    const problem = await checkAction(idx, store, identity, actionId, p, { now });
    if (problem) return { ok: false, ...problem };
    if (isStepsAction(a)) return runSteps(idx, store, identity, a, p, { now });
    if (a.binding?.kind === "handler") {
      const handler = handlers?.[a.binding.profile?.id];
      if (!handler) return { ok: false, code: "CONNECTOR_UNBOUND", message: `${a.name} needs ${a.binding.profile?.id ?? "a handler"}, which is not available here` };
      return handler({ idx, store, identity, action: a, params: p, now });
    }
    const changed = [];
    let created;
    const createdKeys = {};
    const paramFields = new Map(list(a.parameters).map((x) => [x.id, x]));
    const resolve = (v, f) => {
      if (v && typeof v === "object" && "parameter" in v) return coerce(f, p[v.parameter]);
      return coerce(f, literalValue(v?.literal ?? null));
    };
    const omitted = (assignment) => a.binding.profile?.version === "2" &&
      paramFields.get(assignment.value?.parameter)?.required === false &&
      !Object.hasOwn(p, assignment.value.parameter);
    for (const e of list(a.binding?.effects)) {
      if (e.kind === "create") {
        const rec = idx.record(e.record);
        const row = {};
        for (const as of list(e.values)) {
          const f = idx.field(as.field);
          row[f.name] = resolve(as.value, f);
        }
        for (const f of rec.fields) if (!(f.name in row)) row[f.name] = null;
        await store.insert(rec.id, row);
        createdKeys[e.id] = String(row[rec.keyName]);
        created = { record: rec.id, key: String(row[rec.keyName]) };
        changed.push(created);
      } else if (e.kind === "set" || e.kind === "delete") {
        const prm = e.entity?.parameter ? paramFields.get(e.entity.parameter) : null;
        const rec = prm ? idx.record(prm.target) : idx.record(created?.record);
        const key = e.entity?.parameter ? String(p[e.entity.parameter]) : createdKeys[e.entity?.created];
        if (e.kind === "delete") {
          await store.remove(rec.id, key);
        } else {
          const values = {};
          for (const as of list(e.values)) {
            if (omitted(as)) continue;
            const f = idx.field(as.field);
            values[f.name] = resolve(as.value, f);
          }
          await store.update(rec.id, key, values);
        }
        changed.push({ record: rec.id, key });
      } else if (e.kind === "link" || e.kind === "unlink") {
        const rel = idx.relationships.get(e.relationship?.relationship);
        if (!rel?.fieldName) throw new EngineError("ENGINE_LINK", `Relationship ${e.relationship?.relationship} has no foreign key field`);
        const src = idx.record(rel.source);
        const tgtRec = idx.record(rel.target);
        const srcKey = e.source?.created ? createdKeys[e.source.created] : String(p[e.source?.parameter]);
        const tgtKey = e.target?.created ? createdKeys[e.target.created] : String(p[e.target?.parameter]);
        await store.update(src.id, srcKey, { [rel.fieldName]: e.kind === "link" ? tgtKey : null });
        changed.push({ record: src.id, key: srcKey });
        void tgtRec;
      } else {
        throw new EngineError("ENGINE_EFFECT", `Effect kind ${e.kind} is not supported by app profile 0.1`);
      }
    }
    return { ok: true, ...(created ? { created } : {}), changed };
  }
}

/* ---------- action steps (umf.app) ---------- */

/* Carry out an action's umf.app steps, in order. Each step reads the data as
   it stands after the steps before it, as the person (so `where` only ever
   keeps rows they may see), and works out its values with umf.app.expr:
   params (row parameters as their rows), user, today/now, rows(), row (the
   row being worked on: the one updated or deleted, or the `from` row a create
   copies), and created.<step id> (the first row an earlier step created).
   A refusal throws, so the caller's transaction undoes every step. */
function runSteps(idx, store, identity, a, p, { now }) {
  return carryOut(idx, store, identity, {
    name: a.name,
    steps: stepsOf(idx, a),
    parameters: list(a.parameters),
    p,
    now,
    everyRow: false,
    maxRows: MAX_STEP_ROWS,
  });
}

/* Release data steps (umf.app `dataSteps`): changes to the rows already
   there that a new release needs (filling a new field, moving values to a new
   shape), made once when the release is published, in its migration's
   transaction. Like the migration itself they work on every row, not only
   those one person may see; `user` is the person publishing. A refusal
   throws a Refusal, so the release is not published and nothing changes.
   Returns {ok:true, changed}. */
export const MAX_DATA_STEP_ROWS = 10000;
export async function runDataStep(idx, store, identity, dataStep, { now } = {}) {
  return carryOut(idx, store, identity, {
    name: dataStep?.name ?? dataStep?.id ?? "Data step",
    steps: list(dataStep?.steps),
    parameters: [],
    p: {},
    now,
    everyRow: true,
    maxRows: MAX_DATA_STEP_ROWS,
  });
}

async function carryOut(idx, store, identity, { name, steps, parameters, p, now, everyRow, maxRows }) {
  if (!steps.length) throw new Refusal("STEP_INVALID", `${name} has no steps to carry out`);
  const a = { name };
  const createdRows = {};
  const changed = [];
  // Messages the notify steps ask for: returned with the result, for the host to deliver once the transaction commits.
  const notifications = [];
  const optionalInputs = new Set(parameters.filter((x) => x.kind === "value" && x.required === false).map((x) => x.id));
  let first;
  for (const st of steps) {
    const rec = idx.record(st.record);
    if (!rec) throw new Refusal("STEP_INVALID", `${a.name}: step ${st.id} works on a record that does not exist`);
    const read = await readSnapshot(idx, store, identity, { now });
    const snap = everyRow ? { ...read, records: read.all } : read;
    const params = {};
    for (const prm of parameters) {
      if (prm.kind === "entity") params[prm.id] = list(snap.records[idx.record(prm.target)?.id]).find((r) => r.$key === String(p[prm.id])) ?? null;
      else params[prm.id] = p[prm.id];
    }
    const scope = { ...makeScope(idx, snap.all, identity, snap.now), params, param: params, created: createdRows };
    const where = st.where ? parseRule(st.where) : null;
    const keep = (row) => !where || safeHolds(where, { ...scope, row });
    const bound = (n) => {
      if (n > maxRows) throw new Refusal("TOO_MANY_ROWS", `${a.name} would change ${n} ${rec.title.toLowerCase()} rows at once; ${everyRow ? "a data step" : "an action"} changes at most ${maxRows}`);
    };
    const valuesFor = (row, creating) => {
      const out = {};
      for (const v of list(st.values)) {
        const f = idx.field(v.field);
        if (!f) throw new Refusal("STEP_INVALID", `${a.name}: step ${st.id} sets a field that does not exist`);
        const tree = parseRule(v.value);
        // An optional input the person left out leaves its field as it is (as graph-write 2 does).
        const input = tree && typeof tree === "object" && typeof tree.var === "string" ? /^params?\.([^.]+)$/.exec(tree.var)?.[1] : null;
        if (!creating && input && optionalInputs.has(input) && (p[input] === undefined)) continue;
        let value;
        try {
          value = coerce(f, evaluate(tree, { ...scope, row }));
        } catch (e) {
          throw new Refusal("STEP_INVALID", `${a.name} could not work out ${f.title.toLowerCase()}: ${e.message}`);
        }
        if (value != null && typeof value === "number" && Number.isNaN(value)) throw new Refusal("STEP_INVALID", `${a.name} worked out ${f.title.toLowerCase()} as something that is not a number`);
        const bad = value == null ? null : typeError(f, value);
        if (bad) throw new Refusal("STEP_INVALID", `${a.name}: ${bad}`, f.name);
        if (value == null && f.nullability === "required" && !(creating && f.name === rec.keyName)) throw new Refusal("REQUIRED", `${a.name} leaves ${f.title.toLowerCase()} empty`, f.name);
        out[f.name] = value;
      }
      return out;
    };

    if (st.kind === "create") {
      const from = st.from ? idx.record(st.from) : null;
      const sources = from ? list(snap.records[from.id]).filter(keep) : [null];
      bound(sources.length);
      for (const src of sources) {
        const row = valuesFor(src, true);
        if (row[rec.keyName] == null || row[rec.keyName] === "") row[rec.keyName] = newKey(rec.id);
        for (const f of rec.fields) {
          if (!(f.name in row)) row[f.name] = null;
          if (row[f.name] == null && f.nullability === "required") throw new Refusal("REQUIRED", `${a.name} leaves ${f.title.toLowerCase()} empty`, f.name);
        }
        await store.insert(rec.id, row);
        const key = String(row[rec.keyName]);
        createdRows[st.id] ??= { ...row, $key: key, $record: rec.id };
        first ??= { record: rec.id, key };
        changed.push({ record: rec.id, key });
      }
      continue;
    }

    let targets;
    if (st.row?.parameter) {
      const r = params[st.row.parameter];
      if (!r) throw new Refusal("NOT_FOUND", `That ${rec.title.toLowerCase()} is not available`, st.row.parameter);
      targets = [r];
    } else if (st.row?.created) {
      const c = createdRows[st.row.created];
      const r = c ? list(snap.all?.[rec.id]).find((x) => x.$key === c.$key) : null;
      targets = r ? [r] : [];
    } else {
      targets = list(snap.records[rec.id]).filter(keep);
    }
    bound(targets.length);
    if (st.kind === "notify") {
      if (everyRow) throw new Refusal("STEP_INVALID", `${a.name}: a data step changes rows; it sends no messages`);
      const n = st.notify ?? {};
      for (const t of targets) {
        const sc = { ...scope, row: t };
        let to;
        const values = {};
        try {
          to = recipientsOf(evaluate(parseRule(n.to), sc));
          for (const v of list(n.values)) {
            const m = messageValue(evaluate(parseRule(v.value), sc));
            if (m.problem) throw new Error(`its ${v.name} ${m.problem}`);
            values[v.name] = m.value;
          }
        } catch (e) {
          throw new Refusal("STEP_INVALID", `${a.name} could not work out a message: ${e.message}`);
        }
        if (to.length > MAX_RECIPIENTS) throw new Refusal("TOO_MANY_ROWS", `${a.name} would message ${to.length} people about one ${rec.title.toLowerCase()}; a message goes to at most ${MAX_RECIPIENTS}`);
        if (to.length) notifications.push({ step: st.id, channel: n.channel, template: n.template, to, values, about: { record: rec.id, key: t.$key ?? String(t[rec.keyName]) } });
      }
      continue;
    }
    for (const t of targets) {
      const key = t.$key ?? String(t[rec.keyName]);
      if (st.kind === "delete") await store.remove(rec.id, key);
      else await store.update(rec.id, key, valuesFor(t, false));
      changed.push({ record: rec.id, key });
    }
  }
  return { ok: true, ...(first ? { created: first } : {}), changed, ...(notifications.length ? { notifications } : {}) };
}

/* ---------- samples ---------- */

/* Rows to seed a store with, from umf.app samples, in dependency order
   (targets of relationships before their sources). */
export function sampleRows(idx) {
  const byRecord = new Map(list(idx.app.samples?.records).map((s) => [refKey(s.record), s.rows]));
  const order = [];
  const seen = new Set();
  const visit = (rec) => {
    if (seen.has(rec.id)) return;
    seen.add(rec.id);
    for (const rel of idx.relationships.values()) if (refKey(rel.source) === refKey(rec.ref)) { const t = idx.record(rel.target); if (t && t.id !== rec.id) visit(t); }
    order.push(rec);
  };
  for (const rec of idx.records.values()) visit(rec);
  // A catalog source's rows are the catalog's, never samples.
  return order.filter((rec) => !idx.sources?.has(rec.id)).map((rec) => ({
    record: rec.id,
    rows: list(byRecord.get(refKey(rec.ref))).map((r) => Object.fromEntries(rec.fields.map((f) => [f.name, coerce(f, r[f.name] ?? null)]))),
  }));
}

/* ---------- a memory store ---------- */

export function memoryStore(idx, seed = sampleRows(idx)) {
  const data = new Map([...idx.records.values()].map((r) => [r.id, []]));
  for (const s of seed) data.set(s.record, s.rows.map((r) => ({ ...r })));
  const keyOf = (recordId) => idx.recordById(recordId).keyName;
  return {
    async all(recordId) { return (data.get(recordId) ?? []).map((r) => ({ ...r })); },
    async insert(recordId, row) {
      const k = keyOf(recordId);
      if ((data.get(recordId) ?? []).some((r) => String(r[k]) === String(row[k]))) throw new EngineError("DUPLICATE_KEY", `${recordId} ${row[k]} already exists`);
      data.get(recordId).push({ ...row });
    },
    async update(recordId, key, values) {
      const k = keyOf(recordId);
      const row = (data.get(recordId) ?? []).find((r) => String(r[k]) === String(key));
      if (!row) throw new EngineError("NOT_FOUND", `${recordId} ${key} does not exist`);
      Object.assign(row, values);
    },
    async remove(recordId, key) {
      const k = keyOf(recordId);
      data.set(recordId, (data.get(recordId) ?? []).filter((r) => String(r[k]) !== String(key)));
    },
    async transaction(fn) {
      const backup = new Map([...data].map(([k, v]) => [k, v.map((r) => ({ ...r }))]));
      try {
        return await fn();
      } catch (e) {
        for (const [k, v] of backup) data.set(k, v);
        throw e;
      }
    },
  };
}

/* A complete in-memory host for a definition: what the renderer's DataClient
   needs, for tests and for previews that run entirely in the browser. */
export function memoryHost(doc, { identity, now } = {}) {
  const idx = indexDefinition(doc);
  // Each change is kept as the person who made it, for history regions.
  let actor = null;
  const kept = historyStore(memoryStore(idx), idx, () => actor);
  const store = kept.store;
  const as = async (who, action, fn) => { actor = { email: who?.email ?? null, name: who?.name ?? null, roles: who?.roles ?? [], action }; try { return await fn(); } finally { actor = null; } };
  let revision = 0;
  const listeners = new Set();
  const clock = now ?? idx.app.samples?.clock;
  return {
    idx,
    store,
    async snapshot(who = identity) {
      const s = await readSnapshot(idx, store, who, { now: clock });
      return { records: s.records, now: s.now, revision };
    },
    async history(who, query = {}) {
      const s = await readSnapshot(idx, store, who, { now: clock });
      return visibleHistory(idx, who, s.records, kept.entries, query);
    },
    async run(who, action, params) {
      const r = await as(who, action, () => runAction(idx, store, who, action, params, { now: clock }));
      if (r.ok) { revision++; listeners.forEach((l) => l()); }
      return r;
    },
    async runEach(who, action, each) {
      const r = await as(who, action, () => runActionEach(idx, store, who, action, each, { now: clock }));
      if (r.ok) { revision++; listeners.forEach((l) => l()); }
      return r;
    },
    subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
  };
}
