/* A graph region's picture: the rows of one record as nodes and the links
   between them as edges, drawn as a umf.visual network by @ux-builder/visuals.

   Nodes are the record's rows this person may see, after the region's filter.
   Edges come from edge sets, each either
     - the rows of a link record (route: introducer to prospect), whose from and
       to fields hold node keys; an empty end is the centre node, if the region
       has one (a direct route: you to the prospect), or no edge; or
     - a field of the node record that keys another node (a person's manager):
       an edge from the row to the row it names.
   Only recorded links are drawn: an edge to a row that isn't a node (filtered
   out, or not this person's) is left out, never guessed. A node may be drawn
   as not known yet (unknown: dashed) or set back (muted); groupBy puts nodes in
   labelled zones. On a screen of one row, around keeps that row and the nodes
   within depth links of it. limit caps the nodes, the best-connected kept. */
import type { GraphEdgeSet, Navigate, Ref, Region, Rule, Text, ValueRef } from "./definition";
import type { Row } from "./contract";
import { findRow, foreignKeyOf, rawValue, resolveValue, rowName, ruleHolds, rowsOf, text, type Runtime, type Scope } from "./runtime";

export type { GraphEdgeSet };
export type GraphRegionSpec = Region & {
  edges?: GraphEdgeSet[];
  center?: { label: Text };
  around?: { depth?: number };
  unknown?: Rule;
  muted?: Rule;
  rowLink?: Navigate;
};

export interface GraphNode { id: string; key: string | null; label: string; detail?: string; group?: string; unknown: boolean; muted: boolean; focus: boolean; row: Row | null }
export interface GraphEdge { id: string; from: string; to: string; label?: string; unknown: boolean; muted: boolean }
export interface GraphData {
  title: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  groups: Array<{ id: string; label: string }>;
  /** Nodes left out by the region's limit. */
  omitted: number;
  doc: object | null;
}

export const GRAPH_LIMIT = 80;
export const GRAPH_LIMIT_MAX = 200;
const CENTER = "you";

const plural = (s: string) => (/s$/.test(s) ? s : `${s}s`);
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/* A value's words, or nothing when it is empty; a key to another record reads as that row's name. */
function words(rt: Runtime, vr: ValueRef | undefined, row: Row, scope: Scope): string | undefined {
  if (!vr) return undefined;
  const raw = rawValue(rt, vr, row, scope);
  if (raw === null || raw === undefined || raw === "") return undefined;
  const field = vr.field ? rt.idx.field(vr.field) : undefined;
  const fk = foreignKeyOf(rt, field);
  if (fk) {
    const target = rt.idx.record(fk.target!);
    const other = target ? findRow(rt, target.id, String(raw)) : undefined;
    return other ? rowName(target, other) : String(raw);
  }
  return resolveValue(rt, vr, row, scope).text || undefined;
}

