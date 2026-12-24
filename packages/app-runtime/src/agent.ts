/* An app's screens for an agent, without React or a page: what one person
   sees on one screen (its regions, the rows they may see, the values as they
   read them) and every action offered to them there, each with a reference
   made from the definition (the placement's place in the screen, so the same
   screen always gives the same references), and running one of those offers
   as that person. It reads the definition and the person's snapshot through
   the same runtime functions the screens use, and runs through the same path
   their buttons do (run.ts), so what an agent is told and can do is what the
   person sees and can do: never a reading of the page's text.

   A reference names a placement in the screen's definition:
     actions/<i>                       the screen's header action i
     <region>/rowActions/<i>           a row's action i (with row: its key)
     <region>/bulkActions/<i>          an action on selected rows (selection)
     <region>/items/<i>                an actions region's button i
     <region>/eventActions/<i>         a schedule event's action i (row)
     <region>/move                     moving a schedule event or its end (row, start, end),
                                       or a board's card to another column (row, to)
     <region>/approve                  a queue's approve, on one item (row)
     <region>/reject                   a queue's reject, on one item, with its comment (row, comment)
     <region>/assign                   a queue's assign, of one item to one of its choices (row, to)
     <region>/weekActions/<i>          a week grid's week action i
     <region>/cell                     typing an amount into a week grid's cell (line, day, amount)
     <region>/form                     a form region's submit (inputs)
     <region>/<section>/rowActions/<i> a document section's line action i (row) */
import { exportFields, exportFormats, mayExport } from "./export-data";
import type { DataClient, Json, Location, Row } from "./contract";
import type { DocumentSection, Placement, Region, Screen } from "./definition";
import { chartOf } from "./chart-data";
import { connections, graphOf } from "./graph-data";
import { boardOf } from "./board-data";
import { queueOf } from "./queue-data";
import { describeFilters, filterChoices, filteredRuntime, filtersScope, initialFilters, PERIODS, periodRange, type FilterValues, type Period } from "./screen-filters";
import { formatValue, parseDate, toNumber } from "./format";
import { runPlacement, type RunOutcome } from "./run";
import {
  actionInputs,
  actionLabel,
  findRow,
  homeFor,
  initialValues,
  isDestructive,
  navigationFor,
  placementVisible,
  regionVisible,
  relatedRows,
  resolveNavigate,
  resolveValue,
  rowsOf,
  ruleHolds,
  screenById,
  screenVisible,
  scopeWith,
  sortRows,
  text,
  validateInputs,
  valueFormat,
  valueLabel,
  type ActionContext,
  type InputSpec,
  type Runtime,
  type Scope,
} from "./runtime";
import { mayRun } from "./engine";
import { filtersOf } from "./regions/filters";
import { addDays, cellEdit, cellScope, GRID_DAYS, gridLines, gridParts, gridSum, isoDay, lineKey, round2, startOfWeek, weekRangeLabel } from "./week-grid";
import { moveVars, snapMinutes, stepOf } from "./time-grid";

const list = <T>(v: T[] | null | undefined): T[] => (Array.isArray(v) ? v : []);
const MAX_OPTIONS = 40;

/** A value the person gives when they use an offer. */
export interface Ask {
  id: string;
  label: string;
  control: string;
  required: boolean;
  hint?: string;
  /** For a choice: the values it takes (value: what to give, label: what the person reads). */
  options?: Array<{ value: string; label: string }>;
  moreOptions?: number;
  /** What the control starts with. */
  default?: unknown;
}

/** An action offered to the person here. */
export interface Offer {
  ref: string;
  label: string;
  action: string;
  asks: Ask[];
  /** The question a person is asked before it runs (using the offer answers it). */
  confirm?: string;
  destructive?: true;
}

export interface ReportedRow {
  key: string;
  /** The row's values as the person reads them, one per column. */
  values: string[];
  /** Where choosing the row takes the person. */
  opens?: Location;
  /** The references of the row actions offered on this row. */
  actions?: string[];
}

/** tab: the title of the screen's tab the region is shown in, when the screen has tabs. */
export type RegionReport = { id: string; kind: string; title?: string; description?: string; tab?: string } & Record<string, unknown>;

export interface ScreenReport {
  person: { id: string; name: string; roles: string[] };
  /** The app's navigation as this person has it. */
  navigation: Array<{ label: string; screen: string }>;
  screen: { id: string; title: string; description?: string; param?: string };
  /** The screen's filters: what each shows now (everything below is narrowed by them), and what it can be set to. */
  filters?: Array<{ id: string; label: string; shows: string; choices?: Array<{ value: string; label: string }>; periods?: string[] }>;
  /** Present when the person can't use this screen: why, and where they can go. */
  unavailable?: string;
  back?: Location;
  /** The screen's header actions offered to this person. */
  actions: Offer[];
  regions: RegionReport[];
}

export interface DescribeOptions {
  /** A week grid's or schedule's week: any day in it (ISO date). Default: the week of the sample data's today. */
  week?: string;
  /** The most rows reported per list (default 25). */
  rows?: number;
  /** A screen's filters, by id: a choice's value (null: all), or dates as a period (this-month, …, all) or {from, to} (ISO dates). Default: as the screen starts. */
  filters?: Record<string, unknown>;
}

/** The filter values an agent asked for, on top of how the screen starts. */
function filterValuesOf(rt: Runtime, screen: Screen, given: Record<string, unknown> | undefined): FilterValues {
  const values = initialFilters(rt, screen);
  for (const f of list(screen.filters)) {
    if (!given || !(f.id in given)) continue;
    const g = given[f.id];
    if (!f.dates) values[f.id] = { value: g == null || g === "" || g === "all" ? null : String(g) };
    else if (typeof g === "string" && (PERIODS as readonly string[]).includes(g)) {
      const r = periodRange(g as Period, new Date(rt.snapshot.now));
      values[f.id] = { period: g as Period, from: r?.from ?? null, to: r?.to ?? null };
    } else if (g && typeof g === "object") {
      const o = g as { from?: unknown; to?: unknown };
      values[f.id] = { period: "custom", from: typeof o.from === "string" ? o.from.slice(0, 10) : null, to: typeof o.to === "string" ? o.to.slice(0, 10) : null };
    } else values[f.id] = { period: "all", from: null, to: null };
  }
  return values;
}

