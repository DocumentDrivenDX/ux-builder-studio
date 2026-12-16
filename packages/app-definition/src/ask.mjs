/* AI steps inside an app (umf.connect asks): an action asks the host's AI
   model about some rows of a record and writes what it answers into fields of
   those rows. The definition says everything as configuration: which rows,
   what the model is told about each one (input rules), what it must answer
   (typed answers, choices from the app's own rows), past rows to learn from
   (examples, e.g. the projects people chose for meetings like this), and
   which fields the answers fill in (write rules). Nothing here knows a model
   or a vendor: the host passes `model`, as Batten's batten.model alias does.

   On sample data (drafts, previews, checks) an ask never calls a model: each
   answer is the ask's sample rule worked out on the row, so behaviour can be
   checked. A model's answer is checked against the declared answers before
   anything is written: an unknown row, a choice not offered or a value of the
   wrong type is left out, never written.

   Actions run an ask through umf.actions handler binding
     {kind: "handler", profile: {id: "umf.connect", version: "0.1.0"}, handler: {id: "ask:<ask id>", version: "1"}}. */

import { checkExpression, evaluate, parseRule, ExprError } from "./expr.mjs";
import { indexDefinition, refKey } from "./model.mjs";
import { makeScope, readSnapshot } from "./engine.mjs";

const list = (v) => (Array.isArray(v) ? v : []);
export const ANSWER_TYPES = ["text", "number", "boolean", "choice", "date"];
export const MAX_ASK_ROWS = 50;
export const MAX_ASK_EXAMPLES = 40;
const DEFAULT_ROWS = 20;
const DEFAULT_EXAMPLES = 20;
const MAX_INPUT_CHARS = 2000;
const ROW_VARS = ["row", "params", "param", "user", "app", "outer", "item", "context"];

export class AskError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/* ---------- what a definition declares ---------- */

const rulesOf = (o) => Object.entries(o ?? {});

function ruleProblems(r, path, add, vars) {
  let tree;
  try { tree = parseRule(r); } catch (e) { return add(e instanceof ExprError ? e.code : "EXPR_INVALID", `${path}/expression`, e.message); }
  for (const p of checkExpression(tree, { vars: new Set(vars) })) add("EXPR_INVALID", `${path}/expression${p.path}`, p.message);
}

/** Problems with the asks of a umf.connect value (semantic validation). */
export function askProblems(value, idx, add) {
  const seen = new Set();
  list(value.asks).forEach((a, i) => {
    const at = `/asks/${i}`;
    if (seen.has(a.id)) add("CONNECT_DUPLICATE", `${at}/id`, `Ask ${a.id} is declared twice`);
    seen.add(a.id);
    const rec = idx.record(a.record);
    if (!rec) return add("CONNECT_REF", `${at}/record`, `Record ${refKey(a.record)} does not exist`);
    if (idx.sources?.has(rec.id)) add("CONNECT_SOURCE", `${at}/record`, `${rec.name} reads the data catalog; an ask writes the app's own records`);
    const names = new Set(rec.fields.map((f) => f.name));
    if (a.where) ruleProblems(a.where, `${at}/where`, add, ROW_VARS);
    for (const [k, r] of rulesOf(a.context)) ruleProblems(r, `${at}/context/${k}`, add, ["params", "param", "user", "app", "row", "outer"]);
    for (const [k, r] of rulesOf(a.input)) ruleProblems(r, `${at}/input/${k}`, add, ROW_VARS);
    if (!rulesOf(a.input).length) add("ASK_INPUT", `${at}/input`, `Ask ${a.id} must say what the model is told about each row`);
    const answers = rulesOf(a.answer);
    if (!answers.length) add("ASK_ANSWER", `${at}/answer`, `Ask ${a.id} must say what the model answers`);
    for (const [k, spec] of answers) {
      if (!ANSWER_TYPES.includes(spec?.type)) add("ASK_ANSWER", `${at}/answer/${k}/type`, `${spec?.type} is not an answer type (${ANSWER_TYPES.join(", ")})`);
      if (spec?.type === "choice" && !spec.choices) add("ASK_ANSWER", `${at}/answer/${k}/choices`, `Answer ${k} is a choice, so it needs the choices`);
      if (spec?.choices) ruleProblems(spec.choices, `${at}/answer/${k}/choices`, add, ["params", "param", "user", "app", "context", "row", "outer"]);
    }
    const write = rulesOf(a.write);
    if (!write.length) add("ASK_WRITE", `${at}/write`, `Ask ${a.id} must say which fields its answers fill in`);
    for (const [f, r] of write) {
      if (!names.has(f)) add("CONNECT_REF", `${at}/write/${f}`, `${rec.name} has no field ${f}`);
      if (f === rec.keyName) add("ASK_WRITE", `${at}/write/${f}`, `An ask can't change a row's key`);
      ruleProblems(r, `${at}/write/${f}`, add, [...ROW_VARS, "answer"]);
    }
    if (a.examples) {
      if (a.examples.where) ruleProblems(a.examples.where, `${at}/examples/where`, add, ROW_VARS);
      for (const [k, r] of rulesOf(a.examples.answer)) {
        if (!a.answer?.[k]) add("ASK_ANSWER", `${at}/examples/answer/${k}`, `Ask ${a.id} has no answer ${k}`);
        ruleProblems(r, `${at}/examples/answer/${k}`, add, ROW_VARS);
      }
    }
    for (const [k, r] of rulesOf(a.sample?.answer)) {
      if (!a.answer?.[k]) add("ASK_ANSWER", `${at}/sample/answer/${k}`, `Ask ${a.id} has no answer ${k}`);
      ruleProblems(r, `${at}/sample/answer/${k}`, add, [...ROW_VARS, "input"]);
    }
    if (!a.sample) add("ASK_NO_SAMPLE", at, `Ask ${a.id} has no sample answer, so previews and checks can't run it`, "warning");
  });
}

