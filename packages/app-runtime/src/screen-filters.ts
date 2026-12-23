/* A screen's filters (a dashboard's client and dates): chosen once above the
   screen, they narrow every region on it at once. Each filter names the
   fields it filters by, one per record it applies to; while a value is
   chosen, a row of such a record is kept only when its field matches (a
   choice: the same value; dates: a day within the period). The screen is
   drawn from a runtime whose rows are already narrowed, so lists, charts,
   stats tiles, boards and queues all agree without each being told. A
   record no filter names is left whole. The chosen values are also in scope
   as filters.<id> (a choice's value; dates as {from, to}), for a title or a
   tile that says what is shown. */
import type { Row } from "./contract";
import type { Ref, Screen, ScreenFilter } from "./definition";
import { humanize } from "./engine";
import { controlOptions, createRuntime, displayField, foreignKeyOf, rowsOf, type Runtime, type Scope } from "./runtime";
import { addDays, isoDay, startOfWeek } from "./week-grid";

export const PERIODS = ["all", "today", "this-week", "last-week", "this-month", "last-month", "this-quarter", "last-quarter", "this-year", "last-year", "last-30-days", "last-90-days"] as const;
export type Period = (typeof PERIODS)[number];
export const PERIOD_LABELS: Record<Period | "custom", string> = {
  all: "All dates", today: "Today", "this-week": "This week", "last-week": "Last week", "this-month": "This month", "last-month": "Last month",
  "this-quarter": "This quarter", "last-quarter": "Last quarter", "this-year": "This year", "last-year": "Last year",
  "last-30-days": "Last 30 days", "last-90-days": "Last 90 days", custom: "Custom dates",
};

/** A filter's chosen value: a choice's value (null: all), or a period with its from and to dates (ISO days; null: open). */
export interface FilterValue { value?: string | null; period?: Period | "custom"; from?: string | null; to?: string | null }
export type FilterValues = Record<string, FilterValue>;

const list = <T>(v: T[] | null | undefined): T[] => (Array.isArray(v) ? v : []);
const utcDay = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));

/** The first and last day of a period, as of now (weeks start on Monday); null for all dates. */
export function periodRange(period: Period, now: Date): { from: string; to: string } | null {
  const y = now.getUTCFullYear(), m = now.getUTCMonth(), d = now.getUTCDate();
  const q = Math.floor(m / 3) * 3;
  const span = (a: Date, b: Date) => ({ from: isoDay(a), to: isoDay(b) });
  switch (period) {
    case "all": return null;
    case "today": return span(utcDay(y, m, d), utcDay(y, m, d));
    case "this-week": { const s = startOfWeek(now); return span(s, addDays(s, 6)); }
    case "last-week": { const s = addDays(startOfWeek(now), -7); return span(s, addDays(s, 6)); }
    case "this-month": return span(utcDay(y, m, 1), utcDay(y, m + 1, 0));
    case "last-month": return span(utcDay(y, m - 1, 1), utcDay(y, m, 0));
    case "this-quarter": return span(utcDay(y, q, 1), utcDay(y, q + 3, 0));
    case "last-quarter": return span(utcDay(y, q - 3, 1), utcDay(y, q, 0));
    case "this-year": return span(utcDay(y, 0, 1), utcDay(y, 11, 31));
    case "last-year": return span(utcDay(y - 1, 0, 1), utcDay(y - 1, 11, 31));
    case "last-30-days": return span(utcDay(y, m, d - 29), utcDay(y, m, d));
    case "last-90-days": return span(utcDay(y, m, d - 89), utcDay(y, m, d));
  }
}