/* ---------- where the person is ---------- */

interface Place {
  screen: Screen;
  param?: string;
  row?: Row;
  scope: Scope;
  back?: Location;
  unavailable?: string;
}

type Refusal = { ok: false; code: string; message: string };

const screensOf = (rt: Runtime) => list(rt.ux.screens).filter((s) => screenVisible(s, rt.identity));

/** The screen at a location as the runtime's person has it, or why there is none. */
export function placeOf(rt: Runtime, at: Location | null | undefined): Place | Refusal {
  const loc = at?.screen ? at : homeFor(rt.ux, rt.identity);
  if (!loc) return { ok: false, code: "NO_SCREEN", message: `${rt.identity.name} has no screen to open: none is for their roles (${rt.identity.roles.join(", ")})` };
  const screen = screenById(rt, loc.screen);
  const theirs = screensOf(rt).map((s) => `${s.id}${s.param ? ` (param: a ${s.param.record.element} key)` : ""}`).join(", ") || "none";
  if (!screen) return { ok: false, code: "UNKNOWN_SCREEN", message: `There is no screen ${loc.screen}; ${rt.identity.name}'s screens: ${theirs}` };
  if (!screenVisible(screen, rt.identity)) return { ok: false, code: "NOT_THEIR_SCREEN", message: `${screen.id} is not for ${rt.identity.name}'s roles (${rt.identity.roles.join(", ")}); their screens: ${theirs}` };
  const paramRec = screen.param ? rt.idx.record(screen.param.record) : undefined;
  const row = paramRec ? findRow(rt, paramRec.id, loc.param) : undefined;
  const params = screen.param && loc.param != null ? { [screen.param.id]: loc.param } : {};
  const scope = scopeWith(rt, { record: row ?? null, row: row ?? null, params, param: params });
  const back = screen.back ? resolveNavigate(screen.back, scope) : undefined;
  let unavailable: string | undefined;
  if (screen.param && !row) {
    const keys = paramRec ? rowsOf(rt, paramRec.id).slice(0, 20).map((r) => r.$key) : [];
    unavailable = loc.param == null
      ? `${screen.id} opens one ${paramRec?.title.toLowerCase() ?? "row"}: give its key as param (${rt.identity.name} sees ${keys.join(", ") || "none"})`
      : `This ${(paramRec?.title ?? "record").toLowerCase()} (${loc.param}) is not available to ${rt.identity.name}: removed, or not theirs to see (they see ${keys.join(", ") || "none"})`;
  } else {
    const when = (screen as Screen & { when?: Placement["when"] }).when;
    if (when && !regionVisible({ id: screen.id, kind: "notice", when }, rt, scope)) unavailable = "This page is not available now: its condition doesn't hold for this person";
  }
  return { screen, ...(loc.param != null ? { param: loc.param } : {}), ...(row ? { row } : {}), scope, ...(back ? { back } : {}), ...(unavailable ? { unavailable } : {}) };
}

/* ---------- offers ---------- */

function asksOf(inputs: InputSpec[], scope: Scope): Ask[] {
  const initial = initialValues(inputs, scope);
  return inputs.map((s) => {
    const options = s.options?.(scope);
    const d = initial[s.id];
    return {
      id: s.id,
      label: s.label,
      control: s.control,
      required: s.required,
      ...(s.hint ? { hint: s.hint } : {}),
      ...(options ? { options: options.slice(0, MAX_OPTIONS) } : {}),
      ...(options && options.length > MAX_OPTIONS ? { moreOptions: options.length - MAX_OPTIONS } : {}),
      ...(d !== "" && d !== undefined && d !== false ? { default: d } : {}),
    };
  });
}

function offerOf(rt: Runtime, p: Placement, ref: string, scope: Scope): Offer {
  return {
    ref,
    label: actionLabel(rt, p),
    action: p.action,
    asks: asksOf(actionInputs(rt, p), scope),
    ...(p.confirm ? { confirm: text(p.confirm.title, scope) } : {}),
    ...(isDestructive(rt, p) ? { destructive: true as const } : {}),
  };
}

/** Offers of a list of placements this person may use somewhere (each still checked per row). */
const mayUse = (rt: Runtime, p: Placement) => mayRun(rt.idx, p.action, rt.identity) && (!p.roles || p.roles.some((r) => rt.identity.roles.includes(r)));

/* ---------- rows ---------- */

/** The rows a list region shows (before the person searches or sorts): its filter, then its order. */
export function regionRows(rt: Runtime, region: Region, place: Pick<Place, "scope" | "row">): Row[] {
  if (region.kind === "related") return place.row && region.relationship ? relatedRows(rt, place.row, region.relationship) : [];
  const rec = region.record ? rt.idx.record(region.record) : undefined;
  const rows = rowsOf(rt, rec?.id).filter((r) => ruleHolds(region.filter, { ...place.scope, row: r }));
  return sortRows(rt, rows, place.scope, list(region.sort).map((s) => ({ vr: s.by, dir: s.direction ?? "ascending" })));
}

