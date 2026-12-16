/* Operations on an app definition: the small, typed edits the studio's panels
   and its agent make ("add a record with these fields", "add an action that
   submits an invoice"). Each takes a document and returns a new one (the input
   is never mutated) and writes canonical UMF: field elements owned by exactly
   one record, primary keys, relationships between records with their foreign
   key fields named in umf.app, and complete umf.actions declarations. They
   throw OpError for arguments that cannot be applied; whether the result is a
   good app is the validator's job, run after every operation. */

import { parseRule, rule } from "./expr.mjs";
import { indexDefinition, refKey, toLiteral, humanize } from "./model.mjs";
import { actionMessages, actionWrites, MAX_STEP_ROWS, STEP_FAILURES, STEPS_PROFILE, stepsHandlerId, stepsOf } from "./steps.mjs";
import { CHANNEL_KINDS, MAX_VALUES, placeholders, templateOf } from "./notify.mjs";
import { describeWhen, parseWhen, ScheduleError, validTimeZone } from "./schedule.mjs";
import { SERVICES, fillValues } from "./services.mjs";

export class OpError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const clone = (v) => (typeof structuredClone === "function" ? structuredClone(v) : JSON.parse(JSON.stringify(v)));
const list = (v) => (Array.isArray(v) ? v : []);
const NAME = /^[a-z][a-z0-9_]{0,40}$/;
const ID = /^[a-z][a-z0-9_-]{0,63}$/;
const need = (cond, code, message) => {
  if (!cond) throw new OpError(code, message);
};

export const FIELD_TYPES = {
  text: { scalarType: "string" },
  longtext: { scalarType: "string" },
  email: { scalarType: "string" },
  integer: { scalarType: "integer" },
  number: { scalarType: "decimal", facets: { precision: 14, scale: 4 } },
  money: { scalarType: "decimal", facets: { precision: 12, scale: 2 } },
  hours: { scalarType: "decimal", facets: { precision: 7, scale: 2 } },
  boolean: { scalarType: "boolean" },
  date: { scalarType: "date" },
  // A time of day is kept as text (HH:MM): UMF's PostgreSQL tables have no time-of-day column. Its presentation type says time.
  time: { scalarType: "string" },
  datetime: { scalarType: "timestamp" },
  choice: { scalarType: "string" },
  id: { scalarType: "string" },
};

/* ---------- documents ---------- */

export function createApp({ id, name, description = "", useCase = "", template = "custom", module = "app", namespace, theme = "plain", title, roles = [{ id: "member", name: "Member" }] }) {
  need(typeof id === "string" && /^[a-z][a-z0-9.-]{0,63}$/.test(id), "OP_ID", `App id ${id} must be lower-case letters, digits, dots or dashes`);
  need(NAME.test(module), "OP_MODULE", `Module id ${module} must be lower-case letters, digits or underscores`);
  return {
    umf: "0.10.0",
    id,
    vocabularies: { "umf.app": { version: "0.1.0" }, "umf.ux": { version: "0.1.0" }, "umf.actions": { version: "0.1.0" } },
    modules: [{ id: module, namespace: namespace ?? id, title: title ?? name, elements: [], relationships: [], extensions: { "umf.actions": { actions: [] } } }],
    extensions: {
      "umf.app": { name, description, useCase, version: "0.1.0", template, visibility: "private", roles, derived: [], access: [], foreignKeys: [], samples: { identities: [], records: [] } },
      "umf.ux": { modality: "responsive-web", look: { theme, appearance: "system" }, shell: { title: name, frame: "side-nav", navigation: [] }, screens: [] },
    },
  };
}

const mod0 = (doc) => doc.modules[0];
const app = (doc) => doc.extensions["umf.app"];
const ux = (doc) => doc.extensions["umf.ux"];
const actionsOf = (doc) => (mod0(doc).extensions ??= {})["umf.actions"] ??= { actions: [] };
const ref = (doc, element) => ({ module: mod0(doc).id, element });
const fieldId = (record, name) => `${record}__${name}`;

function recordEl(doc, record) {
  const el = mod0(doc).elements.find((e) => e.kind === "record" && (e.id === record || e.name === record));
  need(el, "OP_RECORD", `There is no record ${record}`);
  return el;
}

function fieldElement(doc, record, f) {
  need(f && NAME.test(f.name ?? ""), "OP_FIELD", `Field name ${f?.name} must be lower-case letters, digits or underscores`);
  const t = FIELD_TYPES[f.type ?? "text"];
  need(t, "OP_FIELD_TYPE", `Field type ${f.type} is not one of ${Object.keys(FIELD_TYPES).join(", ")}`);
  const el = {
    id: fieldId(record, f.name),
    name: f.name,
    title: f.title ?? humanize(f.name),
    kind: "field",
    scalarType: t.scalarType,
    nullability: f.required === false ? "absent-allowed" : "required",
    cardinality: "one",
    extensions: {},
  };
  if (f.description) el.description = f.description;
  const facets = { ...(t.facets ?? {}) };
  if (f.precision != null) facets.precision = f.precision;
  if (f.scale != null) facets.scale = f.scale;
  if (Object.keys(facets).length) el.facets = facets;
  if (list(f.values).length) el.allowedValues = f.values.map((v) => toLiteral(v, t.scalarType));
  // The presentation type (money, hours, email…) is ux-builder's, not UMF core's: it lives in umf.app.
  const types = (app(doc).fieldTypes ??= {});
  if (f.type && f.type !== "text") types[el.id] = f.type;
  else delete types[el.id];
  return el;
}

/* ---------- identity and look ---------- */

export function setIdentity(doc, { name, description, useCase, version, template, tags, visibility, kind }) {
  const d = clone(doc);
  const a = app(d);
  if (kind != null) a.kind = kind;
  if (name != null) { a.name = name; ux(d).shell.title = name; mod0(d).title = name; }
  if (description != null) a.description = description;
  if (useCase != null) a.useCase = useCase;
  if (version != null) a.version = version;
  if (template != null) a.template = template;
  if (tags != null) a.tags = tags;
  if (visibility != null) a.visibility = visibility;
  return d;
}

export function setLook(doc, look) {
  const d = clone(doc);
  ux(d).look = { ...ux(d).look, ...Object.fromEntries(Object.entries(look).filter(([, v]) => v != null)) };
  // An empty brand kit stops using one; the theme shows again.
  if (ux(d).look.brandKit === "") { delete ux(d).look.brandKit; delete ux(d).look.brandKitVersion; }
  // A kit named without a version is its latest: the version pinned before belonged to the kit worn before.
  else if (look.brandKit && look.brandKitVersion == null) delete ux(d).look.brandKitVersion;
  return d;
}

export function setShell(doc, { title, frame }) {
  const d = clone(doc);
  if (title) ux(d).shell.title = title;
  if (frame) ux(d).shell.frame = frame;
  return d;
}

/* ---------- roles ---------- */

export function addRole(doc, { id, name, description, groups }) {
  need(ID.test(id ?? ""), "OP_ID", `Role id ${id} must be lower-case`);
  const d = clone(doc);
  need(!app(d).roles.some((r) => r.id === id), "OP_EXISTS", `Role ${id} already exists`);
  app(d).roles.push({ id, name: name ?? humanize(id), ...(description ? { description } : {}), ...(list(groups).length ? { groups: [...new Set(groups)] } : {}) });
  return d;
}

/* Which organisation groups have a role: a signed-in person has every role
   whose groups they belong to. An empty list leaves the role to no group. */
export function setRoleGroups(doc, { id, groups }) {
  const d = clone(doc);
  const role = app(d).roles.find((r) => r.id === id);
  need(role, "OP_ROLE", `There is no role ${id}`);
  if (list(groups).length) role.groups = [...new Set(groups)];
  else delete role.groups;
  return d;
}

export function removeRole(doc, { id }) {
  const d = clone(doc);
  app(d).roles = app(d).roles.filter((r) => r.id !== id);
  return d;
}

/* ---------- records and fields ---------- */

export function addRecord(doc, { id, title, description, fields = [], key = "id" }) {
  need(NAME.test(id ?? ""), "OP_ID", `Record id ${id} must be lower-case letters, digits or underscores`);
  const d = clone(doc);
  const m = mod0(d);
  need(!m.elements.some((e) => e.id === id), "OP_EXISTS", `There is already an element ${id}`);
  const all = fields.some((f) => f.name === key) ? fields : [{ name: key, type: "id", title: "ID" }, ...fields];
  const els = all.map((f) => fieldElement(d, id, f));
  const names = new Set();
  for (const e of els) { need(!names.has(e.name), "OP_FIELD", `Field ${e.name} is listed twice`); names.add(e.name); }
  m.elements.push(...els, {
    id,
    name: id,
    title: title ?? humanize(id),
    ...(description ? { description } : {}),
    kind: "record",
    members: els.map((e) => ref(d, e.id)),
    keys: [{ id: "pk", name: "primary", primary: true, fields: [ref(d, fieldId(id, key))] }],
    extensions: {},
  });
  return d;
}

export function addField(doc, { record, field }) {
  const d = clone(doc);
  const rec = recordEl(d, record);
  need(!rec.members.some((m) => m.element === fieldId(rec.id, field.name)), "OP_EXISTS", `${rec.id} already has ${field.name}`);
  const el = fieldElement(d, rec.id, field);
  mod0(d).elements.splice(mod0(d).elements.indexOf(rec), 0, el);
  rec.members.push(ref(d, el.id));
  return d;
}

export function updateField(doc, { record, name, changes }) {
  const d = clone(doc);
  const rec = recordEl(d, record);
  const el = mod0(d).elements.find((e) => e.id === fieldId(rec.id, name));
  need(el, "OP_FIELD", `${rec.id} has no field ${name}`);
  const type = changes.type ?? app(d).fieldTypes?.[el.id] ?? "text";
  const merged = fieldElement(d, rec.id, {
    name,
    type,
    title: changes.title ?? el.title,
    description: changes.description ?? el.description,
    required: changes.required ?? el.nullability === "required",
    values: changes.values ?? (el.allowedValues ? el.allowedValues.map((l) => Object.values(l)[0]) : undefined),
    precision: changes.precision,
    scale: changes.scale,
  });
  Object.keys(el).forEach((k) => delete el[k]);
  Object.assign(el, merged);
  return d;
}

export function removeField(doc, { record, name }) {
  const d = clone(doc);
  const rec = recordEl(d, record);
  const id = fieldId(rec.id, name);
  need(!rec.keys?.some((k) => k.fields.some((f) => f.element === id)), "OP_KEY", `${name} is ${rec.id}'s key and cannot be removed`);
  rec.members = rec.members.filter((m) => m.element !== id);
  mod0(d).elements = mod0(d).elements.filter((e) => e.id !== id);
  if (app(d).fieldTypes) delete app(d).fieldTypes[id];
  return d;
}

