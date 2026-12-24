/* A collection region: the rows of a record as CollectionList, with search,
   filters people choose (filterBy), sort, paging, row actions, selection with
   bulk actions, and its empty state. The query lives in React state, never in
   the URL: the renderer is embedded in a host page.

   With openBeside, the row a person opens (the row link) is shown beside the
   list, which stays in view (SplitView); on a narrow window it takes the list's
   place, with a way back to the list. */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button, Checkbox, DateRangePicker } from "@ux-builder/ui";
import { StatePanel, CollectionList, FilterSection, SplitView } from "@ux-builder/ui/patterns";
import { AppContext, useApp } from "../context";
import { applyFilters, chipsOf, filtersOf, withoutChip, type Applied, type Filter } from "./filters";
import { ScreenView } from "../ScreenView";
import { AppBoundary } from "../Boundary";
import type { Row } from "../contract";
import type { Region, ValueRef } from "../definition";

export { sortRows };
import { ActionButton, useActionItems } from "../actions";
import { Cell, openRowOnClick } from "../cells";
import { useExport } from "./ExportControl";
import { mayRun } from "../engine";
import {
  displayField,
  keyName,
  sortRows,
  resolveValue,
  rolesAllow,
  rowsOf,
  ruleHolds,
  screenById,
  text,
  valueFormat,
  valueIsNumeric,
  valueLabel,
  type Runtime,
  type Scope,
} from "../runtime";

const PAGE_SIZE = 20;
const SEARCHABLE = new Set(["text", "email", "multiline", "status"]);

export interface HeaderSlots {
  title: ReactNode;
  breadcrumbs?: ReactNode;
  actions?: ReactNode;
  secondaryActions?: ReactNode;
}

type Sort = { key: string; dir: "ascending" | "descending" };

export function CollectionRegion({ region, scope, screenKey, header }: { region: Region; scope: Scope; screenKey?: string; header?: HeaderSlots }) {
  const app = useApp();
  const { rt, loading } = app;
  const items = useActionItems();
  const rec = region.record ? rt.idx.record(region.record) : undefined;
  const columns = region.columns ?? [];
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort | null>(null);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [applied, setApplied] = useState<Applied>({});
  const [opened, setOpened] = useState<string | null>(null);

  // Rows that pass the region's filter, in the region's default order.
  const base = useMemo(() => {
    const rows = rowsOf(rt, rec?.id).filter((r) => ruleHolds(region.filter, { ...scope, row: r }));
    return sortRows(rt, rows, scope, (region.sort ?? []).map((s) => ({ vr: s.by, dir: s.direction ?? "ascending" })));
  }, [rt, rec?.id, region.filter, region.sort, scope]);

  const filters = useMemo(() => filtersOf(rt, region, base, scope), [rt, region, base, scope]);
  const shown = useMemo(() => {
    let rows = applyFilters(base, filters, applied);
    const q = search.trim().toLowerCase();
    if (q) rows = rows.filter((r) => haystack(rt, region, r, scope).includes(q));
    if (sort) {
      const i = Number(sort.key.slice(1));
      if (columns[i]) rows = sortRows(rt, rows, scope, [{ vr: columns[i], dir: sort.dir }]);
    }
    return rows;
  }, [base, filters, applied, search, sort, rt, region, scope, columns]);

  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  useEffect(() => { if (page > pages) setPage(pages); }, [page, pages]);
  const pageRows = shown.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  // Keep the selection to rows that still exist (an action may have removed some).
  const keys = useMemo(() => new Set(base.map((r) => r.$key)), [base]);
  const liveSelected = useMemo(() => selected.filter((k) => keys.has(k)), [selected, keys]);

  const mayAct = (actions: Region["rowActions"]) => (actions ?? []).some((p) => mayRun(rt.idx, p.action, rt.identity) && rolesAllow(p.roles, rt.identity));
  const hasRowActions = mayAct(region.rowActions);
  const selectable = mayAct(region.bulkActions);
  const nameField = rec ? displayField(rec) : undefined;
  const named = nameField && ["name", "title", "label"].includes(nameField.name);

  // Compact cards and medium tables show the priority columns. Unless the definition marks some,
  // those are the first two columns and any status, so a card never hides where a row stands.
  const marked = columns.some((c) => c.priority);
  const priority = (c: ValueRef, i: number) => (marked ? !!c.priority : i < 2 || valueFormat(rt, c) === "status");
  const listColumns = columns.map((c, i) => ({
    key: `c${i}`,
    label: valueLabel(rt, c),
    numeric: valueIsNumeric(rt, c),
    priority: priority(c, i),
    sortable: true,
    render: (r: Row) => <Cell rt={rt} vr={c} row={r} scope={scope} link={i === 0 ? region.rowLink : undefined} />,
  }));

  const selectionScope: Scope = { ...scope, selection: liveSelected };
  const bulk = selectable
    ? (region.bulkActions ?? []).map((p, i) => (
      <ActionButton key={`${p.action}-${i}`} placement={p} variant={p.emphasis === "primary" ? "primary" : "secondary"}
        ctx={{ scope: selectionScope, selection: liveSelected, screenKey, onDone: () => setSelected([]) }} />
    ))
    : undefined;

  const empty = region.empty
    ? <StatePanel kind="empty" title={text(region.empty.title, scope)}>{region.empty.message ? <p>{text(region.empty.message, scope)}</p> : undefined}</StatePanel>
    : undefined;
  const status = loading ? "loading" : shown.length ? "ready" : "empty";
  const searchable = base.length > 0 || search !== "";
  const chips = chipsOf(filters, applied, rt.snapshot.now);
  const choose = (next: Applied) => { setApplied(next); setPage(1); };
  const panel = filters.length && base.length ? <FilterControls filters={filters} applied={applied} onChange={choose} /> : undefined;
  const title = header?.title ?? (region.title ? text(region.title, scope) : rec?.title);
  const exportTitle = typeof title === "string" ? title : region.title ? text(region.title, scope) : rec?.title ?? "";
  const exporter = useExport(rt, region, shown, scope, { title: exportTitle, narrowed: shown.length !== base.length || !!search.trim() });
  const secondary = exporter ? <>{header?.secondaryActions}{exporter.button}</> : header?.secondaryActions;

  const list = (
    <CollectionList
      title={title}
      breadcrumbs={header?.breadcrumbs}
      actions={header?.actions}
      secondaryActions={secondary}
      columns={listColumns}
      rows={pageRows}
      rowKey="$key"
      rowLabel={(r: Row) => (named && nameField && r[nameField.name] != null ? String(r[nameField.name]) : columns[0] ? resolveValue(rt, columns[0], r, scope).text : r.$key)}
      caption={typeof title === "string" ? title : rec?.title}
      status={status}
      empty={empty}
      search={searchable ? search : undefined}
      onSearchChange={searchable ? (v: string) => { setSearch(v); setPage(1); } : undefined}
      searchLabel={rec ? `Search ${rec.title.toLowerCase()}` : "Search"}
      onClearFilters={() => { setSearch(""); choose({}); }}
      filters={chips}
      onRemoveFilter={(c: { filter: string; value?: string }) => choose(withoutChip(applied, c))}
      filterPanel={panel}
      selectable={selectable}
      selected={liveSelected}
      onSelectedChange={setSelected}
      bulkActions={bulk}
      rowActions={hasRowActions ? (r: Row) => items(region.rowActions, { scope: { ...scope, row: r }, row: r, screenKey }) : undefined}
      sort={sort ?? undefined}
      onSortChange={(s: Sort) => { setSort(s); setPage(1); }}
      page={current}
      pageSize={PAGE_SIZE}
      total={shown.length}
      onPageChange={setPage}
    />
  );
  const listed = exporter ? <>{list}{exporter.dialog}</> : list;
  const rowsView = region.rowLink ? <div className="app-rt-rows" onClick={openRowOnClick}>{listed}</div> : listed;
  if (!region.openBeside || !region.rowLink) return rowsView;

  // Opening a row (its link, or a click on it) shows it beside the list instead of on its own page.
  const target = region.rowLink.screen;
  const screen = screenById(rt, target);
  const noun = (rec?.title ?? "row").toLowerCase();
  const besideRow = opened != null && keys.has(opened) ? opened : null;
  const here = { ...app, navigate: (to: { screen: string; param?: string }) => (to.screen === target && to.param != null ? setOpened(String(to.param)) : app.navigate(to)) };
  return (
    <SplitView className="app-rt-beside" show={besideRow ? "secondary" : "primary"} ratio="1:1"
      primaryLabel={typeof title === "string" ? title : rec?.title}
      primary={<AppContext.Provider value={here}>{rowsView}</AppContext.Provider>}
      secondary={besideRow && screen
        ? <AppBoundary key={besideRow}><ScreenView screen={screen} param={besideRow} beside={{ onClose: () => setOpened(null), onOpenPage: () => app.navigate({ screen: target, param: besideRow }) }} /></AppBoundary>
        : <StatePanel kind="empty" title={`Choose ${/^[aeiou]/.test(noun) ? "an" : "a"} ${noun} to see it here`} />} />
  );
}

