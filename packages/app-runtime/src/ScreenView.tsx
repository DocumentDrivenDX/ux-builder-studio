/* One screen: its heading (title, description, back link, header actions)
   and its regions in order. The pattern is a hint; the regions decide what
   renders. A collection or form that opens the screen carries the heading
   itself, so the screen has exactly one level-1 heading.

   A screen with tabs shows a tab strip across its main content: each region
   is in the tab it names, and regions with no tab stay above the strip. A tab
   with nothing this person may see is left out, and with one tab left there is
   no strip. The tab chosen is kept while the person moves around the app.

   Beside a list (a collection's openBeside), a screen is a panel: a level-2
   heading with Close and a way to open it on its own page, its actions, and
   its regions; the list's page keeps the level-1 heading.

   A screen with filters has a filter bar under its heading, and everything on
   it is drawn from the rows those filters keep (screen-filters.ts). */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Breadcrumbs, Button, Skeleton, Tabs } from "@ux-builder/ui";
import { Cluster, ErrorScreen, Grid, Page, PageHeader, Stack, StatePanel } from "@ux-builder/ui/patterns";
import { AppContext, hrefOf, useApp } from "./context";
import type { Location } from "./contract";
import type { Placement, Screen } from "./definition";
import { ActionButton, useActions } from "./actions";
import { mayRun } from "./engine";
import { reveal } from "./reveal";
import { RegionView } from "./regions";
import { findRow, placementVisible, regionVisible, resolveNavigate, screenById, scopeWith, text, type Scope } from "./runtime";
import { filteredRuntime, filtersScope } from "./screen-filters";
import { ScreenFilterBar, useScreenFilters } from "./ScreenFilters";

export interface BesideOptions { onClose(): void; onOpenPage(): void }

export function ScreenView({ screen, param, beside }: { screen: Screen; param?: string; beside?: BesideOptions }) {
  const app = useApp();
  if (!screen.filters?.length) return <ScreenBody screen={screen} param={param} beside={beside} />;
  return <FilteredScreen app={app} screen={screen} param={param} beside={beside} />;
}