function reportRows(rt: Runtime, rows: Row[], region: { columns?: Region["columns"]; rowActions?: Placement[]; rowLink?: Region["rowLink"] }, scope: Scope, refBase: string, max: number) {
  const columns = list(region.columns);
  const placements = list(region.rowActions);
  const offered = placements.map((p, i) => ({ p, i })).filter(({ p }) => mayUse(rt, p));
  const out: ReportedRow[] = rows.slice(0, max).map((r) => {
    const s = { ...scope, row: r };
    const acts = offered.filter(({ p }) => placementVisible(rt, p, s)).map(({ i }) => `${refBase}/rowActions/${i}`);
    return {
      key: r.$key,
      values: columns.map((c) => resolveValue(rt, c, r, s).text),
      ...(region.rowLink ? { opens: resolveNavigate(region.rowLink, s) } : {}),
      ...(acts.length ? { actions: acts } : {}),
    };
  });
  return {
    columns: columns.map((c) => valueLabel(rt, c)),
    rows: out,
    total: rows.length,
    ...(rows.length > max ? { shown: max } : {}),
    ...(offered.length ? { rowActions: offered.map(({ p, i }) => offerOf(rt, p, `${refBase}/rowActions/${i}`, { ...scope, row: rows[0] ?? null })) } : {}),
  };
}

function totalsOf(rt: Runtime, totals: Region["totals"], rows: Row[] | null, scope: Scope, of: Row | null) {
  return list(totals).map((t) => {
    const label = valueLabel(rt, t) || "Total";
    if (rows && (t.field || t.derived)) {
      const sum = rows.reduce((n, r) => n + (toNumber(resolveValue(rt, t, r, { ...scope, row: r }).raw) ?? 0), 0);
      return { label, value: formatValue(sum, valueFormat(rt, t), rt.snapshot.now) };
    }
    return { label, value: resolveValue(rt, t, of ?? scope.record ?? null, scope).text };
  });
}

/* ---------- a week ---------- */

function weekOf(rt: Runtime, day: string | undefined): Date {
  return startOfWeek(parseDate(day ?? "") ?? parseDate(rt.snapshot.now) ?? new Date());
}

const weekScopeOf = (scope: Scope, week: Date): Scope => ({ ...scope, week: { start: isoDay(week), end: isoDay(addDays(week, GRID_DAYS - 1)) } });

/* ---------- regions ---------- */

