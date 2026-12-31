/* Where each rule of the Timesheets example goes under UMF's app vocabulary: a database
   rule, a value computed on the rows read, a handler action, or refused. */
import { indexDefinition, isStepsAction, parseRule, refKey } from "../src/index.mjs";
import { ACCESS, MEMBERSHIPS, PRECONDITIONS } from "./plan.mjs";

const list = (v) => (Array.isArray(v) ? v : []);
const argsOf = (node) => { const [op] = Object.keys(node); return [op, Array.isArray(node[op]) ? node[op] : node[op] === null ? [] : [node[op]]]; };
const isNode = (n) => n !== null && typeof n === "object" && !Array.isArray(n);
const isLiteral = (n) => n === null || typeof n !== "object";
const COMPARE = ["==", "!=", "<", "<=", ">", ">="];

/* What keeps a rule, as it is written, out of the lowering subset (CONTRACT-091 "Lowering
   subset"), following the derived values it reads. `env` names the record of each row.
   `reads` collects the records whose rows it looks at. */
export function outsideSubset(idx, tree, env, reads = new Set()) {
  const found = new Set();
  const other = (record, name) => {
    const rec = idx.recordById(record);
    const rel = rec && idx.relationshipByName(rec.ref, name);
    if (!rel) return null;
    return idx.record(refKey(rel.source) === refKey(rec.ref) ? rel.target : rel.source).id;
  };
  const derivedOf = (record, name) => list(record && idx.derived.get(refKey(idx.recordById(record).ref))).find((d) => d.name === name);
  const follow = (record, name) => {
    const d = derivedOf(record, name);
    if (d) condition(parseRule(d.expression), { row: record });
    return !!d;
  };
  const inside = (n, e) => {
    const [op, a] = isNode(n) ? argsOf(n) : [];
    const row = op === "rows" ? a[0] : op === "related" ? other(e.row, a[0]) : null;
    if (row) reads.add(row);
    return { row, outer: e.row, entity: e.entity };
  };
  const value = (n, e) => {
    if (isLiteral(n)) return;
    if (Array.isArray(n)) return n.forEach((x) => value(x, e));
    const [op, a] = argsOf(n);
    if (op !== "var") return condition(n, e, true);
    const [root, f, g] = a[0].split(".");
    if (root === "row") follow(e.row, f);
    else if (root === "outer") { found.add("a field of the enclosing row"); follow(e.outer, f); }
    else if (root === "params" && g) { found.add("a field of the entity a parameter names"); follow(e.entity, g); }
  };
  const condition = (n, e, asValue = false) => {
    if (isLiteral(n) || Array.isArray(n)) return value(n, e);
    const [op, a] = argsOf(n);
    if (op === "var") return value(n, e);
    if (["and", "or", "not"].includes(op)) return a.forEach((x) => condition(x, e));
    if (COMPARE.includes(op)) {
      const counted = a.find((x) => isNode(x) && x.count && isNode(list(x.count)[0]) && list(x.count)[0].related);
      if (counted && a.some(isLiteral)) return condition(list(counted.count)[1] ?? list(list(counted.count)[0].related)[1] ?? true, inside(list(counted.count)[0], e));
      return a.forEach((x) => value(x, e));
    }
    if (op === "in" && !Array.isArray(a[1])) { found.add(a[1]?.var === "user.roles" ? "`in` with `user.roles` as the list" : "`in` with a list that is not literal"); return value(a[0], e); }
    if (op === "in") return value(a[0], e);
    if (op === "present") return value(a[0], e);
    if (op === "some" && isNode(a[0]) && a[0].related) {
      const filter = list(a[0].related)[1];
      if (filter !== undefined) condition(filter, inside(a[0], e));
      return condition(a[1], inside(a[0], e));
    }
    found.add(`\`${op}\``);
    const within = ["rows", "related"].includes(op) ? inside(n, e) : ["some", "all", "count", "map", "sum", "max", "min", "filter"].includes(op) ? inside(a[0], e) : e;
    for (const [i, x] of a.entries()) {
      if (["rows", "related"].includes(op) && i === 0) continue;
      if (["sum", "max", "min"].includes(op) && i === 1 && typeof x === "string") { follow(within.row, x); continue; }
      condition(x, i === 0 ? e : within, asValue);
    }
  };
  condition(tree, env);
  return [...found].sort();
}

/* The forms a rewritten rule may use, by route: `related` in access; `rows` once, as a
   semi-join, inside an assert; a check only its own row. */
