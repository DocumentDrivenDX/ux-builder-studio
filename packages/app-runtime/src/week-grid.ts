/* A week grid's lines and cells, without React: which lines a week shows (by
   the region's rowBy fields, with the weeks before it carried over and lines
   added by hand), each line's label, and which placement typing an amount
   into a cell runs. The grid on screen (regions/WeekGridRegion.tsx) and an
   agent driving the app (agent.ts) both read the grid through this. */
import type { Row } from "./contract";
import type { FieldInfo } from "./definition-api";
import type { ControlOptions, Placement, Ref, Region } from "./definition";
import { controlOptions, foreignKeyOf, resolveValue, rowName, rowsOf, ruleHolds, type Runtime, type Scope } from "./runtime";
import { toNumber } from "./format";

export const GRID_DAYS = 7;
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (d: Date, n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n));
const norm = (v: unknown) => (v == null || v === "" ? null : String(v));
export const round2 = (n: number) => Math.round(n * 100) / 100;
const dayOf = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/** Below this width (the grid's own, not the window's) the grid shows one day at a time, with a day switcher. */
export const GRID_DAY_VIEW_BELOW = 640;

/** How a week grid lays out in a width: the whole week, or one day at a time. A grid not measured yet shows the week. */
export const gridLayout = (width: number | null): "week" | "day" => (width != null && width < GRID_DAY_VIEW_BELOW ? "day" : "week");

/** The day a one-day grid opens on: today in this week, else the week's first day. */
export const openingDay = (week: Date, today: Date): number => {
  const i = Math.round((dayOf(today).getTime() - week.getTime()) / 864e5);
  return i >= 0 && i < GRID_DAYS ? i : 0;
};

/** Monday 00:00 (UTC) of the week containing `d`. */
export function startOfWeek(d: Date): Date {
  const s = dayOf(d);
  s.setUTCDate(s.getUTCDate() - ((s.getUTCDay() + 6) % 7));
  return s;
}

const monthDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const monthDayYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** "9–15 Nov 2026", or "30 Nov – 6 Dec 2026" across months. */
export function weekRangeLabel(start: Date): string {
  const end = addDays(start, 6);
  if (start.getUTCMonth() === end.getUTCMonth() && start.getUTCFullYear() === end.getUTCFullYear()) return `${start.getUTCDate()}–${monthDayYear.format(end)}`;
  return `${start.getUTCFullYear() === end.getUTCFullYear() ? monthDay.format(start) : monthDayYear.format(start)} – ${monthDayYear.format(end)}`;
}

/** One field of a line, resolved. */
export interface GridPart {
  field: Ref;
  label?: string;
  options?: ControlOptions;
  info: FieldInfo;
}

export interface GridLine {
  key: string;
  /** The line's values, by field name (null for none). */
  values: Record<string, unknown>;
  label: string;
  detail: string;
  /** The rows of each day, the week's first day first. */
  days: Row[][];
}

export function gridParts(rt: Runtime, region: Region): GridPart[] {
  return (region.rowBy ?? []).map((b) => ({ ...b, info: rt.idx.field(b.field) })).filter((b): b is GridPart => !!b.info);
}

/* What a line's value reads as when the choices no longer offer it (a project
   since closed or unassigned): the referenced row's name, never its raw key;
   no value at all reads "No project". */
function valueName(rt: Runtime, p: GridPart, v: unknown): string {
  const title = p.label ?? p.info.title;
  if (v == null || v === "") return `No ${title.toLowerCase()}`;
  const fk = foreignKeyOf(rt, p.info);
  const target = fk ? rt.idx.record(fk.target) : undefined;
  const row = target ? rowsOf(rt, target.id).find((r) => r.$key === String(v)) : undefined;
  return row ? rowName(target, row) : String(v);
}

/** The key a line's values make: the same values, the same line. */
export const lineKey = (parts: GridPart[], values: Record<string, unknown>) => JSON.stringify(parts.map((p) => norm(values[p.info.name])));