/* The filter panel: a section per filter, its values to tick with how many rows
   have each, or a from and to date. */
function FilterControls({ filters, applied, onChange }: { filters: Filter[]; applied: Applied; onChange(next: Applied): void }) {
  return (
    <>
      {filters.map((f) => {
        if (f.kind === "dates") {
          const a = (applied[f.id] as { from?: string; to?: string } | undefined) ?? {};
          return (
            <FilterSection key={f.id} title={f.label}>
              <DateRangePicker label="Between" from={a.from ?? ""} to={a.to ?? ""} onChange={(r: { from: string; to: string }) => onChange({ ...applied, [f.id]: r })} />
            </FilterSection>
          );
        }
        const ticked = (applied[f.id] as string[] | undefined) ?? [];
        const toggle = (v: string, on: boolean) => onChange({ ...applied, [f.id]: on ? [...ticked, v] : ticked.filter((x) => x !== v) });
        return (
          <FilterSection key={f.id} title={f.label} count={ticked.length || undefined}>
            {f.options.map((o) => (
              <Checkbox key={o.value} label={`${o.label} (${o.count})`} checked={ticked.includes(o.value)}
                onChange={(e: { target: { checked: boolean } }) => toggle(o.value, e.target.checked)} />
            ))}
            {ticked.length ? <Button variant="text" size="sm" onClick={() => onChange({ ...applied, [f.id]: [] })}>Clear {f.label.toLowerCase()}</Button> : null}
          </FilterSection>
        );
      })}
    </>
  );
}

/** The text a row is searched by: the region's search fields, else every textual column as shown. */
function haystack(rt: Runtime, region: Region, row: Row, scope: Scope): string {
  if (region.search?.length) {
    // A key field is searched by the name it shows (and its key).
    return region.search.map((ref) => { const f = rt.idx.field(ref); if (!f) return ""; const raw = row[f.name]; return `${raw ?? ""} ${keyName(rt, f, raw) ?? ""}`; }).join(" ").toLowerCase();
  }
  return (region.columns ?? [])
    .filter((c) => SEARCHABLE.has(valueFormat(rt, c)))
    .map((c) => resolveValue(rt, c, row, scope).text)
    .join(" ")
    .toLowerCase();
}