export function removeRecord(doc, { id }) {
  const d = clone(doc);
  const rec = recordEl(d, id);
  const ids = new Set([rec.id, ...rec.members.map((m) => m.element)]);
  mod0(d).elements = mod0(d).elements.filter((e) => !ids.has(e.id));
  const rels = list(mod0(d).relationships).filter((r) => r.source[0]?.element === rec.id || r.target[0]?.element === rec.id).map((r) => r.id);
  mod0(d).relationships = list(mod0(d).relationships).filter((r) => !rels.includes(r.id));
  app(d).foreignKeys = list(app(d).foreignKeys).filter((fk) => !rels.includes(fk.relationship));
  app(d).derived = list(app(d).derived).filter((x) => x.record.element !== rec.id);
  app(d).access = list(app(d).access).filter((x) => x.record.element !== rec.id);
  app(d).samples.records = list(app(d).samples.records).filter((x) => x.record.element !== rec.id);
  if (app(d).sources) {
    app(d).sources = app(d).sources.filter((x) => x.record.element !== rec.id);
    if (!app(d).sources.length) delete app(d).sources;
  }
  return d;
}

/* A many-to-one link: each `from` row points at one `to` row through `field`
   (created when missing, with the target key's type). */
export function addRelationship(doc, { id, from, to, field, name, required = true, description }) {
  let d = clone(doc);
  const src = recordEl(d, from);
  const tgt = recordEl(d, to);
  const relId = id ?? `${src.id}_${field ?? tgt.id}`;
  need(ID.test(relId), "OP_ID", `Relationship id ${relId} must be lower-case`);
  need(!list(mod0(d).relationships).some((r) => r.id === relId), "OP_EXISTS", `Relationship ${relId} already exists`);
  const fname = field ?? `${tgt.id}_id`;
  if (!src.members.some((m) => m.element === fieldId(src.id, fname))) {
    d = addField(d, { record: src.id, field: { name: fname, type: "id", title: humanize(tgt.title ?? tgt.id), required } });
  }
  const m = mod0(d);
  const relName = name ?? relId;
  need(!list(m.relationships).some((r) => r.name === relName), "OP_EXISTS", `A relationship is already named ${relName}; relationship names are unique in the app`);
  (m.relationships ??= []).push({
    id: relId,
    name: relName,
    source: [ref(d, src.id)],
    target: [{ ...ref(d, tgt.id), key: "pk" }],
    sourceMultiplicity: { min: 0, max: "*" },
    targetMultiplicity: { min: required ? 1 : 0, max: 1 },
    targetLifecycle: "independent",
    directed: true,
  });
  app(d).foreignKeys.push({ relationship: relId, field: ref(d, fieldId(src.id, fname)) });
  return d;
}

/* ---------- derived values and access ---------- */

export function addDerived(doc, { id, record, name, title, type = "number", format, expression, description }) {
  const d = clone(doc);
  const rec = recordEl(d, record);
  need(NAME.test(name ?? ""), "OP_FIELD", `Derived name ${name} must be lower-case`);
  const scalar = { number: "decimal", money: "decimal", hours: "decimal", integer: "integer", text: "string", boolean: "boolean", date: "date", datetime: "timestamp" }[type] ?? "decimal";
  const fmt = format ?? { money: "currency", hours: "hours", date: "date", datetime: "datetime", boolean: "text", text: "text" }[type] ?? "number";
  const did = id ?? `${rec.id}_${name}`;
  need(!list(app(d).derived).some((x) => x.id === did), "OP_EXISTS", `Derived value ${did} already exists; to change it, put removeDerived {id: "${did}"} before this addDerived in the same batch`);
  app(d).derived.push({ id: did, record: ref(d, rec.id), name, title: title ?? humanize(name), ...(description ? { description } : {}), scalarType: scalar, format: fmt, expression: rule(expression) });
  return d;
}

export function removeDerived(doc, { id }) {
  const d = clone(doc);
  app(d).derived = list(app(d).derived).filter((x) => x.id !== id);
  return d;
}

export function addAccess(doc, { id, record, roles, when, description }) {
  const d = clone(doc);
  const rec = recordEl(d, record);
  const aid = id ?? `${rec.id}_${roles.join("_")}`;
  app(d).access = list(app(d).access).filter((x) => x.id !== aid);
  app(d).access.push({ id: aid, record: ref(d, rec.id), roles, ...(when ? { when: rule(when) } : {}), ...(description ? { description } : {}) });
  return d;
}

/* ---------- actions ---------- */

const keySelector = (param) => ({ language: "umf.actions.keys", version: "1", expression: JSON.stringify({ entity: param }), references: [{ parameter: param }] });

/* kind: create | update | delete | steps.
   inputs: field names the person (or a binding) supplies, as value parameters.
   set: {field: literal} fixed values. preconditions: [{id, when, message}] in
   umf.app.expr, with params.<id> (the target row for update/delete), user and
   rows() in scope. roles: who may run it.

   A plain create, update or delete is a UMF graph-write recipe. `compute`
   ({field: expression}: values the host works out, e.g. who approved and
   when) and kind "steps" (several changes, or changes to every row a
   condition keeps) need expressions a recipe can't hold, so the action is
   bound to the umf.app handler profile and its steps go in umf.app
   actionSteps (see steps.mjs). */
export function addAction(doc, args) {
  const { kind, compute, record, optional } = args ?? {};
  if (kind === "steps" || (compute && Object.keys(compute).length)) return addStepsAction(doc, args);
  // Optional inputs whose fields every row must have: an update leaves them as they are when they are left
  // out, which a graph-write recipe can only say of a field that may be empty, so the steps carry it out;
  // a create would leave them empty, which can't be.
  const requiredOptional = list(optional).filter((n) => mod0(doc).elements.find((e) => e.id === fieldId(record, n))?.nullability === "required");
  if (kind === "create") need(!requiredOptional.length, "OP_ACTION_OPTIONAL", `Every ${record} needs ${requiredOptional.join(" and ")}, so creating one can't leave ${requiredOptional.length === 1 ? "it" : "them"} empty: make the field optional (updateField with required false), or don't list it in optional`);
  if (kind === "update" && requiredOptional.length) return addStepsAction(doc, args);
  return addRecipeAction(doc, args);
}

function addRecipeAction(doc, { id, name, description, record, kind, target = "target", inputs = [], optional = [], set = {}, preconditions = [], roles, failures = [] }) {
  need(ID.test(id ?? ""), "OP_ID", `Action id ${id} must be lower-case letters, digits, dashes or underscores`);
  need(["create", "update", "delete"].includes(kind), "OP_ACTION_KIND", `Action kind ${kind} must be create, update, delete or steps`);
  need(list(roles).length > 0, "OP_ACTION_ROLES", `Action ${id} needs the roles that may run it`);
  const d = clone(doc);
  const rec = recordEl(d, record);
  const acts = actionsOf(d).actions;
  need(!acts.some((a) => a.id === id), "OP_EXISTS", `Action ${id} already exists; to change it, put removeAction {id: "${id}"} before this one in the same batch`);
  const actionName = name ?? humanize(id);
  need(!acts.some((a) => a.name === actionName), "OP_EXISTS", `Another action is already named "${actionName}"; action names are unique in the app (placements can still label the button differently)`);
  const fieldRef = (n) => {
    need(rec.members.some((m) => m.element === fieldId(rec.id, n)), "OP_FIELD", `${rec.id} has no field ${n}`);
    return ref(d, fieldId(rec.id, n));
  };
  const keyField = rec.keys[0].fields[0].element.split("__")[1];
  const params = [];
  const values = [];
  if (kind !== "create") params.push({ id: target, kind: "entity", target: { ...ref(d, rec.id), key: "pk" }, required: true });
  // A create's key is a required input; the studio runtime mints it when no binding supplies one.
  if (kind === "create") params.push({ id: keyField, kind: "value", field: fieldRef(keyField), required: true });
  for (const n of inputs) {
    if (n === keyField && kind === "create") continue;
    params.push({ id: n, kind: "value", field: fieldRef(n), required: !optional.includes(n) });
    values.push({ field: fieldRef(n), value: { parameter: n } });
  }
  if (kind === "create") values.unshift({ field: fieldRef(keyField), value: { parameter: keyField } });
  for (const [n, v] of Object.entries(set)) {
    const fr = fieldRef(n);
    const fel = mod0(d).elements.find((e) => e.id === fr.element);
    values.push({ field: fr, value: { literal: v === null ? null : toLiteral(v, fel.scalarType) } });
  }
  const writtenFields = [...new Set(values.map((v) => v.field.element))].map((e) => ref(d, e));
  const effects =
    kind === "create"
      ? [{ id: "create", kind: "create", record: ref(d, rec.id), key: "pk", values }]
      : kind === "update"
        ? (need(values.length > 0, "OP_ACTION_EMPTY", `Update action ${id} changes nothing: give inputs or set`), [{ id: "update", kind: "set", entity: { parameter: target }, values }])
        : [{ id: "delete", kind: "delete", entity: { parameter: target } }];
  const conditionFailures = preconditions.map((p) => ({ code: (p.code ?? p.id).toUpperCase().replace(/[^A-Z0-9]+/g, "_"), message: p.message, retryable: false }));
  const usesOptional = params.some((p) => p.kind === "value" && p.required === false);
  acts.push({
    id,
    name: actionName,
    description: description ?? actionName,
    parameters: params,
    outputs: [],
    preconditions: preconditions.map((p) => ({
      id: p.id,
      rule: rule(p.when, kind === "create" ? [] : [{ parameter: target }]),
      failure: { code: conditionFailures[preconditions.indexOf(p)].code, message: p.message },
    })),
    postconditions: [],
    failures: [...conditionFailures, ...failures.map((f) => ({ code: f.code, message: f.message, retryable: !!f.retryable }))],
    reads: [],
    writes: [
      {
        id: `${rec.id}-write`,
        record: ref(d, rec.id),
        selector: kind === "create"
          ? { language: "umf.actions.keys", version: "1", expression: JSON.stringify({ key: "pk", components: [{ input: keyField }] }), references: [{ parameter: keyField }] }
          : keySelector(target),
        maxEntities: 1,
        fields: kind === "delete" ? [] : writtenFields,
        relationships: [],
        create: kind === "create",
        delete: kind === "delete",
      },
    ],
    binding: { kind: "recipe", profile: { id: "graph-write", version: usesOptional ? "2" : "1" }, effects },
    authorization: { kind: "roles", profile: { id: "umf.app.roles", version: "1" }, roles },
    attribution: { subject: "person-required" },
    atomicity: "single-store",
    idempotency: "caller-key-optional",
    result: { identities: "created-and-changed", version: "store-opaque", receipt: "read-at-least" },
  });
  return d;
}