/* ---------- running ---------- */

const clip = (v) => {
  if (v == null) return null;
  if (typeof v === "string") return v.length > MAX_INPUT_CHARS ? `${v.slice(0, MAX_INPUT_CHARS)}…` : v;
  if (Array.isArray(v)) return v.slice(0, 50).map(clip);
  if (typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith("$")).slice(0, 50).map(([k, x]) => [k, clip(x)]));
  return v;
};

const choiceList = (v) => list(v).map((c) => (c && typeof c === "object" ? { value: String(c.value ?? c.id ?? ""), label: String(c.label ?? c.name ?? c.value ?? "") } : { value: String(c), label: String(c) })).filter((c) => c.value);

/* The JSON Schema the model's answer must follow (the subset batten.model checks). */
export function answerSchema(ask, choices) {
  const props = { key: { type: "string" } };
  for (const [k, spec] of rulesOf(ask.answer)) {
    const description = spec.description ?? k;
    if (spec.type === "number") props[k] = { type: ["number", "null"], description };
    else if (spec.type === "boolean") props[k] = { type: ["boolean", "null"], description };
    // Text answers use "" for "can't tell": an enum of one type is what every structured-output model takes.
    else if (spec.type === "choice") props[k] = { type: "string", description, enum: [...choices[k].map((c) => c.value), ""] };
    else if (spec.type === "date") props[k] = { type: "string", description: `${description} (YYYY-MM-DD)` };
    else props[k] = { type: "string", description };
  }
  return {
    type: "object",
    properties: { answers: { type: "array", items: { type: "object", properties: props, required: Object.keys(props), additionalProperties: false } } },
    required: ["answers"],
    additionalProperties: false,
  };
}

function checked(spec, v, choices) {
  if (v === undefined || v === null || v === "") return null;
  switch (spec.type) {
    case "number": { const n = typeof v === "number" ? v : Number(v); return Number.isFinite(n) ? n : null; }
    case "boolean": return typeof v === "boolean" ? v : v === "true" ? true : v === "false" ? false : null;
    case "choice": return choices.some((c) => c.value === String(v)) ? String(v) : null;
    case "date": return /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : null;
    default: return String(v).slice(0, 4000);
  }
}

