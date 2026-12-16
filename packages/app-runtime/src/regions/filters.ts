/* A collection's filters people choose (umf.ux filterBy): what each offers, which
   rows pass the ones applied, and the chips that say what is applied.

   A field of the listed record offers its values to tick (a choice's values, yes
   and no, the rows of the record a key leads to, or the values the rows hold),
   each with how many rows have it; a date or date-time offers a from and to date.
   Ticked values of one filter are alternatives (any of them); filters together
   all apply. */
import type { Row } from "../contract";
import type { FilterBy, Region } from "../definition";
import { humanize } from "../engine";
import { formatValue } from "../format";
import { displayField, foreignKeyOf, rowsOf, text, type Runtime, type Scope } from "../runtime";

export interface FilterChoice { value: string; label: string; count: number }
export type Filter =
  | { id: string; label: string; field: string; kind: "values"; options: FilterChoice[] }
  | { id: string; label: string; field: string; kind: "dates"; datetime: boolean };

/** What is applied: ticked values, or a from and to date (YYYY-MM-DD), by filter id. */
export type Applied = Record<string, string[] | { from?: string; to?: string }>;

const NONE = "";
const MAX_VALUES = 50;

/** The filters a collection offers over its rows (before any is applied). */
export function filtersOf(rt: Runtime, region: Region, rows: Row[], scope: Scope): Filter[] {
  return (region.filterBy ?? []).flatMap((fb: FilterBy, i): Filter[] => {
    const field = rt.idx.field(fb.field);
    if (!field) return [];
    const id = `f${i}`;
    const fk = foreignKeyOf(rt, field);
    const target = fb.options?.record ? rt.idx.record(fb.options.record) : fk ? rt.idx.record(fk.target) : undefined;
    const label = fb.label ? text(fb.label, scope) : target && fk ? target.title : field.title;
    if (field.type === "date" || field.type === "datetime") return [{ id, label, field: field.name, kind: "dates", datetime: field.type === "datetime" }];
    const counts = new Map<string, number>();
    for (const r of rows) {
      const v = r[field.name] == null ? NONE : String(r[field.name]);
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    let values: Array<{ value: string; label: string }>;
    if (target) {
      const named = fb.options?.label ? rt.idx.field(fb.options.label) : displayField(target);
      const byKey = new Map(rowsOf(rt, target.id).map((t) => [t.$key, named && t[named.name] != null && t[named.name] !== "" ? String(t[named.name]) : t.$key]));
      values = [...counts.keys()].filter((v) => v !== NONE).map((v) => ({ value: v, label: byKey.get(v) ?? v }));
    } else if (field.type === "boolean") {
      values = [{ value: "true", label: "Yes" }, { value: "false", label: "No" }];
    } else if (field.allowedValues.length) {
      values = field.allowedValues.map((v) => ({ value: String(v), label: humanize(String(v)) }));
    } else {
      values = [...counts.keys()].filter((v) => v !== NONE).map((v) => ({ value: v, label: v }));
    }
    if (!target && field.type !== "boolean" && !field.allowedValues.length) values.sort((a, b) => a.label.localeCompare(b.label));
    if (target) values.sort((a, b) => a.label.localeCompare(b.label));
    const options = values.slice(0, MAX_VALUES).map((o) => ({ ...o, count: counts.get(o.value) ?? 0 }));
    if (counts.has(NONE)) options.push({ value: NONE, label: `No ${label.toLowerCase()}`, count: counts.get(NONE)! });
    return [{ id, label, field: field.name, kind: "values", options }];
  });
}

/** The rows that pass every applied filter. */
export function applyFilters(rows: Row[], filters: Filter[], applied: Applied): Row[] {
  const active = filters.filter((f) => isApplied(applied[f.id]));
  if (!active.length) return rows;
  return rows.filter((r) => active.every((f) => {
    const raw = r[f.field];
    const a = applied[f.id];
    if (f.kind === "values") return (a as string[]).includes(raw == null ? NONE : String(raw));
    const { from, to } = a as { from?: string; to?: string };
    if (raw == null || raw === "") return false;
    const day = String(raw).slice(0, 10);
    return (!from || day >= from) && (!to || day <= to);
  }));
}

export function isApplied(a: Applied[string] | undefined): boolean {
  if (!a) return false;
  return Array.isArray(a) ? a.length > 0 : !!(a.from || a.to);
}

/** One chip per ticked value, and one per date range, to say what is applied and remove it. */
export function chipsOf(filters: Filter[], applied: Applied, now: string): Array<{ id: string; label: string; filter: string; value?: string }> {
  return filters.flatMap((f) => {
    const a = applied[f.id];
    if (!isApplied(a)) return [];
    if (f.kind === "values") return (a as string[]).map((v) => ({ id: `${f.id}:${v}`, label: `${f.label}: ${f.options.find((o) => o.value === v)?.label ?? v}`, filter: f.id, value: v }));
    const { from, to } = a as { from?: string; to?: string };
    const day = (d: string) => formatValue(d, "date", now);
    const span = from && to ? `${day(from)} to ${day(to)}` : from ? `from ${day(from)}` : `until ${day(to!)}`;
    return [{ id: f.id, label: `${f.label}: ${span}`, filter: f.id }];
  });
}

/** Applied, without one chip's value (or its whole date range). */
export function withoutChip(applied: Applied, chip: { filter: string; value?: string }): Applied {
  const a = applied[chip.filter];
  const next = { ...applied };
  if (Array.isArray(a) && chip.value !== undefined) next[chip.filter] = a.filter((v) => v !== chip.value);
  else delete next[chip.filter];
  return next;
}