/* The parameters an expression tree reads as params.<id>, as UMF rule references. */
function paramReferences(tree, paramIds) {
  const out = new Set();
  const walk = (n) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== "object") return;
    for (const [op, v] of Object.entries(n)) {
      if (op === "var") {
        const path = Array.isArray(v) ? v[0] : v;
        const m = typeof path === "string" ? /^params?\.([^.]+)/.exec(path) : null;
        if (m && paramIds.has(m[1])) out.add(m[1]);
      }
      walk(v);
    }
  };
  walk(tree);
  return [...out].map((parameter) => ({ parameter }));
}

/* An action carried out by umf.app steps: kind "steps" with `steps`, or a
   create or update with `compute`. Its umf.actions declaration is complete
   (parameters, conditions, failures, frames that bound every step, role
   authorization) and its binding is the umf.app handler profile. */
function addStepsAction(doc, { id, name, description, record, kind, target, inputs = [], optional = [], set = {}, compute = {}, steps, preconditions = [], roles, failures = [] }) {
  need(ID.test(id ?? ""), "OP_ID", `Action id ${id} must be lower-case letters, digits, dashes or underscores`);
  need(["create", "update", "steps"].includes(kind), "OP_ACTION_KIND", `compute works out values for a create or an update; a ${kind} has none (use kind steps)`);
  need(list(roles).length > 0, "OP_ACTION_ROLES", `Action ${id} needs the roles that may run it`);
  const d = clone(doc);
  const rec = recordEl(d, record);
  const acts = actionsOf(d).actions;
  need(!acts.some((a) => a.id === id), "OP_EXISTS", `Action ${id} already exists; to change it, put removeAction {id: "${id}"} before this one in the same batch`);
  const actionName = name ?? humanize(id);
  need(!acts.some((a) => a.name === actionName), "OP_EXISTS", `Another action is already named "${actionName}"; action names are unique in the app (placements can still label the button differently)`);
  const recByName = (n) => recordEl(d, n);
  const fieldOf = (recEl, n) => {
    need(recEl.members.some((m) => m.element === fieldId(recEl.id, n)), "OP_FIELD", `${recEl.id} has no field ${n}`);
    return mod0(d).elements.find((e) => e.id === fieldId(recEl.id, n));
  };

  // Parameters: the row it acts on (update, or steps with a target), then its inputs.
  const rowParam = kind === "update" ? (target ?? "target") : kind === "steps" ? target : undefined;
  const params = [];
  if (rowParam) params.push({ id: rowParam, kind: "entity", target: { ...ref(d, rec.id), key: "pk" }, required: true });
  for (const input of inputs) {
    const [r, f] = String(input).includes(".") ? String(input).split(".") : [rec.id, String(input)];
    const recEl = recByName(r);
    const fel = fieldOf(recEl, f);
    need(!params.some((p) => p.id === f), "OP_PARAM", `Two inputs are named ${f}; inputs are named by their field`);
    params.push({ id: f, kind: "value", field: ref(d, fel.id), required: !optional.includes(f) });
  }
  const paramIds = new Set(params.map((p) => p.id));
  const toRule = (tree, what) => {
    need(tree !== undefined, "OP_EXPR", `${what} needs an expression`);
    return rule(tree, paramReferences(tree, paramIds));
  };

  // The steps, as given, or the one step a create or update with compute makes.
  let given = list(steps);
  if (kind !== "steps") {
    need(!given.length, "OP_ACTION_STEPS", `steps are for kind steps; a ${kind} with compute makes its one step itself`);
    const values = {};
    for (const n of inputs) { const f = String(n).split(".").pop(); values[f] = { var: `params.${f}` }; }
    for (const [f, v] of Object.entries(set ?? {})) values[f] = v;
    for (const [f, v] of Object.entries(compute ?? {})) values[f] = v;
    given = [{ id: kind, do: kind, record: rec.id, ...(kind === "update" ? { row: rowParam } : {}), values }];
  }
  need(given.length > 0 && given.length <= 16, "OP_ACTION_STEPS", `Action ${id} needs between 1 and 16 steps`);

  const { steps: out, writes, reads } = buildSteps(d, rec, given, params);

  const conditionFailures = preconditions.map((p) => ({ code: (p.code ?? p.id).toUpperCase().replace(/[^A-Z0-9]+/g, "_"), message: p.message, retryable: false }));
  acts.push({
    id,
    name: actionName,
    description: description ?? actionName,
    parameters: params,
    outputs: [],
    preconditions: preconditions.map((p, i) => ({ id: p.id, rule: toRule(p.when, `Precondition ${p.id}`), failure: { code: conditionFailures[i].code, message: p.message } })),
    postconditions: [],
    failures: [...conditionFailures, ...STEP_FAILURES.map((f) => ({ ...f })), ...failures.map((f) => ({ code: f.code, message: f.message, retryable: !!f.retryable }))],
    reads,
    writes,
    binding: { kind: "handler", profile: { ...STEPS_PROFILE }, handler: { id: stepsHandlerId(id), version: "1" } },
    authorization: { kind: "roles", profile: { id: "umf.app.roles", version: "1" }, roles },
    attribution: attributionFor(d, id),
    atomicity: "single-store",
    idempotency: "caller-key-optional",
    result: { identities: "created-and-changed", version: "store-opaque", receipt: "read-at-least" },
  });
  const all = (app(d).actionSteps = list(app(d).actionSteps).filter((x) => x.action !== id));
  all.push({ action: id, steps: out });
  return d;
}

/* The umf.app steps described by `given` ({id, do, record, row, from, where,
   values} each), with the write and read frames that bound them for an
   action. `params` are the action's parameters ([] for a data step). */
