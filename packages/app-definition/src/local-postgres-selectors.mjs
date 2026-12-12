/* Set-selecting effects for umf.app.local-postgres/2 (Batten CONTRACT-912,
   `umf.actions.sets/1`): a step that updates or deletes every row a condition
   keeps becomes one `set` or `delete` effect with a typed `where`, instead of
   one exact-key effect for each row.

   A condition maps when it is built from field comparisons against values the
   worker can resolve before the step runs (literals, inputs, the signed-in
   person, today, ...), joined by and / or / not, and the host can find its rows
   by an index: an `eq` or `in` on the record key or on an indexed field, whole
   or as a top-level `and` term. Anything else (contains, a condition on related
   rows, a range on its own) keeps the exact-key effects, which always work.

   The host selects by the database's own comparison, while the engine decides
   row by row, as the person, in JavaScript. So the worker emits a selector only
   when the two agree: the person sees every row of the record and the
   predicate, read the way SQL reads it (null never matches), keeps exactly the
   rows the engine kept. */

import { evaluate, parseRule } from "./expr.mjs";

export const MAX_NODES = 64;
export const MAX_DEPTH = 8;
export const MAX_IN = 64;
export const MAX_LIMIT = 1000;

const COMPARE = { "==": "eq", "!=": "ne", "<": "lt", "<=": "lte", ">": "gt", ">=": "gte" };
const FLIP = { lt: "gt", lte: "gte", gt: "lt", gte: "lte", eq: "eq", ne: "ne" };
const NUMERIC = new Set(["integer", "decimal", "float"]);
const EQUALITY = new Set(["string", "integer", "decimal", "float", "boolean", "date", "uuid"]);
const ORDERED = new Set(["integer", "decimal", "float", "date"]);
const DATA_OPS = new Set(["related", "rows", "filter", "map", "some", "all", "count", "sum", "first", "distinct", "min", "max", "join"]);
const CONSTANT_ROOTS = new Set(["params", "param", "user", "created"]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Does the expression read nothing from the row it is deciding about, or from the data? */
export function isConstant(node) {
  if (Array.isArray(node)) return node.every(isConstant);
  if (!isObj(node)) return true;
  const [op] = Object.keys(node);
  if (DATA_OPS.has(op)) return false;
  const raw = node[op];
  if (op === "var") {
    const path = Array.isArray(raw) ? raw[0] : raw;
    return typeof path === "string" && CONSTANT_ROOTS.has(path.split(".")[0]);
  }
  return isConstant(raw);
}

const fieldOf = (rec, node) => {
  if (!isObj(node) || Object.keys(node).length !== 1 || !("var" in node)) return null;
  const path = Array.isArray(node.var) ? node.var[0] : node.var;
  const name = typeof path === "string" && /^row\.[^.]+$/.test(path) ? path.slice(4) : null;
  return rec.fields.find((f) => f.name === name) ?? null;
};

/* Stands for any constant while analysing a condition, before there are values: it fits every type. */
const PLACEHOLDER = Symbol("constant");

const fits = (type, v) => {
  if (v === PLACEHOLDER) return true;
  if (NUMERIC.has(type)) return typeof v === "number" && Number.isFinite(v);
  if (type === "boolean") return typeof v === "boolean";
  return typeof v === "string";
};

/**
 * A step's condition as a Batten `where`, or null when it does not map.
 * `resolve(node)` gives the value of a constant expression (undefined when it has none).
 */
export function toPredicate(tree, rec, resolve) {
  const scalar = (field, node) => {
    if (!isConstant(node)) return undefined;
    const v = resolve(node);
    return fits(field.scalarType, v) ? v : undefined;
  };
  const walk = (node) => {
    if (!isObj(node) || Object.keys(node).length !== 1) return null;
    const [op] = Object.keys(node);
    const args = Array.isArray(node[op]) ? node[op] : [node[op]];
    if (op === "and" || op === "or") {
      const parts = args.map(walk);
      return parts.length && parts.every(Boolean) ? { [op]: parts } : null;
    }
    if (op === "not") return args.length === 1 && walk(args[0]) ? { not: walk(args[0]) } : null;
    if (op === "var") {
      const f = fieldOf(rec, node);
      return f?.scalarType === "boolean" ? { eq: [f.name, true] } : null;
    }
    if (op === "in") {
      const f = fieldOf(rec, args[0]);
      if (!f || !EQUALITY.has(f.scalarType) || !Array.isArray(args[1]) || !args[1].length || args[1].length > MAX_IN) return null;
      const list = args[1].map((x) => scalar(f, x));
      return list.every((v) => v !== undefined) ? { in: [f.name, list] } : null;
    }
    const kind = COMPARE[op];
    if (!kind || args.length !== 2) return null;
    let f = fieldOf(rec, args[0]);
    let other = args[1];
    let name = kind;
    if (!f) { f = fieldOf(rec, args[1]); other = args[0]; name = FLIP[kind]; }
    if (!f || !(name === "eq" || name === "ne" ? EQUALITY : ORDERED).has(f.scalarType)) return null;
    const v = scalar(f, other);
    return v === undefined ? null : { [name]: [f.name, v] };
  };
  const where = walk(tree);
  return where && size(where) ? where : null;
}

/** The predicate's nodes, or 0 when it is deeper or larger than the host allows. */
export function size(where) {
  let nodes = 0;
  const walk = (node, depth) => {
    nodes += 1;
    if (depth > MAX_DEPTH || nodes > MAX_NODES) return false;
    const [[op, args]] = Object.entries(node);
    if (op === "and" || op === "or") return args.every((n) => walk(n, depth + 1));
    if (op === "not") return walk(args, depth + 1);
    return true;
  };
  return walk(where, 1) ? nodes : 0;
}

/** The fields of the predicate's index terms: `eq` or `in`, whole or a top-level `and` term. */
export function accessFields(where) {
  const [[op, args]] = Object.entries(where);
  const terms = op === "and" ? args : [where];
  return terms.flatMap((term) => {
    const [[name, operands]] = Object.entries(term);
    return name === "eq" || name === "in" ? [operands[0]] : [];
  });
}

/**
 * The fields of each record a definition's set-wide steps use as their access
 * term, beyond the key: what the prepared command declares as indexed.
 * @returns {Map<string, Set<string>>} record id to field names
 */
export function indexedFields(idx) {
  const out = new Map();
  for (const entry of Array.isArray(idx.app?.actionSteps) ? idx.app.actionSteps : []) {
    for (const st of entry.steps ?? []) {
      if ((st.kind !== "update" && st.kind !== "delete") || st.row || !st.where) continue;
      const rec = idx.record(st.record);
      if (!rec) continue;
      let tree;
      try { tree = parseRule(st.where); } catch { continue; }
      // At prepare time a constant has no value yet: any value of the field's type stands for it.
      const where = toPredicate(tree, rec, () => PLACEHOLDER);
      if (!where) continue;
      for (const name of accessFields(where)) {
        if (name === rec.keyName) continue;
        if (!out.has(rec.id)) out.set(rec.id, new Set());
        out.get(rec.id).add(name);
      }
    }
  }
  return out;
}

/* SQL's reading of a predicate on a row: true, false, or null (unknown). */
function sqlHolds(node, row, rec) {
  const [[op, args]] = Object.entries(node);
  if (op === "and") { let unknown = false; for (const n of args) { const v = sqlHolds(n, row, rec); if (v === false) return false; if (v === null) unknown = true; } return unknown ? null : true; }
  if (op === "or") { let unknown = false; for (const n of args) { const v = sqlHolds(n, row, rec); if (v === true) return true; if (v === null) unknown = true; } return unknown ? null : false; }
  if (op === "not") { const v = sqlHolds(args, row, rec); return v === null ? null : !v; }
  const type = rec.fields.find((f) => f.name === args[0]).scalarType;
  const got = row[args[0]];
  if (got == null) return null;
  const value = NUMERIC.has(type) ? Number(got) : got;
  if (op === "in") return args[1].some((v) => v === value);
  const other = args[1];
  switch (op) {
    case "eq": return value === other;
    case "ne": return value !== other;
    case "lt": return value < other;
    case "lte": return value <= other;
    case "gt": return value > other;
    default: return value >= other;
  }
}

const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

/**
 * The selector effect for a set-wide step, or null to keep exact-key effects.
 * @param {object} p
 * @param {object} p.rec        the record the step works on
 * @param {object} p.step       the step (kind update | delete, no row, with a where)
 * @param {object} p.scope      the scope the step's expressions see
 * @param {Array}  p.all        every row of the record, as the database holds it
 * @param {Array}  p.visible    the rows the person may see
 * @param {Array}  p.targets    the rows the engine kept
 * @param {Array}  p.perRow     for an update, the values it gives each target
 * @param {number} p.limit      the most rows a step may change
 * @param {Set<string>} p.indexed  the key and the fields the command declares indexed for this record
 * @param {boolean} p.exactBefore  whether the action has already changed rows of this record by key
 */
export function selectorFor({ rec, step, scope, all, visible, targets, perRow, limit, indexed, exactBefore }) {
  if (exactBefore || !step.where || !targets.length || targets.length > limit) return null;
  if (all.length > MAX_LIMIT || all.length !== visible.length) return null;
  let tree;
  try { tree = parseRule(step.where); } catch { return null; }
  let where;
  try {
    where = toPredicate(tree, rec, (node) => evaluate(node, scope));
  } catch { return null; }
  if (!where) return null;
  // The host's index rule: an eq or in on the key or on a field the command declares indexed.
  if (!accessFields(where).some((name) => indexed.has(name))) return null;
  const keyOf = (r) => String(r.$key ?? r[rec.keyName]);
  const wanted = new Set(targets.map(keyOf));
  const found = all.filter((r) => sqlHolds(where, r, rec) === true).map(keyOf);
  if (found.length !== wanted.size || !found.every((k) => wanted.has(k))) return null;
  const id = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(step.id ?? "") ? { id: step.id } : {};
  if (step.kind === "delete") return { record: rec.id, kind: "delete", where, limit, ...id };
  const [values] = perRow;
  if (!values || !Object.keys(values).length || rec.keyName in values || !perRow.every((v) => same(v, values))) return null;
  const clean = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v === undefined ? null : v]));
  return { record: rec.id, kind: "set", where, limit, values: clean, ...id };
}