function reportRegion(rt: Runtime, region: Region, place: Place, opts: Required<DescribeOptions>): RegionReport {
  const { scope } = place;
  const title = region.title ? text(region.title, scope) : "";
  const description = region.description ? text(region.description, scope) : "";
  const tab = region.tab ? list(place.screen.tabs).find((t) => t.id === region.tab) : undefined;
  const head: RegionReport = { id: region.id, kind: region.kind, ...(title ? { title } : {}), ...(description ? { description } : {}), ...(tab ? { tab: text(tab.title, scope) } : {}) };
  switch (region.kind) {
    case "collection":
    case "related": {
      const rows = regionRows(rt, region, place);
      const bulk = list(region.bulkActions).map((p, i) => ({ p, i })).filter(({ p }) => mayUse(rt, p));
      const empty = !rows.length && region.empty ? { empty: text(region.empty.title, scope) } : {};
      return {
        ...head,
        ...(region.kind === "collection" && !title ? { title: rt.idx.record(region.record!)?.title } : {}),
        ...reportRows(rt, rows, region, scope, region.id, opts.rows),
        ...(bulk.length ? { bulkActions: bulk.map(({ p, i }) => offerOf(rt, p, `${region.id}/bulkActions/${i}`, { ...scope, selection: [] })) } : {}),
        ...(region.kind === "related" && rows.length && region.totals?.length ? { totals: totalsOf(rt, region.totals, rows, scope, null) } : {}),
        // Filters people choose, with what each offers here; the report lists every row, unfiltered.
        ...(region.kind === "collection" && region.filterBy?.length ? { filters: filtersOf(rt, region, rows, scope).map((f) => (f.kind === "values" ? { label: f.label, values: f.options.map((o) => `${o.label} (${o.count})`) } : { label: f.label, dates: true })) } : {}),
        ...(region.kind === "collection" && region.openBeside && region.rowLink ? { opensBeside: region.rowLink.screen } : {}),
        // An Export button: the formats and fields it offers; on the page it takes the rows the list shows then.
        ...(mayExport(rt, region) ? { export: { label: region.export!.label ?? "Export", formats: exportFormats(region), fields: exportFields(rt, region).map((f) => f.label) } } : {}),
        ...empty,
      };
    }
    case "record":
      return { ...head, fields: place.row ? list(region.fields).map((f) => ({ label: valueLabel(rt, f), value: resolveValue(rt, f, place.row, { ...scope, row: place.row }).text })) : [] };
    case "form": {
      const p: Placement = { action: region.action ?? "", bind: region.bind, inputs: region.inputs, success: region.success };
      if (!region.action || !mayRun(rt.idx, region.action, rt.identity)) return { ...head, unavailable: "This form is not available to this person" };
      const steps = region.steps?.length
        ? { steps: region.steps.map((st) => ({ title: text(st.title, scope), asks: st.parameters })), stepsNote: "On the page the inputs are asked in these steps, then every answer is shown for a check; give them all at once here." }
        : {};
      return { ...head, form: { ...offerOf(rt, p, `${region.id}/form`, scope), ...(region.submitLabel ? { label: region.submitLabel } : {}), ...steps } };
    }
    case "stats":
      return { ...head, tiles: list(region.tiles).map((t) => ({ label: t.label, value: formatValue(resolveValue(rt, { value: t.value }, null, scope).raw, t.format ?? "number", rt.snapshot.now) })) };
    case "notice":
      return { ...head, tone: region.tone ?? "info", message: region.message ? text(region.message, scope) : title };
    case "actions":
      return { ...head, actions: list(region.items).map((p, i) => ({ p, i })).filter(({ p }) => placementVisible(rt, p, scope)).map(({ p, i }) => offerOf(rt, p, `${region.id}/items/${i}`, scope)) };
    case "chart": {
      const c = chartOf(rt, region, scope);
      const fmt = (v: number | null) => (v == null ? "" : formatValue(v, c.format, rt.snapshot.now));
      return { ...head, measure: c.measureLabel, by: c.groupLabel, rows: c.rows, points: c.points.map((pt) => ({ label: pt.label, value: fmt(pt.value) })) };
    }
    case "graph": {
      const g = graphOf(rt, region, scope);
      const near = connections(g);
      return {
        ...head,
        nodes: g.nodes.map((n) => ({
          ...(n.key != null ? { key: n.key } : { center: true }),
          label: n.label,
          ...(n.group ? { group: n.group } : {}),
          ...(n.unknown ? { unknown: true } : {}),
          ...(n.muted ? { muted: true } : {}),
          ...(n.row && region.rowLink ? { opens: resolveNavigate(region.rowLink, { ...scope, row: n.row }) } : {}),
          connectedTo: near.get(n.id) ?? [],
        })),
        edges: g.edges.length,
        ...(g.omitted ? { omitted: g.omitted } : {}),
      };
    }
    case "board": {
      const b = boardOf(rt, region, scope);
      if (!b) return { ...head, columns: [] };
      const movable = region.move && mayUse(rt, region.move);
      return {
        ...head,
        by: b.fieldTitle,
        columns: b.columns.map((c) => ({
          column: c.title,
          value: c.value,
          count: c.count,
          cards: b.cards.filter((k) => k.column === c.id).map((k) => ({
            key: k.id,
            title: k.title,
            ...(k.facts.length ? { facts: Object.fromEntries(k.facts.map((f) => [f.label, f.value.text])) } : {}),
            ...(k.movable ? { actions: [`${region.id}/move`] } : {}),
            ...(region.rowLink ? { opens: resolveNavigate(region.rowLink, { ...scope, row: k.row }) } : {}),
          })),
          ...(b.more[c.id] ? { more: b.more[c.id] } : {}),
        })),
        ...(movable ? { move: { ref: `${region.id}/move`, label: actionLabel(rt, region.move!), how: "Give row (the card's key) and to: the column's value (or its title; null for the column of cards with none). Only cards listing this ref may be moved." } } : {}),
      };
    }
    case "queue": {
      const q = queueOf(rt, region, scope);
      if (!q) return { ...head, items: [] };
      const decisions = (["approve", "reject", "assign"] as const).filter((d) => region[d] && mayUse(rt, region[d]!));
      const how: Record<string, string> = {
        approve: "Give row (the item's key).",
        reject: "Give row (the item's key) and comment (why; always needed).",
        assign: `Give row (the item's key) and to: one of ${q.people.slice(0, 20).map((p) => `${p.id} (${p.label})`).join(", ")}${q.people.length > 20 ? ", …" : ""}.`,
      };
      return {
        ...head,
        waiting: q.items.length + q.more,
        items: q.items.map((i) => ({
          key: i.id,
          title: i.title,
          ...(i.facts.length ? { facts: Object.fromEntries(i.facts.map((f) => [f.label, f.value.text])) } : {}),
          actions: [i.approvable && `${region.id}/approve`, i.rejectable && `${region.id}/reject`, i.assignable && `${region.id}/assign`].filter(Boolean),
          ...(region.rowLink ? { opens: resolveNavigate(region.rowLink, { ...scope, row: i.row }) } : {}),
        })),
        ...(q.more ? { more: q.more } : {}),
        ...(decisions.length ? { decisions: decisions.map((d) => ({ ref: `${region.id}/${d}`, label: actionLabel(rt, region[d]!), how: how[d] })) } : {}),
      };
    }
    case "schedule": {
      const rec = region.record ? rt.idx.record(region.record) : undefined;
      const startField = region.start ? rt.idx.field(region.start) : undefined;
      const endField = region.end ? rt.idx.field(region.end) : undefined;
      const week = weekOf(rt, opts.week);
      const from = week.getTime(), to = addDays(week, 7).getTime();
      const offered = list(region.eventActions).map((p, i) => ({ p, i })).filter(({ p }) => mayUse(rt, p));
      const events = rowsOf(rt, rec?.id).filter((r) => ruleHolds(region.filter, { ...scope, row: r })).flatMap((r) => {
        const start = startField ? parseDate(r[startField.name]) : null;
        if (!start) return [];
        const end = (endField ? parseDate(r[endField.name]) : null) ?? new Date(start.getTime() + ((toNumber(r.hours) ?? 0) > 0 ? toNumber(r.hours)! : 1) * 36e5);
        if (end.getTime() <= from || start.getTime() >= to) return [];
        const s = { ...scope, row: r };
        const acts = offered.filter(({ p }) => placementVisible(rt, p, s)).map(({ i }) => `${region.id}/eventActions/${i}`);
        if (region.move && placementVisible(rt, region.move, { ...s, move: moveVars({ start, end }, "move") })) acts.push(`${region.id}/move`);
        return [{ key: r.$key, start: start.toISOString(), end: end.toISOString(), label: region.label ? resolveValue(rt, region.label, r, s).text : r.$key, ...(region.detail ? { detail: resolveValue(rt, region.detail, r, s).text } : {}), ...(acts.length ? { actions: acts } : {}) }];
      });
      const move = region.move && mayUse(rt, region.move)
        ? { move: { ref: `${region.id}/move`, label: actionLabel(rt, region.move), how: `Give row and its new start and end (ISO timestamps); they snap to ${stepOf(region.step)} minutes. Only events listing this ref may be moved.` } }
        : {};
      return { ...head, week: { start: isoDay(week), label: weekRangeLabel(week) }, events, ...(offered.length ? { eventActions: offered.map(({ p, i }) => offerOf(rt, p, `${region.id}/eventActions/${i}`, scope)) } : {}), ...move };
    }
    case "week-grid":
      return { ...head, ...reportGrid(rt, region, place, opts) };
    case "history":
      return { ...head, history: "Who changed what and when, with the values before and after: read from the host when the screen is shown, not part of this report" };
    case "document":
      return { ...head, sections: list(region.sections).map((sec) => reportSection(rt, region, sec, place, opts)) };
    default:
      return head;
  }
}