function buildSteps(d, rec, given, params) {
  const paramIds = new Set(params.map((p) => p.id));
  const toRule = (tree, what) => {
    need(tree !== undefined, "OP_EXPR", `${what} needs an expression`);
    return rule(tree, paramReferences(tree, paramIds));
  };
  const recByName = (n) => recordEl(d, n);
  const fieldOf = (recEl, n) => {
    need(recEl.members.some((m) => m.element === fieldId(recEl.id, n)), "OP_FIELD", `${recEl.id} has no field ${n}`);
    return mod0(d).elements.find((e) => e.id === fieldId(recEl.id, n));
  };
  const stepIds = new Set();
  const creates = new Set();
  const out = [];
  const writes = [];
  const reads = [];
  for (const [i, s] of given.entries()) {
    const sid = s.id ?? `step-${i + 1}`;
    need(ID.test(sid), "OP_ID", `Step id ${sid} must be lower-case letters, digits, dashes or underscores`);
    need(!stepIds.has(sid), "OP_ACTION_STEPS", `Two steps are called ${sid}`);
    stepIds.add(sid);
    const doKind = s.do ?? s.kind;
    need(["create", "update", "delete", "notify"].includes(doKind), "OP_ACTION_STEPS", `Step ${sid} must do create, update, delete or notify, not ${doKind}`);
    const srec = recByName(s.record ?? rec?.id);
    const step = { id: sid, kind: doKind, record: ref(d, srec.id) };
    let many = false;
    if (doKind === "create") {
      need(!s.row, "OP_ACTION_STEPS", `Step ${sid} creates rows; row is for an update or delete`);
      if (s.from) {
        const from = recByName(s.from);
        step.from = ref(d, from.id);
        step.where = toRule(s.where ?? true, `Step ${sid}'s where`);
        many = true;
        reads.push({ id: `${sid}-read`, record: ref(d, from.id), selector: step.where, maxEntities: MAX_STEP_ROWS, fields: [], relationships: [], create: false, delete: false });
      } else need(s.where === undefined, "OP_ACTION_STEPS", `Step ${sid} has a where but no from: a create makes one row, or one for each row of from that where keeps`);
      creates.add(sid);
    } else {
      need(!s.from, "OP_ACTION_STEPS", `Step ${sid}: from is for a create that copies rows`);
      need(!!s.row !== (s.where !== undefined), "OP_ACTION_STEPS", `Step ${sid} ${doKind === "notify" ? "notifies about" : `${doKind}s`} either one row (row: a row parameter, or an earlier create step) or every row its where keeps, not both or neither`);
      if (s.row) {
        if (paramIds.has(s.row)) {
          const prm = params.find((p) => p.id === s.row);
          need(prm.kind === "entity" && prm.target.element === srec.id, "OP_ACTION_STEPS", `Step ${sid}'s row ${s.row} is not a ${srec.id} row parameter`);
          step.row = { parameter: s.row };
        } else {
          need(creates.has(s.row), "OP_ACTION_STEPS", `Step ${sid}'s row ${s.row} is neither a row parameter (${[...params].filter((p) => p.kind === "entity").map((p) => p.id).join(", ") || "none"}) nor an earlier create step`);
          step.row = { created: s.row };
        }
      } else {
        step.where = toRule(s.where, `Step ${sid}'s where`);
        many = true;
      }
    }
    if (doKind === "notify") {
      // A message for each row the step keeps, sent once the action's changes are saved.
      const t = templateOf(app(d), s.channel, s.template);
      need(t, "OP_NOTIFY", `Step ${sid} sends ${s.template ?? "a template"} on channel ${s.channel ?? "?"}, which ${list(app(d).channels).some((c) => c.id === s.channel) ? `has templates ${list(list(app(d).channels).find((c) => c.id === s.channel).templates).map((x) => x.id).join(", ")}` : `doesn't exist (channels: ${list(app(d).channels).map((c) => c.id).join(", ") || "none yet: add one with putChannel"})`}`);
      const given = Object.entries(s.values ?? {});
      need(given.length <= MAX_VALUES, "OP_NOTIFY", `Step ${sid} gives ${given.length} values; a message takes at most ${MAX_VALUES}`);
      const missing = placeholders(`${t.subject ?? ""} ${t.text}`).filter((n) => !given.some(([k]) => k === n));
      need(!missing.length, "OP_NOTIFY", `Step ${sid}'s template ${t.id} uses ${missing.map((n) => `$${n}`).join(", ")}; give ${missing.length === 1 ? "it" : "them"} in values`);
      step.notify = {
        channel: s.channel,
        template: s.template,
        to: toRule(s.to, `Step ${sid}'s to`),
        ...(given.length ? { values: given.map(([n, v]) => ({ name: n, value: toRule(v, `Step ${sid}'s ${n}`) })) } : {}),
      };
      out.push(step);
      reads.push({ id: `${sid}-read`, record: ref(d, srec.id), selector: step.row?.parameter ? keySelector(step.row.parameter) : step.where ?? rule({ var: `created.${step.row?.created}` }, []), maxEntities: many ? MAX_STEP_ROWS : 1, fields: [], relationships: [], create: false, delete: false });
      continue;
    }
    const entries = Object.entries(s.values ?? {});
    if (doKind === "delete") need(!entries.length, "OP_ACTION_STEPS", `Step ${sid} deletes rows; it sets no values`);
    if (doKind === "update") need(entries.length > 0, "OP_ACTION_EMPTY", `Step ${sid} updates rows but sets nothing`);
    if (entries.length) {
      step.values = entries.map(([f, v]) => {
        const fel = fieldOf(srec, f);
        return { field: ref(d, fel.id), value: toRule(v, `${srec.id}.${f}`) };
      });
    }
    out.push(step);
    writes.push({
      id: `${sid}-write`,
      record: ref(d, srec.id),
      // UMF's keys/1 selects one row by a parameter; any other bound is a umf.app.expr selector the
      // studio's engine interprets (UMF keeps it as unchecked, which the app profile accepts).
      selector: step.row?.parameter ? keySelector(step.row.parameter)
        : step.where && doKind !== "create" ? step.where
          : rule({ var: `created.${step.row?.created ?? sid}` }, []),
      maxEntities: many ? MAX_STEP_ROWS : 1,
      fields: doKind === "delete" ? [] : list(step.values).map((v) => v.field),
      relationships: [],
      create: doKind === "create",
      delete: doKind === "delete",
    });
  }

  return { steps: out, writes, reads };
}

export function removeAction(doc, { id }) {
  const d = clone(doc);
  actionsOf(d).actions = actionsOf(d).actions.filter((a) => a.id !== id);
  if (app(d).actionSteps) {
    app(d).actionSteps = app(d).actionSteps.filter((x) => x.action !== id);
    if (!app(d).actionSteps.length) delete app(d).actionSteps;
  }
  return d;
}

/* ---------- screens and navigation ---------- */

export function putScreen(doc, screen) {
  need(ID.test(screen?.id ?? ""), "OP_ID", `Screen id ${screen?.id} must be lower-case`);
  const d = clone(doc);
  const s = ux(d).screens;
  const i = s.findIndex((x) => x.id === screen.id);
  if (i >= 0) s[i] = screen;
  else s.push(screen);
  return d;
}

export function removeScreen(doc, { id }) {
  const d = clone(doc);
  ux(d).screens = ux(d).screens.filter((s) => s.id !== id);
  ux(d).shell.navigation = ux(d).shell.navigation.filter((n) => n.screen !== id);
  if (ux(d).shell.home) ux(d).shell.home = ux(d).shell.home.filter((h) => h.screen !== id);
  return d;
}

export function setNavigation(doc, { navigation, home }) {
  const d = clone(doc);
  if (navigation) ux(d).shell.navigation = navigation;
  if (home) ux(d).shell.home = home;
  return d;
}

/* ---------- data catalog sources ---------- */

/* The field type a catalog column reads as, from its type and name. */
export function fieldTypeOfColumn(column) {
  const t = String(column.type ?? "STRING").toUpperCase().replace(/\(.*$/, "");
  const n = String(column.name ?? "").toLowerCase();
  if (["INT", "INTEGER", "LONG", "BIGINT", "SHORT", "SMALLINT", "BYTE", "TINYINT"].includes(t)) return "integer";
  if (["DECIMAL", "NUMERIC", "DOUBLE", "FLOAT", "REAL"].includes(t)) {
    if (/hours?$/.test(n)) return "hours";
    if (/(amount|budget|rate|price|fee|salary|total|cost|revenue|value|balance|paid)/.test(n)) return "money";
    return "number";
  }
  if (t === "BOOLEAN") return "boolean";
  if (t === "DATE") return "date";
  if (t === "TIMESTAMP" || t === "TIMESTAMP_NTZ") return "datetime";
  if (/email/.test(n)) return "email";
  if (list(column.values).length) return "choice";
  return "text";
}

const columnFieldName = (c) => {
  let n = String(c).toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  if (!/^[a-z]/.test(n)) n = `c_${n}`;
  return n.slice(0, 41);
};

/* Bind a record to a table in the organisation's data catalog. The record is
   created from the table's columns (the studio's server reads them from the
   catalog, as the person, before this runs), has no table of its own and no
   samples: its rows are the catalog's, read and changed as the signed-in
   person under the catalog's grants, row filters and column masks. */
export function addSource(doc, { asset, access = "read", record, title, description, key, columns = [], limit }) {
  need(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(asset ?? ""), "OP_SOURCE", `Catalog asset ${asset} must be a full name: catalog.schema.table`);
  need(["read", "change"].includes(access), "OP_SOURCE", `Access ${access} must be read or change`);
  need(list(columns).length > 0, "OP_SOURCE_COLUMNS", `The catalog's columns for ${asset} are needed; the studio reads them when it applies this operation`);
  const recId = record ?? columnFieldName(asset.split(".")[2]);
  need(!list(app(doc).sources).some((s) => s.asset.toLowerCase() === asset.toLowerCase()), "OP_EXISTS", `${asset} is already a source of this app`);
  const mapping = {};
  const fields = columns.map((c) => {
    const name = columnFieldName(c.name);
    if (name !== c.name) mapping[name] = c.name;
    return {
      name,
      type: c.name === key && fieldTypeOfColumn(c) === "text" ? "id" : fieldTypeOfColumn(c),
      title: c.title ?? humanize(name),
      ...(c.description ? { description: c.description } : {}),
      required: c.nullable === false || c.name === key,
      ...(list(c.values).length ? { values: c.values } : {}),
    };
  });
  const keyName = key ? columnFieldName(key) : fields[0].name;
  let d = addRecord(doc, { id: recId, title: title ?? humanize(recId.replace(/s$/, "")), description: description ?? `Rows of ${asset} in the data catalog`, fields, key: keyName });
  const a = app(d);
  (a.sources ??= []).push({
    id: `${recId}-source`.replace(/_/g, "-"),
    record: ref(d, recId),
    asset,
    access,
    ...(limit ? { limit } : {}),
    ...(Object.keys(mapping).length ? { columns: mapping } : {}),
  });
  a.samples.records = list(a.samples.records).filter((x) => x.record.element !== recId);
  return d;
}

/* Stop using a catalog table: the record and everything that uses it go too. */
export function removeSource(doc, { record }) {
  let d = clone(doc);
  const rec = recordEl(d, record);
  need(list(app(d).sources).some((s) => s.record.element === rec.id), "OP_SOURCE", `${rec.id} is not a catalog source`);
  app(d).sources = list(app(d).sources).filter((s) => s.record.element !== rec.id);
  if (!app(d).sources.length) delete app(d).sources;
  d = removeRecord(d, { id: rec.id });
  return d;
}

/* Change what the app asks of a source: read, or read and change. */
export function setSourceAccess(doc, { record, access, limit }) {
  const d = clone(doc);
  const s = list(app(d).sources).find((x) => x.record.element === record);
  need(s, "OP_SOURCE", `${record} is not a catalog source`);
  if (access) { need(["read", "change"].includes(access), "OP_SOURCE", `Access ${access} must be read or change`); s.access = access; }
  if (limit) s.limit = limit;
  return d;
}

/* ---------- samples ---------- */

export function setSamples(doc, { record, rows }) {
  const d = clone(doc);
  const rec = recordEl(d, record);
  need(!list(app(d).sources).some((x) => x.record.element === rec.id), "OP_SOURCE_SAMPLES", `${rec.id} reads its rows from the data catalog, so it has no sample rows`);
  const s = app(d).samples;
  s.records = list(s.records).filter((x) => x.record.element !== rec.id);
  s.records.push({ record: ref(d, rec.id), rows });
  return d;
}

export function setIdentities(doc, { identities, record, clock }) {
  const d = clone(doc);
  if (identities) app(d).samples.identities = identities;
  if (record) app(d).identity = { record: ref(d, recordEl(d, record).id) };
  if (clock) app(d).samples.clock = clock;
  return d;
}

/* ---------- connections (umf.connect) ---------- */

const connectOf = (doc) => {
  doc.vocabularies["umf.connect"] ??= { version: "0.1.0" };
  return (doc.extensions["umf.connect"] ??= {});
};
const tidyConnect = (doc) => {
  const c = doc.extensions["umf.connect"];
  if (!c) return;
  for (const k of ["secrets", "connections", "imports", "asks"]) if (Array.isArray(c[k]) && !c[k].length) delete c[k];
  if (!Object.keys(c).length) {
    delete doc.extensions["umf.connect"];
    delete doc.vocabularies["umf.connect"];
  }
};
const putById = (arr, item) => {
  const at = arr.findIndex((x) => x.id === item.id);
  if (at >= 0) arr[at] = item;
  else arr.push(item);
  return arr;
};
/* A request value: a literal, or {expr: tree} for a rule computed per request. */
const toValue = (v) => {
  if (v && typeof v === "object" && !Array.isArray(v) && "expr" in v && Object.keys(v).length === 1) return rule(v.expr);
  if (Array.isArray(v)) return v.map(toValue);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toValue(x)]));
  return v;
};
const values = (o) => (o ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, toValue(v)])) : undefined);

export function putSecret(doc, { id, title, description, required }) {
  need(ID.test(id ?? ""), "OP_ID", `Secret id ${id} must be lower-case letters, digits, dashes or underscores`);
  const d = clone(doc);
  const c = connectOf(d);
  c.secrets = putById(list(c.secrets), { id, title: title ?? humanize(id), ...(description ? { description } : {}), ...(required === false ? { required: false } : {}) });
  return d;
}

export function removeSecret(doc, { id }) {
  const d = clone(doc);
  const c = connectOf(d);
  c.secrets = list(c.secrets).filter((x) => x.id !== id);
  tidyConnect(d);
  return d;
}

export function putConnection(doc, { id, title, description, baseUrl, auth = { kind: "none" }, headers, timeoutMs, operations }) {
  need(ID.test(id ?? ""), "OP_ID", `Connection id ${id} must be lower-case letters, digits, dashes or underscores`);
  need(list(operations).length > 0, "OP_CONNECTION_EMPTY", `Connection ${id} needs at least one operation`);
  const d = clone(doc);
  const c = connectOf(d);
  const ops = list(operations).map((o) => {
    need(ID.test(o?.id ?? ""), "OP_ID", `Operation id ${o?.id} must be lower-case`);
    return {
      id: o.id,
      ...(o.title ? { title: o.title } : {}),
      method: o.method ?? "GET",
      path: o.path ?? "",
      ...(o.pathParams ? { pathParams: values(o.pathParams) } : {}),
      ...(o.query ? { query: values(o.query) } : {}),
      ...(o.headers ? { headers: values(o.headers) } : {}),
      ...(o.body !== undefined ? { body: toValue(o.body) } : {}),
      ...(o.items !== undefined ? { items: o.items } : {}),
      ...(o.each !== undefined ? { each: o.each?.language ? o.each : rule(o.each?.expr ?? o.each) } : {}),
      ...(o.paging ? { paging: o.paging } : {}),
      ...(o.sample ? { sample: o.sample } : {}),
    };
  });
  c.connections = putById(list(c.connections), { id, title: title ?? humanize(id), ...(description ? { description } : {}), baseUrl, auth, ...(headers ? { headers } : {}), ...(timeoutMs ? { timeoutMs } : {}), operations: ops });
  return d;
}