/** The words the model is given: what it is for, the rules of answering, and the items as JSON. */
export function askPrompt(idx, ask, { context, choices, examples, items, now }) {
  const system = [
    `You are one step inside the app "${idx.app.name}". ${String(ask.instructions ?? "").trim()}`,
    "Answer every item, by its key, from what you are given only. When you can't tell, answer an empty string (null for a number or yes/no) rather than guess.",
    ...rulesOf(ask.answer).map(([k, spec]) => `- ${k}: ${spec.description ?? k}${spec.type === "choice" ? ` (one of the choices' values: ${choices[k].map((c) => `${c.value} = ${c.label}`).join("; ")})` : ""}`),
    `Today is ${String(now ?? new Date().toISOString()).slice(0, 10)}.`,
  ].join("\n");
  const prompt = JSON.stringify({ ...(Object.keys(context).length ? { context } : {}), ...(examples.length ? { examples } : {}), items }, null, 1);
  return { system, prompt };
}

/**
 * Run an ask as one action run. `model({system, prompt, schema, alias})` answers live; mode "sample" uses the ask's sample.
 * Returns {ok, changed, asked: {rows, answered}} or {ok:false, code, message}.
 */
export async function runAsk(idx, store, ask, { params = {}, identity, now, mode = "sample", model }) {
  const rec = idx.record(ask.record);
  const snap = await readSnapshot(idx, store, identity, { now });
  const base = { ...makeScope(idx, snap.all ?? snap.records, identity, now), params, param: params };
  const ev = (r, scope) => evaluate(parseRule(r), scope);
  const context = Object.fromEntries(rulesOf(ask.context).map(([k, r]) => [k, clip(ev(r, base))]));
  const withContext = { ...base, context };
  const choices = Object.fromEntries(rulesOf(ask.answer).filter(([, s]) => s.choices).map(([k, s]) => [k, choiceList(ev(s.choices, withContext))]));
  const visible = list(snap.records[rec.id]);
  const limit = Math.min(MAX_ASK_ROWS, Math.max(1, Number(ask.limit ?? DEFAULT_ROWS)));
  const rowScope = (row) => ({ ...withContext, row, item: row });
  const rows = visible.filter((row) => !ask.where || !!ev(ask.where, rowScope(row))).slice(0, limit);
  if (!rows.length) return { ok: true, changed: [], asked: { rows: 0, answered: 0 } };
  const inputOf = (row) => Object.fromEntries(rulesOf(ask.input).map(([k, r]) => [k, clip(ev(r, rowScope(row)))]));
  const items = rows.map((row) => ({ key: row.$key, input: inputOf(row) }));

  let answers;
  if (mode === "sample") {
    if (!ask.sample) throw new AskError("ASK_NO_SAMPLE", `${ask.title ?? ask.id} has no sample answer, so it can't run on sample data`);
    answers = rows.map((row, i) => ({ key: row.$key, ...Object.fromEntries(rulesOf(ask.sample.answer).map(([k, r]) => [k, ev(r, { ...rowScope(row), input: items[i].input })])) }));
  } else {
    if (typeof model !== "function") throw new AskError("ASK_UNBOUND", "The AI model is not set up on this host");
    const targets = new Set(rows.map((r) => r.$key));
    const exampleLimit = Math.min(MAX_ASK_EXAMPLES, Math.max(0, Number(ask.examples?.limit ?? DEFAULT_EXAMPLES)));
    const examples = ask.examples && exampleLimit
      ? visible.filter((row) => !targets.has(row.$key) && (!ask.examples.where || !!ev(ask.examples.where, rowScope(row)))).slice(-exampleLimit)
        .map((row) => ({ input: inputOf(row), answer: Object.fromEntries(rulesOf(ask.examples.answer).map(([k, r]) => [k, clip(ev(r, rowScope(row)))])) }))
      : [];
    const { system, prompt } = askPrompt(idx, ask, { context, choices, examples, items, now });
    let value;
    try {
      value = await model({ system, prompt, schema: answerSchema(ask, choices), alias: ask.id });
    } catch (e) {
      throw new AskError(e?.code === "ASK_BUDGET" ? "ASK_BUDGET" : "ASK_FAILED", `The AI model didn't answer: ${e?.message ?? e}`);
    }
    answers = list(value?.answers);
  }

  const byKey = new Map(rows.map((r) => [r.$key, r]));
  const byName = new Map(rec.fields.map((f) => [f.name, f]));
  const changed = [];
  const done = new Set();
  for (const a of answers) {
    const row = byKey.get(String(a?.key));
    if (!row || done.has(row.$key)) continue;
    done.add(row.$key);
    const answer = Object.fromEntries(rulesOf(ask.answer).map(([k, spec]) => [k, checked(spec, a[k], choices[k] ?? [])]));
    if (Object.values(answer).every((v) => v === null)) continue;
    const values = {};
    for (const [f, r] of rulesOf(ask.write)) values[f] = coerce(byName.get(f), ev(r, { ...rowScope(row), answer }));
    await store.update(rec.id, row.$key, values);
    changed.push({ record: rec.id, key: row.$key });
  }
  return { ok: true, changed, asked: { rows: rows.length, answered: changed.length } };
}

const coerce = (f, v) => {
  if (v === undefined || v === null || v === "") return null;
  switch (f?.scalarType) {
    case "decimal": case "float": { const n = Number(v); return Number.isNaN(n) ? null : n; }
    case "integer": { const n = Math.trunc(Number(v)); return Number.isNaN(n) ? null : n; }
    case "boolean": return v === true || v === "true";
    case "date": return String(v).slice(0, 10);
    default: return typeof v === "object" ? JSON.stringify(v) : String(v);
  }
};

export const asksOf = (doc) => list(indexDefinition(doc).connect?.asks);