function reportSection(rt: Runtime, region: Region, sec: DocumentSection, place: Place, opts: Required<DescribeOptions>) {
  const { scope, row } = place;
  const title = sec.title ? text(sec.title, scope) : "";
  const rows = row && sec.relationship ? relatedRows(rt, row, sec.relationship) : null;
  return {
    id: sec.id,
    ...(title ? { title } : {}),
    ...(row && sec.fields?.length ? { fields: sec.fields.map((f) => ({ label: valueLabel(rt, f), value: resolveValue(rt, f, row, { ...scope, row }).text })) } : {}),
    ...(rows ? reportRows(rt, rows, sec, scope, `${region.id}/${sec.id}`, opts.rows) : {}),
    ...(sec.totals?.length ? { totals: totalsOf(rt, sec.totals, null, scope, row ?? null) } : {}),
  };
}

function reportGrid(rt: Runtime, region: Region, place: Place, opts: Required<DescribeOptions>) {
  const measureField = region.measure?.field ? rt.idx.field(region.measure.field) : undefined;
  if (!measureField) return {};
  const week = weekOf(rt, opts.week);
  const weekScope = weekScopeOf(place.scope, week);
  const parts = gridParts(rt, region);
  const lines = gridLines(rt, region, parts, weekScope, week);
  const days = Array.from({ length: GRID_DAYS }, (_, i) => isoDay(addDays(week, i)));
  const format = region.measure?.format ?? (measureField.type === "hours" ? "hours" : "number");
  const sum = (rows: Row[]) => gridSum(rows, measureField.name);
  const status = region.weekStatus ? resolveValue(rt, region.weekStatus, null, weekScope).text : "";
  const edits = (["create", "change", "remove"] as const).filter((k) => region.cell?.[k] && mayUse(rt, region.cell[k]!));
  const weekActions = list(region.weekActions).map((p, i) => ({ p, i })).filter(({ p }) => placementVisible(rt, p, weekScope));
  const lineFields = parts.map((p) => ({ field: p.info.name, label: p.label ?? p.info.title }));
  return {
    week: { start: days[0], end: days[GRID_DAYS - 1], label: weekRangeLabel(week), ...(status ? { status } : {}) },
    unit: valueLabel(rt, { field: region.measure!.field }) || "Amount",
    format,
    days,
    lineFields,
    lines: lines.map((l) => ({ line: l.values, label: l.label || `(no ${(lineFields[0]?.label ?? "value").toLowerCase()})`, ...(l.detail ? { detail: l.detail } : {}), days: l.days.map(sum), total: sum(l.days.flat()), ...(l.days.some((d) => d.length > 1) ? { cellsWithSeveralRows: l.days.map((d, i) => (d.length > 1 ? days[i] : null)).filter(Boolean) } : {}) })),
    dayTotals: days.map((_, i) => sum(lines.flatMap((l) => l.days[i]))),
    total: round2(lines.reduce((n, l) => n + sum(l.days.flat()), 0)),
    cell: edits.length
      ? { ref: `${region.id}/cell`, typing: edits.map((k) => ({ create: "an amount into an empty cell adds a row", change: "an amount into a cell with one row changes it", remove: "0 into a cell with one row removes it" })[k]), ...(parts.some((p) => p.options) ? { newLine: `a cell of a line not listed adds that line: give line as { ${parts.map((p) => `${p.info.name}: <value>`).join(", ")} }` } : {}), choices: gridChoices(rt, parts, weekScope) }
      : { unavailable: "This person can't type into this grid" },
    ...(weekActions.length ? { weekActions: weekActions.map(({ p, i }) => offerOf(rt, p, `${region.id}/weekActions/${i}`, weekScope)) } : {}),
  };
}

/** The values a new line's fields take, as the grid's Add a line offers them. */
function gridChoices(rt: Runtime, parts: ReturnType<typeof gridParts>, scope: Scope) {
  const out: Record<string, Array<{ value: string; label: string }>> = {};
  for (const p of parts) {
    if (!p.options) continue;
    const s = actionlessOptions(rt, p.options, scope);
    if (s) out[p.info.name] = s.slice(0, MAX_OPTIONS);
  }
  return out;
}

function actionlessOptions(rt: Runtime, o: NonNullable<Region["rowBy"]>[number]["options"], scope: Scope) {
  if (!o) return null;
  if (o.values?.length) return o.values.map((x) => ({ value: String(x.value), label: x.label }));
  const rec = o.record ? rt.idx.record(o.record) : undefined;
  if (!rec) return null;
  const lf = o.label ? rt.idx.field(o.label) : undefined;
  return rowsOf(rt, rec.id).filter((r) => !o.filter || ruleHolds(o.filter, { ...scope, row: r })).map((r) => ({ value: r.$key, label: lf && r[lf.name] != null ? String(r[lf.name]) : r.$key }));
}

/* ---------- the screen ---------- */

