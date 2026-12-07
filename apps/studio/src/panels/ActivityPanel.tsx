/* The app's activity: who uses it and how (its owner sees who by name), what
   its data holds, and its lifecycle (archive, restore, purge; delete while it
   was never published). Archiving, restoring, purging and deleting are the
   owner's own decisions: the App Expert can report on activity (the app
   room's activity observation), never take these steps. */
import { useEffect, useState } from "react";
import { Card, DataTable, Dialog, Notice, StatusPill } from "@ux-builder/ui";
import { ChartFrame, Cluster, DescriptionList, Grid, Stack, StatTile } from "@ux-builder/ui/patterns";
import { Button, TextField } from "../agent/generated/bound/ux-builder-ui";
import { api, onChange, type Activity, type SchemaStats } from "../api";
import { navigate } from "../router";
import { useStudio } from "../studio";

const NOT_AGENT = { nonAgent: "archiving, restoring, purging and deleting an app are its owner's own decisions" };
const message = (e: any) => String(e?.body?.message ?? e?.message ?? e);

export const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);
// A day ("2026-12-07", a UTC day as usage counts them) reads as that day wherever the reader is.
const date = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", ...(iso.length === 10 ? { timeZone: "UTC" } : {}) }) : "—");
const dateTime = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—");
const releaseLabel = (n: number) => (n === 0 ? "Draft (before publishing)" : `Release ${n}`);

export function ActivityPanel() {
  const { appId, view } = useStudio();
  const [a, setA] = useState<Activity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => api.activity(appId).then((x) => { setA(x); setError(null); }, (e) => setError(message(e)));
  useEffect(() => {
    void load();
    return onChange((e) => { if (e.appId === appId && (e.kind === "release" || e.kind === "live" || e.kind === "notices")) void load(); });
  }, [appId]);
  if (error) return <Notice tone="error" title={error} />;
  if (!a || !view) return <p className="studio-meta">Reading the app's activity…</p>;
  const u = a.usage;
  return (
    <Stack gap={4}>
      <Grid columns={{ compact: 2, expanded: 4 }} gap={3}>
        <StatTile label="People, last 7 days" value={String(u.people7)} />
        <StatTile label="People, last 30 days" value={String(u.people30)} />
        <StatTile label="Visits, last 30 days" value={String(u.visits30)} />
        <StatTile label="Changes, last 30 days" value={String(u.changes30)} />
      </Grid>
      <p className="studio-meta">
        Last used {u.lastUsed ? dateTime(u.lastUsed) : "never"}. A visit is opening the app (again after half an hour away); a change is an action that succeeded. Building and previewing are not counted: only people using a release, or a draft shared with them before it is published.
      </p>
      <PeoplePerDay days={u.days} />
      <Card title="Who is on which release (last 30 days)">
        {u.releases.length ? (
          <DataTable caption="People on each release" columns={[{ key: "release", label: "Release" }, { key: "channel", label: "Channel now" }, { key: "people", label: "People" }, { key: "last", label: "Last used" }]}
            rows={u.releases.map((r) => ({ id: String(r.release), release: releaseLabel(r.release), channel: (Object.entries(a.channels).filter(([, n]) => n === r.release).map(([c]) => c.toUpperCase()).join(", ")) || "—", people: String(r.people), last: dateTime(r.lastUsed) }))} />
        ) : <p className="studio-meta">Nobody has used it in the last 30 days.</p>}
      </Card>
      {a.rights.owner ? (
        <Card title="People who used it">
          {u.people?.length ? (
            <DataTable caption="People who used the app, most recent first" pageSize={20}
              columns={[{ key: "who", label: "Person" }, { key: "last", label: "Last used" }, { key: "visits", label: "Visits (30 days)" }, { key: "changes", label: "Changes (30 days)" }, { key: "release", label: "Using" }]}
              rows={u.people.map((p) => ({ id: p.person, who: p.name ? `${p.name} (${p.person})` : p.person, last: dateTime(p.lastUsed), visits: String(p.visits30), changes: String(p.changes30), release: p.release ? `Release ${p.release}` : "Draft" }))} />
          ) : <p className="studio-meta">Nobody yet.</p>}
          <p className="studio-meta">Only you, as its owner, see who.</p>
        </Card>
      ) : <p className="studio-meta">Its owner sees who used it.</p>}
      <DataHeld title="Live data" stats={a.data.live} empty="Not published yet: there is no live data." />
      <DataHeld title="Draft data (samples, for building)" stats={a.data.draft} empty="No draft data yet." />
      <Lifecycle activity={a} onChanged={load} />
    </Stack>
  );
}

