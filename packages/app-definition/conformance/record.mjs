/* Records what the JavaScript engine answers to the shared cases, for the Python engine
   (packages/app-engine-python) to be held to. Run it after changing the engine or the cases:

     node packages/app-definition/conformance/record.mjs

   test/conformance.test.mjs fails while the recorded answers are out of date. */
process.env.TZ = "UTC"; // A time written without a zone is read in the machine's own.
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkExpression, evaluate, historyStore, indexDefinition, memoryStore, readSnapshot, runAction, runActionEach, runChecks, visibleHistory } from "../src/index.mjs";
import { multiReply } from "../src/local-postgres-reply.mjs";
import { execute } from "../src/postgres-worker.mjs";
import { APPS } from "./apps.mjs";
import { CHECKED, EXPRESSIONS } from "./expressions.mjs";

/* A value as JSON, with those JSON can't say written as {"$": name}. */
const plain = (v) => {
  if (v === undefined) return { $: "undefined" };
  if (typeof v === "number" && !Number.isFinite(v)) return { $: String(v) };
  if (Array.isArray(v)) return v.map(plain);
  return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v;
};

function expressionCases() {
  const cases = EXPRESSIONS.map(([tree, scope = {}]) => {
    const { data, ...given } = scope;
    const sc = data ? { ...given, $rows: (id) => data.rows[id], $related: (_, id) => data.related[id] } : given;
    try {
      return { tree, scope, result: plain(evaluate(tree, sc)) };
    } catch {
      return { tree, scope, fails: true };
    }
  });
  // Most cases share a scope: keep each one once.
  const scopes = [...new Set(cases.map((c) => JSON.stringify(c.scope)))];
  return {
    scopes: scopes.map((s) => JSON.parse(s)),
    cases: cases.map(({ scope, ...c }) => ({ ...c, scope: scopes.indexOf(JSON.stringify(scope)) })),
    checked: CHECKED.map(([tree, vars]) => ({ tree, vars: vars ?? null, problems: checkExpression(tree, { vars: vars ? new Set(vars) : null }) })),
  };
}

const rowsOf = async (idx, store) => Object.fromEntries(await Promise.all([...idx.records.keys()].map(async (k) => { const { id } = idx.records.get(k); return [id, await store.all(id)]; })));

/* What changed in the store: rows by record and key, null for one removed. Keys made on the
   way are named in the order their rows are listed, as each engine makes its own. */
async function outcome(idx, before, store, result, given) {
  const after = await rowsOf(idx, store);
  const known = new Set([...Object.values(before).flat().map((r) => r.id), ...given]);
  const made = Object.values(after).flat().map((r) => r.id).filter((k) => !known.has(k) && /-[0-9a-z]{12,}$/.test(k));
  const rows = {};
  for (const [id, list] of Object.entries(after)) {
    const { keyName } = idx.recordById(id);
    const was = new Map(before[id].map((r) => [String(r[keyName]), JSON.stringify(r)]));
    for (const r of list) {
      if (was.get(String(r[keyName])) !== JSON.stringify(r)) (rows[id] ??= {})[r[keyName]] = r;
      was.delete(String(r[keyName]));
    }
    for (const k of was.keys()) (rows[id] ??= {})[k] = null;
  }
  let text = JSON.stringify({ result, rows });
  made.forEach((k, i) => { text = text.replaceAll(k, `made-${i + 1}`); });
  return JSON.parse(text);
}