/* A ready-made connection to a well-known service (services.mjs): its secrets
   and its connection, with the app's own values (which repositories, whose
   login, which dates) put into its operations. signIn: person (each person's
   own account) or app (installed in the organisation, for schedules). */
export function useService(doc, { service, signIn = "person", id, title, baseUrl, values = {}, operations }) {
  const s = SERVICES[service];
  need(s, "OP_SERVICE", `There is no ready-made service ${service}; there are ${Object.keys(SERVICES).join(", ")}`);
  const kind = s[signIn];
  need(kind, "OP_SERVICE", `${s.title} has no ${signIn} sign-in; it has ${["person", "app"].filter((k) => s[k]).join(" and ")}`);
  let ops = kind.connection.operations;
  if (operations) {
    const unknown = list(operations).filter((o) => !ops.some((x) => x.id === o));
    need(!unknown.length, "OP_SERVICE", `${s.title} has no operation ${unknown.join(", ")}; it has ${ops.map((o) => o.id).join(", ")}`);
    ops = ops.filter((o) => operations.includes(o.id));
  }
  for (const k of Object.keys(values ?? {})) need(k in (s.values ?? {}), "OP_SERVICE", `${s.title} takes no value ${k}; it takes ${Object.keys(s.values ?? {}).join(", ")}`);
  const vals = {};
  for (const [k, spec] of Object.entries(s.values ?? {})) vals[k] = values?.[k] !== undefined ? (values[k]?.expr ?? values[k]) : spec.default;
  const uses = (node, out = new Set()) => {
    if (Array.isArray(node)) node.forEach((x) => uses(x, out));
    else if (node && typeof node === "object") { if ("$value" in node) out.add(node.$value); else Object.values(node).forEach((x) => uses(x, out)); }
    return out;
  };
  for (const o of ops) for (const k of uses(o)) need(vals[k] != null, "OP_SERVICE_VALUE", `${s.title}'s ${o.id} needs values.${k}: ${s.values[k].description} (or leave ${o.id} out with operations)`);
  let d = doc;
  const have = new Set(list(doc.extensions?.["umf.connect"]?.secrets).map((x) => x.id));
  for (const sec of kind.secrets) if (!have.has(sec.id)) d = putSecret(d, sec);
  let auth = structuredClone(kind.connection.auth);
  if (baseUrl) {
    // A self-managed install: its sign-in lives on its own host too.
    const from = new URL(kind.connection.baseUrl).origin, to = new URL(baseUrl).origin;
    for (const k of ["authorizeUrl", "tokenUrl"]) if (auth[k]?.startsWith(from)) auth[k] = to + auth[k].slice(from.length);
    if (auth.exchange?.url?.startsWith(from)) auth.exchange.url = to + auth.exchange.url.slice(from.length);
  }
  return putConnection(d, { id: id ?? service, title: title ?? kind.connection.title, description: `${s.description}${s.setup?.[signIn] ? ` To set it up: ${s.setup[signIn]}` : ""}`.slice(0, 2000), baseUrl: baseUrl ?? kind.connection.baseUrl, auth, ...(kind.connection.headers ? { headers: kind.connection.headers } : {}), operations: fillValues(ops, vals) });
}

export function removeConnection(doc, { id }) {
  const d = clone(doc);
  const c = connectOf(d);
  need(!list(c.imports).some((i) => i.connection === id), "OP_IN_USE", `Connection ${id} is used by an import; remove the import first`);
  need(![...actionsOf(d).actions].some((a) => a.binding?.kind === "handler" && String(a.binding.handler?.id).startsWith(`call:${id}.`)), "OP_IN_USE", `Connection ${id} is called by an action; remove the action first`);
  c.connections = list(c.connections).filter((x) => x.id !== id);
  tidyConnect(d);
  return d;
}

export function putImport(doc, { id, title, description, connection, operation, file, record, key, map, where, mode }) {
  need(ID.test(id ?? ""), "OP_ID", `Import id ${id} must be lower-case letters, digits, dashes or underscores`);
  need(map && typeof map === "object" && Object.keys(map).length, "OP_IMPORT_MAP", `Import ${id} needs a map of fields to expressions`);
  need(!!file !== !!(connection || operation), "OP_IMPORT_SOURCE", `Import ${id} reads either a file or a connection's operation, not both`);
  need(!!file || (connection && operation), "OP_IMPORT_SOURCE", `Import ${id} needs a connection and operation, or a file`);
  const fileSpec = file
    ? {
        formats: list(file.formats).length ? [...new Set(file.formats)] : ["csv"],
        ...(file.title ? { title: file.title } : {}),
        ...(file.timezone ? { timezone: file.timezone } : {}),
        ...(file.range ? { range: Object.fromEntries(Object.entries(file.range).filter(([, v]) => v != null).map(([k, v]) => [k, rule(v)])) } : {}),
        ...(file.items ? { items: file.items } : {}),
      }
    : null;
  const d = clone(doc);
  const rec = recordEl(d, record);
  const c = connectOf(d);
  c.imports = putById(list(c.imports), {
    id, title: title ?? humanize(id), ...(description ? { description } : {}), ...(fileSpec ? { file: fileSpec } : { connection, operation }), record: ref(d, rec.id), key: key ?? rec.keys[0].fields[0].element.split("__")[1],
    map: Object.fromEntries(Object.entries(map).map(([k, v]) => [k, rule(v)])), ...(where !== undefined ? { where: rule(where) } : {}), ...(mode ? { mode } : {}),
  });
  return d;
}

export function removeImport(doc, { id }) {
  const d = clone(doc);
  need(![...actionsOf(d).actions].some((a) => a.binding?.kind === "handler" && a.binding.handler?.id === `import:${id}`), "OP_IN_USE", `Import ${id} is run by an action; remove the action first`);
  const c = connectOf(d);
  c.imports = list(c.imports).filter((x) => x.id !== id);
  tidyConnect(d);
  return d;
}

/* An AI step (umf.connect asks): which rows of `record` it asks the host's AI
   model about, what the model is told about each (input) and once (context),
   what it answers (typed; a choice lists its values), past rows to learn from
   (examples), which fields the answers fill in (write), and what it answers on
   sample data (sample). Values are expressions ({expr} not needed: every
   value here is a rule). An action runs it with run ask:<id>. */
export function putAsk(doc, { id, title, description, record, where, limit, instructions, context, input, answer, write, examples, sample }) {
  need(ID.test(id ?? ""), "OP_ID", `Ask id ${id} must be lower-case letters, digits, dashes or underscores`);
  need(typeof instructions === "string" && instructions.trim(), "OP_ASK", `Ask ${id} needs instructions: what the model is asked to do`);
  need(input && typeof input === "object" && Object.keys(input).length, "OP_ASK", `Ask ${id} needs input: what the model is told about each row`);
  need(answer && typeof answer === "object" && Object.keys(answer).length, "OP_ASK", `Ask ${id} needs answer: what the model answers`);
  need(write && typeof write === "object" && Object.keys(write).length, "OP_ASK", `Ask ${id} needs write: which fields the answers fill in`);
  const d = clone(doc);
  const rec = recordEl(d, record);
  const rules = (o) => (o ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, rule(v)])) : undefined);
  const c = connectOf(d);
  c.asks = putById(list(c.asks), {
    id, title: title ?? humanize(id), ...(description ? { description } : {}), record: ref(d, rec.id),
    ...(where !== undefined ? { where: rule(where) } : {}), ...(limit ? { limit } : {}),
    instructions: instructions.trim(),
    ...(context ? { context: rules(context) } : {}),
    input: rules(input),
    answer: Object.fromEntries(Object.entries(answer).map(([k, a]) => [k, { type: a?.type ?? "text", ...(a?.description ? { description: a.description } : {}), ...(a?.choices !== undefined ? { choices: rule(a.choices) } : {}) }])),
    write: rules(write),
    ...(examples ? { examples: { ...(examples.where !== undefined ? { where: rule(examples.where) } : {}), ...(examples.limit !== undefined ? { limit: examples.limit } : {}), answer: rules(examples.answer ?? {}) } } : {}),
    ...(sample ? { sample: { answer: rules(sample.answer ?? sample) } } : {}),
  });
  return d;
}

export function removeAsk(doc, { id }) {
  const d = clone(doc);
  need(![...actionsOf(d).actions].some((a) => a.binding?.kind === "handler" && a.binding.handler?.id === `ask:${id}`), "OP_IN_USE", `Ask ${id} is run by an action; remove the action first`);
  const c = connectOf(d);
  c.asks = list(c.asks).filter((x) => x.id !== id);
  tidyConnect(d);
  return d;
}

/* An action that runs a connection: an import (import:<id>) or a call
   (call:<connection>.<operation>). Its inputs are fields of `record` (their
   types type the parameters); the request's rules read them as params.<name>.
   Authorization and preconditions are those of any action. */