/* A screen with filters: its body drawn from a runtime whose rows the filters keep, with the bar under its heading. */
function FilteredScreen({ app, screen, param, beside }: { app: ReturnType<typeof useApp>; screen: Screen; param?: string; beside?: BesideOptions }) {
  const { rt, loading } = app;
  const [values, setValues] = useScreenFilters(rt, screen, loading);
  const paramRec = screen.param ? rt.idx.record(screen.param.record) : undefined;
  const keep = paramRec && param != null ? { record: paramRec.id, key: param } : undefined;
  const filtered = useMemo(() => (loading ? rt : filteredRuntime(rt, screen, values, keep)), [rt, screen, values, loading, keep?.record, keep?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const value = useMemo(() => ({ ...app, rt: filtered }), [app, filtered]);
  const extra = useMemo(() => filtersScope(screen, values), [screen, values]);
  const bar = loading ? null : <ScreenFilterBar rt={rt} screen={screen} values={values} onChange={setValues} scope={scopeWith(rt, extra)} />;
  return (
    <AppContext.Provider value={value}>
      <ScreenBody screen={screen} param={param} beside={beside} filterBar={bar} extraScope={extra} />
    </AppContext.Provider>
  );
}

function ScreenBody({ screen, param, beside, filterBar, extraScope }: { screen: Screen; param?: string; beside?: BesideOptions; filterBar?: ReactNode; extraScope?: Partial<Scope> }) {
  const { rt, loading, navigate, highlight } = useApp();
  const paramRec = screen.param ? rt.idx.record(screen.param.record) : undefined;
  const row = paramRec ? findRow(rt, paramRec.id, param) : undefined;

  const scope: Scope = useMemo(() => {
    const params = screen.param && param != null ? { [screen.param.id]: param } : {};
    return scopeWith(rt, { ...extraScope, record: row ?? null, row: row ?? null, params, param: params });
  }, [rt, row, screen.param, param, extraScope]);

  useBringInOnOpen(screen, param, scope, row);

  // The tabs and the chosen one come before any early return: every render calls the same hooks,
  // also when the screen's row goes missing after it has shown (a new version, a reset sample).
  const regions = loading ? screen.regions ?? [] : (screen.regions ?? []).filter((r) => regionVisible(r, rt, scope));
  const declared = new Set((screen.tabs ?? []).map((t) => t.id));
  const inTab = (r: Screen["regions"][number]) => !!r.tab && declared.has(r.tab);
  const tabs = (screen.tabs ?? []).map((t) => ({ t, regions: regions.filter((r) => r.tab === t.id) })).filter((x) => x.regions.length);
  const marked = tabs.find((x) => x.regions.some((r) => highlight?.[r.id]))?.t.id;
  const [tab, setTab] = useChosenTab(rt.idx.app.name, screen.id, tabs.map((x) => x.t.id), marked);

  const back: Location | undefined = screen.back ? resolveNavigate(screen.back, scope) : undefined;
  const backScreen = back ? screenById(rt, back.screen) : undefined;

  if (screen.param && !loading && !row && beside) {
    return <StatePanel kind="empty" title={`This ${(paramRec?.title ?? "record").toLowerCase()} is not available`}><p>It may have been removed, or you may not have access to it.</p></StatePanel>;
  }
  if (screen.param && !loading && !row) {
    return (
      <ErrorScreen kind="not-found" title={`This ${(paramRec?.title ?? "record").toLowerCase()} is not available`}
        actions={back ? <Button onClick={() => navigate(back)}>Back to {backTitle(rt, backScreen, back)}</Button> : undefined}>
        <p>It may have been removed, or you may not have access to it.</p>
      </ErrorScreen>
    );
  }
  // A screen-level condition (an extension some definitions carry) reads the screen's row as record.
  const when = (screen as Screen & { when?: Placement["when"] }).when;
  if (!loading && when && !regionVisible({ id: screen.id, kind: "notice", when }, rt, scope)) {
    return <ErrorScreen kind="not-found" title="This page is not available now" actions={back ? <Button onClick={() => navigate(back)}>Back</Button> : undefined} />;
  }

  const waitingForTitle = loading && typeof screen.title !== "string";
  const title: ReactNode = waitingForTitle ? <Skeleton width="12em" /> : text(screen.title, scope);
  const description = screen.description && !loading ? text(screen.description, scope) : undefined;
  const breadcrumbs = back && backScreen ? (
    <Breadcrumbs items={[{ label: backTitle(rt, backScreen, back), href: hrefOf(back), to: back }, { label: typeof title === "string" ? title : "" }]}
      onNavigate={(item: { to?: Location }) => item.to && navigate(item.to)} />
  ) : undefined;

  // Header actions: the primary action, and the rest beside it.
  const shown = loading ? [] : (screen.actions ?? []).filter((p) => placementVisible(rt, p, scope));
  const primary = shown.find((p) => p.emphasis === "primary") ?? null;
  const others = shown.filter((p) => p !== primary);
  const ctx = { scope, row, screenKey: param };
  const actions = primary ? <ActionButton placement={primary} ctx={ctx} variant="primary" /> : undefined;
  const secondary = others.length ? <>{others.map((p, i) => <ActionButton key={`${p.action}-${i}`} placement={p} ctx={ctx} variant={p.emphasis === "text" ? "text" : "secondary"} />)}</> : undefined;

  // With one tab left (the others hold nothing this person may see), its regions show as any others do.
  const top = tabs.length > 1 ? regions.filter((r) => !inTab(r)) : regions;
  const first = top[0];
  const hostsHeader = !beside && !!first && !description && first.kind === "collection";
  const formPage = !beside && tabs.length < 2 && regions.length === 1 && first?.kind === "form" && !shown.length;

  const view = (r: Screen["regions"][number], i: number, own = false) => {
    const v = (
      <RegionView key={r.id} region={r} scope={scope} screenKey={param} row={row} back={back}
        header={own && i === 0 && hostsHeader ? { title, breadcrumbs, actions, secondaryActions: secondary } : undefined}
        page={own && i === 0 && formPage ? { title: typeof title === "string" ? title : "", description, breadcrumbs } : undefined} />
    );
    return highlight?.[r.id] ? <Marked key={r.id} change={highlight[r.id]}>{v}</Marked> : v;
  };
  const shownRuns = (list: Screen["regions"], own = false) => runs(list).map((run) => {
    // Charts side by side: two or more in a row sit two across from the medium size up.
    if (run.length > 1) return <Grid key={run[0].r.id} columns={{ compact: 1, medium: 2 }} gap={4}>{run.map(({ r, i }) => view(r, i))}</Grid>;
    return view(run[0].r, run[0].i, own);
  });

  const body = (
    <>
      {hostsHeader || beside ? filterBar : null}
      {shownRuns(top, true)}
      {tabs.length > 1 ? (
        <Tabs className="app-rt-tabs" label={typeof title === "string" ? title : screen.id} value={tab} onChange={setTab}
          tabs={tabs.map(({ t, regions: own }) => ({ id: t.id, label: text(t.title, scope), panel: <Stack gap={6}>{shownRuns(own)}</Stack> }))} />
      ) : null}
    </>
  );
  if (beside) {
    return (
      <section className="app-rt-beside__panel" aria-labelledby={`app-rt-beside-${screen.id}`}>
        <Stack gap={5}>
          <div className="app-rt-beside__head">
            <h2 id={`app-rt-beside-${screen.id}`} className="app-rt-beside__title">{title}</h2>
            <Cluster gap={2}>
              <Button variant="text" size="sm" onClick={beside.onOpenPage}>Open on its own page</Button>
              <Button variant="secondary" size="sm" onClick={beside.onClose}>Close</Button>
            </Cluster>
          </div>
          {description && <p className="app-rt-region__description">{description}</p>}
          {actions || secondary ? <Cluster gap={2}>{actions}{secondary}</Cluster> : null}
          {body}
        </Stack>
      </section>
    );
  }
  return (
    <Page width={formPage ? "form" : "page"}>
      <Stack gap={6}>
        {!hostsHeader && !formPage && (
          <PageHeader title={title} description={description} breadcrumbs={breadcrumbs} actions={actions} secondaryActions={secondary} />
        )}
        {!hostsHeader && !formPage ? filterBar : null}
        {body}
      </Stack>
    </Page>
  );
}

/* A region the host marks as just added or changed: outlined, labelled, and scrolled into view. */
function Marked({ change, children }: { change: "added" | "changed"; children: ReactNode }) {
  const at = useRef<HTMLDivElement>(null);
  useEffect(() => { if (at.current) reveal(at.current); }, []);
  return (
    <div ref={at} className="app-rt-marked" data-change={change}>
      <span className="app-rt-marked__tag">{change === "added" ? "New" : "Changed"}</span>
      {children}
    </div>
  );
}

/* The tab chosen on a screen: kept for this app and screen while the person moves
   around (this browser tab), the first when none was chosen or it is gone, and the
   tab holding a region the builder just changed, so they see it. */
function useChosenTab(app: string, screen: string, ids: string[], marked: string | undefined): [string | undefined, (id: string) => void] {
  const key = `app-rt.tab.${app}.${screen}`;
  const [chosen, setChosen] = useState<string | null>(() => { try { return globalThis.sessionStorage?.getItem(key) ?? null; } catch { return null; } });
  useEffect(() => { try { setChosen(globalThis.sessionStorage?.getItem(key) ?? null); } catch { setChosen(null); } }, [key]);
  useEffect(() => { if (marked) setChosen(marked); }, [marked]);
  const choose = (id: string) => {
    setChosen(id);
    try { globalThis.sessionStorage?.setItem(key, id); } catch { /* private mode: not kept */ }
  };
  return [chosen && ids.includes(chosen) ? chosen : ids[0], choose];
}

/* Regions in order, with neighbouring charts kept together. */
function runs(regions: Screen["regions"]) {
  const out: Array<Array<{ r: Screen["regions"][number]; i: number }>> = [];
  regions.forEach((r, i) => {
    const last = out[out.length - 1];
    if (r.kind === "chart" && last && last[0].r.kind === "chart") last.push({ r, i });
    else out.push([{ r, i }]);
  });
  return out;
}

function backTitle(rt: ReturnType<typeof useApp>["rt"], s: Screen | undefined, to: Location): string {
  if (!s) return "Back";
  const rec = s.param ? rt.idx.record(s.param.record) : undefined;
  const row = rec ? findRow(rt, rec.id, to.param) : undefined;
  const params = s.param && to.param != null ? { [s.param.id]: to.param } : {};
  return text(s.title, scopeWith(rt, { record: row ?? null, row: row ?? null, params, param: params })) || "Back";
}

/* A screen's onOpen: actions that bring fresh data in from a service as the
   screen opens (umf.ux onOpen), quietly, at most once every so many minutes
   for this person in this browser. Ones the person may not run, or that need
   their answer, don't run. A person who must connect an account is offered to. */
function useBringInOnOpen(screen: Screen, param: string | undefined, scope: Scope, row: unknown) {
  const { rt, loading } = useApp();
  const { perform } = useActions();
  const ran = useRef<string | null>(null);
  const opens = screen.onOpen ?? [];
  useEffect(() => {
    if (loading || !opens.length) return;
    const at = `${screen.id}/${param ?? ""}`;
    if (ran.current === at) return;
    ran.current = at;
    for (const [i, o] of opens.entries()) {
      if (!mayRun(rt.idx, o.run.action, rt.identity) || !placementVisible(rt, o.run, scope)) continue;
      const key = `app-rt.open.${rt.idx.app.name}.${at}.${i}.${rt.identity.id}`;
      const last = Number(safeGet(key) ?? 0);
      if (Date.now() - last < (o.minutes ?? 30) * 60_000) continue;
      safeSet(key, String(Date.now()));
      void perform(o.run, { scope, row: row as never, screenKey: param }, { quiet: true, background: true });
    }
  }, [loading, screen.id, param]); // eslint-disable-line react-hooks/exhaustive-deps
}
const safeGet = (k: string) => { try { return globalThis.localStorage?.getItem(k) ?? null; } catch { return null; } };
const safeSet = (k: string, v: string) => { try { globalThis.localStorage?.setItem(k, v); } catch { /* private mode: run each time */ } };

