/* One screen: its heading (title, description, back link, header actions)
   and its regions in order. The pattern is a hint; the regions decide what
   renders. A collection or form that opens the screen carries the heading
   itself, so the screen has exactly one level-1 heading. */
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Breadcrumbs, Button, Skeleton } from "@ux-builder/ui";
import { ErrorScreen, Grid, Page, PageHeader, Stack } from "@ux-builder/ui/patterns";
import { hrefOf, useApp } from "./context";
import type { Location } from "./contract";
import type { Placement, Screen } from "./definition";
import { ActionButton, useActions } from "./actions";
import { mayRun } from "./engine";
import { reveal } from "./reveal";
import { RegionView } from "./regions";
import { findRow, placementVisible, regionVisible, resolveNavigate, screenById, scopeWith, text, type Scope } from "./runtime";

export function ScreenView({ screen, param }: { screen: Screen; param?: string }) {
  const { rt, loading, navigate, highlight } = useApp();
  const paramRec = screen.param ? rt.idx.record(screen.param.record) : undefined;
  const row = paramRec ? findRow(rt, paramRec.id, param) : undefined;

  const scope: Scope = useMemo(() => {
    const params = screen.param && param != null ? { [screen.param.id]: param } : {};
    return scopeWith(rt, { record: row ?? null, row: row ?? null, params, param: params });
  }, [rt, row, screen.param, param]);

  useBringInOnOpen(screen, param, scope, row);
  const back: Location | undefined = screen.back ? resolveNavigate(screen.back, scope) : undefined;
  const backScreen = back ? screenById(rt, back.screen) : undefined;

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

  const regions = loading ? screen.regions ?? [] : (screen.regions ?? []).filter((r) => regionVisible(r, rt, scope));
  const first = regions[0];
  const hostsHeader = !!first && !description && first.kind === "collection";
  const formPage = regions.length === 1 && first?.kind === "form" && !shown.length;

  return (
    <Page width={formPage ? "form" : "page"}>
      <Stack gap={6}>
        {!hostsHeader && !formPage && (
          <PageHeader title={title} description={description} breadcrumbs={breadcrumbs} actions={actions} secondaryActions={secondary} />
        )}
        {runs(regions).map((run) => {
          // Charts side by side: two or more in a row sit two across from the medium size up.
          if (run.length > 1) return (
            <Grid key={run[0].r.id} columns={{ compact: 1, medium: 2 }} gap={4}>
              {run.map(({ r }) => {
                const view = <RegionView key={r.id} region={r} scope={scope} screenKey={param} row={row} back={back} />;
                return highlight?.[r.id] ? <Marked key={r.id} change={highlight[r.id]}>{view}</Marked> : view;
              })}
            </Grid>
          );
          const { r, i } = run[0];
          const view = (
            <RegionView key={r.id} region={r} scope={scope} screenKey={param} row={row} back={back}
              header={i === 0 && hostsHeader ? { title, breadcrumbs, actions, secondaryActions: secondary } : undefined}
              page={i === 0 && formPage ? { title: typeof title === "string" ? title : "", description, breadcrumbs } : undefined} />
          );
          return highlight?.[r.id] ? <Marked key={r.id} change={highlight[r.id]}>{view}</Marked> : view;
        })}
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