/* People each day, as bars: one series, so one hue (the design system's first
   series colour), no legend (the title names it), a tooltip per bar and the
   numbers as a table. */
function PeoplePerDay({ days }: { days: Activity["usage"]["days"] }) {
  const max = Math.max(1, ...days.map((d) => d.people));
  const W = 600, H = 120, TOP = 6, gap = 2, bw = (W - gap * (days.length - 1)) / days.length;
  const empty = days.every((d) => d.people === 0);
  return (
    <ChartFrame title="People each day, last 30 days" status={empty ? "empty" : "ready"} emptyTitle="Nobody used it in the last 30 days"
      table={{ columns: [{ key: "day", label: "Day" }, { key: "people", label: "People", numeric: true }, { key: "visits", label: "Visits", numeric: true }, { key: "changes", label: "Changes", numeric: true }], rows: days.map((d) => ({ day: date(d.day), people: d.people, visits: d.visits, changes: d.changes })) }}>
      <div className="activity-chart">
        <span className="activity-chart__label activity-chart__max">{max} {max === 1 ? "person" : "people"}</span>
        <svg className="activity-chart__plot" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`People each day; most in one day: ${max}`} preserveAspectRatio="none">
          <line x1="0" x2={W} y1={TOP} y2={TOP} className="activity-chart__grid" vectorEffect="non-scaling-stroke" />
          {days.map((d, i) => {
            const h = d.people ? Math.max(3, (d.people / max) * (H - TOP)) : 0;
            const x = i * (bw + gap);
            return (
              <g key={d.day} className="activity-chart__bar">
                <rect x={x} y={0} width={bw} height={H} className="activity-chart__hit"><title>{`${date(d.day)}: ${d.people} ${d.people === 1 ? "person" : "people"}, ${d.visits} visits, ${d.changes} changes`}</title></rect>
                {h ? <rect x={x} y={H - h} width={bw} height={h} rx={3} className="activity-chart__mark" /> : null}
              </g>
            );
          })}
          <line x1="0" x2={W} y1={H} y2={H} className="activity-chart__axis" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="activity-chart__ends activity-chart__label"><span>{date(days[0]?.day)}</span><span>{date(days.at(-1)?.day)}</span></div>
      </div>
    </ChartFrame>
  );
}

function DataHeld({ title, stats, empty }: { title: string; stats: SchemaStats | null; empty: string }) {
  return (
    <Card title={title}>
      {!stats?.exists ? <p className="studio-meta">{empty}</p> : (
        <Stack gap={3}>
          <DescriptionList items={[
            { label: "Rows", value: stats.rows.toLocaleString() },
            { label: "Storage", value: bytes(stats.bytes) },
            { label: "Audit trail", value: `${stats.audit.rows.toLocaleString()} changes, ${bytes(stats.audit.bytes)}` },
          ]} />
          {stats.tables.length ? (
            <DataTable caption={`${title}: each record`} columns={[{ key: "record", label: "Record" }, { key: "rows", label: "Rows" }, { key: "size", label: "Storage" }]}
              rows={stats.tables.map((t) => ({ id: t.record, record: t.record, rows: t.rows.toLocaleString(), size: bytes(t.bytes) }))} />
          ) : null}
        </Stack>
      )}
    </Card>
  );
}