export function addConnectorAction(doc, { id, name, description, record, run, inputs = [], optional = [], preconditions = [], roles }) {
  need(ID.test(id ?? ""), "OP_ID", `Action id ${id} must be lower-case letters, digits, dashes or underscores`);
  need(list(roles).length > 0, "OP_ACTION_ROLES", `Action ${id} needs the roles that may run it`);
  need(/^(import:[a-z][a-z0-9_-]*|ask:[a-z][a-z0-9_-]*|call:[a-z][a-z0-9_-]*\.[a-z][a-z0-9_-]*)$/.test(run ?? ""), "OP_ACTION_RUN", `run must be import:<import id>, ask:<ask id> or call:<connection>.<operation>, not ${run}`);
  const d = clone(doc);
  const rec = recordEl(d, record);
  const acts = actionsOf(d).actions;
  need(!acts.some((a) => a.id === id), "OP_EXISTS", `Action ${id} already exists; to change it, put removeAction {id: "${id}"} before this one in the same batch`);
  const actionName = name ?? humanize(id);
  need(!acts.some((a) => a.name === actionName), "OP_EXISTS", `Another action is already named "${actionName}"`);
  const params = inputs.map((n) => {
    need(rec.members.some((m) => m.element === fieldId(rec.id, n)), "OP_FIELD", `${rec.id} has no field ${n}`);
    return { id: n, kind: "value", field: ref(d, fieldId(rec.id, n)), required: !optional.includes(n) };
  });
  const imp = run.startsWith("import:") ? list(d.extensions["umf.connect"]?.imports).find((i) => i.id === run.slice(7)) : null;
  const target = imp ? mod0(d).elements.find((e) => e.kind === "record" && e.id === imp.record.element) : null;
  const ask = run.startsWith("ask:") ? list(d.extensions["umf.connect"]?.asks).find((a) => a.id === run.slice(4)) : null;
  need(!run.startsWith("ask:") || ask, "OP_ACTION_RUN", `There is no ask ${run.slice(4)}; add it with putAsk first`);
  const asked = ask ? mod0(d).elements.find((e) => e.kind === "record" && e.id === ask.record.element) : null;
  const conditionFailures = preconditions.map((p) => ({ code: (p.code ?? p.id).toUpperCase().replace(/[^A-Z0-9]+/g, "_"), message: p.message, retryable: false }));
  acts.push({
    id,
    name: actionName,
    description: description ?? actionName,
    parameters: params,
    outputs: [],
    preconditions: preconditions.map((p, i) => ({ id: p.id, rule: rule(p.when), failure: { code: conditionFailures[i].code, message: p.message } })),
    postconditions: [],
    failures: [
      ...conditionFailures,
      { code: "CONNECTOR_UNBOUND", message: "The service is not set up for this app on this host", retryable: false },
      { code: "CONNECTOR_FAILED", message: "The service refused or could not be reached", retryable: true },
      { code: "CONNECTOR_NO_SAMPLE", message: "The service has no sample answer to run on sample data", retryable: false },
      ...(ask ? [
        { code: "ASK_UNBOUND", message: "The AI model is not set up on this host", retryable: false },
        { code: "ASK_FAILED", message: "The AI model didn't answer", retryable: true },
        { code: "ASK_BUDGET", message: "The AI model's budget for now is spent", retryable: true },
        { code: "ASK_NO_SAMPLE", message: "The AI step has no sample answer to run on sample data", retryable: false },
      ] : []),
      ...(imp?.file ? [
        { code: "FILE_INVALID", message: "The file can't be read as this import takes it", retryable: false },
        { code: "FILE_TOO_LARGE", message: "Too many items for one run; the app sends a large file in parts", retryable: false },
      ] : []),
    ],
    reads: [],
    writes: target
      ? [{ id: `${target.id}-import`, record: ref(d, target.id), selector: params.length ? { language: "umf.actions.keys", version: "1", expression: JSON.stringify({ any: true }), references: [] } : rule(true, []), maxEntities: 256, fields: Object.keys(imp.map).map((f) => ref(d, fieldId(target.id, f))), relationships: [], create: true, delete: false }]
      : asked
        ? [{ id: `${asked.id}-ask`, record: ref(d, asked.id), selector: ask.where ?? rule(true, []), maxEntities: 50, fields: Object.keys(ask.write).map((f) => ref(d, fieldId(asked.id, f))), relationships: [], create: false, delete: false }]
        : [],
    binding: { kind: "handler", profile: { id: "umf.connect", version: "0.1.0" }, handler: { id: run, version: "1" } },
    authorization: { kind: "roles", profile: { id: "umf.app.roles", version: "1" }, roles },
    attribution: { subject: "person-required" },
    atomicity: "single-store",
    idempotency: "caller-key-optional",
    result: { identities: "created-and-changed", version: "store-opaque", receipt: "read-at-least" },
  });
  return d;
}

/* ---------- checks ---------- */

/* A check: how the app must behave, as steps on its sample data. Each step
   runs as a sample person ("as") and either runs an action (action, params,
   bind: {param: expression}, outcome: ok | refused | a failure code) or
   asserts an expression (assert). Replaces a check with the same id. */
export function putCheck(doc, { id, title, description, clock, steps }) {
  need(ID.test(id ?? ""), "OP_ID", `Check id ${id} must be lower-case letters, digits, dashes or underscores`);
  need(list(steps).length > 0, "OP_CHECK_EMPTY", `Check ${id} needs at least one step`);
  const d = clone(doc);
  const out = list(steps).map((s, i) => {
    need(typeof s?.as === "string" && s.as, "OP_CHECK_STEP", `Check ${id} step ${i + 1} needs the sample person it runs as`);
    need(!!s.action !== (s.assert !== undefined), "OP_CHECK_STEP", `Check ${id} step ${i + 1} runs an action or asserts an expression, not both`);
    if (s.assert !== undefined) return { as: s.as, ...(s.note ? { note: s.note } : {}), assert: rule(s.assert) };
    return {
      as: s.as,
      ...(s.note ? { note: s.note } : {}),
      action: s.action,
      ...(s.params && Object.keys(s.params).length ? { params: s.params } : {}),
      ...(s.bind && Object.keys(s.bind).length ? { bind: Object.fromEntries(Object.entries(s.bind).map(([k, v]) => [k, rule(v)])) } : {}),
      ...(s.outcome && s.outcome !== "ok" ? { outcome: s.outcome } : {}),
      ...(Number.isInteger(s.notified) ? { notified: s.notified } : {}),
    };
  });
  const checks = (app(d).checks = list(app(d).checks));
  const at = checks.findIndex((c) => c.id === id);
  const check = { id, title: title ?? humanize(id), ...(description ? { description } : {}), ...(clock ? { clock } : {}), steps: out };
  if (at >= 0) checks[at] = check;
  else checks.push(check);
  return d;
}

export function removeCheck(doc, { id }) {
  const d = clone(doc);
  app(d).checks = list(app(d).checks).filter((c) => c.id !== id);
  if (!app(d).checks.length) delete app(d).checks;
  return d;
}

/* ---------- the backlog ---------- */

/* What the app is for and where it stands, kept with it: requirements (with
   priority, status and the checks that prove them), open questions (with the
   answer the app is built on meanwhile), decisions and assumptions. Whoever
   changes the app next starts from it. It changes nothing the app does. */
const BACKLOG_STATUS = {
  requirement: ["proposed", "planned", "building", "built", "blocked", "dropped"],
  question: ["open", "answered"],
  decision: ["decided"],
  assumption: ["assumed", "confirmed", "rejected"],
};
export const BACKLOG_KINDS = Object.keys(BACKLOG_STATUS);
export const backlogStatuses = (kind) => BACKLOG_STATUS[kind] ?? [];

/* Put one backlog item, replacing one with the same id; fields not given keep
   their value when it is replaced (so a status change needs only id and status). */
export function putBacklogItem(doc, item) {
  const { id } = item ?? {};
  need(ID.test(id ?? ""), "OP_ID", `Backlog item id ${id} must be lower-case letters, digits, dashes or underscores`);
  const d = clone(doc);
  const all = list(app(d).backlog);
  const at = all.findIndex((x) => x.id === id);
  const merged = { ...(at >= 0 ? all[at] : {}), ...Object.fromEntries(Object.entries(item).filter(([, v]) => v !== undefined && v !== null)) };
  for (const k of ["detail", "source", "answer", "assumed", "priority", "ref", "area"]) if (merged[k] === "") delete merged[k];
  for (const k of ["checks", "relates"]) if (Array.isArray(merged[k]) && !merged[k].length) delete merged[k];
  need(BACKLOG_STATUS[merged.kind], "OP_BACKLOG", `Backlog item ${id} needs a kind: ${BACKLOG_KINDS.join(", ")}`);
  need(typeof merged.title === "string" && merged.title.trim(), "OP_BACKLOG", `Backlog item ${id} needs a title`);
  merged.status ??= BACKLOG_STATUS[merged.kind][0] === "proposed" ? "planned" : BACKLOG_STATUS[merged.kind][0];
  need(BACKLOG_STATUS[merged.kind].includes(merged.status), "OP_BACKLOG", `A ${merged.kind} is ${BACKLOG_STATUS[merged.kind].join(", ")}, not ${merged.status}`);
  if (merged.status !== "blocked") delete merged.blocked;
  else need(merged.blocked?.why, "OP_BACKLOG", `Say why requirement ${id} is blocked (blocked.why)`);
  const entry = { id, kind: merged.kind, title: merged.title.trim(), status: merged.status };
  if (merged.ref !== undefined) {
    need(/^[A-Z][A-Z0-9]*-[0-9]+$/.test(merged.ref), "OP_BACKLOG", `A requirement's ref is like FR-13, not ${merged.ref}`);
    const other = all.find((x, i) => i !== at && x.ref === merged.ref);
    need(!other, "OP_BACKLOG", `${merged.ref} is already ${other?.id}'s ref; refs are never reused`);
  }
  for (const k of ["ref", "area", "detail", "source", "priority", "answer", "assumed", "checks", "blocked", "relates"]) if (merged[k] !== undefined) entry[k] = merged[k];
  if (at >= 0) all[at] = entry;
  else all.push(entry);
  app(d).backlog = all;
  return d;
}

/* Set what the app is for, as its requirements document says it (umf.app product): the fields given replace those there; an empty string or list removes one. */
export const PRODUCT_FIELDS = ["summary", "problem", "goals", "metrics", "nonGoals", "personas", "segments", "needs", "constraints", "dependencies", "risks", "successCriteria"];
export function setProduct(doc, args) {
  const given = Object.keys(args ?? {});
  need(given.length, "OP_PRODUCT", `Give at least one of ${PRODUCT_FIELDS.join(", ")}`);
  for (const k of given) need(PRODUCT_FIELDS.includes(k), "OP_PRODUCT", `The product has no ${k}; it has ${PRODUCT_FIELDS.join(", ")}`);
  const d = clone(doc);
  const product = { ...(app(d).product ?? {}) };
  for (const k of given) {
    const v = args[k];
    if (v === "" || v === null || (Array.isArray(v) && !v.length)) delete product[k];
    else product[k] = typeof v === "string" ? v.trim() : v;
  }
  const roles = new Set(list(app(d).roles).map((r) => r.id));
  for (const p of list(product.personas)) need(!p.role || roles.has(p.role), "OP_PRODUCT", `Persona ${p.name} has role ${p.role}, which isn't one of the app's roles (${[...roles].join(", ") || "none yet"})`);
  if (Object.keys(product).length) app(d).product = product;
  else delete app(d).product;
  return d;
}

export function removeBacklogItem(doc, { id }) {
  const d = clone(doc);
  need(list(app(d).backlog).some((x) => x.id === id), "OP_NOT_FOUND", `There is no backlog item ${id}`);
  app(d).backlog = app(d).backlog.filter((x) => x.id !== id);
  for (const x of app(d).backlog) if (x.relates) { x.relates = x.relates.filter((r) => r !== id); if (!x.relates.length) delete x.relates; }
  if (!app(d).backlog.length) delete app(d).backlog;
  return d;
}

