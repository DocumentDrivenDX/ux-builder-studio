/* A history region: who changed what and when, with the values before and after
   (the design system's AuditLog), filtered by person, action and date. On a
   screen of one row it is that row's history; with a record, the history of the
   rows of that record the person may see. The host decides what they may read
   (DataClient.history); a host that keeps no history says so. */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AuditLog, StatePanel } from "@ux-builder/ui/patterns";
import { Skeleton } from "@ux-builder/ui";
import { useApp } from "../context";
import { RegionSection } from "./index";
import type { HistoryEntry, Json, Row } from "../contract";
import type { Region } from "../definition";
import { EMPTY, formatValue } from "../format";
import { humanize } from "../engine";
import { displayField, findRow, foreignKeyOf, rowName, valueFormat, type Runtime } from "../runtime";

/** Values shown for a row that was added or removed. */
const SHOWN_FIELDS = 4;

type Shown = { id: string; time: string; actor: string; action: string; before: string | null; after: string | null; person: string; kind: string };
type Chosen = { person: string | null; action: string | null; from: string | null; to: string | null };

export function HistoryRegion({ region, row, title, description }: { region: Region; row?: Row; title: string; description?: string }) {
  const { rt, client, loading } = useApp();
  const own = row && (!region.record || rt.idx.record(region.record)?.id === row.$record);
  const record = own ? row!.$record : region.record ? rt.idx.record(region.record)?.id : undefined;
  const key = own ? row!.$key : undefined;
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Chosen>({ person: null, action: null, from: null, to: null });

  // Read again whenever the data changes (a new snapshot), so a change shows at once.
  const revision = rt.snapshot.revision;
  useEffect(() => {
    if (loading || !client.history || !record) return;
    let live = true;
    client.history({ record, key, limit: region.limit ?? 50 })
      .then((e) => { if (live) { setEntries(e); setProblem(null); } }, (e: Error) => { if (live) setProblem(e.message || "The history didn't load"); });
    return () => { live = false; };
  }, [client, record, key, region.limit, revision, loading]);

  const shown = useMemo(() => (entries ?? []).map((e) => describe(rt, e)), [entries, rt]);
  const inSection = (body: ReactNode) => <RegionSection title={title || "History"} description={description}>{body}</RegionSection>;
  if (!client.history) return inSection(<StatePanel kind="empty" title="No history here"><p>This app's host keeps no history of changes yet.</p></StatePanel>);
  if (problem) return inSection(<StatePanel kind="error" title="The history didn't load"><p>{problem}</p></StatePanel>);
  if (loading || entries == null) return inSection(<div aria-busy="true"><Skeleton lines={4} /></div>);
  if (!shown.length) return inSection(<StatePanel kind="empty" title="No changes yet"><p>Changes appear here as people make them.</p></StatePanel>);

  const passes = shown.filter((e) => (!chosen.person || e.person === chosen.person) && (!chosen.action || e.kind === chosen.action)
    && (!chosen.from || e.time.slice(0, 10) >= chosen.from) && (!chosen.to || e.time.slice(0, 10) <= chosen.to));
  const people = [...new Set(shown.map((e) => e.person))].sort().map((p) => ({ value: p, label: p }));
  const actions = [...new Set(shown.map((e) => e.kind))].sort().map((a) => ({ value: a, label: a }));
  const day = (d: string) => formatValue(d, "date", rt.snapshot.now);
  const applied = [
    ...(chosen.person ? [{ id: "person", label: `Person: ${chosen.person}` }] : []),
    ...(chosen.action ? [{ id: "action", label: `Action: ${chosen.action}` }] : []),
    ...(chosen.from || chosen.to ? [{ id: "dates", label: `Date: ${chosen.from ? day(chosen.from) : "…"} to ${chosen.to ? day(chosen.to) : "…"}` }] : []),
  ];
  return (
    <AuditLog title={title || "History"} entries={passes} people={people} actions={actions} filters={applied}
      onFilter={(f: Chosen) => setChosen(f)}
      onRemoveFilter={(f: { id: string }) => setChosen((c) => (f.id === "dates" ? { ...c, from: null, to: null } : { ...c, [f.id]: null }))}
      onClearFilters={() => setChosen({ person: null, action: null, from: null, to: null })} />
  );
}

/** One change as a line of the log: when, who, what (the action, or added, changed or removed, and the row), and the values. */
export function describe(rt: Runtime, e: HistoryEntry): Shown {
  const rec = rt.idx.recordById(e.record);
  const values = e.after ?? e.before ?? {};
  const name = rec ? nameOf(rt, rec, values, e.key) : e.key;
  const thing = `${(rec?.title ?? e.record).toLowerCase()} ${name}`;
  const action = e.action ? rt.idx.actions.get(e.action)?.name ?? e.action : null;
  const verb = e.change === "insert" ? "Added" : e.change === "delete" ? "Removed" : "Changed";
  const kind = action ?? verb;
  const person = e.actor.name ?? e.actor.email ?? "The app";
  let before: string | null = null;
  let after: string | null = null;
  if (e.change === "update") {
    const changed = fieldsOf(rt, e.record).filter((f) => JSON.stringify(e.before?.[f.name] ?? null) !== JSON.stringify(e.after?.[f.name] ?? null));
    before = changed.map((f) => `${f.title}: ${shownValue(rt, f, e.before?.[f.name])}`).join("; ") || null;
    after = changed.map((f) => `${f.title}: ${shownValue(rt, f, e.after?.[f.name])}`).join("; ") || null;
  } else {
    const v = (e.change === "insert" ? e.after : e.before) ?? {};
    const text = fieldsOf(rt, e.record).filter((f) => v[f.name] != null && v[f.name] !== "").slice(0, SHOWN_FIELDS).map((f) => `${f.title}: ${shownValue(rt, f, v[f.name])}`).join("; ");
    if (e.change === "insert") after = text || null;
    else before = text || null;
  }
  return { id: e.id, time: e.at, actor: person, person, kind, action: `${kind}: ${thing}`, before, after };
}

type Rec = NonNullable<ReturnType<Runtime["idx"]["recordById"]>>;
type Field = Rec["fields"][number];

/** A row's name in the log: its name or title, else its date (a time entry's day), else its key. */
function nameOf(rt: Runtime, rec: Rec, values: Record<string, Json>, key: string): string {
  const f = displayField(rec);
  const has = (x: Field | undefined) => !!x && values[x.name] != null && values[x.name] !== "";
  if (f && has(f) && ["name", "title", "label"].includes(f.name)) return String(values[f.name]);
  const date = rec.fields.find((x) => x.type === "date" || x.type === "datetime");
  if (date && has(date)) return formatValue(values[date.name], date.type === "date" ? "date" : "datetime", rt.snapshot.now);
  return f && has(f) && f.type === "text" && f.name !== rec.keyName ? String(values[f.name]) : key;
}

/** The fields worth showing: every field but the key, the name first. */
function fieldsOf(rt: Runtime, recordId: string): Field[] {
  const rec = rt.idx.recordById(recordId);
  if (!rec) return [];
  const named = displayField(rec);
  const rest = rec.fields.filter((f) => f.name !== rec.keyName);
  return named && named.name !== rec.keyName ? [named, ...rest.filter((f) => f !== named)] : rest;
}

/** A value as people read it: a key to another record by that row's name, the rest in the field's format. */
function shownValue(rt: Runtime, f: Field, v: Json | undefined): string {
  if (v == null || v === "") return EMPTY;
  const fk = foreignKeyOf(rt, f);
  if (fk) {
    const target = rt.idx.record(fk.target);
    const r = target ? findRow(rt, target.id, String(v)) : undefined;
    return r && target ? rowName(target, r) : String(v);
  }
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (f.type === "choice") return humanize(String(v));
  return formatValue(v, valueFormat(rt, { field: f.ref }), rt.snapshot.now);
}
