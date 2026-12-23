/* What a queue region shows: the record's rows that are waiting (its filter,
   in its sort's order), one at a time, each with its title (the label, else
   the row's name), its facts (fields) and which of the queue's decisions the
   person may make on it: approve, reject (with reject.comment as it would be)
   and assign (with assign.to as it would be). The people an item can be
   assigned to are the choices of the parameter the assign placement binds to
   assign.to. The renderer and the App Expert's report both read this. */
import type { Row } from "./contract";
import type { Placement, Region } from "./definition";
import { parameterChoices, placementVisible, resolveValue, rowName, rowsOf, ruleHolds, sortRows, valueLabel, type ResolvedValue, type Runtime, type Scope } from "./runtime";

/** Most items a queue holds at once; past it the queue says how many more are waiting. */
export const QUEUE_ITEMS = 200;

export interface QueueItem {
  id: string;
  row: Row;
  title: string;
  facts: Array<{ label: string; value: ResolvedValue }>;
  approvable: boolean;
  rejectable: boolean;
  assignable: boolean;
}
export interface QueueData {
  items: QueueItem[];
  /** Waiting items not held, past QUEUE_ITEMS. */
  more: number;
  /** Who (or what) an item can be assigned to. */
  people: Array<{ id: string; label: string }>;
}

const list = <T>(v: T[] | null | undefined): T[] => (Array.isArray(v) ? v : []);

/** Does a binding's value read a variable under head (assign.to for "assign")? */
function readsVar(value: unknown, head: string): boolean {
  const text = typeof value === "string" ? value : value && typeof value === "object" && "expression" in value ? String((value as { expression: unknown }).expression) : JSON.stringify(value ?? null);
  return new RegExp(`"var"\\s*:\\s*\\[?\\s*"${head}(\\.|")`).test(text);
}

/** The parameter an assign placement sets from assign.to. */
export function assignParameter(p: Placement | undefined): string | undefined {
  return list(p?.bind).find((b) => b.value != null && readsVar(b.value, "assign"))?.parameter;
}

export function queueOf(rt: Runtime, region: Region, scope: Scope): QueueData | null {
  const rec = region.record ? rt.idx.record(region.record) : undefined;
  if (!rec) return null;
  const waiting = rowsOf(rt, rec.id).filter((r) => ruleHolds(region.filter, { ...scope, row: r }));
  const rows = sortRows(rt, waiting, scope, (region.sort ?? []).map((s) => ({ vr: s.by, dir: s.direction ?? "ascending" })));
  const param = assignParameter(region.assign);
  const people = region.assign && param ? parameterChoices(rt, region.assign, param, scope).map((o) => ({ id: o.value, label: o.label })) : [];
  const items = rows.slice(0, QUEUE_ITEMS).map((r): QueueItem => {
    const s: Scope = { ...scope, row: r };
    return {
      id: r.$key,
      row: r,
      title: region.label ? resolveValue(rt, region.label, r, s).text || rowName(rec, r) : rowName(rec, r),
      facts: (region.fields ?? []).map((vr) => ({ label: valueLabel(rt, vr), value: resolveValue(rt, vr, r, s) })).filter((f) => f.value.raw != null && f.value.raw !== ""),
      approvable: !!region.approve && placementVisible(rt, region.approve, s),
      rejectable: !!region.reject && placementVisible(rt, region.reject, { ...s, reject: { comment: "" } }),
      assignable: !!region.assign && people.length > 0 && placementVisible(rt, region.assign, { ...s, assign: { to: people[0].id } }),
    };
  });
  return { items, more: Math.max(0, rows.length - QUEUE_ITEMS), people };
}