/* ---------- schedules and messages ---------- */

/* Who runs an action, in umf.actions terms: a person; or, once a schedule runs
   it, a person or the app running that schedule with the schedule's role
   (actor profile umf.app.actor 1). */
export const ACTOR_PROFILE = Object.freeze({ id: "umf.app.actor", version: "1" });
function attributionFor(d, actionId) {
  return list(app(d).schedules).some((x) => x.action === actionId) ? { subject: "actor-profile", profile: { ...ACTOR_PROFILE } } : { subject: "person-required" };
}
function reattribute(d, actionId) {
  const a = actionsOf(d).actions.find((x) => x.id === actionId);
  if (a) a.attribution = attributionFor(d, actionId);
}

/* Put one channel (replacing one with the same id): a way to send messages to people, with its templates. */
export function putChannel(doc, { id, kind, title, templates }) {
  need(/^[a-z][a-z0-9-]{0,62}$/.test(id ?? ""), "OP_ID", `Channel id ${id} must be lower-case letters, digits and dashes`);
  need(CHANNEL_KINDS.includes(kind), "OP_CHANNEL", `A channel is ${CHANNEL_KINDS.join(" or ")}, not ${kind}`);
  need(list(templates).length > 0, "OP_CHANNEL", `Channel ${id} needs at least one template`);
  const seen = new Set();
  const out = list(templates).map((t) => {
    need(/^[a-z][a-z0-9-]{0,62}$/.test(t?.id ?? ""), "OP_ID", `Template id ${t?.id} must be lower-case letters, digits and dashes`);
    need(!seen.has(t.id), "OP_CHANNEL", `Channel ${id} has two templates called ${t.id}`);
    seen.add(t.id);
    need(typeof t.text === "string" && t.text.trim(), "OP_CHANNEL", `Template ${t.id} needs its text`);
    need(!t.subject || !/[\r\n]/.test(t.subject), "OP_CHANNEL", `Template ${t.id}'s subject is one line`);
    return { id: t.id, ...(t.subject ? { subject: t.subject } : {}), text: t.text };
  });
  const d = clone(doc);
  const all = list(app(d).channels).filter((c) => c.id !== id);
  const at = list(app(d).channels).findIndex((c) => c.id === id);
  const entry = { id, kind, ...(title ? { title } : {}), templates: out };
  if (at >= 0) all.splice(at, 0, entry);
  else all.push(entry);
  app(d).channels = all;
  return d;
}

export function removeChannel(doc, { id }) {
  const d = clone(doc);
  need(list(app(d).channels).some((c) => c.id === id), "OP_NOT_FOUND", `There is no channel ${id}`);
  const using = list(app(d).actionSteps).filter((e) => list(e.steps).some((st) => st.notify?.channel === id)).map((e) => e.action);
  need(!using.length, "OP_IN_USE", `Channel ${id} is used by ${using.join(", ")}; remove or change ${using.length === 1 ? "that action" : "those actions"} first`);
  app(d).channels = app(d).channels.filter((c) => c.id !== id);
  if (!app(d).channels.length) delete app(d).channels;
  return d;
}

/* Put one schedule (replacing one with the same id): an action the app runs on a clock, as itself, with one role. */
export function putSchedule(doc, { id, title, description, action, when, timezone, catch_up, role }) {
  need(/^[a-z][a-z0-9-]{0,62}$/.test(id ?? ""), "OP_ID", `Schedule id ${id} must be lower-case letters, digits and dashes`);
  try {
    parseWhen(when);
  } catch (e) {
    throw new OpError("OP_SCHEDULE", e instanceof ScheduleError ? e.message : String(e));
  }
  need(validTimeZone(timezone), "OP_SCHEDULE", `"${timezone}" is not a time zone; use an IANA name such as America/New_York, Europe/London or UTC`);
  need(catch_up === undefined || catch_up === "none" || catch_up === "latest", "OP_SCHEDULE", `catch_up is none or latest, not ${catch_up}`);
  const d = clone(doc);
  const a = actionsOf(d).actions.find((x) => x.id === action);
  need(a, "OP_SCHEDULE", `There is no action ${action}; add it first (usually a steps action)`);
  const asks = list(a.parameters).filter((p) => p.required !== false);
  need(!asks.length, "OP_SCHEDULE", `${a.name} asks for ${asks.map((p) => p.id).join(", ")}; a schedule runs an action that asks for nothing (choose rows with where instead)`);
  need(list(app(d).roles).some((r) => r.id === role), "OP_SCHEDULE", `There is no role ${role}; roles: ${list(app(d).roles).map((r) => r.id).join(", ")}`);
  const roles = a.authorization?.kind === "roles" ? list(a.authorization.roles) : [];
  need(roles.includes(role), "OP_SCHEDULE", `${a.name} may be run by ${roles.join(", ")}, not ${role}; give the schedule one of those roles, or the action this role`);
  const all = list(app(d).schedules);
  const at = all.findIndex((x) => x.id === id);
  const previous = at >= 0 ? all[at].action : null;
  const entry = { id, ...(title ? { title } : {}), ...(description ? { description } : {}), action, when: String(when).trim(), timezone, ...(catch_up && catch_up !== "none" ? { catch_up } : {}), role };
  if (at >= 0) all[at] = entry;
  else all.push(entry);
  app(d).schedules = all;
  reattribute(d, action);
  if (previous && previous !== action) reattribute(d, previous);
  return d;
}

export function removeSchedule(doc, { id }) {
  const d = clone(doc);
  const s = list(app(d).schedules).find((x) => x.id === id);
  need(s, "OP_NOT_FOUND", `There is no schedule ${id}`);
  app(d).schedules = app(d).schedules.filter((x) => x.id !== id);
  if (!app(d).schedules.length) delete app(d).schedules;
  reattribute(d, s.action);
  return d;
}

/* ---------- variants ---------- */

export function makeVariant(doc, { id, name, note }) {
  const d = clone(doc);
  const base = { id: doc.id, version: app(doc).version };
  d.id = id;
  app(d).name = name ?? `${app(doc).name} (variant)`;
  app(d).version = "0.1.0";
  app(d).variantOf = { ...base, ...(note ? { note } : {}) };
  ux(d).shell.title = app(d).name;
  return d;
}

/* ---------- release data steps ---------- */

/* A change to the rows already there that the next release needs: filling a
   new field, moving values to a new shape, removing rows a change makes
   meaningless. The host makes it once, when it publishes the release, in the
   same transaction as the release's data model change, on every row (not
   only those one person may see), and records that it did; a release that
   already made it never makes it again. Steps are those of a steps action,
   with no inputs: rows are chosen by `where`, or `row` names an earlier create
   step. Put this one data step (replacing one with the same id). */
export function putDataStep(doc, { id, name, why, steps }) {
  need(/^[a-z][a-z0-9-]*$/.test(id ?? ""), "OP_ID", `Data step id ${id} must be lower-case letters, digits and dashes`);
  const given = list(steps);
  need(given.length > 0 && given.length <= 16, "OP_DATA_STEP", `Data step ${id} needs between 1 and 16 steps`);
  for (const s of given) need(!!s?.record, "OP_DATA_STEP", `Each step of data step ${id} names the record it works on`);
  const d = clone(doc);
  const { steps: out } = buildSteps(d, null, given, []);
  const entry = { id, name: name ?? humanize(id), ...(why ? { why: String(why) } : {}), steps: out };
  const all = list(app(d).dataSteps);
  const at = all.findIndex((x) => x.id === id);
  if (at >= 0) all[at] = entry;
  else all.push(entry);
  app(d).dataSteps = all;
  return d;
}

export function removeDataStep(doc, { id }) {
  const d = clone(doc);
  need(list(app(d).dataSteps).some((x) => x.id === id), "OP_NOT_FOUND", `There is no data step ${id}`);
  app(d).dataSteps = app(d).dataSteps.filter((x) => x.id !== id);
  if (!app(d).dataSteps.length) delete app(d).dataSteps;
  return d;
}

/* ---------- a generic, checked patch ---------- */

export function applyPatch(doc, operations) {
  const d = clone(doc);
  for (const [i, op] of list(operations).entries()) {
    need(op && typeof op.path === "string" && op.path.startsWith("/"), "OP_PATCH", `Patch operation ${i} needs a JSON pointer path`);
    const parts = op.path.slice(1).split("/").map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
    const last = parts.pop();
    let parent = d;
    for (const p of parts) {
      parent = Array.isArray(parent) ? parent[Number(p)] : parent?.[p];
      need(parent != null, "OP_PATCH", `Patch operation ${i}: ${op.path} does not exist`);
    }
    if (op.op === "add") {
      if (Array.isArray(parent)) parent.splice(last === "-" ? parent.length : Number(last), 0, op.value);
      else parent[last] = op.value;
    } else if (op.op === "replace") {
      need(Array.isArray(parent) ? Number(last) < parent.length : last in parent, "OP_PATCH", `Patch operation ${i}: ${op.path} does not exist`);
      parent[Array.isArray(parent) ? Number(last) : last] = op.value;
    } else if (op.op === "remove") {
      need(Array.isArray(parent) ? Number(last) < parent.length : last in parent, "OP_PATCH", `Patch operation ${i}: ${op.path} does not exist`);
      if (Array.isArray(parent)) parent.splice(Number(last), 1);
      else delete parent[last];
    } else throw new OpError("OP_PATCH", `Patch operation ${i}: op ${op.op} is not add, replace or remove`);
  }
  return d;
}

/* The operation table the studio's room and API expose, by name. */
export const OPERATIONS = {
  setIdentity, setLook, setShell, addRole, removeRole, setRoleGroups, addSource, removeSource, setSourceAccess, addRecord, addField, updateField, removeField, removeRecord,
  addRelationship, addDerived, removeDerived, addAccess, addAction, removeAction, putScreen, removeScreen,
  setNavigation, setSamples, setIdentities, putCheck, removeCheck,
  putSecret, removeSecret, putConnection, useService, removeConnection, putImport, removeImport, putAsk, removeAsk, addConnectorAction, putDataStep, removeDataStep, putBacklogItem, removeBacklogItem, setProduct, putChannel, removeChannel, putSchedule, removeSchedule, makeVariant, applyPatch,
};

export function apply(doc, operation, args) {
  const fn = OPERATIONS[operation];
  need(fn, "OP_UNKNOWN", `Unknown operation ${operation}`);
  return fn(doc, args ?? {});
}

