/* App-owned lowering for bounded graph-write/1 SET actions. */
import { createHash } from "node:crypto";
import { prepareAppActionGuards } from "./action-preparation.mjs";
import { indexDefinition, sameRef } from "./model.mjs";
import { withTables } from "./postgres-tables.mjs";

function requireSupported(value, detail) {
  if (!value) throw new Error(`Unsupported PostgreSQL app action: ${detail}`);
}

function identifier(value) {
  requireSupported(typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(value), "identifier");
  return `"${value}"`;
}

function literal(value) {
  requireSupported(typeof value === "string" && /^[a-zA-Z0-9_.-]+$/.test(value), "string literal");
  return `'${value}'`;
}

function column(idx, ref, record) {
  const field = idx.field(ref);
  requireSupported(field && sameRef(field.record, record), "field ownership");
  return identifier(field.name);
}

function table(ref) {
  return `app_data.${identifier(ref.element)}`;
}

function expression(value, idx, target, row = target, alias = "t") {
  const emit = (part) => expression(part, idx, target, row, alias);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  if (typeof value === "string") return literal(value);
  if (value.field) return `${alias}.${column(idx, value.field, row)}`;
  if (value.actorKey) return "ctx.actor";
  if (value.derived) return emit(value.expression);
  if (value.count) {
    const c = value.count;
    const filter = expression(c.filter, idx, target, c.record, "r");
    return `(SELECT count(*) FROM ${table(c.record)} r WHERE r.${column(idx, c.foreignKey, c.record)} = t.${column(idx, c.targetKey, target)} AND (${filter}))`;
  }
  const [[op, args]] = Object.entries(value);
  if (op === "not") return `(NOT ${emit(args)})`;
  if (op === "present") return `(COALESCE(${emit(args)}, '') <> '')`;
  if (op === "in") return `(${emit(args[0])} IN (${args[1].map(emit).join(", ")}))`;
  if (op === "+") return `(${args.map(emit).join(" + ")})`;
  requireSupported(op === "==" || op === "!=", "guard expression");
  return `(${emit(args[0])} IS ${op === "==" ? "NOT " : ""}DISTINCT FROM ${emit(args[1])})`;
}

function roles(values) {
  return `ctx.roles && ARRAY[${values.map(literal).join(", ")}]::text[]`;
}

function assignments(action, idx, target) {
  const effect = action.binding.effects[0];
  const frame = action.writes[0];
  requireSupported(
    action.writes.length === 1 && sameRef(frame.record, target.record) && frame.maxEntities === 1 &&
    !frame.create && !frame.delete && frame.relationships.length === 0 &&
    frame.selector.language === "umf.actions.keys" && frame.selector.version === "1" &&
    JSON.parse(frame.selector.expression).entity === target.parameter &&
    frame.fields.length === effect.values.length &&
    frame.fields.every((ref) => effect.values.filter(({ field }) => sameRef(ref, field)).length === 1),
    "single exact write frame",
  );
  return effect.values.map(({ field, value }) => {
    const type = idx.field(field)?.scalarType;
    const parameter = action.parameters.find(({ id }) => id === value.parameter);
    const destination = column(idx, field, target.record);
    requireSupported(!sameRef(field, target.key), "immutable target key");
    if (parameter) {
      requireSupported(type === "date" && parameter.required && sameRef(parameter.field, field), "date assignment");
      return `${destination} = (ctx.inputs ->> ${literal(parameter.id)})::date`;
    }
    requireSupported(type === "string" && value.literal?.string, "string assignment");
    return `${destination} = ${literal(value.literal.string)}`;
  }).join(", ");
}

/** Produce a native command for a separately authorized PostgreSQL installer. */
export function compileAppPostgresAction(source, selector) {
  const document = JSON.parse(source);
  const guards = prepareAppActionGuards(document, selector);
  const idx = indexDefinition(document);
  const action = idx.actions.get(selector.action);
  const { target } = guards;
  const valueParameters = action.parameters.filter((parameter) => parameter.kind === "value");
  requireSupported(
    valueParameters.length === 1 && idx.field(valueParameters[0].field)?.scalarType === "date",
    "one date input",
  );
  const visible = guards.visibility.map(({ roles: permitted, expression: rule }) =>
    `((${roles(permitted)}) AND (${expression(rule, idx, target.record)}))`).join(" OR ") || "TRUE";
  const failures = guards.preconditions.map(({ expression: rule, failure }) =>
    `WHEN (${expression(rule, idx, target.record)}) IS NOT TRUE THEN ${literal(failure.code)}`).join("\n");
  const key = column(idx, target.key, target.record);
  const sql = `WITH ctx AS (
  SELECT %(inputs)s::jsonb AS inputs, %(actor)s::text AS actor, %(roles)s::text[] AS roles
), candidate AS MATERIALIZED (
  SELECT t.${key} AS target_key, CASE
    WHEN NOT (${roles(guards.authority.roles)}) THEN 'FORBIDDEN'
    WHEN (${visible}) IS NOT TRUE THEN 'NOT_FOUND'
    ${failures}
    ELSE NULL END AS code
  FROM ${table(target.record)} t CROSS JOIN ctx
  WHERE t.${key} = ctx.inputs ->> ${literal(target.parameter)}
), changed AS (
  UPDATE ${table(target.record)} t SET ${assignments(action, idx, target)}
  FROM candidate CROSS JOIN ctx
  WHERE t.${key} = candidate.target_key AND candidate.code IS NULL
  RETURNING 1
)
SELECT CASE WHEN EXISTS (SELECT 1 FROM changed) THEN NULL
            ELSE COALESCE((SELECT code FROM candidate), 'NOT_FOUND') END,
       EXISTS (SELECT 1 FROM changed)`;
  return {
    format: "umf.postgres-guarded-command/1",
    physical: withTables(document),
    seed: idx.app.samples.records,
    actors: idx.app.samples.identities.map(({ id, key, roles }) => ({ id, key, roles })),
    targetTable: target.record.element,
    sourceSha256: createHash("sha256").update(source).digest("hex"),
    operation: selector.action,
    inputs: { [target.parameter]: "text", [valueParameters[0].id]: "date" },
    roles: guards.authority.roles,
    failureCodes: guards.preconditions.map(({ failure }) => failure.code),
    sql,
  };
}
