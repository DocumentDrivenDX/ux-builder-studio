/* A graph region: rows as nodes and their recorded links as edges, laid out
   and drawn by @ux-builder/visuals in the app's theme (graph-data.ts says
   what is drawn). Clicking a node opens its row (the region's rowLink); the
   table under the drawing lists every node with its connections, each name a
   link, for keyboards, screen readers and anyone who wants the list. */
import { lazy, Suspense, useMemo, type ComponentType, type MouseEvent } from "react";
import { Skeleton } from "@ux-builder/ui";
import { ChartFrame } from "@ux-builder/ui/patterns";
import { useApp } from "../context";
import { Cell } from "../cells";
import { resolveNavigate, text, type Scope } from "../runtime";
import { connections, graphOf, type GraphRegionSpec } from "../graph-data";

// The drawing and its layout engine load with the first graph, not with every app page.
const Visual = lazy<ComponentType<{ doc: object }>>(() => import("@ux-builder/visuals/react").then((m) => ({ default: m.Visual as ComponentType<{ doc: object }> })));

export function GraphRegion({ region, scope }: { region: GraphRegionSpec; scope: Scope }) {
  const { rt, loading, navigate } = useApp();
  const data = useMemo(() => (loading ? null : graphOf(rt, region, scope)), [rt, region, scope, loading]);
  // The drawing is made again only when what it shows changes.
  const docKey = data?.doc ? JSON.stringify(data.doc) : "";
  const doc = useMemo(() => data?.doc ?? null, [docKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const description = region.description ? text(region.description, scope) : undefined;
  const status = loading ? "loading" : !data?.doc ? "empty" : "ready";

  const linked = new Map((data?.nodes ?? []).filter((n) => n.row).map((n) => [n.id, n]));
  const vid = data?.doc ? (data.doc as { extensions: { "umf.visual": { id: string } } }).extensions["umf.visual"].id : "";
  const open = (e: MouseEvent<HTMLDivElement>) => {
    if (!region.rowLink) return;
    const item = (e.target as Element).closest?.(`g[id^="${vid}--"]`);
    const node = item ? linked.get(item.id.slice(vid.length + 2)) : undefined;
    if (node?.row) navigate(resolveNavigate(region.rowLink, { ...scope, row: node.row }));
  };

  const near = data ? connections(data) : new Map<string, string[]>();
  const grouped = !!region.groupBy;
  const table = data?.doc ? {
    columns: [
      { key: "name", label: rt.idx.record(region.record!)?.title ?? "Name" },
      ...(grouped ? [{ key: "group", label: "Group" }] : []),
      { key: "links", label: "Connected to" },
    ],
    rows: data.nodes.map((n) => ({
      name: n.row && region.label ? <Cell rt={rt} vr={region.label} row={n.row} scope={scope} link={region.rowLink} /> : n.label,
      ...(grouped ? { group: n.group ?? "" } : {}),
      links: near.get(n.id)?.join(", ") || (n.unknown ? "Not known yet" : "No recorded connections"),
    })),
  } : undefined;

  return (
    <ChartFrame className="app-rt-graph" title={data?.title ?? (region.title ? text(region.title, scope) : "")} description={description}
      status={status} table={table} showTableLabel="Show as a list" hideTableLabel="Hide the list"
      emptyTitle={region.empty ? text(region.empty.title, scope) : "Nothing connected yet"}>
      {doc ? (
        <div className={`app-rt-graph__drawing${region.rowLink ? " is-linked" : ""}`} onClick={open}>
          <Suspense fallback={<Skeleton variant="rect" height="16rem" />}>
            <Visual doc={doc} />
          </Suspense>
          {data!.omitted ? <p className="app-rt-graph__more">{data!.omitted} more not shown: the best-connected are drawn.</p> : null}
        </div>
      ) : null}
    </ChartFrame>
  );
}
