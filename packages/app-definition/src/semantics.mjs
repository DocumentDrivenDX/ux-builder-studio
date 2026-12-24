/* Semantic validators for umf.app 0.1 and umf.ux 0.1, registered with a UMF
   Registry (UMF calls them after the JSON Schema passes). They resolve every
   reference against the whole document and check ux-builder's static UX rules
   on the declaration, so a definition that would render broken, unreachable or
   unsafe screens is invalid before anything renders. Each diagnostic names a
   ux-builder rule where one applies (`rule`), so the agent can explain it. */

import { checkExpression, parseRule, ExprError } from "./expr.mjs";
import { indexDefinition, refKey } from "./model.mjs";
import { actionDeletes, actionWrites, isStepsAction, MAX_STEP_ROWS, stepsHandlerId } from "./steps.mjs";
import { placeholders, templateOf } from "./notify.mjs";
import { parseWhen, validTimeZone } from "./schedule.mjs";

const list = (v) => (Array.isArray(v) ? v : []);
const SCOPE_VARS = ["row", "item", "outer", "user", "params", "param", "record", "selection", "input", "app", "created", "filters"];
/* An action step's expressions read the rows earlier steps created as created.<step id>;
   a placement's success navigation reads the row its action created as created.key. */
const STEP_VARS = SCOPE_VARS;
/* A week grid's cell and week placements also read the cell (day, amount, its line's values) and the week shown. */
const GRID_VARS = [...SCOPE_VARS, "cell", "week"];
const WEEK_VARS = [...SCOPE_VARS, "week"];
/* A schedule's move placement also reads the moved event's new times (move.start, move.end, move.day, move.minutes, move.hours, move.kind). */
const MOVE_VARS = [...SCOPE_VARS, "move"];
/* A queue's reject placement also reads the comment the person gave (reject.comment); its assign placement the choice picked (assign.to). */
const REJECT_VARS = [...SCOPE_VARS, "reject"];
const ASSIGN_VARS = [...SCOPE_VARS, "assign"];

