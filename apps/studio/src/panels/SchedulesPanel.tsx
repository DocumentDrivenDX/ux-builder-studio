/* The app's schedules and the messages it sends (umf.app schedules and
   channels; server/schedules.ts and server/notifications.ts). For each
   schedule: when it runs, what it does and as which role, whether it is
   released and running, its next firings and its last runs, with Pause and
   Resume (the owner's or an editor's call) and Run now on the sample data
   (what the App Expert does with the app room's run-schedule action). Then
   the channels and their message templates. Changes to either go through the
   conversation. */
import { useEffect, useState } from "react";
import { Card, Notice, StatusPill } from "@ux-builder/ui";
import { Button } from "../agent/generated/bound/ux-builder-ui";
import { Cluster, Stack } from "@ux-builder/ui/patterns";
import { describeWhen } from "@ux-builder/app-definition";
import { api, onChange, type ScheduleState } from "../api";
import { AddFromLibrary, KeepInLibrary } from "../components/Library";
import { useStudio } from "../studio";
import { useSession } from "../session";
import { setPaused } from "../app-records";

const list = <T,>(v: T[] | undefined | null): T[] => (Array.isArray(v) ? v : []);
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Runs({ runs }: { runs: ScheduleState["runs"] }) {
  if (!runs.length) return <p className="studio-meta">No runs yet.</p>;
  return (
    <ul className="backlog">
      {runs.map((r) => (
        <li key={`${r.data}:${r.fireAt}`} className="backlog__item">
          <div className="backlog__head">
            <StatusPill state={r.outcome === "ok" ? "live" : r.outcome === "skipped" ? "limited" : r.outcome ? "closed" : "evaluation"}>{r.outcome === "ok" ? "Ran" : r.outcome === "skipped" ? "Skipped" : r.outcome === "refused" ? "Refused" : r.outcome === "failed" ? "Failed" : "Running"}</StatusPill>
            <span>{`${when(r.fireAt)} · ${r.data === "draft" ? "sample data (Run now)" : `live data, release ${r.release}`}`}</span>
          </div>
          <p className="studio-meta">{[`${r.changed} row${r.changed === 1 ? "" : "s"} changed`, `${r.sent} message${r.sent === 1 ? "" : "s"} sent`, r.refused ? `${r.refused} not sent` : null, r.message].filter(Boolean).join(" · ")}</p>
        </li>
      ))}
    </ul>
  );
}

