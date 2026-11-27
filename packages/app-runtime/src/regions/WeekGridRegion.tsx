/* A week grid: a record's rows as lines (by one to three fields, such as
   project then task) against the seven days of a week, each cell the sum of a
   measure (hours). People type an amount into a cell:

   - an empty cell runs the region's create placement,
   - a cell holding one row runs change (or remove, when cleared; that asks
     first, as every removal does),
   - a cell holding several rows is read here and changed one row at a time,
     from the cell's details.

   Each placement's bindings read cell.day, cell.amount, cell.<line field> and
   week.start, so the definition says how a typed amount becomes an action's
   parameters; the host checks every rule again. A week starts with the lines
   of the weeks before it (carryWeeks, default 1) and lines added by hand, so
   nobody starts from an empty grid. @ux-builder/ui has no editable grid, so
   the renderer draws this one from plain elements styled with role tokens
   (runtime.css), like the week schedule. */
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button, Dialog, Notice, Select } from "@ux-builder/ui";
import { StatePanel } from "@ux-builder/ui/patterns";
import { useApp } from "../context";
import type { Row } from "../contract";
import type { FieldInfo } from "../definition-api";
import type { ControlOptions, Placement, Ref, Region } from "../definition";
import { ActionButton, useActions } from "../actions";
import { renderResolved } from "../cells";
import { formatValue, parseAmount, parseDate, toNumber } from "../format";
import { startOfWeek, weekRangeLabel } from "../WeekSchedule";
import { actionLabel, controlOptions, placementVisible, resolveValue, rowsOf, ruleHolds, text, valueLabel, type Option, type Scope } from "../runtime";

const DAYS = 7;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n));
const dayHead = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
const dayLong = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const norm = (v: unknown) => (v == null || v === "" ? null : String(v));

const round2 = (n: number) => Math.round(n * 100) / 100;
const show = (n: number) => (n ? String(round2(n)) : "");

/** One field of a line, resolved. */
interface Part {
  field: Ref;
  label?: string;
  options?: ControlOptions;
  info: FieldInfo;
}

interface Line {
  key: string;
  values: Record<string, unknown>;
  label: string;
  detail: string;
  /** The rows of each day, Monday first. */
  days: Row[][];
}