/** What the runtime's person sees and may do on the screen at a location (their home screen when none is given). */
export function describeScreen(rt0: Runtime, at: Location | null | undefined, options: DescribeOptions = {}): ScreenReport | Refusal {
  const opts: Required<DescribeOptions> = { week: options.week ?? "", rows: Math.max(1, Math.min(200, options.rows ?? 25)), filters: options.filters ?? {} };
  const first = placeOf(rt0, at);
  if ("ok" in first) return first;
  // A screen with filters is read as drawn: from the rows its filters keep, with filters.<id> in scope.
  let rt = rt0;
  let place = first;
  let filters: ScreenReport["filters"];
  if (list(first.screen.filters).length) {
    const screen = first.screen;
    const values = filterValuesOf(rt0, screen, options.filters);
    const paramRec = screen.param ? rt0.idx.record(screen.param.record) : undefined;
    rt = filteredRuntime(rt0, screen, values, paramRec && first.param != null ? { record: paramRec.id, key: first.param } : undefined);
    const again = placeOf(rt, at);
    if ("ok" in again) return again;
    place = { ...again, scope: { ...again.scope, ...filtersScope(screen, values) } };
    const scope0 = { ...first.scope, ...filtersScope(screen, values) };
    filters = describeFilters(rt0, screen, values, scope0).map((d) => {
      const f = list(screen.filters).find((x) => x.id === d.id)!;
      return { ...d, ...(f.dates ? { periods: [...PERIODS] } : { choices: filterChoices(rt0, f, scope0).slice(0, 50) }) };
    });
  }
  const { screen, scope } = place;
  return {
    person: { id: rt.identity.id, name: rt.identity.name, roles: rt.identity.roles },
    navigation: navigationFor(rt.ux, rt.identity).map((n) => ({ label: text(n.label, rt.base), screen: n.screen })),
    screen: { id: screen.id, title: text(screen.title, scope), ...(screen.description ? { description: text(screen.description, scope) } : {}), ...(place.param != null ? { param: place.param } : {}) },
    ...(filters ? { filters } : {}),
    ...(place.unavailable ? { unavailable: place.unavailable } : {}),
    ...(place.back ? { back: place.back } : {}),
    actions: place.unavailable ? [] : list(screen.actions).map((p, i) => ({ p, i })).filter(({ p }) => placementVisible(rt, p, scope)).map(({ p, i }) => offerOf(rt, p, `actions/${i}`, scope)),
    regions: place.unavailable ? [] : list(screen.regions).filter((r) => regionVisible(r, rt, scope)).map((r) => reportRegion(rt, r, place, opts)),
  };
}

/* ---------- using an offer ---------- */

export interface OfferUse {
  /** The offer's reference, from describeScreen. */
  ref: string;
  /** The row it acts on (its key): for row and event actions. */
  row?: string;
  /** The rows it acts on (their keys): for bulk actions. */
  selection?: string[];
  /** Values for the offer's asks, by ask id. */
  inputs?: Record<string, unknown>;
  /** A week grid's cell: the line (its field values), the day (ISO date) and the amount typed (0 clears it). */
  line?: Record<string, unknown>;
  day?: string;
  amount?: number;
  /** A week action's week: any day in it. */
  week?: string;
  /** Moving a schedule event: its new start and end (ISO timestamps). */
  start?: string;
  end?: string;
  /** Moving a board's card: the column's value (or its title); null for the column of cards with none.
      Assigning a queue's item: the choice's value (or its label). */
  to?: string | null;
  /** Rejecting a queue's item: why. */
  comment?: string;
}

export type Prepared = { ok: true; placement: Placement; ctx: ActionContext; inputs: InputSpec[]; values: Record<string, unknown>; label: string; same?: true } | Refusal;

const refusal = (code: string, message: string): Refusal => ({ ok: false, code, message });
const refused = (x: Row | Refusal): x is Refusal => !("$key" in x);