async function appCases({ name, document, read, runs, each }) {
  const doc = read();
  const idx = indexDefinition(doc);
  const people = idx.app.samples.identities;
  const who = (id) => people.find((p) => p.id === id);
  const now = idx.app.samples.clock;
  const snapshots = {};
  for (const p of people) {
    const s = await readSnapshot(idx, memoryStore(idx), p);
    // Everything one person sees worked out, then for each person what differs and what they may see.
    const all = plain(s.all);
    const base = snapshots[people[0].id]?.all ?? all;
    const differs = all === base ? all : Object.fromEntries(Object.entries(all).map(([id, rows]) => [id, rows.filter((r, i) => JSON.stringify(r) !== JSON.stringify(base[id][i]))]));
    snapshots[p.id] = { all: differs, sees: Object.fromEntries(Object.entries(s.records).map(([id, rows]) => [id, rows.map((r) => r.$key)])) };
  }
  const start = await rowsOf(idx, memoryStore(idx));
  const answer = async (c, run) => {
    const store = memoryStore(idx);
    const result = await run(store);
    return { ...c, ...(await outcome(idx, start, store, result, Object.values(c.params ?? {}))) };
  };
  const actions = [];
  for (const c of runs(doc)) actions.push(await answer(c, (store) => runAction(idx, store, who(c.as), c.action, c.params, { now })));
  const several = [];
  for (const c of each(doc)) several.push(await answer(c, (store) => runActionEach(idx, store, who(c.as), c.action, c.each, { now })));
  // The app's own checks, and the rows each leaves behind.
  const stores = [];
  const { checks } = await runChecks(doc, { store: () => { stores.push(memoryStore(idx)); return stores.at(-1); } });
  const own = [];
  for (const [i, { id, ok, steps }] of checks.entries()) own.push({ id, ...(await outcome(idx, start, stores[i], { ok, steps: steps.map((s) => (s.kind === "assert" ? s.ok : s.got)) }, [])) });
  return {
    ...(document ? { document } : { definition: doc }),
    snapshots,
    actions,
    several,
    checks: own,
    ...(name === "crew" ? { history: await historyCases(idx, who), replies: await replies(idx, who, now, runs(doc)) } : {}),
  };
}

/* What a host is told to do for each action: one change for each row, and the messages. */
async function replies(idx, who, now, cases) {
  const out = [];
  for (const c of cases) {
    const records = Object.entries(await rowsOf(idx, memoryStore(idx))).map(([record, rows]) => ({ record, rows }));
    const reply = multiReply(idx, await execute(idx, who(c.as), { operation: c.action, inputs: c.params, records }, now));
    const made = reply.effects.filter((e) => e.kind === "insert").map((e) => e.values.id).filter((k) => /-[0-9a-z]{12,}$/.test(k));
    out.push({ ...c, reply: JSON.parse(made.reduce((text, k, i) => text.replaceAll(k, `made-${i + 1}`), JSON.stringify(reply))) });
  }
  return out;
}

async function historyCases(idx, who) {
  const kept = historyStore(memoryStore(idx), idx, () => who("bo"));
  for (const [action, params] of [["change-job", { target: "j1", size: 7 }], ["clear-closed", {}], ["link-job", { job: "j4", person: "ana" }]]) await runAction(idx, kept.store, who("bo"), action, params);
  // A clock the cases control.
  const entries = kept.entries.map((e, i) => ({ ...e, at: new Date(Date.UTC(2026, 10, 25, 15, 0, Math.floor(i / 2))).toISOString() }));
  const asks = [];
  for (const as of ["ana", "bo"]) {
    const { records } = await readSnapshot(idx, kept.store, who(as));
    for (const query of [{}, { record: "job" }, { record: "job", key: "j4" }, { limit: 1 }, { limit: "x" }, { limit: 0 }, { record: "person" }, { record: "nope" }]) {
      try {
        asks.push({ as, query, ids: visibleHistory(idx, who(as), records, entries, query).map((e) => e.id) });
      } catch (e) {
        asks.push({ as, query, refused: e.message });
      }
    }
  }
  return { rows: await rowsOf(idx, kept.store), entries, asks };
}

/* One case to a line, so that a change to an answer reads as one. */
const write = (value) => {
  const lines = (v) => (Array.isArray(v) ? `[${v.length ? `\n${v.map((x) => JSON.stringify(x)).join(",\n")}\n` : ""}]` : JSON.stringify(v));
  return `{\n${Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${lines(v)}`).join(",\n")}\n}\n`;
};

/** The recorded files, by name: their text as it should be. */
export async function recorded() {
  const files = { "expressions.json": write(expressionCases()) };
  for (const app of APPS) files[`apps/${app.name}.json`] = write(await appCases(app));
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(new URL("./apps/", import.meta.url), { recursive: true });
  for (const [name, text] of Object.entries(await recorded())) {
    writeFileSync(new URL(name, import.meta.url), text);
    console.log(name, `${Math.round(text.length / 1024)} KB`);
  }
}
