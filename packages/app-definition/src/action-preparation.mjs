import { checkExpression, parseRule } from "./expr.mjs";
import { APP, ACTIONS, indexDefinition, sameRef } from "./model.mjs";

const PROFILE = { id: "umf.app.action-guards", version: "1" };

function requireSupported(condition, message) {
  if (!condition) throw new Error(`Unsupported app action preparation: ${message}`);
}

/**
 * Prepare the preconditions of a guarded single-record SET. The resulting
 * descriptors identify reads for a planner. They confer no read or write
 * authority, and require a provider that qualifies the exact expression
 * profile and evaluates guards within the write transaction.
 */
export function prepareAppActionGuards(document, { module, action: actionId }) {
  requireSupported(document.vocabularies?.[APP]?.version === "0.1.0", "app vocabulary version");
  requireSupported(document.modules.length === 1, "single module required");
  requireSupported(document.vocabularies?.[ACTIONS]?.version === "0.1.0", "action vocabulary version");
  const idx = indexDefinition(document);
  const owner = document.modules.find((candidate) => candidate.id === module);
  const matches = owner?.extensions?.[ACTIONS]?.actions?.filter((candidate) => candidate.id === actionId) ?? [];
  requireSupported(matches.length === 1, "action identity");
  const [action] = matches;
  const entities = action.parameters.filter((parameter) => parameter.kind === "entity");
  const [target] = entities;
  const recipe = action.binding;
  const effect = recipe?.effects?.[0];
  requireSupported(
    entities.length === 1 && target.required && target.target.key === "pk" &&
    recipe?.kind === "recipe" && recipe.profile.id === "graph-write" && recipe.profile.version === "1" &&
    recipe.effects.length === 1 && effect.kind === "set" && effect.entity?.parameter === target.id &&
    action.atomicity === "single-store" && action.attribution?.subject === "person-required" &&
    action.preconditions.length > 0 && action.postconditions.length === 0,
    "guarded single-record SET required",
  );

  const authority = action.authorization;
  requireSupported(
    authority?.kind === "roles" && authority.profile.id === "umf.app.roles" &&
    authority.profile.version === "1" && authority.roles.length > 0 &&
    authority.roles.every((role) => idx.roles.has(role)),
    "declared app roles required",
  );
  const record = idx.record(target.target);
  const actor = idx.record(idx.app.identity?.record);
  requireSupported(record && actor && idx.sources.size === 0, "local records and a declared actor record required");

  const targetKey = singleKey(idx, record, target.target.key);
  const actorKey = singleKey(idx, actor);
  const budget = { nodes: 512 };
  const context = { idx, target, actorKey, budget };
  const preconditions = action.preconditions.map(({ id, rule, failure }) => {
    requireSupported(action.failures.some(({ code }) => code === failure?.code), "undeclared failure code");
    return {
      id,
      failure,
      expression: prepareExpression(checkedRule(rule), { ...context, record, scope: "target" }),
    };
  });
  const visibility = idx.app.access
    .filter((rule) => sameRef(rule.record, record.ref))
    .map(({ roles, when }) => ({
      roles,
      expression: when ? prepareExpression(checkedRule(when), { ...context, record, scope: "row" }) : true,
    }));
  return structuredClone({
    profile: PROFILE,
    action: { module, action: actionId },
    target: { parameter: target.id, record: record.ref, key: targetKey },
    actor: { record: actor.ref, key: actorKey },
    authority,
    visibility,
    preconditions,
  });
}

function checkedRule(rule) {
  requireSupported(typeof rule?.expression === "string", "declared rule required");
  const tree = parseRule(rule);
  requireSupported(checkExpression(tree).length === 0, "invalid expression");
  return tree;
}

function singleKey(idx, record, id) {
  const keys = idx.elements.get(`${record.ref.module}/${record.ref.element}`).keys;
  const key = id ? keys.find((candidate) => candidate.id === id) : keys.find((candidate) => candidate.primary) ?? keys[0];
  const field = key?.fields.length === 1 ? idx.field(key.fields[0]) : null;
  requireSupported(field && sameRef(field.record, record.ref), "single-field record key required");
  return field.ref;
}

function fieldRef(record, name) {
  const matches = record.fields.filter((field) => field.name === name);
  requireSupported(matches.length === 1, `unresolved field ${name}`);
  return matches[0].ref;
}

function variable(path, context) {
  const { idx, target, record, scope, actorKey } = context;
  requireSupported(typeof path === "string", "variable path");
  if (path === "user.key") return { actorKey: actorKey };

  const prefix = scope === "target" ? `params.${target.id}.` : "row.";
  requireSupported(path.startsWith(prefix), `variable ${path}`);
  const name = path.slice(prefix.length);
  const derived = idx.derived.get(`${record.ref.module}/${record.ref.element}`) ?? [];
  const matches = derived.filter((value) => value.name === name);
  if (matches.length === 0) return { field: fieldRef(record, name), scope };

  requireSupported(scope === "target" && matches.length === 1, `derived field ${name}`);
  const [value] = matches;
  return {
    derived: value.id,
    expression: prepareExpression(checkedRule(value.expression), { ...context, scope: "derived" }),
  };
}

function relatedCount(value, context) {
  const { idx, record } = context;
  const [id, filter] = Array.isArray(value) ? value : [value];
  const relation = idx.relationships.get(id);
  const related = idx.record(relation?.source);
  requireSupported(
    related && sameRef(relation.target, record.ref) && relation.fieldName &&
    (typeof value === "string" || value.length === 2),
    "count requires an incoming foreign-key relationship",
  );
  return {
    count: {
      relationship: { module: relation.module, id },
      record: related.ref,
      foreignKey: fieldRef(related, relation.fieldName),
      targetKey: singleKey(idx, record),
      filter: filter === undefined ? true : prepareExpression(filter, { ...context, record: related, scope: "related" }),
    },
  };
}

function prepareExpression(value, context) {
  requireSupported(--context.budget.nodes >= 0, "expression node limit");
  if (value === null || ["string", "number", "boolean"].includes(typeof value)) return value;
  if (Array.isArray(value)) return value.map((item) => prepareExpression(item, context));
  requireSupported(value && Object.keys(value).length === 1, "expression shape");
  const [[operator, input]] = Object.entries(value);
  if (operator === "var") return variable(input, context);
  if (operator === "count") {
    requireSupported(
      context.scope === "derived" && Array.isArray(input) && input.length === 1 &&
      input[0] && Object.keys(input[0]).length === 1 && Object.hasOwn(input[0], "related"),
      "count requires a related-row operand",
    );
    return relatedCount(input[0].related, context);
  }
  requireSupported(["==", "!=", "in", "+", "not", "present"].includes(operator), `operator ${operator}`);
  return { [operator]: prepareExpression(input, context) };
}
