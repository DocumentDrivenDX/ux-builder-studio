/* What the app keeps, in plain words (the product assessment's O4): each
   record as a sentence, what each row has, what the app works out (in
   words), who sees its rows, and the record tried on the sample data, with
   its calculated values worked out the way the app works them out. The
   technical view (fields, types, expressions) stays one click away. */
import { useEffect, useMemo, useState } from "react";
import { DataTable, Notice } from "@ux-builder/ui";
import { indexDefinition, memoryStore, readSnapshot, recordWords } from "@ux-builder/app-definition";
import { Button } from "../agent/generated/bound/ux-builder-ui";
import { askAppExpert } from "../studio";
import type { AppDefinition } from "@ux-builder/app-runtime/contract";

const list = (v: any) => (Array.isArray(v) ? v : []);
const MAX_ROWS = 8;
const lowerFirst = (s: string) => s.replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase());

type Snapshot = { all: Record<string, Array<Record<string, unknown>>> };

/* A value as the app shows it, near enough: hours with an h, yes or no, a dash for nothing. */
function shown(v: unknown, kind?: string): string {
  if (v == null || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return kind === "hours" ? `${Math.round(v * 100) / 100} h` : kind === "money" || kind === "currency" ? v.toFixed(2) : String(Math.round(v * 100) / 100);
  if (typeof v === "object") return "…";
  if (kind === "date" && /^\d{4}-\d{2}-\d{2}$/.test(String(v))) return new Date(`${v}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
  return String(v);
}

export function DataWords({ definition }: { definition: AppDefinition }) {
  const idx = useMemo(() => indexDefinition(definition), [definition]);
  const records = [...idx.records.values()] as any[];
  const [chosen, setChosen] = useState<string | null>(null);
  const rec = records.find((r) => r.id === chosen) ?? records[0];
  const words = useMemo(() => (rec ? recordWords(idx, rec.id) : null), [idx, rec?.id]);

  // The sample data as the app works it out (derived values included), seen as its first sample person.
  const person = list(idx.app.samples?.identities)[0] ?? null;
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  useEffect(() => {
    let live = true;
    setSnapshot(null);
    readSnapshot(idx, memoryStore(idx), person ?? { id: "studio", name: "Studio", roles: [] }).then((s: Snapshot) => { if (live) setSnapshot(s); }, () => {});
    return () => { live = false; };
  }, [idx]);

  if (!records.length) return <Notice tone="info" title="No data yet">The App Expert adds what the app keeps (like Invoice or Project) as it designs the app.</Notice>;
  if (!rec || !words) return null;

  const sub = (r: any) => {
    const w = recordWords(idx, r.id);
    if (w.source) return "From the data catalog";
    if (w.samples) return `${w.samples} sample ${lowerFirst(w.samples === 1 ? w.title : w.plural)}`;
    if (w.madeBy.length) return `Made when someone uses ${w.madeBy[0]}`;
    return "No sample rows yet";
  };

  // The sample table: the record's own fields (a link shows the row it points at), then what the app works out.
  const labelOf = (recordId: string, key: unknown) => {
    const target = idx.recordById(recordId);
    const row = snapshot?.all[recordId]?.find((x) => String(x[target?.keyName ?? "id"]) === String(key));
    if (!row || !target) return key == null ? null : String(key);
    const named = target.fields.find((f: any) => f.name !== target.keyName && (f.type === "text" || f.scalarType === "string"));
    return named ? (row[named.name] as string) : String(key);
  };
  const links = new Map([...idx.relationships.values()].filter((r: any) => r.source?.element === rec.id && r.fieldName).map((r: any) => [r.fieldName, r.target.element]));
  // Five columns fit beside the words: three of its own fields, then two of what the app works out.
  const derivedCols = list(idx.derived.get(`${rec.ref.module}/${rec.ref.element}`)).filter((d: any) => !/(^|_)(key|text)$/i.test(d.name)).slice(0, 2);
  const fieldCols = rec.fields.filter((f: any) => f.name !== rec.keyName && f.type !== "longtext" && f.type !== "datetime").slice(0, 5 - derivedCols.length);
  const rows = (snapshot?.all[rec.id] ?? []).slice(0, MAX_ROWS);
  const columns = [
    ...fieldCols.map((f: any) => ({ key: f.name, label: links.has(f.name) ? f.title.replace(/\s+(id|key)$/i, "") : f.title })),
    ...derivedCols.map((d: any) => ({ key: `$d:${d.name}`, label: d.title ?? d.name })),
  ];
  const tableRows = rows.map((r, i) => Object.fromEntries([
    ["id", String(r[rec.keyName] ?? i)],
    ...fieldCols.map((f: any) => [f.name, links.has(f.name) ? shown(labelOf(links.get(f.name)!, r[f.name])) : shown(r[f.name], f.type)]),
    ...derivedCols.map((d: any) => [`$d:${d.name}`, shown(r[d.name], d.format)]),
  ]));

  return (
    <div className="data-words">
      <div className="data-words__records" role="group" aria-label="What the app keeps">
        {records.map((r) => (
          <button key={r.id} type="button" className="data-words__record" aria-pressed={r.id === rec.id} onClick={() => setChosen(r.id)}
            data-non-agent="choosing which record to read; the App Expert reads them all in the definition">
            <strong>{r.title}</strong>
            <span className="studio-meta">{sub(r)}</span>
          </button>
        ))}
      </div>
      <section className="data-words__record-detail" aria-labelledby="data-words-sentence">
        <div className="data-words__words">
          <h3 id="data-words-sentence" className="data-words__sentence">{words.sentence ?? `${words.title}: what the app keeps about each ${lowerFirst(words.title)}.`}</h3>
          {words.source ? <p className="studio-meta">Its rows live in the organisation's data catalog ({words.source.asset}), and each person sees only what the catalog lets them see.</p> : null}
          <div>
            <h4 className="data-words__heading">{`Each ${lowerFirst(words.title)} has`}</h4>
            <ul className="data-words__list">{words.has.map((h: string) => <li key={h}>{h}</li>)}</ul>
          </div>
          {words.worksOut.length ? (
            <div>
              <h4 className="data-words__heading">The app works out</h4>
              <ul className="data-words__calcs">
                {words.worksOut.filter((d: any) => d.words).map((d: any) => (
                  <li key={d.id} className="data-words__calc"><strong>{d.title}</strong>{" = "}{d.words}</li>
                ))}
              </ul>
              {words.worksOut.some((d: any) => !d.words) ? (
                <p className="studio-meta">{`Also worked out, by formulas too involved to say plainly here: ${words.worksOut.filter((d: any) => !d.words).map((d: any) => d.title).join(", ")}. See Technical, or ask the App Expert to describe them.`}</p>
              ) : null}
            </div>
          ) : null}
          <div>
            <h4 className="data-words__heading">Who sees them</h4>
            <ul className="data-words__list">{words.sees.map((x: string) => <li key={x}>{x}</li>)}</ul>
          </div>
          {words.madeBy.length ? <p className="studio-meta">{`A new ${lowerFirst(words.title)} is made when someone uses ${words.madeBy.join(" or ")}.`}</p> : null}
        </div>
        <div className="data-words__try">
          <h4 className="data-words__heading">Try it on the sample data</h4>
          {!snapshot ? <p className="studio-meta">Working it out…</p> : rows.length ? (
            <>
              <DataTable caption={`Sample ${lowerFirst(words.plural)}${person ? `, as ${person.name} would see the values` : ""}`} columns={columns} rows={tableRows} pageSize={MAX_ROWS} />
              {(snapshot.all[rec.id]?.length ?? 0) > MAX_ROWS ? <p className="studio-meta">{`The first ${MAX_ROWS} of ${snapshot.all[rec.id].length}.`}</p> : null}
            </>
          ) : <p className="studio-meta">{`No sample ${lowerFirst(words.plural)} yet.`}</p>}
          <Button variant="secondary" onClick={() => askAppExpert(`Change what the app keeps about each ${lowerFirst(words.title)}: `)}
            agent={{ nonAgent: "it starts a message to the App Expert itself, for the person to finish" }}>Ask to change this record</Button>
        </div>
      </section>
    </div>
  );
}