export function outsideRoute(idx, tree, record, route) {
  const found = new Set();
  const stored = (rec, f) => idx.recordById(rec)?.fields.some((x) => x.name === f);
  const walk = (n, e) => {
    if (isLiteral(n)) return;
    if (Array.isArray(n)) return n.forEach((x) => walk(x, e));
    const [op, a] = argsOf(n);
    if (op === "var") {
      const p = a[0].split(".");
      const ok = p[0] === "row" ? stored(e.row, p[1]) : p[0] === "outer" ? e.outer && stored(e.outer, p[1]) : route !== "check" && (p[0] === "user" ? ["key", "roles"].includes(p[1]) : p[0] === "params" && route === "assert" && (p.length === 2 || p[2] === "id"));
      if (!ok) found.add(a[0]);
      return;
    }
    if (op === "some" && isNode(a[0])) {
      const [src, [name]] = argsOf(a[0]);
      const rec = idx.recordById(e.row);
      const rel = src === "related" ? idx.relationshipByName(rec.ref, name) : null;
      if (route === "check" || (src === "rows" && route === "access") || (src === "related" && !rel)) return void found.add(`some(${src} ${name})`);
      return walk(a[1], { row: src === "rows" ? name : idx.record(refKey(rel.source) === refKey(rec.ref) ? rel.target : rel.source).id, outer: e.row });
    }
    if (![...COMPARE, "and", "or", "not", "in", "present"].includes(op)) found.add(op);
    a.forEach((x) => walk(x, e));
  };
  walk(tree, { row: record });
  return [...found];
}

const CLAUSE = {
  roles: "CONTRACT-092 Access: `memberOfRole`",
  owner: "CONTRACT-092 Access: `owner`",
  via: "CONTRACT-092 Access: `via` or `related`; `where` for the row's own fields",
  derived: "CONTRACT-092 Derived values [D-2, D-4]",
  recipe: "CONTRACT-092 Effects",
  bind: "CONTRACT-092 Parameters: `REQUIRED`",
  "row-rule": "CONTRACT-092 Authorization: row rules for each command",
  constraint: "CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035)",
  assert: "CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912)",
  handler: "CONTRACT-092 Handler actions [D-12]",
  aggregate: "CONTRACT-092 Preconditions over aggregates [D-13]",
  checks: "CONTRACT-092 Samples and checks",
};

/* The records whose rows a rule reads, as edges between row policies. */
function reaches(idx, tree, record, out = new Set()) {
  if (isLiteral(tree)) return out;
  if (Array.isArray(tree)) { tree.forEach((x) => reaches(idx, x, record, out)); return out; }
  const [op, a] = argsOf(tree);
  let inner = record;
  if (["some", "map", "count"].includes(op) && isNode(a[0])) {
    const [src, [name]] = argsOf(a[0]);
    if (src === "rows") inner = name;
    else if (src === "related") {
      const rec = idx.recordById(record), rel = idx.relationshipByName(rec.ref, name);
      const toMany = refKey(rel.source) !== refKey(rec.ref);
      inner = idx.record(toMany ? rel.source : rel.target).id;
      out.add(`${record}>${inner}${toMany && MEMBERSHIPS[name] ? "!" : ""}`);
    }
    if (src === "rows") out.add(`${record}>${inner}`);
  }
  a.forEach((x, i) => { if (!(i === 0 && isNode(x) && (x.related || x.rows))) reaches(idx, x, inner, out); });
  return out;
}
export function cyclesOf(edges) {
  const next = {};
  for (const e of edges) { const [a, b] = e.split(">"); (next[a] ??= []).push(b); }
  const found = new Set();
  const go = (at, path) => {
    if (path.includes(at)) { const c = path.slice(path.indexOf(at)); const i = c.indexOf([...c].sort()[0]); found.add([...c.slice(i), ...c.slice(0, i)].join(" > ")); return; }
    for (const b of next[at] ?? []) go(b, [...path, at]);
  };
  Object.keys(next).forEach((r) => go(r, []));
  return [...found].sort();
}

/* The access rule that is lowered: over stored fields. */
export function accessTree(idx, a) {
  if (!a.when) return null;
  if (ACCESS[a.id]) return ACCESS[a.id].when;
  const rec = idx.record(a.record);
  const inline = (n) => {
    if (isLiteral(n)) return n;
    if (Array.isArray(n)) return n.map(inline);
    const [op, args] = argsOf(n);
    if (op === "var" && args[0].startsWith("row.")) {
      const d = list(idx.derived.get(refKey(rec.ref))).find((x) => `row.${x.name}` === args[0]);
      return d ? inline(parseRule(d.expression)) : n;
    }
    return { [op]: args.map((x, i) => (op === "some" && i === 1 ? x : inline(x))) };
  };
  return inline(parseRule(a.when));
}