export function SchedulesPanel() {
  const { appId, view } = useStudio();
  const { me } = useSession();
  const [state, setState] = useState<{ release: number | null; schedules: ScheduleState[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tried, setTried] = useState<Record<string, string>>({});
  const load = () => api.schedules(appId).then((s) => { setState(s); setError(null); }, (e) => setError(message(e)));
  useEffect(() => {
    void load();
    return onChange((e) => { if (e.appId === appId && (e.kind === "schedules" || e.kind === "release" || e.kind === "definition")) void load(); });
  }, [appId, view?.version]);

  if (!view) return null;
  const app = view.definition.extensions?.["umf.app"] ?? {};
  const channels = list<any>(app.channels);
  const editable = !!view.access?.edit;
  if (!list(app.schedules).length && !channels.length && !state?.schedules.length) {
    return (
      <Stack gap={4}>
        <Notice tone="info" title="No schedules or messages yet">
          Ask the App Expert for reminders, digests or anything that should happen on a clock, or for messages to people when something happens (a timesheet approved, an entry needing review). It builds them here, tries them on the sample data, and they run once the app is published.
        </Notice>
        {editable ? <AddFromLibrary kind="channel" appId={appId} have={[]} /> : null}
      </Stack>
    );
  }
  const run = async (id: string, verb: "run" | "pause" | "resume") => {
    setBusy(`${id}:${verb}`);
    try {
      if (verb === "run") {
        const r = await api.runSchedule(appId, id);
        setTried((t) => ({ ...t, [id]: r.ok ? `Ran on the sample data: ${r.changed} row${r.changed === 1 ? "" : "s"} changed, ${r.delivery.sent} message${r.delivery.sent === 1 ? "" : "s"} sent${r.delivery.refused.length ? `; not sent to ${r.delivery.refused.map((x) => `${x.to} (${x.why})`).join(", ")}` : ""}. Preview as a recipient to see it in their inbox.` : `Refused: ${r.message}` }));
      } else await setPaused(me!, appId, id, verb === "pause");
      await load();
    } catch (e) {
      setTried((t) => ({ ...t, [id]: message(e) }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Stack gap={4}>
      {error ? <Notice tone="error" title="Could not read the schedules">{error}</Notice> : null}
      <p className="studio-meta">Schedules run on the live data of the newest release, as the app itself with the role each one names, from when it is published. Messages reach each person's Inbox in the app.</p>
      {(state?.schedules ?? []).map((s) => {
        const sc = s.schedule;
        const pill = !s.inDraft ? <StatusPill state="neutral">Removed in the draft</StatusPill> : !s.released ? <StatusPill state="limited">Not released yet</StatusPill> : s.paused ? <StatusPill state="closed">Paused</StatusPill> : <StatusPill state="live">Running</StatusPill>;
        return (
          <Card key={sc.id} title={sc.title ?? sc.id}>
            <Stack gap={2}>
              <div className="backlog__head">{pill}<span>{describeWhen(sc.when, sc.timezone)}</span></div>
              {sc.description ? <p>{sc.description}</p> : null}
              <p className="studio-meta">{`Runs ${sc.action} as the app, with the ${sc.role} role · catch-up: ${sc.catch_up === "latest" ? "a missed run runs once" : "a missed run is skipped"}`}</p>
              {s.next.length ? <p className="studio-meta">{`Next: ${s.next.map(when).join(", ")}`}</p> : null}
              {s.paused && s.pausedBy ? <p className="studio-meta">{`Paused by ${s.pausedBy}`}</p> : null}
              {editable ? (
                <div className="backlog__head">
                  {s.inDraft ? <Button variant="secondary" size="sm" disabled={!!busy} onClick={() => run(sc.id, "run")} agent={{ nonAgent: "the App Expert uses the app room's run-schedule action" }}>Run now on sample data</Button> : null}
                  {s.released ? <Button variant="text" size="sm" disabled={!!busy} onClick={() => run(sc.id, s.paused ? "resume" : "pause")} agent={{ nonAgent: "pausing a released schedule is its owner's or an editor's own call" }}>{s.paused ? "Resume" : "Pause"}</Button> : null}
                </div>
              ) : null}
              {tried[sc.id] ? <Notice tone="info" title={tried[sc.id]} /> : null}
              <Runs runs={s.runs} />
            </Stack>
          </Card>
        );
      })}
      {channels.length ? (
        <Card title={`Messages (${channels.length} channel${channels.length === 1 ? "" : "s"})`}>
          <ul className="backlog">
            {channels.flatMap((c: any) => list<any>(c.templates).map((t: any) => (
              <li key={`${c.id}:${t.id}`} className="backlog__item">
                <div className="backlog__head"><StatusPill state="neutral">{c.kind === "email" ? "Email" : "Chat"}</StatusPill><strong className="backlog__title">{t.subject ?? t.id}</strong></div>
                <p>{t.text}</p>
                <p className="studio-meta">{`${c.title ?? c.id} · delivered to each person's Inbox in the app`}</p>
              </li>
            )))}
          </ul>
          {editable ? (
            <Stack gap={2}>
              {channels.map((c: any) => (
                <Cluster key={c.id} gap={2} align="center">
                  <span className="studio-meta">{c.title ?? c.id}</span>
                  <KeepInLibrary kind="channel" name={c.title ?? c.id} content={{ channel: c }} app={{ id: appId, name: view.summary?.name ?? appId }} />
                </Cluster>
              ))}
              <AddFromLibrary kind="channel" appId={appId} have={channels.map((c: any) => c.id)} />
            </Stack>
          ) : null}
        </Card>
      ) : null}
    </Stack>
  );
}