export function graphOf(rt: Runtime, region: GraphRegionSpec, scope: Scope): GraphData {
  const rec = region.record ? rt.idx.record(region.record) : undefined;
  const title = region.title ? text(region.title, scope) : `${rec?.title ?? "Row"} connections`;
  const nodeById = new Map<string, GraphNode>();
  const idOfKey = new Map<string, string>();
  rowsOf(rt, rec?.id).filter((r) => ruleHolds(region.filter, { ...scope, row: r })).forEach((r, i) => {
    const s = { ...scope, row: r };
    const id = `n-${i + 1}`;
    nodeById.set(id, {
      id,
      key: r.$key,
      label: words(rt, region.label, r, s) ?? r.$key,
      detail: words(rt, region.detail, r, s),
      group: words(rt, region.groupBy, r, s),
      unknown: ruleHolds(region.unknown, s) && !!region.unknown,
      muted: ruleHolds(region.muted, s) && !!region.muted,
      focus: false,
      row: r,
    });
    idOfKey.set(r.$key, id);
  });
  const center = region.center ? text(region.center.label, scope) || "You" : null;
  if (center) nodeById.set(CENTER, { id: CENTER, key: null, label: center, unknown: false, muted: false, focus: false, row: null });

  // An end: a node's id from a key, the centre for an empty end (if there is one), else none.
  const end = (v: unknown): string | null => {
    if (v === null || v === undefined || v === "") return center ? CENTER : null;
    return idOfKey.get(String(v)) ?? null;
  };
  const fieldName = (ref?: Ref) => (ref ? rt.idx.field(ref)?.name : undefined);
  const edges: GraphEdge[] = [];
  (region.edges ?? []).forEach((set, i) => {
    const flags = (r: Row, s: Scope) => ({
      label: words(rt, set.label, r, s),
      unknown: !!set.unknown && ruleHolds(set.unknown, s),
      muted: !!set.muted && ruleHolds(set.muted, s),
    });
    if (set.record) {
      const erec = rt.idx.record(set.record);
      const from = fieldName(set.from), to = fieldName(set.to);
      rowsOf(rt, erec?.id).forEach((r, j) => {
        const s = { ...scope, row: r };
        if (!ruleHolds(set.filter, s)) return;
        const a = from ? end(r[from]) : center ? CENTER : null;
        const b = to ? end(r[to]) : center ? CENTER : null;
        if (!a || !b || a === b) return;
        edges.push({ id: `e-${i + 1}-${j + 1}`, from: a, to: b, ...flags(r, s) });
      });
    } else {
      const to = fieldName(set.to);
      if (!to) return;
      for (const n of nodeById.values()) {
        if (!n.row) continue;
        const s = { ...scope, row: n.row };
        if (!ruleHolds(set.filter, s)) continue;
        const b = idOfKey.get(String(n.row[to] ?? ""));
        if (!b || b === n.id) continue;
        edges.push({ id: `e-${i + 1}-${n.id}`, from: n.id, to: b, ...flags(n.row, s) });
      }
    }
  });

  // Around the screen's row: it and the nodes within depth links of it.
  let keep: Set<string> | null = null;
  const here = scope.record?.$key != null ? idOfKey.get(String(scope.record.$key)) : undefined;
  if (here) nodeById.get(here)!.focus = true;
  if (region.around) {
    keep = new Set(here ? [here] : []);
    let frontier = [...keep];
    for (let d = 0; d < Math.max(1, Math.min(3, region.around.depth ?? 1)) && frontier.length; d++) {
      const next: string[] = [];
      for (const e of edges) {
        for (const [x, y] of [[e.from, e.to], [e.to, e.from]]) if (frontier.includes(x) && !keep.has(y)) { keep.add(y); next.push(y); }
      }
      frontier = next;
    }
  }
  let nodes = [...nodeById.values()].filter((n) => !keep || keep.has(n.id));

  // The limit: the best-connected nodes (and the centre, and the screen's row) are kept.
  const limit = Math.max(1, Math.min(GRAPH_LIMIT_MAX, region.limit ?? GRAPH_LIMIT));
  let omitted = 0;
  if (nodes.length > limit) {
    const degree = new Map<string, number>();
    for (const e of edges) for (const x of [e.from, e.to]) degree.set(x, (degree.get(x) ?? 0) + 1);
    const rank = (n: GraphNode) => (n.id === CENTER || n.focus ? Infinity : degree.get(n.id) ?? 0);
    const kept = new Set([...nodes].sort((a, b) => rank(b) - rank(a) || a.label.localeCompare(b.label)).slice(0, limit).map((n) => n.id));
    omitted = nodes.length - kept.size;
    nodes = nodes.filter((n) => kept.has(n.id));
  }
  const shown = new Set(nodes.map((n) => n.id));
  const shownEdges = edges.filter((e) => shown.has(e.from) && shown.has(e.to));

  const groupIds = new Map<string, string>();
  for (const n of nodes) if (n.group && !groupIds.has(n.group)) groupIds.set(n.group, `g-${groupIds.size + 1}`);
  const groups = [...groupIds].map(([label, id]) => ({ id, label }));

  const noun = lower(plural(rec?.title ?? "row"));
  const description = region.description ? text(region.description, scope) : "";
  const doc = nodes.length ? {
    umf: "0.10.0",
    id: `visual:${safeId(region.id)}`,
    vocabularies: { "umf.visual": { version: "1.0.0" } },
    extensions: {
      "umf.visual": {
        id: safeId(region.id),
        kind: "flow",
        form: "network",
        title,
        question: description || `How are these ${noun} connected?`,
        takeaway: `${nodes.length - (center ? 1 : 0)} ${noun} and ${shownEdges.length} recorded connection${shownEdges.length === 1 ? "" : "s"}${omitted ? `; ${omitted} more not shown` : ""}.`,
        ...(groups.length ? { groups: groups.map((g) => ({ id: g.id, label: g.label, role: "zone" })) } : {}),
        nodes: nodes.map((n) => ({
          id: n.id,
          label: n.label,
          ...(n.detail ? { detail: n.detail } : {}),
          role: n.id === CENTER ? "actor" : "own",
          ...(n.group ? { group: groupIds.get(n.group) } : {}),
          ...(n.unknown ? { status: "unknown" } : {}),
          ...(n.focus || n.id === CENTER ? { emphasis: "focus" } : n.muted ? { emphasis: "muted" } : {}),
        })),
        ...(shownEdges.length ? {
          edges: shownEdges.map((e) => ({
            id: e.id,
            from: e.from,
            to: e.to,
            ...(e.label ? { label: e.label } : {}),
            ...(e.unknown ? { status: "unknown" } : {}),
            ...(e.muted ? { emphasis: "muted" } : {}),
          })),
        } : {}),
      },
    },
  } : null;
  return { title, nodes, edges: shownEdges, groups, omitted, doc };
}

/* umf.visual ids: lower-case letters and digits joined by - or _. */
function safeId(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "graph";
}

/** Each node's neighbours' labels, for the table and the agent. */
export function connections(data: GraphData): Map<string, string[]> {
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  const out = new Map<string, string[]>(data.nodes.map((n) => [n.id, []]));
  for (const e of data.edges) {
    const via = e.label ? ` (${e.label})` : "";
    out.get(e.from)?.push(`${byId.get(e.to)?.label}${via}`);
    out.get(e.to)?.push(`${byId.get(e.from)?.label}${via}`);
  }
  return out;
}