/* Summary of what a definition holds, for panels and the agent's context. */
export function summarize(doc) {
  const idx = indexDefinition(doc);
  return {
    id: doc.id,
    name: idx.app.name,
    version: idx.app.version,
    variantOf: idx.app.variantOf ?? null,
    look: idx.ux.look,
    roles: list(idx.app.roles).map((r) => r.id),
    records: [...idx.records.values()].map((r) => ({ id: r.id, title: r.title, fields: r.fields.map((f) => `${f.name}:${f.scalarType}${f.nullability === "required" ? "" : "?"}`), derived: list(idx.derived.get(refKey(r.ref))).map((x) => x.name) })),
    relationships: [...idx.relationships.values()].map((r) => `${r.source?.element}.${r.fieldName ?? "?"} -> ${r.target?.element}`),
    actions: [...idx.actions.values()].map((a) => ({ id: a.id, name: a.name, roles: a.authorization?.roles ?? [], does: [...actionWrites(idx, a).map((w) => `${w.kind} ${w.record}${w.many ? " (each matching row)" : ""}`), ...actionMessages(idx, a).map((m) => `message ${m.channel}/${m.template} about ${m.record}${m.many ? " (each matching row)" : ""}`)] })),
    screens: list(idx.ux.screens).map((s) => ({ id: s.id, pattern: s.pattern, roles: s.roles ?? [], regions: list(s.regions).map((r) => `${r.kind}:${r.id}`) })),
    navigation: list(idx.ux.shell?.navigation).map((n) => `${n.label} -> ${n.screen}${n.roles ? ` (${n.roles.join(",")})` : ""}`),
    samples: list(idx.app.samples?.records).map((s) => `${s.record.element}: ${s.rows.length}`),
    kind: idx.app.kind ?? (list(idx.app.sources).length ? "reporting" : "own-data"),
    sources: list(idx.app.sources).map((s) => ({ record: s.record.element, asset: s.asset, access: s.access })),
    roleGroups: Object.fromEntries(list(idx.app.roles).filter((r) => list(r.groups).length).map((r) => [r.id, r.groups])),
    dataSteps: list(idx.app.dataSteps).map((x) => ({ id: x.id, name: x.name, does: list(x.steps).map((st) => `${st.kind} ${idx.record(st.record)?.id ?? st.record?.element}${st.row ? "" : " (each matching row)"}`) })),
    backlog: list(idx.app.backlog).map(backlogLine),
    product: productLine(idx.app.product),
    schedules: list(idx.app.schedules).map((x) => `${x.id}: runs ${x.action} as ${x.role}, ${describeWhen(x.when, x.timezone)}${x.catch_up === "latest" ? " (catches up the latest missed run)" : ""}`),
    channels: list(idx.app.channels).map((c) => `${c.id} (${c.kind}): templates ${list(c.templates).map((t) => t.id).join(", ")}`),
    checks: list(idx.app.checks).map((c) => `${c.id}: ${c.title}`),
  };
}

/* What the product section holds, in a line, so whoever changes the app knows what its requirements document can say and what it lacks. */
export function productLine(p) {
  if (!p) return "empty: no summary, problem, goals, metrics, non-goals, personas, needs or risks yet";
  const has = (k) => (Array.isArray(p[k]) ? (p[k].length ? `${p[k].length} ${k}` : null) : p[k] ? k : null);
  const kept = ["summary", "problem", "goals", "metrics", "nonGoals", "personas", "segments", "needs", "constraints", "dependencies", "risks", "successCriteria"].map(has).filter(Boolean);
  const missing = ["summary", "problem", "goals", "metrics", "nonGoals", "personas", "risks"].filter((k) => !has(k));
  return `${kept.join(", ")}${missing.length ? `; missing ${missing.join(", ")}` : ""}`;
}

/* A backlog item in a line: "fr-13 requirement now built: Leads approve their project's time [checks: a, b]". */
export function backlogLine(x) {
  const tail = x.kind === "question" ? (x.status === "open" ? (x.assumed ? ` (assumed meanwhile: ${x.assumed})` : "") : x.answer ? ` (answer: ${x.answer})` : "")
    : x.status === "blocked" ? ` (blocked: ${x.blocked?.why ?? ""}${x.blocked?.service ? `; waits for ${x.blocked.service}` : ""})`
    : x.answer ? ` (${x.answer})` : "";
  return `${x.id}${x.ref ? ` (${x.ref}${x.area ? `, ${x.area}` : ""})` : x.area ? ` (${x.area})` : ""} ${x.kind}${x.priority ? ` ${x.priority}` : ""} ${x.status}: ${x.title}${tail}${list(x.checks).length ? ` [checks: ${x.checks.join(", ")}]` : ""}${x.source ? ` <${x.source}>` : ""}`;
}

/* One part of a definition in full, in the operations' own terms, so whoever
   changes or explains it reads what is there rather than guessing from the
   summary: a screen (its regions and placements as declared), an action
   (parameters, conditions, and what it changes: its steps, or its recipe's
   effects), a record (fields, derived values, access rules, relationships) or
   a check. Expressions are shown as trees. */
export function describePart(doc, { part, id }) {
  const idx = indexDefinition(doc);
  const tree = (r) => { try { return parseRule(r); } catch { return r; } };
  const name = (ref) => idx.field(ref)?.name ?? idx.record(ref)?.id ?? ref?.element;
  if (part === "screen") {
    const s = idx.screens.get(id);
    need(s, "OP_SCREEN", `There is no screen ${id}; screens: ${[...idx.screens.keys()].join(", ")}`);
    return s;
  }
  if (part === "action") {
    const a = idx.actions.get(id);
    need(a, "OP_ACTION", `There is no action ${id}; actions: ${[...idx.actions.keys()].join(", ")}`);
    const steps = stepsOf(idx, a);
    return {
      id: a.id, name: a.name, description: a.description, roles: a.authorization?.roles ?? [],
      parameters: list(a.parameters).map((p) => p.kind === "entity" ? { id: p.id, row: p.target.element } : { id: p.id, field: name(p.field), required: p.required }),
      preconditions: list(a.preconditions).map((c) => ({ id: c.id, when: tree(c.rule), code: c.failure?.code, message: c.failure?.message })),
      ...(steps.length
        ? { steps: steps.map((st) => ({ id: st.id, do: st.kind, record: name(st.record), ...(st.row ? { row: st.row.parameter ?? st.row.created } : {}), ...(st.from ? { from: name(st.from) } : {}), ...(st.where ? { where: tree(st.where) } : {}), ...(st.values ? { values: Object.fromEntries(st.values.map((v) => [name(v.field), tree(v.value)])) } : {}), ...(st.notify ? { channel: st.notify.channel, template: st.notify.template, to: tree(st.notify.to), values: Object.fromEntries(list(st.notify.values).map((v) => [v.name, tree(v.value)])) } : {}) })) }
        : a.binding?.kind === "recipe"
          ? { changes: list(a.binding.effects).map((e) => ({ kind: e.kind, ...(e.record ? { record: name(e.record) } : {}), ...(e.entity ? { row: e.entity.parameter ?? e.entity.created } : {}), ...(e.values ? { values: Object.fromEntries(e.values.map((v) => [name(v.field), v.value.parameter ? { var: `params.${v.value.parameter}` } : v.value.literal])) } : {}) })) }
          : { runs: a.binding?.handler?.id }),
    };
  }
  if (part === "data-step") {
    const x = list(idx.app.dataSteps).find((d) => d.id === id);
    need(x, "OP_NOT_FOUND", `There is no data step ${id}; data steps: ${list(idx.app.dataSteps).map((d) => d.id).join(", ") || "none"}`);
    return { id: x.id, name: x.name, why: x.why, steps: list(x.steps).map((st) => ({ id: st.id, do: st.kind, record: name(st.record), ...(st.row ? { row: st.row.created } : {}), ...(st.from ? { from: name(st.from) } : {}), ...(st.where ? { where: tree(st.where) } : {}), ...(st.values ? { values: Object.fromEntries(st.values.map((v) => [name(v.field), tree(v.value)])) } : {}) })) };
  }
  if (part === "record") {
    const r = idx.recordById(id);
    need(r, "OP_RECORD", `There is no record ${id}; records: ${[...idx.records.values()].map((x) => x.id).join(", ")}`);
    return {
      id: r.id, title: r.title, key: r.keyName,
      fields: r.fields.map((f) => ({ name: f.name, type: f.type, required: f.nullability === "required", ...(f.allowedValues.length ? { values: f.allowedValues } : {}) })),
      derived: list(idx.derived.get(refKey(r.ref))).map((d) => ({ id: d.id, name: d.name, expression: tree(d.expression) })),
      access: list(idx.app.access).filter((x) => refKey(x.record) === refKey(r.ref)).map((x) => ({ id: x.id, roles: x.roles, ...(x.when ? { when: tree(x.when) } : {}) })),
      relationships: [...idx.relationships.values()].filter((x) => refKey(x.source) === refKey(r.ref) || refKey(x.target) === refKey(r.ref)).map((x) => `${x.id}: ${x.source?.element}.${x.fieldName ?? "?"} -> ${x.target?.element}`),
      source: idx.sources.get(r.id) ?? null,
    };
  }
  if (part === "check") {
    const all = list(idx.app.checks);
    if (!id || id === "*") return all.map((x) => ({ id: x.id, title: x.title, steps: list(x.steps).length }));
    const c = all.find((x) => x.id === id);
    need(c, "OP_CHECK", `There is no check ${id}; checks: ${all.map((x) => `${x.id} ("${x.title}")`).join(", ") || "none"}`);
    return { ...c, steps: c.steps.map((st) => ({ ...st, ...(st.assert ? { assert: tree(st.assert) } : {}), ...(st.bind ? { bind: Object.fromEntries(Object.entries(st.bind).map(([k, v]) => [k, tree(v)])) } : {}) })) };
  }
  if (part === "product") return idx.app.product ?? {};
  if (part === "backlog") {
    const items = list(idx.app.backlog);
    if (!id || id === "*") return items;
    const x = items.find((b) => b.id === id);
    need(x, "OP_NOT_FOUND", `There is no backlog item ${id}; items: ${items.map((b) => b.id).join(", ") || "none"}`);
    return x;
  }
  if (part === "schedule") {
    const all = list(idx.app.schedules);
    if (!id || id === "*") return all;
    const x = all.find((b) => b.id === id);
    need(x, "OP_NOT_FOUND", `There is no schedule ${id}; schedules: ${all.map((b) => b.id).join(", ") || "none"}`);
    return { ...x, runs: describeWhen(x.when, x.timezone) };
  }
  if (part === "channel") {
    const all = list(idx.app.channels);
    if (!id || id === "*") return all;
    const x = all.find((b) => b.id === id);
    need(x, "OP_NOT_FOUND", `There is no channel ${id}; channels: ${all.map((b) => b.id).join(", ") || "none"}`);
    return x;
  }
  throw new OpError("OP_PART", `part is screen, action, record, check, data-step, backlog, product, schedule or channel, not ${part}`);
}