/** The placement, context and input values an offer runs with, or why it can't run: checked as the screen checks it. */
export function prepareOffer(rt: Runtime, at: Location | null | undefined, use: OfferUse): Prepared {
  const place = placeOf(rt, at);
  if ("ok" in place) return place;
  if (place.unavailable) return refusal("SCREEN_UNAVAILABLE", place.unavailable);
  const { screen, scope } = place;
  const screenKey = place.param;
  const parts = use.ref.split("/");
  let p: Placement | undefined;
  let ctx: ActionContext = { scope, ...(place.row ? { row: place.row } : {}), ...(screenKey != null ? { screenKey } : {}) };
  let label = "";
  const index = (s: string | undefined) => (s != null && /^\d+$/.test(s) ? Number(s) : -1);
  const rowIn = (rows: Row[], what: string): Row | Refusal => {
    if (!use.row) return refusal("ROW_NEEDED", `${what} acts on one row: give row, one of ${rows.slice(0, 20).map((r) => r.$key).join(", ") || "(no rows)"}`);
    const r = rows.find((x) => x.$key === use.row);
    return r ?? refusal("UNKNOWN_ROW", `${rt.identity.name} has no row ${use.row} there; the rows are ${rows.slice(0, 20).map((x) => x.$key).join(", ") || "(none)"}${rows.length > 20 ? ", …" : ""}`);
  };

  if (parts[0] === "actions") {
    p = list(screen.actions)[index(parts[1])];
  } else {
    const region = list(screen.regions).find((r) => r.id === parts[0]);
    if (!region) return refusal("UNKNOWN_REF", `No region ${parts[0]} on ${screen.id}; its regions: ${list(screen.regions).map((r) => r.id).join(", ")}`);
    if (!regionVisible(region, rt, scope)) return refusal("REGION_HIDDEN", `${rt.identity.name} doesn't see ${region.id} here (its roles or condition)`);
    const kind = parts[1];
    if (kind === "rowActions" && (region.kind === "collection" || region.kind === "related")) {
      p = list(region.rowActions)[index(parts[2])];
      const r = rowIn(regionRows(rt, region, place), p ? actionLabel(rt, p) : "It");
      if (refused(r)) return r;
      ctx = { scope: { ...scope, row: r }, row: r, ...(screenKey != null ? { screenKey } : {}) };
    } else if (kind === "bulkActions") {
      p = list(region.bulkActions)[index(parts[2])];
      const rows = regionRows(rt, region, place);
      const keys = use.selection ?? [];
      if (!keys.length) return refusal("SELECTION_NEEDED", `Give selection: the keys of the rows it acts on (of ${rows.slice(0, 20).map((r) => r.$key).join(", ")})`);
      const missing = keys.filter((k) => !rows.some((r) => r.$key === k));
      if (missing.length) return refusal("UNKNOWN_ROW", `Not among the rows ${rt.identity.name} sees there: ${missing.join(", ")}`);
      ctx = { scope: { ...scope, selection: keys }, selection: keys, ...(screenKey != null ? { screenKey } : {}) };
    } else if (kind === "items") {
      p = list(region.items)[index(parts[2])];
    } else if (kind === "eventActions") {
      p = list(region.eventActions)[index(parts[2])];
      const rec = region.record ? rt.idx.record(region.record) : undefined;
      const r = rowIn(rowsOf(rt, rec?.id).filter((x) => ruleHolds(region.filter, { ...scope, row: x })), "It");
      if (refused(r)) return r;
      ctx = { scope: { ...scope, row: r }, row: r, ...(screenKey != null ? { screenKey } : {}) };
    } else if (kind === "move" && region.kind === "schedule" && region.move) {
      p = region.move;
      const rec = region.record ? rt.idx.record(region.record) : undefined;
      const r = rowIn(rowsOf(rt, rec?.id).filter((x) => ruleHolds(region.filter, { ...scope, row: x })), "Moving an event");
      if (refused(r)) return r;
      const startField = region.start ? rt.idx.field(region.start) : undefined;
      const start = parseDate(use.start), end = parseDate(use.end);
      if (!start || !end) return refusal("TIMES_NEEDED", "Moving an event needs start and end: its new times as ISO timestamps");
      // Snapped to the region's step, as dragging snaps them.
      const step = stepOf(region.step) * 6e4;
      const snap = (d: Date) => new Date(snapMinutes(d.getTime() / 6e4, step / 6e4) * 6e4);
      const s = snap(start), e = snap(end);
      if (e <= s) return refusal("TIMES_INVALID", "The end must be after the start");
      const was = startField ? parseDate(r[startField.name]) : null;
      const kind_ = was && was.getTime() === s.getTime() ? "resize" : "move";
      ctx = { scope: { ...scope, row: r, move: moveVars({ start: s, end: e }, kind_) }, row: r, ...(screenKey != null ? { screenKey } : {}) };
    } else if (kind === "move" && region.kind === "board" && region.move) {
      p = region.move;
      const b = boardOf(rt, region, scope);
      const card = b?.cards.find((c) => c.id === use.row);
      if (!b || !card) return refusal(use.row ? "UNKNOWN_ROW" : "ROW_NEEDED", `Moving a card needs row: the key of a card on ${region.id}${b ? ` (of ${b.cards.slice(0, 20).map((c) => c.id).join(", ")})` : ""}`);
      if (!("to" in use)) return refusal("COLUMN_NEEDED", `Moving a card needs to: the column's value (of ${b.columns.map((c) => c.value ?? "null").join(", ")})`);
      const want = use.to == null ? null : String(use.to);
      const col = b.columns.find((c) => c.value === want) ?? b.columns.find((c) => want != null && c.title.toLowerCase() === want.toLowerCase());
      if (!col) return refusal("UNKNOWN_COLUMN", `${region.id} has no column ${want}; its columns: ${b.columns.map((c) => `${c.title} (${c.value ?? "null"})`).join(", ")}`);
      if (col.id === card.column) return refusal("SAME_COLUMN", `${card.title} is already in ${col.title}`);
      const from = b.columns.find((c) => c.id === card.column)?.value ?? null;
      ctx = { scope: { ...scope, row: card.row, move: { to: col.value, from } }, row: card.row, ...(screenKey != null ? { screenKey } : {}) };
    } else if (region.kind === "queue" && (kind === "approve" || kind === "reject" || kind === "assign") && region[kind]) {
      p = region[kind];
      const q = queueOf(rt, region, scope);
      const item = q?.items.find((i) => i.id === use.row);
      if (!q || !item) return refusal(use.row ? "UNKNOWN_ROW" : "ROW_NEEDED", `${actionLabel(rt, p!)} acts on one item waiting in ${region.id}: give row${q ? ` (of ${q.items.slice(0, 20).map((i) => i.id).join(", ") || "none waiting"})` : ""}`);
      let extra: Partial<Scope> = {};
      if (kind === "reject") {
        const comment = typeof use.comment === "string" ? use.comment.trim() : "";
        if (!comment) return refusal("COMMENT_NEEDED", `${actionLabel(rt, p!)} needs comment: why, for the person who sent it`);
        extra = { reject: { comment } };
      } else if (kind === "assign") {
        const want = use.to == null ? "" : String(use.to);
        const person = q.people.find((x) => x.id === want) ?? q.people.find((x) => want && x.label.toLowerCase() === want.toLowerCase());
        if (!person) return refusal("UNKNOWN_CHOICE", `Assigning needs to: one of ${q.people.slice(0, 20).map((x) => `${x.id} (${x.label})`).join(", ") || "(no choices)"}`);
        extra = { assign: { to: person.id } };
      }
      ctx = { scope: { ...scope, row: item.row, ...extra }, row: item.row, ...(screenKey != null ? { screenKey } : {}) };
    } else if (kind === "weekActions") {
      p = list(region.weekActions)[index(parts[2])];
      ctx = { ...ctx, scope: weekScopeOf(scope, weekOf(rt, use.week)) };
    } else if (kind === "form" && region.kind === "form") {
      if (!region.action) return refusal("UNKNOWN_REF", `${region.id} runs no action`);
      p = { action: region.action, bind: region.bind, inputs: region.inputs, success: region.success };
      label = region.submitLabel ?? "";
    } else if (kind === "cell" && region.kind === "week-grid") {
      return prepareCell(rt, region, place, use);
    } else if (region.kind === "document" && parts[2] === "rowActions") {
      const sec = list(region.sections).find((x) => x.id === parts[1]);
      if (!sec) return refusal("UNKNOWN_REF", `No section ${parts[1]} in ${region.id}; its sections: ${list(region.sections).map((x) => x.id).join(", ")}`);
      p = list(sec.rowActions)[index(parts[3])];
      const r = rowIn(place.row && sec.relationship ? relatedRows(rt, place.row, sec.relationship) : [], "It");
      if (refused(r)) return r;
      ctx = { scope: { ...scope, row: r }, row: r, ...(screenKey != null ? { screenKey } : {}) };
    }
  }
  if (!p) return refusal("UNKNOWN_REF", `${use.ref} names no action on ${screen.id}; read the screen for its offers' refs`);
  return withInputs(rt, p, ctx, use, label);
}