export function classify(doc) {
  const idx = indexDefinition(doc);
  const problems = [];
  const access = list(idx.app.access).map((a) => {
    const record = idx.record(a.record).id;
    const row = { id: a.id, record, roles: a.roles };
    if (!a.when) return { ...row, category: "database", asWritten: true, clause: CLAUSE.roles };
    const outside = outsideSubset(idx, parseRule(a.when), { row: record });
    const plan = ACCESS[a.id];
    const tree = accessTree(idx, a);
    if (outside.length && !plan) problems.push(`access ${a.id}: outside the subset (${outside.join(", ")}) and has no rewrite`);
    if (!outside.length && plan) problems.push(`access ${a.id}: lowers as written, so it needs no rewrite`);
    if (!plan?.needs) for (const x of outsideRoute(idx, tree, record, "access")) problems.push(`access ${a.id}: the rewrite uses ${x}`);
    return { ...row, category: plan?.needs ? "refused" : "database", asWritten: !outside.length, ...(outside.length ? { outside } : {}), ...(plan?.needs ? { needs: plan.needs } : {}), clause: plan?.needs ? "CONTRACT-092 Access: `APP_NOT_LOWERED`" : /"some"/.test(JSON.stringify(tree)) ? CLAUSE.via : CLAUSE.owner };
  });
  const edges = [...new Set(list(idx.app.access).flatMap((a) => [...reaches(idx, accessTree(idx, a) ?? true, idx.record(a.record).id)]))].sort();
  const policies = { edges: edges.map((e) => e.replace("!", "")), cycles: cyclesOf(edges.map((e) => e.replace("!", ""))), cyclesWithMemberships: cyclesOf(edges.filter((e) => !e.endsWith("!"))) };

  const AGGREGATE = /"(sum|count|join|some|all|max)"/;
  const derived = list(idx.app.derived).map((d) => {
    const text = JSON.stringify(parseRule(d.expression));
    return { id: d.id, category: "read-rows", reads: /"(rows|related)"/.test(text) ? (AGGREGATE.test(text) ? "summarises other rows" : "looks up another row") : "its own row", clause: CLAUSE.derived };
  });

  const seen = new Set();
  const actions = [], preconditions = [];
  const readsOf = {};
  for (const a of idx.actions.values()) {
    const entity = list(a.parameters).find((p) => p.kind === "entity");
    const own = list(a.preconditions).map((c) => {
      const code = c.failure.code, plan = PRECONDITIONS[a.id]?.[code];
      seen.add(`${a.id}/${code}`);
      if (!plan) { problems.push(`${a.id} ${code}: has no route`); return { action: a.id, code, category: "refused" }; }
      const outside = outsideSubset(idx, parseRule(c.rule), { row: null, entity: entity && idx.record(entity.target).id }, (readsOf[a.id] ??= new Set(entity ? [idx.record(entity.target).id] : [])));
      const tree = plan.where ?? plan.check;
      if (tree) for (const x of outsideRoute(idx, tree, plan.record, plan.check ? "check" : "assert")) problems.push(`${a.id} ${code}: the rewrite uses ${x}`);
      if (plan.route === "handler" && !outside.length) problems.push(`${a.id} ${code}: is in the subset, so it needs no handler`);
      return { action: a.id, code, category: plan.route === "handler" ? "handler" : "database", route: plan.route, outside, ...(plan.why ? { why: plan.why } : {}), ...(plan.instead ? { instead: plan.instead } : {}), ...(plan.note ? { note: plan.note } : {}), ...(plan.narrower ? { narrower: plan.narrower } : {}), ...(plan.record ? { record: plan.record } : {}), clause: code === "DAY_LIMIT" ? CLAUSE.aggregate : CLAUSE[plan.route] };
    });
    preconditions.push(...own);
    const steps = isStepsAction(a) || a.binding.kind === "handler";
    const because = own.filter((p) => p.category === "handler").map((p) => p.code);
    actions.push({ id: a.id, roles: a.authorization.roles, category: steps ? "refused" : because.length ? "handler" : "database", ...(because.length ? { because, reads: [...readsOf[a.id]].sort() } : {}), clause: steps ? "CONTRACT-092 Scope [D-11]" : because.length ? CLAUSE.handler : CLAUSE.recipe });
  }
  for (const [action, codes] of Object.entries(PRECONDITIONS)) for (const code of Object.keys(codes)) if (!seen.has(`${action}/${code}`)) problems.push(`${action} ${code}: is in the plan but not in the app`);
  for (const id of Object.keys(ACCESS)) if (!access.some((a) => a.id === id)) problems.push(`access ${id}: is in the plan but not in the app`);

  const handled = new Set(actions.filter((a) => a.category === "handler").map((a) => a.id));
  const checks = list(idx.app.checks).map((c) => {
    const needs = [...new Set(list(c.steps).filter((s) => handled.has(s.action)).map((s) => s.action))];
    return { id: c.id, category: needs.length ? "handler" : "database", steps: c.steps.length, ...(needs.length ? { because: needs } : {}), clause: CLAUSE.checks };
  });
  const withRules = new Set(access.map((a) => a.record));
  return { access, policies, recordsWithoutAccess: [...idx.records.values()].map((r) => r.id).filter((r) => !withRules.has(r)), derived, actions, preconditions, checks, problems };
}
export const tally = (rows, key = "category") => rows.reduce((n, r) => ({ ...n, [r[key]]: (n[r[key]] ?? 0) + 1 }), {});