/* Archive (now or on a date), restore, purge; delete while never published. */
function Lifecycle({ activity: a, onChanged }: { activity: Activity; onChanged: () => void }) {
  const { appId, view } = useStudio();
  const [on, setOn] = useState("");
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState<null | "delete" | "purge">(null);
  const published = a.releases.length > 0;
  const lc = a.lifecycle;
  const owner = a.rights.owner;
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try {
      await fn();
      onChanged();
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(false);
    }
  };
  const name = view?.definition.extensions?.["umf.app"]?.name ?? appId;
  return (
    <Card title="Lifecycle">
      <Stack gap={3}>
        {problem ? <Notice tone="error" title={problem} role="alert" /> : null}
        <Cluster gap={2} align="center">
          {lc.state === "archived" ? <StatusPill state="closed">Archived</StatusPill> : lc.state === "archiving" ? <StatusPill state="limited">{`To be archived ${date(lc.archiveAt)}`}</StatusPill> : <StatusPill state="live">Active</StatusPill>}
          {lc.state !== "active" ? <span className="studio-meta">{`${lc.state === "archived" ? "Archived" : "Archiving set"} by ${lc.archivedBy ?? "its owner"}${lc.reason ? `: ${lc.reason}` : ""}`}</span> : null}
        </Cluster>
        {!owner ? <p className="studio-meta">Only the app's owner can archive, restore or remove it.</p>
          : !published && lc.state === "active" ? (
            <>
              <p>This app was never published, so nobody's data is in it: you can delete it in one step (its draft, versions and sample data).</p>
              <Cluster gap={2}><Button variant="secondary" disabled={busy} onClick={() => setAsking("delete")} agent={NOT_AGENT}>Delete this app</Button></Cluster>
            </>
          ) : lc.state === "active" || lc.state === "archiving" ? (
            <>
              <p>Archiving keeps everything but makes the app read-only and takes it out of the catalog. Its people see a notice first: from when you archive it on a date, or at once.</p>
              <Cluster gap={3} align="end">
                <TextField label="Archive on (optional)" type="date" value={on} onChange={(e: any) => setOn(e.target.value)} agent={NOT_AGENT} />
                <TextField label="Why (shown to its people, optional)" value={reason} onChange={(e: any) => setReason(e.target.value)} agent={NOT_AGENT} />
                <Button variant="secondary" disabled={busy} onClick={() => act(() => api.archive(appId, { at: on || null, reason: reason || undefined }))} agent={NOT_AGENT}>{on ? `Archive on ${on}` : "Archive now"}</Button>
                {lc.state === "archiving" ? <Button variant="text" disabled={busy} onClick={() => act(() => api.unarchive(appId))} agent={NOT_AGENT}>Don't archive it</Button> : null}
              </Cluster>
            </>
          ) : (
            <>
              <p>It is archived: people can read it, nothing can be changed, and it is not in the catalog.</p>
              <Cluster gap={2}><Button variant="secondary" disabled={busy} onClick={() => act(() => api.unarchive(appId))} agent={NOT_AGENT}>Restore it</Button></Cluster>
              <p><strong>Purge it for good.</strong> {a.purge.why}. Purging removes its live and draft data, audit trail, database roles, definition, versions, releases, sharing, notices, secrets and usage; it can't be undone.</p>
              <Cluster gap={2}><Button variant="secondary" disabled={busy || !a.purge.canPurge} onClick={() => setAsking("purge")} agent={NOT_AGENT}>Purge…</Button></Cluster>
            </>
          )}
      </Stack>
      <Dialog data-non-agent="deleting an app is its owner's own decision" open={asking === "delete"} onClose={() => setAsking(null)} title={`Delete ${name}?`} description="Its draft, versions and sample data are removed. It was never published, so no one's data is lost."
        actions={<>
          <Button variant="secondary" onClick={() => setAsking(null)} agent={NOT_AGENT}>Keep it</Button>
          <Button disabled={busy} onClick={() => act(async () => { await api.removeApp(appId); setAsking(null); navigate("/"); })} agent={NOT_AGENT}>Delete</Button>
        </>} />
      <Dialog data-non-agent="purging an app is its owner's own decision" open={asking === "purge"} onClose={() => { setAsking(null); setConfirm(""); }} title={`Purge ${name} for good?`} description={`Everything it holds is removed, including ${a.data.live?.rows ?? 0} live rows and its audit trail. Type its id, ${appId}, to purge it.`}
        actions={<>
          <Button variant="secondary" onClick={() => { setAsking(null); setConfirm(""); }} agent={NOT_AGENT}>Keep it</Button>
          <Button disabled={busy || confirm.trim() !== appId} onClick={() => act(async () => { await api.purge(appId, confirm.trim()); setAsking(null); navigate("/"); })} agent={NOT_AGENT}>Purge for good</Button>
        </>}>
        <TextField label="The app's id" value={confirm} onChange={(e: any) => setConfirm(e.target.value)} agent={NOT_AGENT} />
      </Dialog>
    </Card>
  );
}