/** The choices a choice filter offers: its options, else its first field's (the rows its key leads to, its fixed values, yes and no, or the values rows hold). */
export function filterChoices(rt: Runtime, f: ScreenFilter, scope: Scope): Array<{ value: string; label: string }> {
  const own = controlOptions(rt, f.options);
  if (own) return own(scope);
  const field = f.fields?.[0] ? rt.idx.field(f.fields[0]) : undefined;
  if (!field) return [];
  const fk = foreignKeyOf(rt, field);
  const target = fk ? rt.idx.record(fk.target) : undefined;
  if (target) {
    const named = displayField(target);
    return rowsOf(rt, target.id)
      .map((r) => ({ value: r.$key, label: named && r[named.name] != null && r[named.name] !== "" ? String(r[named.name]) : r.$key }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }
  if (field.type === "boolean") return [{ value: "true", label: "Yes" }, { value: "false", label: "No" }];
  if (field.allowedValues.length) return field.allowedValues.map((v) => ({ value: String(v), label: humanize(String(v)) }));
  const rec = rt.idx.record(field.record);
  return [...new Set(rowsOf(rt, rec?.id).map((r) => r[field.name]).filter((v) => v != null && v !== "").map(String))]
    .sort((a, b) => a.localeCompare(b)).map((v) => ({ value: v, label: v }));
}

/** Each filter's starting value: its default (a period for dates, a value for a choice), else all. */
export function initialFilters(rt: Runtime, screen: Screen): FilterValues {
  const out: FilterValues = {};
  for (const f of list(screen.filters)) {
    if (f.dates) {
      const period = (PERIODS as readonly string[]).includes(String(f.default)) ? (f.default as Period) : "all";
      const r = periodRange(period, new Date(rt.snapshot.now));
      out[f.id] = { period, from: r?.from ?? null, to: r?.to ?? null };
    } else out[f.id] = { value: f.default != null && f.default !== "" ? String(f.default) : null };
  }
  return out;
}

/** Is a filter narrowing anything now? */
export const isActive = (f: ScreenFilter, v: FilterValue | undefined) => (f.dates ? !!(v?.from || v?.to) : v?.value != null && v.value !== "");

/** The chosen values as expressions read them: filters.<id> is a choice's value (null: all) or {from, to}. */
export function filtersScope(screen: Screen, values: FilterValues): { filters: Record<string, unknown> } {
  const out: Record<string, unknown> = {};
  for (const f of list(screen.filters)) {
    const v = values[f.id];
    out[f.id] = f.dates ? { from: v?.from ?? null, to: v?.to ?? null } : v?.value ?? null;
  }
  return { filters: out };
}

/** The runtime the screen is drawn from: each filtered record's rows narrowed by every active filter naming one of its fields
    (keep: the screen's own row, which stays). */
export function filteredRuntime(rt: Runtime, screen: Screen, values: FilterValues, keep?: { record: string; key: string }): Runtime {
  const tests = new Map<string, Array<(r: Row) => boolean>>();
  for (const f of list(screen.filters)) {
    const v = values[f.id];
    if (!isActive(f, v)) continue;
    for (const ref of list<Ref>(f.fields)) {
      const field = rt.idx.field(ref);
      const rec = field ? rt.idx.record(field.record) : undefined;
      if (!field || !rec) continue;
      const name = field.name;
      const test = f.dates
        ? (r: Row) => {
            const raw = r[name];
            if (raw == null || raw === "") return false;
            const day = String(raw).slice(0, 10);
            return (!v!.from || day >= v!.from) && (!v!.to || day <= v!.to);
          }
        : (r: Row) => r[name] != null && String(r[name]) === v!.value;
      tests.set(rec.id, [...(tests.get(rec.id) ?? []), test]);
    }
  }
  if (!tests.size) return rt;
  const records: Record<string, Row[]> = { ...rt.snapshot.records };
  // The screen's own row (a screen of one row) is never filtered away from under it.
  for (const [id, ts] of tests) records[id] = list(records[id]).filter((r) => (keep && keep.record === id && r.$key === keep.key) || ts.every((t) => t(r)));
  return createRuntime(rt.definition, rt.idx, rt.identity, { ...rt.snapshot, records });
}

/** What the filters say they show, for a person or an agent: "Client: Acme; Dates: This month (1 Dec to 31 Dec)". */
export function describeFilters(rt: Runtime, screen: Screen, values: FilterValues, scope: Scope): Array<{ id: string; label: string; shows: string }> {
  return list(screen.filters).map((f) => {
    const v = values[f.id];
    if (f.dates) {
      const named = PERIOD_LABELS[v?.period ?? "all"] ?? "Custom dates";
      const span = v?.from || v?.to ? ` (${v?.from ?? "…"} to ${v?.to ?? "…"})` : "";
      return { id: f.id, label: f.label, shows: v?.period === "all" || !isActive(f, v) ? "All dates" : `${named}${span}` };
    }
    const choice = v?.value != null ? filterChoices(rt, f, scope).find((c) => c.value === v.value) : undefined;
    return { id: f.id, label: f.label, shows: v?.value == null ? "All" : choice?.label ?? v.value };
  });
}
