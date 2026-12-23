/* What a board region shows: a record's rows as cards in columns, one column
   for each value of its groupBy field, in that field's order (a fixed list's
   values as declared, the rows of the record a key leads to by name, yes and
   no, or else the values the rows hold). Rows with no value get a column of
   their own, after the others, only when there are any. Each card carries its
   row, its title (the label, else the row's name), its facts (fields) and
   whether the person may move it (the move placement, with move.to and
   move.from as they would be). The renderer and the App Expert's report both
   read this. */
import type { Row } from "./contract";
import type { Region } from "./definition";
import { humanize } from "./engine";
import { displayField, foreignKeyOf, placementVisible, resolveValue, rowName, rowsOf, ruleHolds, sortRows, valueLabel, type ResolvedValue, type Runtime, type Scope } from "./runtime";

/** A column's id is its value as text; the column of rows with no value has this id. */
export const NO_VALUE = "\u0000none";
/** Most columns a board draws; a field with more values than this is not a board's. */
export const BOARD_COLUMNS = 12;
/** Most cards a column shows before saying how many more there are. */
export const BOARD_CARDS = 50;

export interface BoardColumn { id: string; title: string; value: string | null; count: number }
export interface BoardCard {
  id: string;
  row: Row;
  title: string;
  column: string;
  facts: Array<{ label: string; value: ResolvedValue }>;
  movable: boolean;
}
export interface BoardData {
  field: string;
  fieldTitle: string;
  columns: BoardColumn[];
  cards: BoardCard[];
  /** Cards not shown, by column id, past BOARD_CARDS. */
  more: Record<string, number>;
}

/** The variables a board's move placement reads: the value the card moves to and the one it leaves (null: no value). */
export interface BoardMove { to: string | null; from: string | null }

export function boardOf(rt: Runtime, region: Region, scope: Scope): BoardData | null {
  const rec = region.record ? rt.idx.record(region.record) : undefined;
  const field = region.groupBy?.field ? rt.idx.field(region.groupBy.field) : undefined;
  if (!rec || !field) return null;
  const all = rowsOf(rt, rec.id).filter((r) => ruleHolds(region.filter, { ...scope, row: r }));
  const rows = sortRows(rt, all, scope, (region.sort ?? []).map((s) => ({ vr: s.by, dir: s.direction ?? "ascending" })));
  const valueOf = (r: Row) => (r[field.name] == null || r[field.name] === "" ? null : String(r[field.name]));

  // The columns, in the field's own order.
  const fk = foreignKeyOf(rt, field);
  const target = fk ? rt.idx.record(fk.target) : undefined;
  let values: Array<{ value: string; title: string }>;
  if (target) {
    const named = displayField(target);
    values = rowsOf(rt, target.id)
      .map((t) => ({ value: t.$key, title: named && t[named.name] != null && t[named.name] !== "" ? String(t[named.name]) : t.$key }))
      .sort((a, b) => a.title.localeCompare(b.title));
  } else if (field.type === "boolean") {
    values = [{ value: "true", title: "Yes" }, { value: "false", title: "No" }];
  } else if (field.allowedValues.length) {
    values = field.allowedValues.map((v) => ({ value: String(v), title: humanize(String(v)) }));
  } else {
    values = [...new Set(rows.map(valueOf).filter((v): v is string => v != null))].sort((a, b) => a.localeCompare(b)).map((v) => ({ value: v, title: v }));
  }
  values = values.slice(0, BOARD_COLUMNS);
  const counts = new Map<string, number>();
  for (const r of rows) { const v = valueOf(r) ?? NO_VALUE; counts.set(v, (counts.get(v) ?? 0) + 1); }
  const fieldTitle = region.groupBy?.label ?? (target && fk ? target.title : field.title);
  const columns: BoardColumn[] = values.map((v) => ({ id: v.value, title: v.title, value: v.value, count: counts.get(v.value) ?? 0 }));
  const known = new Set(columns.map((c) => c.id));
  if (counts.has(NO_VALUE)) columns.push({ id: NO_VALUE, title: `No ${fieldTitle.toLowerCase()}`, value: null, count: counts.get(NO_VALUE)! });

  const shown = new Map<string, number>();
  const more: Record<string, number> = {};
  const cards: BoardCard[] = [];
  for (const r of rows) {
    const column = valueOf(r) ?? NO_VALUE;
    if (column !== NO_VALUE && !known.has(column)) continue; // a value past the columns drawn
    const n = (shown.get(column) ?? 0) + 1;
    shown.set(column, n);
    if (n > BOARD_CARDS) { more[column] = (more[column] ?? 0) + 1; continue; }
    const s: Scope = { ...scope, row: r };
    const from = column === NO_VALUE ? null : column;
    // Movable: the person may run the move placement on this row, with move.* as a move out of its column would set it.
    const elsewhere = columns.find((c) => c.id !== column);
    const movable = !!region.move && !!elsewhere && placementVisible(rt, region.move, { ...s, move: { to: elsewhere.value, from } satisfies BoardMove });
    cards.push({
      id: r.$key,
      row: r,
      title: region.label ? resolveValue(rt, region.label, r, s).text || rowName(rec, r) : rowName(rec, r),
      column,
      facts: (region.fields ?? []).map((vr) => ({ label: valueLabel(rt, vr), value: resolveValue(rt, vr, r, s) })).filter((f) => f.value.raw != null && f.value.raw !== ""),
      movable,
    });
  }
  return { field: field.name, fieldTitle, columns, cards, more };
}
