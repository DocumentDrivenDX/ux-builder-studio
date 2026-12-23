/* A screen's filter bar: one control per filter above the screen's regions
   (a choice as a select starting with All; dates as a period, with From and
   To beside it once Custom dates is chosen), a Reset once anything differs from how the
   screen starts, and a line said to screen readers naming what is shown. The
   values chosen are kept for this app and screen while the person moves
   around (this browser tab). screen-filters.ts narrows the rows. */
import { useEffect, useMemo, useState } from "react";
import { Button, DatePicker, Select } from "@ux-builder/ui";
import type { Screen, ScreenFilter } from "./definition";
import { describeFilters, filterChoices, initialFilters, isActive, PERIOD_LABELS, PERIODS, periodRange, type FilterValue, type FilterValues, type Period } from "./screen-filters";
import type { Runtime, Scope } from "./runtime";

const ALL = "\u0000all";

/** The filter values for a screen: kept per app and screen in this browser tab, starting from the screen's defaults. */
export function useScreenFilters(rt: Runtime, screen: Screen, loading: boolean): [FilterValues, (v: FilterValues) => void] {
  const key = `app-rt.filters.${rt.idx.app.name}.${screen.id}`;
  const start = () => initialFilters(rt, screen);
  const read = (): FilterValues | null => { try { const s = globalThis.sessionStorage?.getItem(key); return s ? JSON.parse(s) : null; } catch { return null; } };
  const [values, setValues] = useState<FilterValues>(() => ({ ...start(), ...(read() ?? {}) }));
  // A new screen (or the definition's filters changing) starts from what is kept, else its defaults.
  const shape = JSON.stringify((screen.filters ?? []).map((f) => [f.id, !!f.dates, f.default ?? null]));
  useEffect(() => { if (!loading) setValues({ ...start(), ...(read() ?? {}) }); }, [key, shape, loading]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (v: FilterValues) => {
    setValues(v);
    try { globalThis.sessionStorage?.setItem(key, JSON.stringify(v)); } catch { /* private mode: not kept */ }
  };
  return [values, set];
}

export function ScreenFilterBar({ rt, screen, values, onChange, scope }: { rt: Runtime; screen: Screen; values: FilterValues; onChange(v: FilterValues): void; scope: Scope }) {
  const filters = screen.filters ?? [];
  const start = useMemo(() => initialFilters(rt, screen), [rt, screen]);
  const changed = filters.some((f) => JSON.stringify(values[f.id] ?? {}) !== JSON.stringify(start[f.id] ?? {}));
  const shows = describeFilters(rt, screen, values, scope).filter((d) => isActive(filters.find((f) => f.id === d.id)!, values[d.id]));
  const put = (id: string, v: FilterValue) => onChange({ ...values, [id]: v });
  if (!filters.length) return null;
  return (
    <div className="app-rt-filters piq-dashboard__toolbar" role="group" aria-label="Filters">
      {filters.map((f) => (f.dates ? <DatesFilter key={f.id} f={f} v={values[f.id]} now={rt.snapshot.now} onChange={(v) => put(f.id, v)} /> : (
        <Select key={f.id} label={f.label} className="app-rt-filters__choice"
          value={values[f.id]?.value ?? ALL}
          onChange={(e: { target: { value: string } }) => put(f.id, { value: e.target.value === ALL ? null : e.target.value })}
          options={[{ value: ALL, label: "All" }, ...filterChoices(rt, f, scope)]} />
      )))}
      {changed ? <Button variant="text" size="sm" className="app-rt-filters__reset" onClick={() => onChange(start)}>Reset filters</Button> : null}
      <p className="piq-visually-hidden" aria-live="polite">{shows.length ? `Showing ${shows.map((s) => `${s.label}: ${s.shows}`).join("; ")}` : "Showing everything"}</p>
    </div>
  );
}

function DatesFilter({ f, v, now, onChange }: { f: ScreenFilter; v: FilterValue | undefined; now: string; onChange(v: FilterValue): void }) {
  const period = v?.period ?? "all";
  const choose = (p: string) => {
    if (p === "custom") return onChange({ period: "custom", from: v?.from ?? null, to: v?.to ?? null });
    const r = periodRange(p as Period, new Date(now));
    onChange({ period: p as Period, from: r?.from ?? null, to: r?.to ?? null });
  };
  return (
    <div className="app-rt-filters__dates">
      <Select label={f.label} value={period} onChange={(e: { target: { value: string } }) => choose(e.target.value)}
        options={[...PERIODS, "custom" as const].map((p) => ({ value: p, label: PERIOD_LABELS[p] }))} />
      {period === "custom" ? (
        // From and To beside the period, in a group named by the filter (the To date can't be before the From).
        <div className="app-rt-filters__range" role="group" aria-label={`${f.label}: custom dates`}>
          <DatePicker label="From" value={v?.from ?? ""} max={v?.to || undefined} onChange={(d: string) => onChange({ period: "custom", from: d || null, to: v?.to ?? null })} />
          <DatePicker label="To" value={v?.to ?? ""} min={v?.from || undefined} onChange={(d: string) => onChange({ period: "custom", from: v?.from ?? null, to: d || null })} />
        </div>
      ) : null}
    </div>
  );
}
