/* Taking a collection's rows out to a file. The rows are the ones the list
   shows at that moment, every page of them: its filter, the screen's filters,
   the filters and search the person has set and their sort. The fields are the
   list's columns and any the region adds for the file, each named as its
   column is. Values are what a spreadsheet can use: numbers stay numbers, dates
   stay as their ISO dates, and keys, choices and statuses are the words people
   read on the page. A CSV starts with a byte-order mark so a spreadsheet reads
   accented names right, and a text cell that would start a formula is quoted
   as text. Nothing leaves the page: the file is made in the browser from rows
   the person can already see. */
import type { Row } from "./contract";
import type { Region, ValueRef } from "./definition";
import { rawValue, resolveValue, rolesAllow, valueField, valueFormat, valueLabel, type Runtime, type Scope } from "./runtime";

export type ExportFormat = "csv" | "json";
export const EXPORT_FORMATS: readonly ExportFormat[] = ["csv", "json"];
export const FORMAT_LABELS: Record<ExportFormat, string> = { csv: "CSV, for a spreadsheet", json: "JSON" };

export interface ExportField { key: string; label: string; vr: ValueRef }
export interface ExportFile { name: string; type: string; body: string; rows: number }

const sameValue = (a: ValueRef, b: ValueRef) =>
  (a.field && b.field ? a.field.module === b.field.module && a.field.element === b.field.element : false)
  || (!!a.derived && a.derived === b.derived);

/** Whether this person sees the collection's Export button. */
export function mayExport(rt: Runtime, region: Region): boolean {
  return region.kind === "collection" && !!region.export && rolesAllow(region.export.roles, rt.identity);
}

/** The fields a collection's export offers: its columns, then the region's export fields it doesn't already show. */
export function exportFields(rt: Runtime, region: Region): ExportField[] {
  const all: ValueRef[] = [...(region.columns ?? [])];
  for (const f of region.export?.fields ?? []) if (!all.some((c) => sameValue(c, f))) all.push(f);
  const used = new Set<string>();
  return all.map((vr, i) => {
    const label = valueLabel(rt, vr) || `Column ${i + 1}`;
    let key = valueField(rt, vr)?.name ?? (vr.derived ? rt.derivedById.get(vr.derived)?.name : undefined) ?? slug(label) ?? `column_${i + 1}`;
    while (used.has(key)) key = `${key}_${i + 1}`;
    used.add(key);
    return { key, label, vr };
  });
}

/** The formats a collection's export offers, in the order given (default: CSV, then JSON). */
export function exportFormats(region: Region): ExportFormat[] {
  const asked = (region.export?.formats ?? []).filter((f): f is ExportFormat => EXPORT_FORMATS.includes(f as ExportFormat));
  return asked.length ? [...new Set(asked)] : [...EXPORT_FORMATS];
}

const DATE_FORMATS = new Set(["date", "datetime", "time"]);
const NUMBER_FORMATS = new Set(["number", "currency", "hours", "percent"]);

/** One value as the file holds it. */
export function exportValue(rt: Runtime, vr: ValueRef, row: Row, scope: Scope): string | number | boolean | null {
  const s: Scope = { ...scope, row };
  const raw = rawValue(rt, vr, row, s);
  if (raw == null || raw === "") return null;
  const format = valueFormat(rt, vr);
  if (format !== "status" && !Array.isArray(raw)) {
    if (typeof raw === "number" && (NUMBER_FORMATS.has(format) || format === "text")) return raw;
    if (DATE_FORMATS.has(format) && typeof raw === "string") return raw;
    if (typeof raw === "boolean") return raw;
  }
  return resolveValue(rt, vr, row, s).text;
}

const FORMULA = /^[=+\-@\t\r]/;

/** A CSV cell: quoted when it holds a comma, quote, line break or edge space; text that would start a formula is kept as text. */
export function csvCell(v: string | number | boolean | null): string {
  if (v == null) return "";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  let t = v;
  if (FORMULA.test(t)) t = `'${t}`;
  return /[",\r\n]|^\s|\s$/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

/** The file for these rows and fields. */
export function exportFile(rt: Runtime, rows: Row[], scope: Scope, opts: { format: ExportFormat; fields: ExportField[]; title: string }): ExportFile {
  const day = String(rt.snapshot.now ?? new Date().toISOString()).slice(0, 10);
  const base = `${slug(opts.title) ?? "export"}-${day}`.replace(/_/g, "-");
  const values = rows.map((r) => opts.fields.map((f) => exportValue(rt, f.vr, r, scope)));
  if (opts.format === "json") {
    const body = JSON.stringify(values.map((vs) => Object.fromEntries(opts.fields.map((f, i) => [f.key, vs[i]]))), null, 2);
    return { name: `${base}.json`, type: "application/json", body, rows: rows.length };
  }
  const lines = [opts.fields.map((f) => csvCell(f.label)), ...values.map((vs) => vs.map(csvCell))].map((l) => l.join(","));
  return { name: `${base}.csv`, type: "text/csv;charset=utf-8", body: `\uFEFF${lines.join("\r\n")}\r\n`, rows: rows.length };
}

function slug(s: string): string | undefined {
  const t = s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return t || undefined;
}