export function WeekGridRegion({ region, scope, screenKey, title }: { region: Region; scope: Scope; screenKey?: string; title: string }) {
  const { rt } = useApp();
  const { perform, request } = useActions();
  const ids = useId();
  const rec = region.record ? rt.idx.record(region.record) : undefined;
  const dateField = region.date ? rt.idx.field(region.date) : undefined;
  const measureField = region.measure?.field ? rt.idx.field(region.measure.field) : undefined;
  const parts = useMemo(() => (region.rowBy ?? []).map((b) => ({ ...b, info: rt.idx.field(b.field) })).filter((b): b is Part => !!b.info), [rt, region.rowBy]);
  const format = region.measure?.format ?? (measureField?.type === "hours" ? "hours" : "number");
  const today = parseDate(rt.snapshot.now) ?? new Date();
  const [week, setWeek] = useState(() => startOfWeek(today));
  const [added, setAdded] = useState<Record<string, Array<Record<string, unknown>>>>({});
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<{ line: Line; day: number } | null>(null);
  const [adding, setAdding] = useState(false);

  const start = iso(week);
  const end = iso(addDays(week, DAYS - 1));
  const weekScope: Scope = useMemo(() => ({ ...scope, week: { start, end } }), [scope, start, end]);
  const days = useMemo(() => Array.from({ length: DAYS }, (_, i) => addDays(week, i)), [week]);
  const todayIso = iso(today);

  const lines = useMemo(() => {
    if (!rec || !dateField || !measureField) return [];
    const carry = Math.max(0, Math.min(4, region.carryWeeks ?? 1));
    const from = iso(addDays(week, -7 * carry));
    const rows = rowsOf(rt, rec.id).filter((r) => {
      const d = String(r[dateField.name] ?? "").slice(0, 10);
      return d >= from && d <= end && ruleHolds(region.filter, { ...scope, row: r });
    });
    const keyOf = (values: Record<string, unknown>) => JSON.stringify(parts.map((p) => norm(values[p.info.name])));
    const byKey = new Map<string, Line & { sample?: Row }>();
    const lineFor = (values: Record<string, unknown>, sample?: Row) => {
      const key = keyOf(values);
      let l = byKey.get(key);
      if (!l) {
        l = { key, values: Object.fromEntries(parts.map((p) => [p.info.name, norm(values[p.info.name])])), label: "", detail: "", days: Array.from({ length: DAYS }, () => []), sample };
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
    for (const values of added[start] ?? []) lineFor(values);
    // Labels: the region's label and detail from one of the line's rows, else the options' labels of its values.
    const optionLabel = (p: Part, v: unknown, choice: Record<string, unknown>) =>
      controlOptions(rt, p.options)?.({ ...weekScope, input: choice }).find((o) => o.value === norm(v))?.label ?? (v == null ? "" : String(v));
    const out = [...byKey.values()].map((l) => {
      const s = l.sample ? { ...weekScope, row: l.sample } : null;
      const label = s && region.label ? resolveValue(rt, region.label, l.sample, s).text : optionLabel(parts[0], l.values[parts[0].info.name], l.values);
      const dv = s && region.detail ? resolveValue(rt, region.detail, l.sample, s) : null;
      const detail = dv ? (dv.raw == null || dv.raw === "" ? "" : dv.text)
        : parts.slice(1).map((p) => optionLabel(p, l.values[p.info.name], l.values)).filter(Boolean).join(" · ");
      return { key: l.key, values: l.values, days: l.days, label, detail };
    });
    return out.sort((a, b) => a.label.localeCompare(b.label) || a.detail.localeCompare(b.detail));
  }, [rt, rec, dateField, measureField, parts, region, scope, weekScope, week, start, end, added]);

  if (!rec || !dateField || !measureField || !region.measure?.field) return null;
  const measure = measureField.name;
  const sumOf = (rows: Row[]) => round2(rows.reduce((s, r) => s + (toNumber(r[measure]) ?? 0), 0));
  const fmt = (n: number) => formatValue(n, format, rt.snapshot.now);

  const cellScope = (line: Line, day: number, amount: number, row?: Row): Scope => ({
    ...weekScope,
    row: row ?? null,
    cell: { ...line.values, day: iso(days[day]), amount },
  });
  /** What typing into this cell may do: create (empty), change (one row), or nothing. */
  const editing = (line: Line, day: number): "create" | "change" | null => {
    const rows = line.days[day];
    if (rows.length === 0) return region.cell?.create && placementVisible(rt, region.cell.create, cellScope(line, day, 0)) ? "create" : null;
    if (rows.length === 1) return region.cell?.change && placementVisible(rt, region.cell.change, cellScope(line, day, sumOf(rows), rows[0])) ? "change" : null;
    return null;
  };

  const commit = async (line: Line, day: number, amount: number): Promise<boolean> => {
    const rows = line.days[day];
    const before = sumOf(rows);
    if (round2(amount) === before) return true;
    setError(null);
    let p: Placement | undefined;
    let row: Row | undefined;
    if (rows.length === 0) p = region.cell?.create;
    else if (rows.length === 1) { row = rows[0]; p = amount === 0 ? region.cell?.remove : region.cell?.change; }
    if (!p) return false;
    const where = `${line.label}${line.detail ? ` · ${line.detail}` : ""}, ${dayLong.format(days[day])}`;
    const done = await perform(p, { scope: cellScope(line, day, round2(amount), row), row, screenKey }, { quiet: true });
    if ("ok" in done && !done.ok) { setError(`${where}: ${done.message}`); return false; }
    return "ok" in done;
  };

  const dayTotals = days.map((_, i) => sumOf(lines.flatMap((l) => l.days[i])));
  const total = round2(dayTotals.reduce((s, n) => s + n, 0));
  const status = region.weekStatus ? resolveValue(rt, region.weekStatus, null, weekScope) : null;
  const weekActions = (region.weekActions ?? []).filter((p) => placementVisible(rt, p, weekScope));
  const unit = valueLabel(rt, { field: region.measure.field }) || "Amount";
  const thisWeek = start === iso(startOfWeek(today));

  return (
    <div className="app-rt-grid">
      <div className="app-rt-grid__toolbar">
        <p className="app-rt-grid__range" id={`${ids}-range`}>
          <span>{weekRangeLabel(week)}</span>
          {status && status.text ? renderResolved(status) : null}
        </p>
        <div className="app-rt-grid__nav" role="group" aria-label="Week">
          <Button variant="secondary" size="sm" onClick={() => setWeek(addDays(week, -7))}>Previous week</Button>
          <Button variant="secondary" size="sm" disabled={thisWeek} onClick={() => setWeek(startOfWeek(today))}>This week</Button>
          <Button variant="secondary" size="sm" onClick={() => setWeek(addDays(week, 7))}>Next week</Button>
        </div>
      </div>
      {error && <Notice tone="error" title={error} role="alert" />}
      {lines.length ? (
        <div className="app-rt-grid__scroll">
          <table className="app-rt-grid__table" aria-describedby={`${ids}-range`}>
            <caption className="piq-visually-hidden">{`${title || rec.title}: ${unit.toLowerCase()} by day, week of ${weekRangeLabel(week)}`}</caption>
            <thead>
              <tr>
                <th scope="col" className="app-rt-grid__line-head">{parts.map((p) => p.label ?? p.info.title).join(" · ")}</th>
                {days.map((d, i) => (
                  <th key={i} scope="col" className="app-rt-grid__day" data-today={iso(d) === todayIso || undefined} data-weekend={i >= 5 || undefined}>
                    <abbr title={dayLong.format(d)}>{dayHead.format(d)}</abbr> <span className="app-rt-grid__date">{d.getUTCDate()}</span>
                  </th>
                ))}
                <th scope="col" className="app-rt-grid__total-head">Total</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.key}>
                  <th scope="row" className="app-rt-grid__line">
                    <span className="app-rt-grid__label">{line.label || "—"}</span>
                    {line.detail ? <span className="app-rt-grid__detail">{line.detail}</span> : null}
                  </th>
                  {days.map((d, i) => (
                    <GridCell key={`${start}:${i}`} amount={sumOf(line.days[i])} rows={line.days[i].length} mode={editing(line, i)}
                      label={`${line.label}${line.detail ? `, ${line.detail}` : ""}, ${dayLong.format(d)}`} unit={unit}
                      today={iso(d) === todayIso} weekend={i >= 5}
                      onCommit={(n) => commit(line, i, n)} onInvalid={() => setError(`Enter ${unit.toLowerCase()} as a number, like 1.5 or 1:30`)}
                      onDetails={line.days[i].length ? () => setDetails({ line, day: i }) : undefined} />
                  ))}
                  <td className="app-rt-grid__total">{fmt(sumOf(line.days.flat()))}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" className="app-rt-grid__line">Total</th>
                {dayTotals.map((n, i) => <td key={i} className="app-rt-grid__total" data-weekend={i >= 5 || undefined}>{n ? fmt(n) : ""}</td>)}
                <td className="app-rt-grid__total app-rt-grid__grand">{fmt(total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <StatePanel kind="empty" title={region.empty ? text(region.empty.title, weekScope) : "Nothing this week"}>
          {region.empty?.message ? <p>{text(region.empty.message, weekScope)}</p> : undefined}
        </StatePanel>
      )}
      <div className="app-rt-grid__actions">
        {region.cell?.create && parts.some((p) => p.options) ? <Button variant="secondary" onClick={() => setAdding(true)}>Add a line</Button> : null}
        {weekActions.map((p, i) => <ActionButton key={`${p.action}-${i}`} placement={p} ctx={{ scope: weekScope, screenKey }} />)}
      </div>
      {adding && (
        <AddLine parts={parts} scope={weekScope} onClose={() => setAdding(false)}
          onAdd={(values) => { setAdded((a) => ({ ...a, [start]: [...(a[start] ?? []), values] })); setAdding(false); }} />
      )}
      {details && (
        <CellDetails line={details.line} day={days[details.day]} rows={details.line.days[details.day]} region={region} scope={cellScope(details.line, details.day, sumOf(details.line.days[details.day]))}
          fmt={fmt}
          onClose={() => setDetails(null)}
          onRequest={(p, row) => { setDetails(null); void request(p, { scope: cellScope(details.line, details.day, sumOf(details.line.days[details.day]), row), row, screenKey }); }} />
      )}
    </div>
  );
}

/* ---------- one cell ---------- */

function GridCell({ amount, rows, mode, label, unit, today, weekend, onCommit, onInvalid, onDetails }: {
  amount: number;
  rows: number;
  mode: "create" | "change" | null;
  label: string;
  unit: string;
  today: boolean;
  weekend: boolean;
  onCommit(n: number): Promise<boolean>;
  onInvalid(): void;
  onDetails?: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const value = draft ?? show(amount);
  const save = async () => {
    if (draft == null) return;
    const n = parseAmount(draft);
    if (n == null) { onInvalid(); setDraft(null); return; }
    setBusy(true);
    try { await onCommit(n); } finally { setBusy(false); setDraft(null); }
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") { e.preventDefault(); input.current?.blur(); }
    else if (e.key === "Escape") { setDraft(null); }
  };
  return (
    <td className="app-rt-grid__cell" data-today={today || undefined} data-weekend={weekend || undefined} data-busy={busy || undefined}>
      <span className="app-rt-grid__cellbox">
        {mode ? (
          <input ref={input} className="app-rt-grid__input" inputMode="decimal" aria-label={`${unit}: ${label}`} value={value} disabled={busy}
            onChange={(e) => setDraft(e.target.value)} onBlur={() => void save()} onKeyDown={onKey} />
        ) : (
          <span className="app-rt-grid__value" aria-label={amount ? `${show(amount)} ${unit.toLowerCase()}: ${label}${rows > 1 ? `, ${rows} entries` : ""}` : undefined}>{show(amount)}</span>
        )}
        {onDetails ? (
          <button type="button" className="app-rt-grid__more" aria-label={`Details: ${label}`} onClick={onDetails}>
            {rows > 1 ? <span aria-hidden="true">{rows}</span> : <span aria-hidden="true">⋯</span>}
          </button>
        ) : <span className="app-rt-grid__more" aria-hidden="true" />}
      </span>
    </td>
  );
}

/* ---------- a cell's rows, with their actions ---------- */

function CellDetails({ line, day, rows, region, scope, fmt, onClose, onRequest }: {
  line: Line;
  day: Date;
  rows: Row[];
  region: Region;
  scope: Scope;
  fmt(n: number): string;
  onClose(): void;
  onRequest(p: Placement, row?: Row): void;
}) {
  const { rt } = useApp();
  const columns = region.columns ?? [];
  const measure = rt.idx.field(region.measure?.field)?.name ?? "";
  return (
    <Dialog open onClose={onClose} title={`${line.label}${line.detail ? ` · ${line.detail}` : ""}`} description={dayLong.format(day)}
      actions={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      <ul className="app-rt-grid__entries">
        {rows.map((r) => {
          const s = { ...scope, row: r };
          const actions = (region.rowActions ?? []).filter((p) => placementVisible(rt, p, s));
          return (
            <li key={r.$key} className="app-rt-grid__entry">
              <p className="app-rt-grid__entry-amount">{fmt(toNumber(r[measure]) ?? 0)}</p>
              {columns.length ? (
                <dl className="app-rt-grid__entry-facts">
                  {columns.map((c, i) => {
                    const v = resolveValue(rt, c, r, s);
                    return v.text ? <div key={i}><dt>{valueLabel(rt, c)}</dt><dd>{renderResolved(v)}</dd></div> : null;
                  })}
                </dl>
              ) : null}
              {actions.length ? (
                <div className="app-rt-grid__entry-actions">
                  {actions.map((p, i) => <Button key={`${p.action}-${i}`} size="sm" variant={p.emphasis === "primary" ? "primary" : "secondary"} onClick={() => onRequest(p, r)}>{actionLabel(rt, p)}</Button>)}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {rows.length > 1 ? <p className="app-rt-grid__entry-note">{`${rows.length} entries, ${fmt(rows.reduce((n, r) => n + (toNumber(r[measure]) ?? 0), 0))} in all. Change them one at a time here.`}</p> : null}
    </Dialog>
  );
}

/* ---------- adding a line ---------- */

function AddLine({ parts, scope, onAdd, onClose }: {
  parts: Part[];
  scope: Scope;
  onAdd(values: Record<string, unknown>): void;
  onClose(): void;
}) {
  const { rt } = useApp();
  const [choice, setChoice] = useState<Record<string, string>>({});
  const optionsOf = (p: Part): Option[] => controlOptions(rt, p.options)?.({ ...scope, input: choice }) ?? [];
  const first = parts[0];
  const ready = !!first && !!choice[first.info.name];
  return (
    <Dialog open onClose={onClose} title="Add a line" description="It stays on this week once it has time on it, and carries into next week."
      actions={
        <>
          <Button disabled={!ready} onClick={() => onAdd(Object.fromEntries(parts.map((p) => [p.info.name, choice[p.info.name] || null])))}>Add line</Button>
          <Button variant="text" onClick={onClose}>Cancel</Button>
        </>
      }>
      {parts.map((p, i) => {
        const opts = optionsOf(p);
        const name = p.info.name;
        return (
          <Select key={name} label={i === 0 ? (p.label ?? p.info.title) : `${p.label ?? p.info.title} (optional)`} options={opts} value={choice[name] ?? ""}
            placeholder={opts.length ? `Choose ${(p.label ?? p.info.title).toLowerCase()}` : "None to choose"}
            onChange={(e: { target: { value: string } }) => setChoice((c) => {
              // A later choice depends on the earlier ones (a task of the chosen project): clear it when they change.
              const next: Record<string, string> = { ...c, [name]: e.target.value };
              parts.slice(i + 1).forEach((q) => { delete next[q.info.name]; });
              return next;
            })} />
        );
      })}
    </Dialog>
  );
}