/* Does a rule read a variable under `head` (e.g. move.start for "move")? */
function readsVar(r, head) {
  let tree;
  try { tree = parseRule(r); } catch { return false; }
  let found = false;
  const walk = (node) => {
    if (found || !node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(walk);
    for (const [op, args] of Object.entries(node)) {
      const path = op === "var" ? (Array.isArray(args) ? args[0] : args) : null;
      if (typeof path === "string" && (path === head || path.startsWith(`${head}.`))) found = true;
      else walk(args);
    }
  };
  walk(tree);
  return found;
}

function exprDiagnostics(r, path, add, vars = SCOPE_VARS) {
  if (r == null || typeof r === "string") return;
  let tree;
  try {
    tree = parseRule(r);
  } catch (e) {
    return add(e instanceof ExprError ? e.code : "EXPR_INVALID", `${path}/expression`, e.message);
  }
  for (const p of checkExpression(tree, { vars: new Set(vars) })) add("EXPR_INVALID", `${path}/expression${p.path}`, p.message);
}

export function appSemantics(value, context) {
  const out = [];
  const add = (code, path, message, severity = "error") => out.push({ code, path: context.path + path, message, severity });
  const idx = indexDefinition(context.document);
  const roleIds = new Set(list(value.roles).map((r) => r.id));
  const seen = new Set();
  list(value.roles).forEach((r, i) => {
    if (seen.has(r.id)) add("APP_ROLE_DUPLICATE", `/roles/${i}/id`, `Role ${r.id} is declared twice`);
    seen.add(r.id);
  });
  if (value.identity && !idx.record(value.identity.record)) add("APP_REF", "/identity/record", `Identity record ${refKey(value.identity.record)} is not a record in this document`);

  const derivedIds = new Set();
  list(value.derived).forEach((d, i) => {
    const at = `/derived/${i}`;
    if (derivedIds.has(d.id)) add("APP_DERIVED_DUPLICATE", `${at}/id`, `Derived value ${d.id} is declared twice`);
    derivedIds.add(d.id);
    const rec = idx.record(d.record);
    if (!rec) return add("APP_REF", `${at}/record`, `Record ${refKey(d.record)} does not exist`);
    if (rec.fields.some((f) => f.name === d.name)) add("APP_DERIVED_SHADOWS", `${at}/name`, `${d.name} is already a field of ${rec.name}; derived values need their own name`);
    exprDiagnostics(d.expression, `${at}/expression`, add);
  });

  list(value.access).forEach((a, i) => {
    const at = `/access/${i}`;
    if (!idx.record(a.record)) add("APP_REF", `${at}/record`, `Record ${refKey(a.record)} does not exist`);
    list(a.roles).forEach((r, j) => { if (!roleIds.has(r)) add("APP_ROLE_UNKNOWN", `${at}/roles/${j}`, `Role ${r} is not declared in umf.app roles`); });
    exprDiagnostics(a.when, `${at}/when`, add);
  });

  list(value.foreignKeys).forEach((fk, i) => {
    const at = `/foreignKeys/${i}`;
    const rel = idx.relationships.get(fk.relationship);
    if (!rel) return add("APP_REF", `${at}/relationship`, `Relationship ${fk.relationship} does not exist`);
    const f = idx.field(fk.field);
    if (!f) return add("APP_REF", `${at}/field`, `Field ${refKey(fk.field)} is not a member of any record`);
    if (refKey(f.record) !== refKey(rel.source)) add("APP_FK_OWNER", `${at}/field`, `${f.name} belongs to ${f.record.element}, but relationship ${rel.id} starts at ${rel.source?.element}`);
  });
  for (const rel of idx.relationships.values()) {
    if (!list(value.foreignKeys).some((fk) => fk.relationship === rel.id)) add("APP_FK_MISSING", "/foreignKeys", `Relationship ${rel.id} has no foreign key field; name the field of ${rel.source?.element} that holds the ${rel.target?.element} key`);
  }

  // Samples: rows must use the record's field names; keys must be unique.
  list(value.samples?.records).forEach((s, i) => {
    const rec = idx.record(s.record);
    const at = `/samples/records/${i}`;
    if (!rec) return add("APP_REF", `${at}/record`, `Record ${refKey(s.record)} does not exist`);
    const names = new Set(rec.fields.map((f) => f.name));
    const keys = new Set();
    list(s.rows).forEach((row, j) => {
      for (const k of Object.keys(row)) if (!names.has(k)) add("APP_SAMPLE_FIELD", `${at}/rows/${j}/${k}`, `${rec.name} has no field ${k}`);
      for (const f of rec.fields) if (f.nullability === "required" && (row[f.name] === undefined || row[f.name] === null)) add("APP_SAMPLE_REQUIRED", `${at}/rows/${j}`, `${rec.name} row ${j} is missing required ${f.name}`);
      const key = row[rec.keyName];
      if (keys.has(key)) add("APP_SAMPLE_KEY", `${at}/rows/${j}/${rec.keyName}`, `${rec.name} key ${key} is used twice`);
      keys.add(key);
      for (const f of rec.fields) {
        if (f.allowedValues.length && row[f.name] != null && !f.allowedValues.includes(row[f.name])) add("APP_SAMPLE_VALUE", `${at}/rows/${j}/${f.name}`, `${row[f.name]} is not an allowed ${f.name} (${f.allowedValues.join(", ")})`);
        const limit = decimalLimit(f);
        if (limit != null && typeof row[f.name] === "number" && Math.abs(row[f.name]) >= limit) add("APP_SAMPLE_RANGE", `${at}/rows/${j}/${f.name}`, `${row[f.name]} is too large for ${rec.name}.${f.name}, which holds numbers below ${limit.toLocaleString("en-US")}; give the field a larger precision or keep the value in larger units`);
      }
    });
  });
  list(value.samples?.identities).forEach((p, i) => {
    list(p.roles).forEach((r, j) => { if (!roleIds.has(r)) add("APP_ROLE_UNKNOWN", `/samples/identities/${i}/roles/${j}`, `Role ${r} is not declared`); });
  });

  // Catalog sources: one per record, never with samples; an action changes at
  // most one catalog table (the catalog has no transaction across tables), and
  // only a table the app asks to change.
  const sourceRecords = new Map();
  list(value.sources).forEach((s, i) => {
    const at = `/sources/${i}`;
    const rec = idx.record(s.record);
    if (!rec) return add("APP_REF", `${at}/record`, `Record ${refKey(s.record)} does not exist`);
    if (sourceRecords.has(rec.id)) add("APP_SOURCE_DUPLICATE", `${at}/record`, `${rec.name} already reads from ${sourceRecords.get(rec.id).asset}`);
    sourceRecords.set(rec.id, s);
    if (list(value.samples?.records).some((x) => x.record?.element === rec.id)) add("APP_SOURCE_SAMPLES", `${at}/record`, `${rec.name} reads its rows from the data catalog (${s.asset}), so it can't have sample rows`);
    for (const k of Object.keys(s.columns ?? {})) if (!rec.fields.some((f) => f.name === k)) add("APP_REF", `${at}/columns/${k}`, `${rec.name} has no field ${k}`);
  });
  for (const a of idx.actions.values()) {
    const written = new Set();
    for (const w of actionWrites(idx, a)) {
      const recId = w.record;
      const src = recId ? sourceRecords.get(recId) : null;
      if (!src) continue;
      written.add(src.asset);
      if (src.access !== "change") add("APP_SOURCE_READ_ONLY", "/sources", `Action ${a.id} changes ${recId}, but the app only reads ${src.asset}; ask for change access to it, or don't change it`);
    }
    if (written.size > 1) add("APP_SOURCE_ONE_TABLE", "/sources", `Action ${a.id} changes ${[...written].join(" and ")}; an action may change one catalog table, so that it either happens completely or not at all`);
  }
  list(value.roles).forEach((r, i) => {
    if (list(r.groups).some((g) => !String(g).trim())) add("APP_ROLE_GROUP", `/roles/${i}/groups`, `Role ${r.id} names an empty group`);
  });
  if (sourceRecords.size && !list(value.roles).some((r) => list(r.groups).length)) {
    add("APP_ROLE_NO_GROUPS", "/roles", "This app reads the data catalog, so people use it signed in as themselves; give at least one role the organisation groups whose members have it", "warning");
  }

  // Action authorization roles must be app roles.
  for (const a of idx.actions.values()) {
    for (const r of list(a.authorization?.kind === "roles" ? a.authorization.roles : [])) {
      if (!roleIds.has(r)) add("APP_ROLE_UNKNOWN", "/roles", `Action ${a.id} authorizes role ${r}, which is not declared in umf.app roles`);
    }
  }

  // Action steps: what each action bound to the umf.app handler profile changes, in order.
  const stepEntries = list(value.actionSteps);
  const stepped = new Set();
  stepEntries.forEach((e, i) => {
    const at = `/actionSteps/${i}`;
    if (stepped.has(e.action)) add("APP_STEPS_DUPLICATE", `${at}/action`, `Action ${e.action} has its steps declared twice`);
    stepped.add(e.action);
    const a = idx.actions.get(e.action);
    if (!a) return add("APP_STEPS_ACTION", `${at}/action`, `Action ${e.action} does not exist in umf.actions`);
    if (!isStepsAction(a)) return add("APP_STEPS_BINDING", `${at}/action`, `Action ${a.id} is not bound to the umf.app handler profile, so steps would never run; bind it to handler ${stepsHandlerId(a.id)} or remove its steps`);
    if (a.binding.handler?.id !== stepsHandlerId(a.id)) add("APP_STEPS_BINDING", `${at}/action`, `Action ${a.id}'s handler is ${a.binding.handler?.id}; its steps are handler ${stepsHandlerId(a.id)}`);
    checkSteps(idx, list(e.steps), at, a.id, add, { params: new Map(list(a.parameters).map((p) => [p.id, p])), writes: list(a.writes) });
  });
  for (const a of idx.actions.values()) {
    if (isStepsAction(a) && !stepped.has(a.id)) add("APP_STEPS_MISSING", "/actionSteps", `Action ${a.id} is carried out by umf.app steps, but it has none`);
  }

  // Release data steps: changes to rows already there, made once when a release is published.
  const dataIds = new Set();
  list(value.dataSteps).forEach((d, i) => {
    const at = `/dataSteps/${i}`;
    if (!d?.id || !/^[a-z][a-z0-9-]*$/.test(d.id)) add("APP_DATA_STEP_ID", `${at}/id`, `Data step ${d?.id ?? i} needs an id of lowercase letters, digits and dashes`);
    if (dataIds.has(d?.id)) add("APP_STEPS_DUPLICATE", `${at}/id`, `There are two data steps called ${d.id}`);
    dataIds.add(d?.id);
    if (!list(d?.steps).length) add("APP_STEP_SHAPE", `${at}/steps`, `Data step ${d?.id} changes nothing`);
    checkSteps(idx, list(d?.steps), at, `data step ${d?.id}`, add, { params: new Map(), writes: null });
  });

  // Checks: scenarios on the samples, as sample people, running the app's own actions.
  const people = new Set(list(value.samples?.identities).map((p) => p.id));
  const checkIds = new Set();
  list(value.checks).forEach((c, i) => {
    const at = `/checks/${i}`;
    if (checkIds.has(c.id)) add("APP_CHECK_DUPLICATE", `${at}/id`, `Check ${c.id} is declared twice`);
    checkIds.add(c.id);
    if (c.clock && Number.isNaN(Date.parse(c.clock))) add("APP_CHECK_CLOCK", `${at}/clock`, `Check ${c.id}'s clock ${c.clock} is not a date and time`);
    list(c.steps).forEach((s, j) => {
      const st = `${at}/steps/${j}`;
      if (!people.has(s.as)) add("APP_CHECK_PERSON", `${st}/as`, `Check ${c.id} step ${j + 1} runs as ${s.as}, who is not one of the sample people`);
      if (s.assert) return exprDiagnostics(s.assert, `${st}/assert`, add);
      const a = idx.actions.get(s.action);
      if (!a) return add("APP_CHECK_ACTION", `${st}/action`, `Check ${c.id} step ${j + 1} runs ${s.action}, which is not an action of this app`);
      const paramIds = new Set(list(a.parameters).map((p) => p.id));
      // A file import's file arrives as params.file (umf.connect).
      const hid = a.binding?.kind === "handler" ? String(a.binding.handler?.id ?? "") : "";
      if (hid.startsWith("import:") && list(idx.connect?.imports).some((i) => i.id === hid.slice(7) && i.file)) paramIds.add("file");
      for (const k of [...Object.keys(s.params ?? {}), ...Object.keys(s.bind ?? {})]) if (!paramIds.has(k)) add("APP_CHECK_PARAM", `${st}`, `Action ${a.id} has no parameter ${k} (it has ${[...paramIds].join(", ")})`);
      for (const [k, r] of Object.entries(s.bind ?? {})) exprDiagnostics(r, `${st}/bind/${k}`, add);
      const code = s.outcome;
      if (code && code !== "ok" && code !== "refused" && !["FORBIDDEN", "NOT_FOUND", "REQUIRED", "INVALID", "DUPLICATE_KEY", "CONNECTOR_FAILED", "CONNECTOR_UNBOUND", "TOO_MANY_ROWS", "STEP_INVALID"].includes(code) && !list(a.failures).some((f) => f.code === code)) {
        add("APP_CHECK_OUTCOME", `${st}/outcome`, `Action ${a.id} never fails with ${code}; its failure codes are ${list(a.failures).map((f) => f.code).join(", ") || "none"} (and FORBIDDEN, NOT_FOUND, REQUIRED, INVALID)`);
      }
    });
  });

  // Channels: ways to message people, each template once.
  const channelIds = new Set();
  list(value.channels).forEach((c, i) => {
    if (channelIds.has(c.id)) add("APP_CHANNEL_DUPLICATE", `/channels/${i}/id`, `Channel ${c.id} is declared twice`);
    channelIds.add(c.id);
    const templates = new Set();
    list(c.templates).forEach((t, j) => {
      if (templates.has(t.id)) add("APP_CHANNEL_DUPLICATE", `/channels/${i}/templates/${j}/id`, `Channel ${c.id} has two templates called ${t.id}`);
      templates.add(t.id);
      if (t.subject && /[\r\n]/.test(t.subject)) add("APP_CHANNEL_SUBJECT", `/channels/${i}/templates/${j}/subject`, `Template ${t.id}'s subject is one line`);
    });
  });

  // Schedules: an action that asks for nothing, on a valid clock, as one role that may run it; the app itself, so never on the data catalog.
  const scheduleIds = new Set();
  list(value.schedules).forEach((x, i) => {
    const at = `/schedules/${i}`;
    if (scheduleIds.has(x.id)) add("APP_SCHEDULE_DUPLICATE", `${at}/id`, `Schedule ${x.id} is declared twice`);
    scheduleIds.add(x.id);
    try {
      parseWhen(x.when);
    } catch (e) {
      add("APP_SCHEDULE_WHEN", `${at}/when`, `Schedule ${x.id}: ${e.message}`);
    }
    if (!validTimeZone(x.timezone)) add("APP_SCHEDULE_TIMEZONE", `${at}/timezone`, `Schedule ${x.id}'s time zone ${x.timezone} is not an IANA time zone`);
    if (!roleIds.has(x.role)) add("APP_ROLE_UNKNOWN", `${at}/role`, `Schedule ${x.id} runs as role ${x.role}, which is not declared`);
    const a = idx.actions.get(x.action);
    if (!a) return add("APP_SCHEDULE_ACTION", `${at}/action`, `Schedule ${x.id} runs ${x.action}, which is not an action of this app`);
    const asks = list(a.parameters).filter((p) => p.required !== false);
    if (asks.length) add("APP_SCHEDULE_INPUT", `${at}/action`, `Schedule ${x.id} runs ${a.id}, which asks for ${asks.map((p) => p.id).join(", ")}; nobody is there to give it`);
    const roles = a.authorization?.kind === "roles" ? list(a.authorization.roles) : [];
    if (roleIds.has(x.role) && !roles.includes(x.role)) add("APP_SCHEDULE_ROLE", `${at}/role`, `Schedule ${x.id} runs ${a.id} as ${x.role}, which may not run it (${roles.join(", ")} may)`);
    if (a.attribution?.subject !== "actor-profile" || a.attribution?.profile?.id !== "umf.app.actor") add("APP_SCHEDULE_ATTRIBUTION", `${at}/action`, `Action ${a.id} runs on a schedule, so its attribution is the umf.app.actor profile (a person or the app's schedule), not ${a.attribution?.subject}`);
    if (sourceRecords.size) add("APP_SCHEDULE_CATALOG", `${at}`, `Schedule ${x.id} would run as the app, but this app reads the data catalog, which answers only as a person`);
    // A call on a connection people sign in to with their own account needs a person.
    const hid = a.binding?.kind === "handler" ? String(a.binding.handler?.id ?? "") : "";
    const connId = /^call:([^.]+)\./.exec(hid)?.[1] ?? list(idx.connect?.imports).find((m) => `import:${m.id}` === hid)?.connection;
    const conn = connId ? list(idx.connect?.connections).find((c) => c.id === connId) : null;
    if (conn?.auth?.kind === "oauth2-user") add("APP_SCHEDULE_PERSON", `${at}/action`, `Schedule ${x.id} runs ${a.id} as the app, but ${conn.title} is called with each person's own account`);
  });

  // The backlog: what the app is for and where it stands. Its references must hold; a built requirement should say what proves it.
  const STATUS = { requirement: ["proposed", "planned", "building", "built", "blocked", "dropped"], question: ["open", "answered"], decision: ["decided"], assumption: ["assumed", "confirmed", "rejected"] };
  const items = list(value.backlog);
  const itemIds = new Set(items.map((x) => x.id));
  const seenItems = new Set();
  const seenRefs = new Map();
  items.forEach((x, i) => {
    const at = `/backlog/${i}`;
    if (seenItems.has(x.id)) add("APP_BACKLOG_DUPLICATE", `${at}/id`, `Backlog item ${x.id} is declared twice`);
    seenItems.add(x.id);
    if (!list(STATUS[x.kind]).includes(x.status)) add("APP_BACKLOG_STATUS", `${at}/status`, `A ${x.kind} is ${list(STATUS[x.kind]).join(", ")}, not ${x.status}`);
    if (x.status === "blocked" && !x.blocked?.why) add("APP_BACKLOG_BLOCKED", `${at}/blocked`, `Requirement ${x.id} is blocked; say why`);
    list(x.checks).forEach((c, j) => { if (!checkIds.has(c)) add("APP_BACKLOG_CHECK", `${at}/checks/${j}`, `Backlog item ${x.id} cites check ${c}, which this app doesn't have`); });
    list(x.relates).forEach((r, j) => { if (!itemIds.has(r)) add("APP_BACKLOG_REF", `${at}/relates/${j}`, `Backlog item ${x.id} relates to ${r}, which isn't in the backlog`); });
    if (x.ref) { if (seenRefs.has(x.ref)) add("APP_BACKLOG_REF_DUPLICATE", `${at}/ref`, `${x.ref} is the ref of ${seenRefs.get(x.ref)} and ${x.id}; each requirement has its own`); else seenRefs.set(x.ref, x.id); }
    if (x.kind === "requirement" && x.status === "built" && !list(x.checks).length) add("APP_BACKLOG_UNPROVEN", `${at}/checks`, `Requirement ${x.id} is built, but no check proves it: write one (putCheck) and cite it`, "warning");
  });
  // What the app is for: a persona's role must be one of the app's.
  list(value.product?.personas).forEach((p, i) => { if (p.role && !roleIds.has(p.role)) add("APP_ROLE_UNKNOWN", `/product/personas/${i}/role`, `Persona ${p.name} has role ${p.role}, which is not declared`); });
  return out;
}

/* The kinds of field a filter panel can offer: values to tick, or a from and to date. */
const FILTERABLE = new Set(["choice", "boolean", "text", "email", "date", "datetime"]);

export function uxSemantics(value, context) {
  const out = [];
  const add = (code, path, message, severity = "error", rule) => out.push({ code, path: context.path + path, message: rule ? `${message} [${rule}]` : message, severity });
  const idx = indexDefinition(context.document);
  const roleIds = new Set(list(idx.app.roles).map((r) => r.id));
  const screens = list(value.screens);
  const screenIds = new Set();
  screens.forEach((s, i) => {
    if (screenIds.has(s.id)) add("UX_SCREEN_DUPLICATE", `/screens/${i}/id`, `Screen ${s.id} is declared twice`);
    screenIds.add(s.id);
  });
  const roleList = (roles, at) => list(roles).forEach((r, j) => { if (!roleIds.has(r)) add("UX_ROLE_UNKNOWN", `${at}/${j}`, `Role ${r} is not declared in umf.app roles`); });
  const screenRoles = (s) => (list(s?.roles).length ? list(s.roles) : [...roleIds]);
  const reached = new Set();

  const checkNavigate = (nav, at, from) => {
    if (!nav) return;
    if (!screenIds.has(nav.screen)) return add("UX_SCREEN_UNKNOWN", `${at}/screen`, `Screen ${nav.screen} does not exist`);
    reached.add(nav.screen);
    const target = idx.screens.get(nav.screen);
    if (target?.param && !nav.param) add("UX_PARAM_MISSING", at, `Screen ${nav.screen} needs its ${target.param.id} parameter`, "error", "flow.target-exists");
    exprDiagnostics(nav.param, `${at}/param`, add);
    if (from && target) {
      const lost = screenRoles(from).filter((r) => !screenRoles(target).includes(r));
      if (lost.length && list(from.roles).length === 0 && list(target.roles).length) {
        add("UX_DEAD_END", at, `Roles ${lost.join(", ")} can see ${from.id} but not ${target.id}; hide the link for them or widen ${target.id}`, "warning", "flow.no-dead-end");
      }
    }
  };
  const checkValue = (v, at, rec, vars) => {
    if (!v) return;
    const kinds = ["field", "derived", "value"].filter((k) => v[k] != null);
    if (kinds.length !== 1) return add("UX_VALUE_SHAPE", at, `A value names exactly one of field, derived or value (found ${kinds.join(", ") || "none"})`);
    if (v.field) {
      const f = idx.field(v.field);
      if (!f) add("UX_REF", `${at}/field`, `Field ${refKey(v.field)} does not exist`);
      else if (rec && refKey(f.record) !== refKey(rec)) add("UX_FIELD_RECORD", `${at}/field`, `${f.name} belongs to ${f.record.element}, not ${rec.element}`);
    }
    if (v.derived) {
      const ds = rec ? list(idx.derived.get(refKey(rec))) : [];
      if (!ds.some((d) => d.id === v.derived)) add("UX_REF", `${at}/derived`, `Derived value ${v.derived} is not declared for ${rec?.element ?? "this record"}`);
    }
    exprDiagnostics(v.value, `${at}/value`, add, vars);
    exprDiagnostics(v.secondary, `${at}/secondary`, add, vars);
    if (v.link) checkNavigate(v.link, `${at}/link`);
  };
  /* A graph: a record's rows as nodes and recorded links between them. Each edge set is the rows of a link record
     whose from and to fields key the node record (an empty end is the centre node), or a field of the node
     record keying another node. */
  const keysNode = (f, nodeRec) => [...idx.relationships.values()].some((rel) => rel.fieldName === f.name && refKey(rel.source) === refKey(f.record) && refKey(rel.target) === refKey(nodeRec));
  const checkGraph = (r, rat, screen) => {
    const rec = r.record ? idx.record(r.record) : null;
    if (!r.record) return add("UX_REGION_RECORD", rat, `A graph needs a record: its rows are the nodes`);
    if (!rec) return; // UX_REF already
    if (!r.label) add("UX_GRAPH", rat, `Graph ${r.id} needs a label: what each node is called`);
    else checkValue(r.label, `${rat}/label`, rec.ref);
    for (const k of ["detail", "groupBy"]) if (r[k]) checkValue(r[k], `${rat}/${k}`, rec.ref);
    for (const k of ["unknown", "muted"]) exprDiagnostics(r[k], `${rat}/${k}`, add);
    if (!list(r.edges).length) add("UX_GRAPH", rat, `Graph ${r.id} needs edges: the recorded links between its ${rec.name} rows`);
    list(r.edges).forEach((e, k) => {
      const eat = `${rat}/edges/${k}`;
      for (const x of ["filter", "unknown", "muted"]) exprDiagnostics(e[x], `${eat}/${x}`, add);
      if (e.record) {
        const erec = idx.record(e.record);
        if (!erec) return add("UX_REF", `${eat}/record`, `Record ${refKey(e.record)} does not exist`);
        if (!e.from && !e.to) return add("UX_GRAPH", eat, `Edges from ${erec.name} need its from and to fields: which nodes each row links`);
        if ((!e.from || !e.to) && !r.center) add("UX_GRAPH", eat, `Edges from ${erec.name} with only a ${e.from ? "from" : "to"} field need the graph's center: the node the other end is`);
        for (const end of ["from", "to"]) {
          if (!e[end]) continue;
          const f = idx.field(e[end]);
          if (!f) add("UX_REF", `${eat}/${end}`, `Field ${refKey(e[end])} does not exist`);
          else if (refKey(f.record) !== refKey(erec.ref)) add("UX_FIELD_RECORD", `${eat}/${end}`, `${f.name} belongs to ${f.record.element}, not ${erec.name}`);
          else if (!keysNode(f, rec.ref)) add("UX_GRAPH", `${eat}/${end}`, `${erec.name}.${f.name} doesn't hold a ${rec.name} key, so it can't be an end of an edge between ${rec.name} rows`);
        }
        if (e.label) checkValue(e.label, `${eat}/label`, erec.ref);
      } else {
        if (e.from) add("UX_GRAPH", `${eat}/from`, `Without a link record an edge goes from each ${rec.name} row to the one its to field names; from is for link records`);
        const f = e.to ? idx.field(e.to) : null;
        if (!e.to) add("UX_GRAPH", eat, `An edge set names a link record (record, from, to) or a field of ${rec.name} that keys another ${rec.name} row (to)`);
        else if (!f) add("UX_REF", `${eat}/to`, `Field ${refKey(e.to)} does not exist`);
        else if (refKey(f.record) !== refKey(rec.ref) || !keysNode(f, rec.ref)) add("UX_GRAPH", `${eat}/to`, `${f.name} isn't a field of ${rec.name} holding another ${rec.name}'s key`);
        if (e.label) checkValue(e.label, `${eat}/label`, rec.ref);
      }
    });
    if (r.around && (!screen.param || refKey(screen.param.record) !== refKey(rec.ref))) add("UX_GRAPH", `${rat}/around`, `around draws the neighbours of the screen's row, so screen ${screen.id} must open one ${rec.name}`);
    if (!r.empty) add("UX_EMPTY_STATE", rat, `graph region ${r.id} has no empty state; say what appears here and how to add it`, "error", "screen.states");
  };
  const checkPlacement = (p, at, screen, ctxRecord, vars) => {
    const a = idx.actions.get(p.action);
    if (!a) return add("UX_ACTION_UNKNOWN", `${at}/action`, `Action ${p.action} is not declared in umf.actions`);
    roleList(p.roles, `${at}/roles`);
    exprDiagnostics(p.when, `${at}/when`, add, vars);
    const params = new Map(list(a.parameters).map((x) => [x.id, x]));
    const bound = new Set();
    list(p.bind).forEach((b, j) => {
      if (!params.has(b.parameter)) add("UX_PARAM_UNKNOWN", `${at}/bind/${j}/parameter`, `Action ${a.id} has no parameter ${b.parameter}`);
      if (b.from === "value") exprDiagnostics(b.value, `${at}/bind/${j}/value`, add, vars);
      if (b.from === "param" && !screen?.param) add("UX_PARAM_MISSING", `${at}/bind/${j}`, `Screen ${screen?.id} has no parameter to bind ${b.parameter} from`);
      if (b.from === "row" && !ctxRecord) add("UX_BIND_ROW", `${at}/bind/${j}`, `${b.parameter} is bound from the row, but this placement is not on a row`);
      bound.add(b.parameter);
    });
    list(p.inputs).forEach((c, j) => {
      if (!params.has(c.parameter)) add("UX_PARAM_UNKNOWN", `${at}/inputs/${j}/parameter`, `Action ${a.id} has no parameter ${c.parameter}`);
      bound.add(c.parameter);
    });
    for (const prm of params.values()) {
      if (prm.required && !bound.has(prm.id) && prm.kind === "entity") add("UX_PARAM_UNBOUND", at, `Required parameter ${prm.id} of ${a.id} is neither bound nor an input`);
    }
    const destructive = p.emphasis === "destructive" || actionDeletes(idx, a);
    if (destructive && !p.confirm) add("UX_CONFIRM_MISSING", at, `${a.name ?? a.id} deletes or cannot be undone; ask for confirmation`, "error", "action.destructive-safeguard");
    // Role consistency. A placement without roles of its own is offered to those of the screen's
    // roles who may run the action (the runtime leaves it out for the rest), so only roles it
    // names itself must all be allowed, and somebody who sees the screen must be.
    const authz = a.authorization?.kind === "roles" ? list(a.authorization.roles) : null;
    if (authz) {
      if (list(p.roles).length) {
        const blocked = list(p.roles).filter((r) => !authz.includes(r));
        if (blocked.length) add("UX_ROLE_ACTION", at, `${a.name ?? a.id} names ${blocked.join(", ")}, who may not run it; give the placement only roles that may (${authz.join(", ")}), or none to offer it to whoever may`);
      } else if (!screenRoles(screen).some((r) => authz.includes(r))) {
        add("UX_ROLE_ACTION", at, `${a.name ?? a.id} is offered to nobody: none of the roles that see this screen (${screenRoles(screen).join(", ")}) may run it (${authz.join(", ")})`);
      }
    }
    checkNavigate(p.success?.navigate, `${at}/success/navigate`, screen);
  };

  /* A week grid: a date field and a numeric measure of its record, the fields that make a line,
     and cell placements that act on that record (change and remove on the cell's one row). */
  const checkWeekGrid = (r, rat, s) => {
    const rec = r.record;
    const own = (ref, at, what) => {
      const f = ref && idx.field(ref);
      if (!f) { add("UX_REF", at, `A week grid needs ${what}`); return null; }
      if (refKey(f.record) !== refKey(rec)) { add("UX_FIELD_RECORD", at, `${f.name} belongs to ${f.record.element}, not ${rec.element}`); return null; }
      return f;
    };
    const d = own(r.date, `${rat}/date`, "a date field: the day each row belongs to");
    if (d && d.scalarType !== "date") add("UX_GRID_TYPE", `${rat}/date`, `${d.name} is ${d.scalarType}; a week grid's columns are days, so it needs a date`);
    const m = r.measure ?? {};
    if (m.aggregate && m.aggregate !== "sum") add("UX_GRID_MEASURE", `${rat}/measure/aggregate`, "A week grid's cells add up their rows: its measure is a sum");
    const mf = own(m.field, `${rat}/measure/field`, "a measure: the number field each cell adds up and people type in");
    if (mf && !["integer", "decimal", "float"].includes(mf.scalarType)) add("UX_GRID_MEASURE", `${rat}/measure/field`, `${mf.name} is ${mf.scalarType}; a cell's amount needs a number`);
    if (!list(r.rowBy).length) add("UX_GRID_ROWS", rat, "A week grid needs rowBy: the fields that make one line (for example project, then task)");
    list(r.rowBy).forEach((b, k) => {
      own(b.field, `${rat}/rowBy/${k}/field`, "the field this part of a line comes from");
      if (b.options?.record && !idx.record(b.options.record)) add("UX_REF", `${rat}/rowBy/${k}/options/record`, `Record ${refKey(b.options.record)} does not exist`);
      exprDiagnostics(b.options?.filter, `${rat}/rowBy/${k}/options/filter`, add);
    });
    if (r.label) checkValue(r.label, `${rat}/label`, rec);
    if (r.detail) checkValue(r.detail, `${rat}/detail`, rec);
    if (r.weekStatus) checkValue(r.weekStatus, `${rat}/weekStatus`, null, WEEK_VARS);
    for (const k of ["create", "change", "remove"]) {
      const p = r.cell?.[k];
      if (!p) continue;
      checkPlacement(p, `${rat}/cell/${k}`, s, k === "create" ? null : rec, GRID_VARS);
      const a = idx.actions.get(p.action);
      const kind = actionWrites(idx, a).find((w) => w.record === idx.record(rec)?.id)?.kind;
      const want = { create: "create", change: "update", remove: "delete" }[k];
      if (a && kind && kind !== want) add("UX_GRID_CELL", `${rat}/cell/${k}/action`, `The cell's ${k} placement runs ${a.id}, which does not ${k} a row`);
    }
    list(r.rowActions).forEach((p, k) => checkPlacement(p, `${rat}/rowActions/${k}`, s, rec, GRID_VARS));
    list(r.weekActions).forEach((p, k) => checkPlacement(p, `${rat}/weekActions/${k}`, s, null, WEEK_VARS));
  };

  /* A schedule's move: a placement on the event's row that changes it (never deletes it), with bindings that read the new times. */
  /* A board: its record's rows as cards in a column for each value of a field with a fixed set of values (a choice,
     yes and no, or a key to another record's rows); moving a card runs a placement that sets that field. */
  const checkBoard = (r, rat, s) => {
    const rec = r.record ? idx.record(r.record) : null;
    if (!rec) return add("UX_REGION_RECORD", rat, `A board region needs the record its cards are`);
    const f = r.groupBy?.field ? idx.field(r.groupBy.field) : null;
    if (!r.groupBy?.field) add("UX_BOARD", rat, `Board ${r.id} needs groupBy with a field: the ${rec.name} field whose values are its columns`);
    else if (!f) add("UX_REF", `${rat}/groupBy/field`, `Field ${refKey(r.groupBy.field)} does not exist`);
    else if (refKey(f.record) !== refKey(rec.ref)) add("UX_FIELD_RECORD", `${rat}/groupBy/field`, `${f.name} belongs to ${f.record.element}, not ${rec.name}`);
    else {
      const keyed = [...idx.relationships.values()].some((rel) => rel.fieldName === f.name && refKey(rel.source) === refKey(rec.ref));
      if (!keyed && f.type !== "boolean" && !f.allowedValues.length) add("UX_BOARD", `${rat}/groupBy/field`, `${rec.name}.${f.name} has no fixed set of values, so a board can't draw its columns; group by a choice field (its values, in order, are the columns) or a key to another record (its rows are)`);
      else if (f.allowedValues.length > 12) add("UX_BOARD", `${rat}/groupBy/field`, `${f.name} has ${f.allowedValues.length} values; a board shows at most 12 columns`);
    }
    if (r.groupBy && (r.groupBy.derived || r.groupBy.value)) add("UX_BOARD", `${rat}/groupBy`, `A board's columns come from a field, so a card can move between them; groupBy names a field`);
    if (r.label) checkValue(r.label, `${rat}/label`, rec.ref);
    if (list(r.fields).length > 4) add("UX_BOARD", `${rat}/fields`, `A card shows a few facts; ${list(r.fields).length} is too many for one (keep it to 4, the rest on the row's own screen)`, "warning");
    if (!r.move) return;
    checkPlacement(r.move, `${rat}/move`, s, r.record, MOVE_VARS);
    const a = idx.actions.get(r.move.action);
    if (!a) return;
    const writes = actionWrites(idx, a);
    if (writes.some((w) => w.record === rec.id && w.kind === "delete")) add("UX_BOARD_MOVE", `${rat}/move/action`, `Moving a card runs ${a.id}, which deletes the card's row; it should change its ${f?.name ?? "column field"}`);
    else if (writes.length && !writes.some((w) => w.record === rec.id && w.kind === "update")) add("UX_BOARD_MOVE", `${rat}/move/action`, `Moving a card runs ${a.id}, which doesn't change a ${rec.name} row`);
    if (!list(r.move.bind).some((b) => b.value && readsVar(b.value, "move"))) add("UX_BOARD_MOVE", `${rat}/move/bind`, `The move placement binds nothing to the column the card moves to; bind the parameter that sets ${f?.name ?? "the grouped field"} to {"var":"move.to"}`);
  };
  /* A queue: the record's rows that are waiting, worked through one at a time, each approved, rejected with a comment
     or assigned by a placement on its row. */
  const checkQueue = (r, rat, s) => {
    const rec = r.record ? idx.record(r.record) : null;
    if (!rec) return add("UX_REGION_RECORD", rat, `A queue region needs the record its items are`);
    if (!r.approve && !r.reject && !r.assign) add("UX_QUEUE", rat, `Queue ${r.id} makes no decision; give it approve, reject or assign (a list to look through is a collection)`);
    if (r.filter == null) add("UX_QUEUE", `${rat}/filter`, `Queue ${r.id} has no filter, so every ${rec.name} is waiting in it, decided or not; filter it to the rows still waiting (for example by status)`, "warning");
    if (r.label) checkValue(r.label, `${rat}/label`, rec.ref);
    const onRow = (p, name) => {
      const a = idx.actions.get(p.action);
      if (!a) return;
      const writes = actionWrites(idx, a);
      if (writes.length && !writes.some((w) => w.record === rec.id)) add("UX_QUEUE", `${rat}/${name}/action`, `${name} runs ${a.id}, which doesn't change a ${rec.name} row, so the item would stay waiting`, "warning");
    };
    if (r.approve) {
      checkPlacement(r.approve, `${rat}/approve`, s, r.record);
      onRow(r.approve, "approve");
    }
    if (r.reject) {
      checkPlacement(r.reject, `${rat}/reject`, s, r.record, REJECT_VARS);
      onRow(r.reject, "reject");
      if (!list(r.reject.bind).some((b) => b.value && readsVar(b.value, "reject"))) add("UX_QUEUE_REJECT", `${rat}/reject/bind`, `Rejecting always asks for a comment, but the reject placement keeps none; bind the parameter that holds the reason to {"var":"reject.comment"}`);
    }
    if (r.assign) {
      checkPlacement(r.assign, `${rat}/assign`, s, r.record, ASSIGN_VARS);
      onRow(r.assign, "assign");
      const b = list(r.assign.bind).find((x) => x.value && readsVar(x.value, "assign"));
      const a = idx.actions.get(r.assign.action);
      const prm = b && a ? list(a.parameters).find((x) => x.id === b.parameter) : null;
      if (!b) add("UX_QUEUE_ASSIGN", `${rat}/assign/bind`, `The assign placement binds nothing to the person picked; bind the parameter that sets who it's assigned to {"var":"assign.to"}`);
      else if (prm) {
        const f = prm.kind === "value" ? idx.field(prm.field) : null;
        const keyed = f && [...idx.relationships.values()].some((rel) => rel.fieldName === f.name && refKey(rel.source) === refKey(f.record));
        const listed = list(r.assign.inputs).some((c) => c.parameter === prm.id && (c.options?.record || list(c.options?.values).length));
        if (prm.kind !== "entity" && !keyed && !f?.allowedValues?.length && !listed) add("UX_QUEUE_ASSIGN", `${rat}/assign/bind`, `${prm.id} has no set of choices to assign to; make it a key to the people's record (or give its input options)`);
      }
    }
    if (r.comment && !r.reject) add("UX_REGION_PROPERTY", `${rat}/comment`, `Only a queue's reject asks for a comment; queue ${r.id} has no reject`, "warning");
  };
  /* A form in steps: each step asks some of the action's inputs; each input is asked once. */
  const checkSteps = (r, rat) => {
    const a = idx.actions.get(r.action);
    if (!a) return;
    const asked = new Set(list(r.inputs).map((c) => c.parameter));
    const params = new Map(list(a.parameters).map((x) => [x.id, x]));
    const bound = new Set(list(r.bind).filter((b) => b.from !== "input").map((b) => b.parameter));
    const seen = new Map();
    const ids = new Set();
    list(r.steps).forEach((st, k) => {
      const sat = `${rat}/steps/${k}`;
      if (ids.has(st.id)) add("UX_STEPS", `${sat}/id`, `Two steps are called ${st.id}`);
      ids.add(st.id);
      list(st.parameters).forEach((pid, j) => {
        if (!params.has(pid)) add("UX_PARAM_UNKNOWN", `${sat}/parameters/${j}`, `Action ${a.id} has no parameter ${pid}`);
        else if (bound.has(pid)) add("UX_STEPS", `${sat}/parameters/${j}`, `${pid} is bound, not asked, so it can't be in a step`);
        else if (asked.size && !asked.has(pid)) add("UX_STEPS", `${sat}/parameters/${j}`, `${pid} is not one of the form's inputs`);
        if (seen.has(pid)) add("UX_STEPS", `${sat}/parameters/${j}`, `${pid} is already asked in step ${seen.get(pid)}`);
        else seen.set(pid, st.id);
      });
    });
  };
  const checkScheduleMove = (r, rat, s) => {
    const p = r.move;
    checkPlacement(p, `${rat}/move`, s, r.record, MOVE_VARS);
    const a = idx.actions.get(p.action);
    if (!a) return;
    const rec = r.record && idx.record(r.record);
    if (rec && actionWrites(idx, a).some((w) => w.record === rec.id && w.kind === "delete")) add("UX_SCHEDULE_MOVE", `${rat}/move/action`, `Moving an event runs ${a.id}, which deletes the event's row; it should change its times`);
    if (!list(p.bind).some((b) => b.value && readsVar(b.value, "move"))) add("UX_SCHEDULE_MOVE", `${rat}/move/bind`, `The move placement binds nothing to the new times; bind the start and end parameters to {"var":"move.start"} and {"var":"move.end"}`);
  };

  // Shell and navigation.
  list(value.shell?.navigation).forEach((n, i) => {
    const at = `/shell/navigation/${i}`;
    if (!screenIds.has(n.screen)) add("UX_SCREEN_UNKNOWN", `${at}/screen`, `Screen ${n.screen} does not exist`);
    else {
      reached.add(n.screen);
      const s = idx.screens.get(n.screen);
      if (s?.param) add("UX_NAV_PARAM", `${at}/screen`, `${n.screen} needs a parameter, so it cannot be a navigation destination`, "error", "flow.target-exists");
    }
    roleList(n.roles, `${at}/roles`);
  });
  list(value.shell?.home).forEach((h, i) => {
    if (!screenIds.has(h.screen)) add("UX_SCREEN_UNKNOWN", `/shell/home/${i}/screen`, `Screen ${h.screen} does not exist`);
    reached.add(h.screen);
    roleList(h.roles, `/shell/home/${i}/roles`);
  });
  // A role only the app's schedules run as, given to no sample person, is the app itself: nobody signs in with it.
  const peopleRoles = new Set(list(idx.app.samples?.identities).flatMap((p) => list(p.roles)));
  const scheduleOnly = new Set(list(idx.app.schedules).map((x) => x.role).filter((r) => !peopleRoles.has(r)));
  for (const r of roleIds) {
    if (scheduleOnly.has(r)) continue;
    const navFor = list(value.shell?.navigation).filter((n) => !list(n.roles).length || list(n.roles).includes(r));
    if (!navFor.length) add("UX_ROLE_NO_NAV", "/shell/navigation", `Role ${r} has no navigation destination`);
  }

  /* A screen's filters: each names the fields it narrows (one per record), and is a choice or dates. */
  const PERIOD_IDS = ["all", "today", "this-week", "last-week", "this-month", "last-month", "this-quarter", "last-quarter", "this-year", "last-year", "last-30-days", "last-90-days"];
  const checkFilters = (s, at) => {
    const ids = new Set();
    if (list(s.filters).length > 5) add("UX_FILTER", `${at}/filters`, `Screen ${s.id} has ${list(s.filters).length} filters; keep it to the few people change often (5 at most)`, "warning");
    list(s.filters).forEach((f, j) => {
      const fat = `${at}/filters/${j}`;
      if (ids.has(f.id)) add("UX_FILTER", `${fat}/id`, `Two filters on ${s.id} are called ${f.id}`);
      ids.add(f.id);
      if (!list(f.fields).length) return add("UX_FILTER", `${fat}/fields`, `Filter ${f.id} narrows nothing; give fields: the field it filters by in each record it applies to`);
      const records = new Map();
      let keyTarget;
      list(f.fields).forEach((ref, k) => {
        const fd = idx.field(ref);
        if (!fd) return add("UX_REF", `${fat}/fields/${k}`, `Field ${refKey(ref)} does not exist`);
        const rk = refKey(fd.record);
        if (records.has(rk)) add("UX_FILTER", `${fat}/fields/${k}`, `Filter ${f.id} names two fields of ${fd.record.element} (${records.get(rk)} and ${fd.name}); give one field per record`);
        records.set(rk, fd.name);
        if (f.dates) {
          if (!["date", "timestamp"].includes(fd.scalarType)) add("UX_FILTER", `${fat}/fields/${k}`, `${fd.name} is ${fd.scalarType}; a dates filter narrows by a date or date-time field`);
        } else {
          const rel = [...idx.relationships.values()].find((r) => r.fieldName === fd.name && refKey(r.source) === rk);
          const target = rel ? refKey(rel.target) : null;
          if (k === 0) keyTarget = target;
          else if (target !== keyTarget) add("UX_FILTER", `${fat}/fields/${k}`, `${fd.name} doesn't hold the same kind of value as ${f.fields[0].element ?? "the first field"}; each field of a choice filter holds the same choice (for example a key to the same record)`, "warning");
        }
      });
      if (f.dates && f.default != null && !PERIOD_IDS.includes(f.default)) add("UX_FILTER", `${fat}/default`, `${f.default} is not a period; use one of ${PERIOD_IDS.join(", ")}`);
      if (f.dates && f.options) add("UX_FILTER", `${fat}/options`, `A dates filter offers periods; options are for a choice`, "warning");
      if (f.options?.record && !idx.record(f.options.record)) add("UX_REF", `${fat}/options/record`, `Record ${refKey(f.options.record)} does not exist`);
    });
  };

  screens.forEach((s, i) => {
    const at = `/screens/${i}`;
    roleList(s.roles, `${at}/roles`);
    if (s.filters != null) checkFilters(s, at);
    if (s.param && !idx.record(s.param.record)) add("UX_REF", `${at}/param/record`, `Record ${refKey(s.param.record)} does not exist`);
    checkNavigate(s.back, `${at}/back`, s);
    list(s.actions).forEach((p, j) => checkPlacement(p, `${at}/actions/${j}`, s, s.param?.record));
    // onOpen: bringing data in from a service as the screen opens, on its own, so nothing to ask and nothing to confirm.
    list(s.onOpen).forEach((o, j) => {
      const oat = `${at}/onOpen/${j}/run`;
      const p = o.run ?? {};
      checkPlacement(p, oat, s, s.param?.record);
      const a = idx.actions.get(p.action);
      if (!a) return;
      const hid = a.binding?.kind === "handler" ? String(a.binding.handler?.id ?? "") : "";
      const imp = /^import:(.+)$/.exec(hid) ? list(idx.connect?.imports).find((m) => `import:${m.id}` === hid) : null;
      if (!imp || imp.file) add("UX_ON_OPEN", `${oat}/action`, `${a.name ?? a.id} isn't an import from a service; only those run as a screen opens`);
      if (list(p.inputs).length || p.confirm) add("UX_ON_OPEN", oat, `${a.name ?? a.id} runs on its own as the screen opens, so it asks nothing and confirms nothing`);
      const bound = new Set(list(p.bind).map((b) => b.parameter));
      const asks = list(a.parameters).filter((x) => x.required && !bound.has(x.id));
      if (asks.length) add("UX_ON_OPEN", oat, `${a.name ?? a.id} needs ${asks.map((x) => x.id).join(", ")}; bind them, since nobody is asked as the screen opens`);
    });
    // Tabs: each named once, each with something in it, and each region's tab one of them.
    const tabIds = new Set();
    list(s.tabs).forEach((t, j) => {
      if (tabIds.has(t.id)) add("UX_TAB_DUPLICATE", `${at}/tabs/${j}/id`, `Tab ${t.id} is declared twice on ${s.id}`);
      tabIds.add(t.id);
      if (!list(s.regions).some((r) => r.tab === t.id)) add("UX_TAB_EMPTY", `${at}/tabs/${j}`, `Tab ${t.id} on ${s.id} shows nothing: give it a region (the region's tab)`);
    });
    const regionIds = new Set();
    list(s.regions).forEach((r, j) => {
      const rat = `${at}/regions/${j}`;
      if (regionIds.has(r.id)) add("UX_REGION_DUPLICATE", `${rat}/id`, `Region ${r.id} is declared twice on ${s.id}`);
      regionIds.add(r.id);
      if (r.tab != null && !tabIds.has(r.tab)) add("UX_REF", `${rat}/tab`, tabIds.size ? `Tab ${r.tab} is not one of ${s.id}'s tabs (${[...tabIds].join(", ")})` : `Screen ${s.id} has no tabs: add them (the screen's tabs) or take the region's tab away`);
      roleList(r.roles, `${rat}/roles`);
      exprDiagnostics(r.when, `${rat}/when`, add);
      exprDiagnostics(r.filter, `${rat}/filter`, add);
      const needRecord = ["collection", "schedule", "week-grid"].includes(r.kind);
      if (needRecord && !r.record) add("UX_REGION_RECORD", rat, `A ${r.kind} region needs a record`);
      if (r.record && !idx.record(r.record)) add("UX_REF", `${rat}/record`, `Record ${refKey(r.record)} does not exist`);
      if (["record", "related", "document"].includes(r.kind) && !s.param) add("UX_PARAM_MISSING", rat, `A ${r.kind} region shows one row, so screen ${s.id} needs a parameter`);
      const rowRecord = r.kind === "related" ? idx.relationshipByName(s.param?.record, r.relationship)?.source : r.record ?? s.param?.record;
      if (r.kind === "related") {
        const rel = idx.relationshipByName(s.param?.record, r.relationship);
        if (!rel) add("UX_REF", `${rat}/relationship`, `Relationship ${r.relationship} does not exist from ${s.param?.record?.element}`);
      }
      list(r.columns).forEach((c, k) => checkValue(c, `${rat}/columns/${k}`, rowRecord));
      list(r.fields).forEach((c, k) => checkValue(c, `${rat}/fields/${k}`, r.kind === "record" || r.kind === "document" ? s.param?.record : rowRecord));
      list(r.totals).forEach((c, k) => checkValue(c, `${rat}/totals/${k}`, r.kind === "record" || r.kind === "document" ? s.param?.record : rowRecord));
      if (r.kind !== "week-grid") list(r.rowActions).forEach((p, k) => checkPlacement(p, `${rat}/rowActions/${k}`, s, rowRecord));
      list(r.bulkActions).forEach((p, k) => checkPlacement(p, `${rat}/bulkActions/${k}`, s, null));
      list(r.eventActions).forEach((p, k) => checkPlacement(p, `${rat}/eventActions/${k}`, s, rowRecord));
      list(r.items).forEach((p, k) => checkPlacement(p, `${rat}/items/${k}`, s, s.param?.record));
      if (r.rowLink) checkNavigate(r.rowLink, `${rat}/rowLink`, s);
      if (["collection", "related", "schedule", "week-grid", "board", "queue"].includes(r.kind) && !r.empty) add("UX_EMPTY_STATE", rat, `${r.kind} region ${r.id} has no empty state; say what appears here and how to add it`, "error", "screen.states");
      if (r.kind === "collection" && !list(r.columns).length) add("UX_COLUMNS", rat, `Collection region ${r.id} has no columns`);
      if (r.kind === "schedule") {
        for (const k of ["start", "end"]) {
          const f = r[k] && idx.field(r[k]);
          if (!f) add("UX_REF", `${rat}/${k}`, `A schedule region needs a ${k} field`);
          else if (!["timestamp"].includes(f.scalarType)) add("UX_SCHEDULE_TYPE", `${rat}/${k}`, `${f.name} is ${f.scalarType}; a schedule needs timestamps`);
        }
        checkValue(r.label, `${rat}/label`, r.record);
        if (r.colorBy) checkValue(r.colorBy, `${rat}/colorBy`, r.record);
        if (r.move) checkScheduleMove(r, rat, s);
      }
      if (r.kind === "board") checkBoard(r, rat, s);
      if (r.kind === "queue") checkQueue(r, rat, s);
      for (const d of ["approve", "reject", "assign"]) if (r[d] && r.kind !== "queue") add("UX_REGION_PROPERTY", `${rat}/${d}`, `Only a queue has ${d}; ${r.kind} region ${r.id} offers actions through its rowActions or items`);
      if (r.move && !["schedule", "board"].includes(r.kind)) add("UX_REGION_PROPERTY", `${rat}/move`, `Only a schedule or a board moves its rows; ${r.kind} region ${r.id} has no move`);
      if (r.export != null) {
        if (r.kind !== "collection") add("UX_REGION_PROPERTY", `${rat}/export`, `Only a collection exports its rows; ${r.kind} region ${r.id} has no export`);
        else {
          list(r.export.fields).forEach((c, k) => checkValue(c, `${rat}/export/fields/${k}`, rowRecord));
          roleList(r.export.roles, `${rat}/export/roles`);
        }
      }
      if (r.steps != null && r.kind !== "form") add("UX_STEPS", `${rat}/steps`, `Only a form asks in steps; ${r.kind} region ${r.id} has no steps`);
      if (r.kind === "week-grid" && r.record && idx.record(r.record)) checkWeekGrid(r, rat, s);
      if (r.kind === "form") {
        const a = idx.actions.get(r.action);
        if (!a) add("UX_ACTION_UNKNOWN", `${rat}/action`, `Action ${r.action} is not declared in umf.actions`);
        else checkPlacement({ action: r.action, bind: r.bind, inputs: r.inputs, success: r.success }, rat, s, s.param?.record);
        if (r.steps) checkSteps(r, rat);
      }
      if (r.kind === "stats") list(r.tiles).forEach((t, k) => exprDiagnostics(t.value, `${rat}/tiles/${k}/value`, add));
      if (r.kind === "chart") {
        const rec = r.record ? idx.record(r.record) : null;
        if (!rec) add("UX_REF", `${rat}/record`, `A chart region needs the record it counts`);
        else {
          if (!r.groupBy) add("UX_CHART_GROUP", rat, `Chart ${r.id} needs a groupBy: the value each bar or point stands for`);
          else checkValue(r.groupBy, `${rat}/groupBy`, rec.ref);
          const m = r.measure ?? {};
          if (!m.aggregate) add("UX_CHART_MEASURE", rat, `Chart ${r.id} needs a measure (count, sum, average, min or max)`);
          else if (m.aggregate !== "count") {
            const f = m.field ? idx.field(m.field) : null;
            const dv = m.derived ? list(idx.derived.get(refKey(rec.ref))).find((x) => x.id === m.derived) : null;
            if (!f && !dv) add("UX_CHART_MEASURE", `${rat}/measure`, `A ${m.aggregate} needs the field or derived value it adds up`);
            else if (f && !["integer", "decimal", "float"].includes(f.scalarType)) add("UX_CHART_MEASURE", `${rat}/measure/field`, `${f.name} is ${f.scalarType}; a ${m.aggregate} needs a number`);
          }
          if (r.bucket) {
            const g = r.groupBy?.field ? idx.field(r.groupBy.field) : null;
            if (g && !["date", "timestamp"].includes(g.scalarType)) add("UX_CHART_BUCKET", `${rat}/bucket`, `${g.name} is ${g.scalarType}; periods need a date`);
          }
        }
        exprDiagnostics(r.filter, `${rat}/filter`, add);
      }
      if (r.kind === "graph") checkGraph(r, rat, s);
      if (r.limit != null && r.kind !== "graph" && r.limit > 100) add("UX_LIMIT", `${rat}/limit`, `A ${r.kind} shows at most 100; only a graph draws up to 200`);
      for (const k of ["edges", "center", "around", "unknown", "muted"]) if (r[k] != null && r.kind !== "graph") add("UX_GRAPH", `${rat}/${k}`, `${k} is a graph's; ${r.kind} region ${r.id} has none`);
      if (r.kind === "notice" && !r.message && !r.title) add("UX_NOTICE_TEXT", rat, "A notice needs a title or a message");
      // Filters people choose: fields of the collection's own record, of kinds the filter panel can offer.
      if (r.filterBy != null && r.kind !== "collection") add("UX_FILTER", `${rat}/filterBy`, `Only a collection has filters people choose; ${r.kind} region ${r.id} can't`);
      list(r.filterBy).forEach((fb, k) => {
        const fat = `${rat}/filterBy/${k}`;
        const f = idx.field(fb.field);
        if (!f) return add("UX_REF", `${fat}/field`, `Field ${refKey(fb.field)} does not exist`);
        if (r.record && refKey(f.record) !== refKey(r.record)) add("UX_FILTER", `${fat}/field`, `${f.name} is not a field of ${r.record.element}, the rows this collection lists`);
        else if (!FILTERABLE.has(f.type) && ![...idx.relationships.values()].some((rel) => rel.fieldName === f.name && refKey(rel.source) === refKey(f.record))) add("UX_FILTER", `${fat}/field`, `${f.name} is a ${f.type}: people can filter by a choice, yes/no, text, email, a key to another record, or a date`);
        if (fb.options?.record && !idx.record(fb.options.record)) add("UX_REF", `${fat}/options/record`, `Record ${refKey(fb.options.record)} does not exist`);
        if (fb.options?.label && !idx.field(fb.options.label)) add("UX_REF", `${fat}/options/label`, `Field ${refKey(fb.options.label)} does not exist`);
      });
      // A row opened beside the list: the row link opens a screen of one row of the listed record.
      if (r.openBeside) {
        const target = r.rowLink ? idx.screens.get(r.rowLink.screen) : null;
        if (r.kind !== "collection") add("UX_OPEN_BESIDE", `${rat}/openBeside`, `Only a collection opens its rows beside it`);
        else if (!r.rowLink) add("UX_OPEN_BESIDE", `${rat}/openBeside`, `openBeside shows the row the row link opens: give the collection a rowLink to a screen of one ${r.record?.element ?? "row"}`);
        else if (target && (!target.param || refKey(target.param.record) !== refKey(r.record))) add("UX_OPEN_BESIDE", `${rat}/rowLink`, `${target.id} doesn't open one ${r.record?.element}, so it can't be shown beside the list`);
      }
      // History: the changes to the screen's row, or to the rows of a record.
      if (r.kind === "history" && !r.record && !s.param) add("UX_REGION_RECORD", rat, `A history region on a screen without a row needs the record whose changes it shows`);
      list(r.sections).forEach((sec, k) => {
        const sat = `${rat}/sections/${k}`;
        let secRec = s.param?.record;
        if (sec.relationship) {
          const rel = idx.relationshipByName(s.param?.record, sec.relationship);
          if (!rel) add("UX_REF", `${sat}/relationship`, `Relationship ${sec.relationship} does not exist from ${s.param?.record?.element}`);
          secRec = rel?.source;
        }
        list(sec.fields).forEach((c, m) => checkValue(c, `${sat}/fields/${m}`, s.param?.record));
        list(sec.columns).forEach((c, m) => checkValue(c, `${sat}/columns/${m}`, secRec));
        list(sec.totals).forEach((c, m) => checkValue(c, `${sat}/totals/${m}`, s.param?.record));
        list(sec.rowActions).forEach((p, m) => checkPlacement(p, `${sat}/rowActions/${m}`, s, secRec));
      });
    });
  });
  screens.forEach((s, i) => {
    if (!reached.has(s.id)) add("UX_UNREACHABLE", `/screens/${i}`, `Screen ${s.id} cannot be reached from navigation, home or any link`, "warning", "flow.reachable");
  });
  return out;
}

/* One list of umf.app steps (an action's, or a release data step's): each
   names a record that exists, has the shape its kind needs, sets fields of its
   own record with expressions in the steps' scope, and (for an action) fits a
   write frame the action declares. */
function checkSteps(idx, steps, at, owner, add, { params, writes }) {
  const ids = new Set();
  const creates = new Map();
  steps.forEach((s, j) => {
    const st = `${at}/steps/${j}`;
    if (ids.has(s.id)) add("APP_STEPS_DUPLICATE", `${st}/id`, `${owner} has two steps called ${s.id}`);
    ids.add(s.id);
    const rec = idx.record(s.record);
    if (!rec) return add("APP_REF", `${st}/record`, `Step ${s.id} of ${owner} works on record ${refKey(s.record)}, which does not exist`);
    if (s.kind === "notify") {
      if (!writes) return add("APP_STEP_SHAPE", st, `Step ${s.id} of ${owner} sends messages; a data step only changes rows`);
      if (s.from) add("APP_STEP_SHAPE", `${st}/from`, `Step ${s.id} of ${owner}: from is for a create that copies rows`);
      if (!!s.row === !!s.where) add("APP_STEP_SHAPE", st, `Step ${s.id} of ${owner} notifies about one row (row) or every row its where keeps, not both or neither`);
      if (list(s.values).length) add("APP_STEP_SHAPE", `${st}/values`, `Step ${s.id} of ${owner} sends a message; its values are in notify.values`);
      if (s.row?.parameter && !params.get(s.row.parameter)) add("APP_STEP_ROW", `${st}/row`, `Step ${s.id} of ${owner} works on row parameter ${s.row.parameter}, which ${owner} does not have`);
      if (s.row?.created && creates.get(s.row.created) !== rec.id) add("APP_STEP_ROW", `${st}/row`, `Step ${s.id} of ${owner} works on the row step ${s.row.created} created, which is not an earlier step creating a ${rec.name}`);
      const n = s.notify;
      if (!n) return add("APP_STEP_SHAPE", st, `Step ${s.id} of ${owner} notifies, but says nothing of the message (notify)`);
      const t = templateOf(idx.app, n.channel, n.template);
      if (!t) add("APP_NOTIFY_TEMPLATE", `${st}/notify`, `Step ${s.id} of ${owner} sends ${n.template} on channel ${n.channel}, which ${list(idx.app.channels).some((c) => c.id === n.channel) ? "has no such template" : "the app doesn't have"}`);
      else {
        const given = new Set(list(n.values).map((v) => v.name));
        const missing = placeholders(`${t.subject ?? ""} ${t.text}`).filter((x) => !given.has(x));
        if (missing.length) add("APP_NOTIFY_VALUES", `${st}/notify/values`, `Step ${s.id} of ${owner}: template ${t.id} uses ${missing.map((x) => `$${x}`).join(", ")}, which the step doesn't give`);
      }
      exprDiagnostics(n.to, `${st}/notify/to`, add, STEP_VARS);
      list(n.values).forEach((v, k) => exprDiagnostics(v.value, `${st}/notify/values/${k}/value`, add, STEP_VARS));
      exprDiagnostics(s.where, `${st}/where`, add, STEP_VARS);
      return;
    }
    if (s.from && !idx.record(s.from)) add("APP_REF", `${st}/from`, `Step ${s.id} of ${owner} copies from record ${refKey(s.from)}, which does not exist`);
    if (s.kind === "create") {
      if (s.row) add("APP_STEP_SHAPE", `${st}/row`, `Step ${s.id} of ${owner} creates rows; row is for an update or delete`);
      if (s.where && !s.from) add("APP_STEP_SHAPE", `${st}/where`, `Step ${s.id} of ${owner} has a where but no from: a create makes one row, or one for each row of from that where keeps`);
      const given = new Set(list(s.values).map((v) => idx.field(v.field)?.name));
      for (const f of rec.fields) {
        if (f.name !== rec.keyName && f.nullability === "required" && !given.has(f.name)) add("APP_STEP_REQUIRED", `${st}/values`, `Step ${s.id} of ${owner} creates ${rec.name} rows without ${f.name}, which every ${rec.name} needs`);
      }
      creates.set(s.id, rec.id);
    } else {
      if (s.from) add("APP_STEP_SHAPE", `${st}/from`, `Step ${s.id} of ${owner}: from is for a create that copies rows`);
      if (!!s.row === !!s.where) add("APP_STEP_SHAPE", st, `Step ${s.id} of ${owner} ${s.kind}s either one row (row) or every row its where keeps, not both or neither`);
      if (s.row?.parameter) {
        const p = params.get(s.row.parameter);
        if (!p || p.kind !== "entity") add("APP_STEP_ROW", `${st}/row`, `Step ${s.id} of ${owner} works on row parameter ${s.row.parameter}, which ${owner} does not have`);
        else if (refKey({ module: p.target.module, element: p.target.element }) !== refKey(rec.ref)) add("APP_STEP_ROW", `${st}/row`, `Step ${s.id} of ${owner} works on ${rec.name} rows, but ${s.row.parameter} is a ${p.target.element}`);
      }
      if (s.row?.created && creates.get(s.row.created) !== rec.id) add("APP_STEP_ROW", `${st}/row`, `Step ${s.id} of ${owner} works on the row step ${s.row.created} created, which is not an earlier step creating a ${rec.name}`);
      if (s.kind === "delete" && list(s.values).length) add("APP_STEP_SHAPE", `${st}/values`, `Step ${s.id} of ${owner} deletes rows; it sets no values`);
      if (s.kind === "update" && !list(s.values).length) add("APP_STEP_SHAPE", `${st}/values`, `Step ${s.id} of ${owner} updates rows but sets nothing`);
    }
    list(s.values).forEach((v, k) => {
      const f = idx.field(v.field);
      if (!f) add("APP_REF", `${st}/values/${k}/field`, `Step ${s.id} of ${owner} sets ${refKey(v.field)}, which is not a field`);
      else if (refKey(f.record) !== refKey(rec.ref)) add("APP_STEP_FIELD", `${st}/values/${k}/field`, `Step ${s.id} of ${owner} works on ${rec.name}, but ${f.name} belongs to ${f.record.element}`);
      exprDiagnostics(v.value, `${st}/values/${k}/value`, add, STEP_VARS);
    });
    exprDiagnostics(s.where, `${st}/where`, add, STEP_VARS);
    if (!writes) return;
    const many = s.kind === "create" ? !!s.from : !s.row;
    const frame = writes.find((w) => refKey(w.record) === refKey(rec.ref) && !!w.create === (s.kind === "create") && !!w.delete === (s.kind === "delete") && (w.maxEntities ?? 1) >= (many ? MAX_STEP_ROWS : 1));
    if (!frame) add("APP_STEPS_FRAME", st, `Step ${s.id} of ${owner} ${s.kind}s ${many ? "many" : "one"} ${rec.name} row${many ? "s" : ""}, but the action declares no write frame that permits it`);
  });
}

// A decimal field holds numbers below 10^(precision - scale); the database refuses larger ones.
function decimalLimit(f) {
  if (f.scalarType !== "decimal") return null;
  const p = f.facets?.precision ?? 18;
  const sc = f.facets?.scale ?? 4;
  return 10 ** (p - sc);
}