function withInputs(rt: Runtime, p: Placement, ctx: ActionContext, use: OfferUse, label: string): Prepared {
  const name = label || actionLabel(rt, p);
  if (!placementVisible(rt, p, ctx.scope)) {
    const why = !mayUse(rt, p) ? `${rt.identity.name}'s roles (${rt.identity.roles.join(", ")}) may not` : "its condition doesn't hold here, so the person isn't offered it";
    return refusal("NOT_OFFERED", `${name}: ${why}`);
  }
  const inputs = actionInputs(rt, p);
  const scope = { ...ctx.scope, row: ctx.row ?? ctx.scope.row, selection: ctx.selection };
  const values = initialValues(inputs, scope);
  const given = use.inputs ?? {};
  const unknown = Object.keys(given).filter((k) => !inputs.some((s) => s.id === k));
  if (unknown.length) return refusal("UNKNOWN_INPUT", `${name} asks for ${inputs.map((s) => s.id).join(", ") || "nothing"}, not ${unknown.join(", ")}`);
  for (const s of inputs) {
    if (!(s.id in given)) continue;
    const v = given[s.id];
    values[s.id] = s.control === "checkbox" || s.control === "switch" ? v === true || v === "true" : v == null ? "" : String(v);
    const options = s.options?.(scope);
    if (options && values[s.id] !== "" && !options.some((o) => o.value === values[s.id])) {
      return refusal("NOT_A_CHOICE", `${s.label}: ${String(v)} isn't one of its choices (${options.slice(0, 20).map((o) => `${o.value}: ${o.label}`).join(", ")}${options.length > 20 ? ", …" : ""})`);
    }
  }
  const errors = Object.entries(validateInputs(inputs, values)).filter(([, e]) => e);
  if (errors.length) return refusal("INPUT_INVALID", `${name}: ${errors.map(([id, e]) => `${id}: ${e}`).join("; ")}`);
  return { ok: true, placement: p, ctx, inputs, values, label: name };
}

function prepareCell(rt: Runtime, region: Region, place: Place, use: OfferUse): Prepared {
  const measureField = region.measure?.field ? rt.idx.field(region.measure.field) : undefined;
  if (!measureField) return refusal("UNKNOWN_REF", `${region.id} has no measure`);
  if (!use.day || typeof use.amount !== "number" || !use.line) return refusal("CELL_NEEDED", "Typing into a cell needs line (the line's field values), day (an ISO date) and amount (0 clears it)");
  const day = parseDate(use.day);
  if (!day) return refusal("CELL_NEEDED", `day is an ISO date, not ${use.day}`);
  const week = startOfWeek(day);
  const weekScope = weekScopeOf(place.scope, week);
  const parts = gridParts(rt, region);
  const unknown = Object.keys(use.line).filter((k) => !parts.some((p) => p.info.name === k));
  if (unknown.length) return refusal("UNKNOWN_LINE", `A line here is ${parts.map((p) => p.info.name).join(" and ")}, not ${unknown.join(", ")}`);
  const lines = gridLines(rt, region, parts, weekScope, week);
  const key = lineKey(parts, use.line);
  const line = lines.find((l) => l.key === key) ?? { values: Object.fromEntries(parts.map((p) => [p.info.name, use.line![p.info.name] == null || use.line![p.info.name] === "" ? null : String(use.line![p.info.name])])), days: Array.from({ length: GRID_DAYS }, () => [] as Row[]) };
  const i = Math.round((Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()) - week.getTime()) / 864e5);
  const rows = line.days[i] ?? [];
  const e = cellEdit(region, rows, use.amount, measureField.name);
  const dayIso = isoDay(addDays(week, i));
  if (e.kind === "same") return { ok: true, placement: { action: "" }, ctx: { scope: weekScope }, inputs: [], values: {}, label: "No change", same: true };
  if (e.kind === "several") return refusal("CELL_HAS_SEVERAL", `That cell holds ${rows.length} rows (${rows.map((r) => r.$key).join(", ")}); the grid changes them one at a time, from the cell's details`);
  if (e.kind === "none") return refusal("NOT_OFFERED", `This grid doesn't ${e.edit} a cell's row`);
  const ctx: ActionContext = { scope: cellScope(weekScope, line, dayIso, round2(use.amount), e.row), ...(e.row ? { row: e.row } : {}), ...(place.param != null ? { screenKey: place.param } : {}) };
  return withInputs(rt, e.placement, ctx, use, `${e.edit === "create" ? "Add" : e.edit === "change" ? "Change" : "Clear"} ${dayIso}`);
}

export type OfferOutcome = (RunOutcome & { label: string; values?: Record<string, Json> }) | Refusal | { ok: true; same: true; message: string };

/** Use an offer as the runtime's person: what a person does with the screen's button, menu, form or cell. */
export async function runOffer(rt: Runtime, client: DataClient, at: Location | null | undefined, use: OfferUse): Promise<OfferOutcome> {
  const prepared = prepareOffer(rt, at, use);
  if (!prepared.ok) return prepared;
  if (prepared.same) return { ok: true, same: true, message: "The cell already holds that amount; nothing ran" };
  const out = await runPlacement(rt, client, prepared.placement, prepared.ctx, prepared.inputs, prepared.values);
  return { ...out, label: prepared.label };
}
