/* Action steps (umf.app 0.1.0, `actionSteps`): how the studio carries out a
   umf.actions action that a graph-write recipe can't express. Such an action
   keeps everything UMF's action contract says about it (parameters,
   preconditions, failures, read and write frames, role authorization,
   attribution, single-store atomicity); only its binding differs: a handler
   binding whose profile is umf.app and whose handler is steps:<action id>,
   the same way umf.connect binds an import or a call. UMF keeps the binding
   and leaves its execution to a qualified executor, which for this profile is
   the studio's engine (engine.mjs runs the steps).

   What steps add to a recipe:
   - values computed by umf.app.expr expressions (the inputs, the signed-in
     person, today and now, the row being worked on, rows created by earlier
     steps), not only inputs and literals;
   - changes to every row a condition keeps (update or delete each, or create
     one row for each row of another record), bounded at 256 rows a step.

   This module is pure: declarations only, shared by the engine, the
   validator, the operations and the renderer. */

import { APP, refKey } from "./model.mjs";

const list = (v) => (Array.isArray(v) ? v : []);

export const STEPS_PROFILE = Object.freeze({ id: APP, version: "0.1.0" });
/* The most rows one step may touch: UMF's bound on a write frame (maxEntities). */
export const MAX_STEP_ROWS = 256;
export const STEP_FAILURES = Object.freeze([
  { code: "TOO_MANY_ROWS", message: `This would change more than ${MAX_STEP_ROWS} rows at once`, retryable: false },
  { code: "STEP_INVALID", message: "A value this action works out is not valid for its field", retryable: false },
]);

export const stepsHandlerId = (actionId) => `steps:${actionId}`;
export const isStepsAction = (a) => a?.binding?.kind === "handler" && a.binding.profile?.id === APP;

/** The steps of an action bound to the umf.app handler profile ([] for any other action). */
export function stepsOf(idx, a) {
  if (!isStepsAction(a)) return [];
  return list(list(idx.app?.actionSteps).find((s) => s.action === a.id)?.steps);
}

/**
 * What an action changes, for any binding: [{record, kind, many}] where kind
 * is create | update | delete and `many` says it may touch more than one row.
 * A umf.connect import creates or updates rows of its record.
 */
export function actionWrites(idx, a) {
  if (!a) return [];
  if (isStepsAction(a)) {
    // A notify step changes nothing: it sends messages about rows (actionMessages).
    return stepsOf(idx, a).filter((s) => s.kind !== "notify").map((s) => ({
      record: idx.record(s.record)?.id ?? s.record?.element,
      kind: s.kind,
      many: s.kind === "create" ? !!s.from : !s.row,
    }));
  }
  if (a.binding?.kind === "recipe") {
    return list(a.binding.effects).flatMap((e) => {
      if (e.kind === "create") return [{ record: idx.record(e.record)?.id ?? e.record?.element, kind: "create", many: false }];
      if (e.kind === "set" || e.kind === "delete") {
        const prm = list(a.parameters).find((p) => p.id === e.entity?.parameter);
        const rec = prm ? idx.record(prm.target)?.id : null;
        return rec ? [{ record: rec, kind: e.kind === "set" ? "update" : "delete", many: false }] : [];
      }
      if (e.kind === "link" || e.kind === "unlink") {
        const rel = idx.relationships.get(e.relationship?.relationship);
        const rec = rel ? idx.record(rel.source)?.id : null;
        return rec ? [{ record: rec, kind: "update", many: false }] : [];
      }
      return [];
    });
  }
  return list(a.writes).map((w) => ({ record: idx.record(w.record)?.id ?? w.record?.element, kind: w.create ? "create" : w.delete ? "delete" : "update", many: (w.maxEntities ?? 1) > 1 }));
}

/** The messages an action's notify steps send: [{record, channel, template, many}]. */
export function actionMessages(idx, a) {
  return stepsOf(idx, a).filter((s) => s.kind === "notify").map((s) => ({ record: idx.record(s.record)?.id ?? s.record?.element, channel: s.notify?.channel, template: s.notify?.template, many: !s.row }));
}

/** Does the action delete rows (so every placement of it asks for confirmation)? */
export const actionDeletes = (idx, a) => actionWrites(idx, a).some((w) => w.kind === "delete");

/** The record an action creates a row of first, if any (its key is what the renderer navigates to). */
export const actionCreates = (idx, a) => actionWrites(idx, a).find((w) => w.kind === "create")?.record ?? null;

/** The step's records as UMF references, for frames and diagnostics. */
export const stepRecordKey = (s) => refKey(s.record);
