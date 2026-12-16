/* Checks: how an app must behave, declared in its own definition (umf.app
   checks) and run here against its sample data. Each check starts from the
   samples in a fresh store, at the samples' clock unless it names its own, and
   runs its steps in order as sample people: a step runs one of the app's
   actions and expects an outcome (ok, refused, or a failure code), or asserts
   a rule that must hold for that person (rows() lists only what they may see).
   A check stops at its first failing step. Nothing here is specific to any
   app: an app's behaviour lives in its definition, never in code. */

import { evaluate, holds, parseRule } from "./expr.mjs";
import { indexDefinition } from "./model.mjs";
import { makeScope, memoryStore, readSnapshot, runAction } from "./engine.mjs";

const list = (v) => (Array.isArray(v) ? v : []);

/* Run an app's checks. `store(idx)` makes a fresh store seeded with the
   samples (default: in memory); `handlers` run actions bound to handlers
   (e.g. connectors, which on sample data answer with their samples).
   Returns {ran, passed, failed, checks: [{id, title, ok, steps}]}. */
export async function runChecks(doc, { only, store: makeStore = (idx) => memoryStore(idx), handlers } = {}) {
  const idx = indexDefinition(doc);
  const people = list(idx.app.samples?.identities);
  const checks = [];
  for (const c of list(idx.app.checks)) {
    if (only && !only.includes(c.id)) continue;
    const store = await makeStore(idx);
    const now = c.clock ?? idx.app.samples?.clock;
    const steps = [];
    let ok = true;
    for (const [index, s] of list(c.steps).entries()) {
      const who = people.find((p) => p.id === s.as);
      const step = { index, as: s.as, ...(s.note ? { note: s.note } : {}), kind: s.assert ? "assert" : "action", ...(s.action ? { action: s.action } : {}) };
      try {
        if (!who) throw new Error(`There is no sample person ${s.as}`);
        const snap = await readSnapshot(idx, store, who, { now });
        const scope = makeScope(idx, snap.records, who, snap.now);
        if (s.assert) {
          step.ok = holds(s.assert, scope);
          if (!step.ok) {
            const why = whyNot(parseRule(s.assert), scope);
            step.message = `Did not hold for ${who.name}${s.note ? `: ${s.note}` : ""}${why ? ` (${why})` : ""}`;
          }
        } else {
          const params = { ...(s.params ?? {}) };
          for (const [k, r] of Object.entries(s.bind ?? {})) params[k] = evaluate(parseRule(r), scope);
          const r = await runAction(idx, store, who, s.action, params, { now, handlers });
          const want = s.outcome ?? "ok";
          const got = r.ok ? "ok" : r.code;
          step.expected = want;
          step.got = got;
          step.ok = want === "ok" ? r.ok === true : want === "refused" ? r.ok === false : r.ok === false && r.code === want;
          if (!step.ok) step.message = r.ok ? `${s.action} ran, but it should have been refused (${want})` : `${s.action} was refused with ${r.code}: ${r.message}${want === "ok" ? "" : ` (expected ${want})`}`;
          else if (!r.ok) step.message = r.message;
          // How many messages it sent (one per person per message), when the step says.
          const sent = list(r.notifications).reduce((n, m) => n + list(m.to).length, 0);
          if (step.ok && Number.isInteger(s.notified) && sent !== s.notified) {
            step.ok = false;
            step.message = `${s.action} sent ${sent} message${sent === 1 ? "" : "s"}${sent ? ` (to ${list(r.notifications).flatMap((m) => m.to).join(", ")})` : ""}; the check expects ${s.notified}`;
          } else if (sent) step.message = `Sent ${sent} message${sent === 1 ? "" : "s"}, to ${list(r.notifications).flatMap((m) => m.to).join(", ")}`;
        }
      } catch (e) {
        step.ok = false;
        step.message = `The step could not run: ${e?.message ?? e}`;
      }
      steps.push(step);
      if (!step.ok) { ok = false; break; }
    }
    checks.push({ id: c.id, title: c.title, ok, steps, total: list(c.steps).length });
  }
  const passed = checks.filter((c) => c.ok).length;
  return { ran: checks.length, passed, failed: checks.length - passed, checks };
}

/* Which part of a failed assertion didn't hold, with what its sides came to,
   so whoever wrote it can tell a wrong app from a wrong expectation:
   "the first comparison: 18, not == 17". */
const COMPARE = new Set(["==", "!=", "<", ">", "<=", ">="]);
const shown = (v) => { const t = v === undefined ? "nothing" : JSON.stringify(v); return t.length > 80 ? `${t.slice(0, 77)}…` : t; };
function whyNot(tree, scope, at = "") {
  if (!tree || typeof tree !== "object" || Array.isArray(tree)) return null;
  const [op] = Object.keys(tree);
  const args = Array.isArray(tree[op]) ? tree[op] : [tree[op]];
  try {
    if (op === "and") {
      for (const [i, a] of args.entries()) {
        let ok;
        try { ok = !!evaluate(a, scope); } catch { ok = false; }
        if (!ok) return whyNot(a, scope, `part ${i + 1} of ${args.length}`) ?? `part ${i + 1} of ${args.length} did not hold`;
      }
      return null;
    }
    if ((op === "some" || op === "all") && args.length === 2) {
      // Over a list: name the row nearest to holding (some) or the first that doesn't (all), and why.
      const items = evaluate(args[0], scope);
      const pre = at ? `${at}: ` : "";
      if (!Array.isArray(items) || !items.length) return `${pre}there are no rows to look at`;
      const inner = (x) => ({ ...scope, row: x, item: x, outer: scope.row });
      const holds1 = (t, sc) => { try { return !!evaluate(t, sc); } catch { return false; } };
      const named = (x) => (x && typeof x === "object" ? x.id ?? x.name ?? x.title : x);
      if (op === "all") {
        const bad = items.find((x) => !holds1(args[1], inner(x)));
        return bad === undefined ? null : `${pre}row ${shown(named(bad))}: ${whyNot(args[1], inner(bad)) ?? "did not hold"}`;
      }
      const parts = Object.keys(args[1] ?? {})[0] === "and" ? args[1].and : [args[1]];
      const score = (x) => parts.filter((t) => holds1(t, inner(x))).length;
      const near = items.reduce((b, x) => (score(x) > score(b) ? x : b), items[0]);
      return `${pre}none of ${items.length} rows held; nearest, ${shown(named(near))}: ${whyNot(args[1], inner(near)) ?? "did not hold"}`;
    }
    if (COMPARE.has(op) && args.length === 2) {
      const [l, r] = args.map((a) => evaluate(a, scope));
      return `${at ? `${at}: ` : ""}${shown(l)}, not ${op} ${shown(r)}`;
    }
  } catch (e) {
    return `${at ? `${at}: ` : ""}${e?.message ?? e}`;
  }
  return null;
}