/** The lines a week shows, sorted by label. weekScope is the screen's scope with week: { start, end }. */
export function gridLines(rt: Runtime, region: Region, parts: GridPart[], weekScope: Scope, week: Date, added: Array<Record<string, unknown>> = []): GridLine[] {
  const rec = region.record ? rt.idx.record(region.record) : undefined;
  const dateField = region.date ? rt.idx.field(region.date) : undefined;
  const measureField = region.measure?.field ? rt.idx.field(region.measure.field) : undefined;
  if (!rec || !dateField || !measureField) return [];
  const start = isoDay(week);
  const end = isoDay(addDays(week, GRID_DAYS - 1));
  const carry = Math.max(0, Math.min(4, region.carryWeeks ?? 1));
  const from = isoDay(addDays(week, -7 * carry));
  const rows = rowsOf(rt, rec.id).filter((r) => {
    const d = String(r[dateField.name] ?? "").slice(0, 10);
    return d >= from && d <= end && ruleHolds(region.filter, { ...weekScope, row: r });
  });
  const byKey = new Map<string, GridLine & { sample?: Row }>();
  const lineFor = (values: Record<string, unknown>, sample?: Row) => {
    const key = lineKey(parts, values);
    let l = byKey.get(key);
    if (!l) {
      l = { key, values: Object.fromEntries(parts.map((p) => [p.info.name, norm(values[p.info.name])])), label: "", detail: "", days: Array.from({ length: GRID_DAYS }, () => []), sample };
      byKey.set(key, l);
    }
    if (sample && !l.sample) l.sample = sample;
    return l;
  };
  for (const r of rows) {
    const l = lineFor(r, r);
    const d = String(r[dateField.name]).slice(0, 10);
    if (d >= start) l.days[Math.round((Date.parse(`${d}T00:00:00Z`) - week.getTime()) / 864e5)]?.push(r);
  }
  for (const values of added) lineFor(values);
  // Labels: the region's label and detail from one of the line's rows, else the options' labels of its values.
  const optionLabel = (p: GridPart, v: unknown, choice: Record<string, unknown>) =>
    controlOptions(rt, p.options)?.({ ...weekScope, input: choice }).find((o) => o.value === norm(v))?.label ?? valueName(rt, p, v);
  const out = [...byKey.values()].map((l) => {
    const s = l.sample ? { ...weekScope, row: l.sample } : null;
    const lv = s && region.label ? resolveValue(rt, region.label, l.sample, s) : null;
    const own = lv && lv.raw != null && lv.raw !== "" ? lv.text : "";
    const label = own || (parts[0] ? optionLabel(parts[0], l.values[parts[0].info.name], l.values) : "");
    const dv = s && region.detail ? resolveValue(rt, region.detail, l.sample, s) : null;
    const detail = dv ? (dv.raw == null || dv.raw === "" ? "" : dv.text)
      : parts.slice(1).map((p) => optionLabel(p, l.values[p.info.name], l.values)).filter(Boolean).join(" · ");
    return { key: l.key, values: l.values, days: l.days, label, detail };
  });
  return out.sort((a, b) => a.label.localeCompare(b.label) || a.detail.localeCompare(b.detail));
}

/** The sum of a cell's (or line's) rows' measure. */
export const gridSum = (rows: Row[], measure: string) => round2(rows.reduce((s, r) => s + (toNumber(r[measure]) ?? 0), 0));

/** The scope a cell's placements read: cell.day, cell.amount, cell.<line field>, and the row when it holds one. */
export const cellScope = (weekScope: Scope, line: Pick<GridLine, "values">, day: string, amount: number, row?: Row): Scope => ({
  ...weekScope,
  row: row ?? null,
  cell: { ...line.values, day, amount },
});

/**
 * What typing this amount into a cell runs: create into an empty cell, change a
 * cell holding one row (remove when the amount is cleared), nothing when it is
 * unchanged; a cell holding several rows is changed one row at a time instead.
 */
export function cellEdit(region: Region, rows: Row[], amount: number, measure: string):
  | { kind: "same" }
  | { kind: "several" }
  | { kind: "none"; edit: "create" | "change" | "remove" }
  | { kind: "run"; edit: "create" | "change" | "remove"; placement: Placement; row?: Row } {
  if (round2(amount) === gridSum(rows, measure)) return { kind: "same" };
  if (rows.length > 1) return { kind: "several" };
  const edit = rows.length === 0 ? "create" : amount === 0 ? "remove" : "change";
  const placement = region.cell?.[edit];
  if (!placement) return { kind: "none", edit };
  return { kind: "run", edit, placement, ...(rows[0] ? { row: rows[0] } : {}) };
}
