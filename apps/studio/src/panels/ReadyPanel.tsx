/* Get it ready for people: the share checklist (the product assessment's
   recommendation 6). Three plain steps: it works as you described, who can
   use it, publish. Beside them, what people will see. Publishing here
   releases the draft to everyone it is shared with (the GA channel); the
   Releases panel keeps the alpha and beta channels, the SQL and rolling back,
   one click away. Sharing and publishing are the builder's own decisions:
   the App Expert can show this panel, not act in it. */
import { useCallback, useEffect, useState, type ReactElement } from "react";
import { Notice } from "@ux-builder/ui";
import { Cluster, ConfirmDialog, Stack } from "@ux-builder/ui/patterns";
import { Button } from "../agent/generated/bound/ux-builder-ui";
import { api, onChange, type AppAccess, type ReleasePlan, type ReleaseState } from "../api";
import { useStudio } from "../studio";
import { useAccount } from "../account";
import { ShareDialog } from "../components/ShareDialog";
import { readySteps, sharedWith, type ReadyStep } from "../ready";

const NOT_AGENT = { nonAgent: "sharing and publishing are the builder's own decisions" };
const message = (e: any) => String(e?.body?.message ?? e?.message ?? e);

export function ReadyPanel() {
  const s = useStudio();
  const { appId, view, setPanel, setTab } = s;
  const account = useAccount();
  const [plan, setPlan] = useState<ReleasePlan | null>(null);
  const [releases, setReleases] = useState<ReleaseState | null>(null);
  const [access, setAccess] = useState<AppAccess | null>(null);
  const [groups, setGroups] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [confirm, setConfirm] = useState(false);

  const load = useCallback(async () => {
    try {
      const [p, r, a] = await Promise.all([api.releasePlan(appId), api.releases(appId), api.access(appId)]);
      setPlan(p);
      setReleases(r);
      setAccess(a.access);
      setError(null);
    } catch (e) {
      setError(message(e));
    }
  }, [appId]);
  useEffect(() => { void load(); }, [load, view?.version]);
  useEffect(() => onChange((e) => { if (e.appId === appId && (e.kind === "design" || e.kind === "release" || e.kind === "live" || e.kind === "access")) void load(); }), [appId, load]);
  useEffect(() => { api.directory().then((d) => setGroups(Object.fromEntries(d.groups.map((g) => [g.id, g.name])))).catch(() => {}); }, []);

  if (!view) return null;
  if (error && !plan) return <Notice tone="error" title="Could not check whether the app is ready">{error}</Notice>;
  if (!plan || !releases || !access) return <p className="studio-meta">Checking whether it is ready…</p>;

  const teamName = account?.teams.find((t) => t.id === access.team)?.name ?? null;
  const who = sharedWith(access, teamName, (id) => groups[id] ?? id);
  const steps = readySteps({
    problems: view.verdict.errors.length,
    checks: plan.checks.ran ? plan.checks : null,
    sharedWith: who,
    services: { ready: plan.needs.ready, missing: plan.needs.missing },
    blocked: plan.blocked,
    version: plan.version,
    latest: plan.latest,
    upToDate: plan.upToDate,
    first: plan.migration.first,
  });
  const mayShare = !!view.access?.share;
  const mayPublish = releases.rights.publish;
  const earlier = (s: ReadyStep) => s.state === "later";
  const channelsBesideGa = (["alpha", "beta"] as const).filter((c) => releases.channels[c] != null);
  const screens: string[] = (view.definition.extensions?.["umf.ux"]?.screens ?? []).map((x: any) => (typeof x.title === "string" && x.title ? x.title : String(x.id).replace(/[-_]+/g, " ")));

  const publish = async () => {
    setConfirm(false);
    setBusy(true);
    setDone(null);
    try {
      await api.publish(appId, { channel: "ga" });
      await load();
      setDone(`Version ${plan.version} is published: ${who || "you and the app's editors"} can use it now.`);
      setError(null);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const actions: Record<ReadyStep["id"], ReactElement> = {
    works: (
      <Cluster gap={2}>
        <Button variant={steps[0].state === "now" ? "primary" : "secondary"} onClick={() => setPanel("rules")} agent={{ id: "ready.checks", description: "Show the Rules panel: the app's problems and its checks, and which pass" }}>See the checks</Button>
        <Button variant="secondary" onClick={() => setTab("preview")} agent={{ id: "ready.try", description: "Show the Preview tab, to try the app as each sample person" }}>Try it as each person</Button>
      </Cluster>
    ),
    who: mayShare ? (
      <Button variant={steps[1].state === "now" ? "primary" : "secondary"} onClick={() => setSharing(true)} agent={NOT_AGENT}>{who ? "Change who" : "Choose people"}</Button>
    ) : <p className="studio-meta">Only the app's owner, its team's admins or the organisation's admins can share it.</p>,
    publish: steps[2].state === "done" ? (
      <Button variant="secondary" onClick={() => window.open(`/run/${encodeURIComponent(appId)}`, "_blank", "noreferrer")} agent={{ id: "ready.open", description: "Open the published app in a new tab" }}>Open the app</Button>
    ) : (
      <Cluster gap={2}>
        {!plan.needs.ready ? <Button variant="secondary" onClick={() => setPanel("services")} agent={{ id: "ready.services", description: "Show the Services panel, to set up what the app needs on this host" }}>Set up services</Button> : null}
        <Button disabled={busy || !mayPublish || earlier(steps[2]) || plan.blocked.length > 0} onClick={() => setConfirm(true)} agent={NOT_AGENT}>
          {busy ? "Publishing…" : `Publish version ${plan.version}`}
        </Button>
      </Cluster>
    ),
  };

  return (
    <div className="ready">
      <Stack gap={4}>
        <p className="ready__lead">Three steps. Nothing changes for anyone until you press Publish.</p>
        {error ? <Notice tone="error" title={error} role="alert" /> : done ? <Notice tone="success" title={done} /> : null}
        <ol className="ready__steps">
          {steps.map((st, i) => (
            <li key={st.id} className="ready__step" data-state={st.state} aria-current={st.state === "now" ? "step" : undefined}>
              <span className="ready__number" aria-hidden="true">{st.state === "done" ? "✓" : i + 1}</span>
              <div className="ready__body">
                <h3 className="ready__title">{st.title}<span className="piq-visually-hidden">{st.state === "done" ? " (done)" : st.state === "now" ? " (to do now)" : " (after the step before)"}</span></h3>
                <p>{st.says}</p>
                {st.warn ? <p className="ready__warn">{st.warn}</p> : null}
                {st.blocked ? <Notice tone="warning" title="First, this needs sorting out">{/* The notice's body is a paragraph, so each item is a line in it, not a list. */}{st.blocked.map((b) => <span key={b} className="ready__blocked">{b}</span>)}</Notice> : null}
                {st.id === "publish" && st.state !== "done" && channelsBesideGa.length ? (
                  <p className="studio-meta">{`People on the ${channelsBesideGa.join(" and ")} channel${channelsBesideGa.length > 1 ? "s" : ""} keep ${channelsBesideGa.length > 1 ? "their" : "its"} release; change that in Releases.`}</p>
                ) : null}
                {actions[st.id]}
              </div>
            </li>
          ))}
        </ol>
      </Stack>
      <aside className="ready__see" aria-labelledby="ready-see-title">
        <h3 id="ready-see-title" className="ready__title">What people will see</h3>
        <dl className="ready__facts">
          <dt>Who</dt><dd>{who ? `${who[0].toUpperCase()}${who.slice(1)}` : "Only you and the app's editors, until you share it"}</dd>
          <dt>Screens</dt><dd>{screens.length ? screens.join(", ") : "None yet"}</dd>
          <dt>Their data</dt><dd>{plan.latest ? "Kept: what they already entered stays." : "Starts empty. The sample data stays in the preview."}</dd>
          <dt>Release</dt><dd>{plan.latest ? `Release ${plan.latest.release} (version ${plan.latest.version}) is live` : "Not published yet"}</dd>
        </dl>
        <a className="studio-link" href="?panel=releases" onClick={(e) => { e.preventDefault(); setPanel("releases"); }} data-non-agent="the Releases panel is the app room's show-panel action">Technical details: channels, the SQL and rolling back</a>
      </aside>
      <ShareDialog appId={appId} appName={view.definition.extensions["umf.app"].name} open={sharing} onClose={() => { setSharing(false); void load(); }} />
      <ConfirmDialog
        open={confirm}
        title={`Publish version ${plan.version}?`}
        objectName={`version ${plan.version}`}
        consequence={`${who ? `${who[0].toUpperCase()}${who.slice(1)}` : "You and the app's editors"} will get version ${plan.version}${plan.latest ? ` in place of release ${plan.latest.release}, keeping the data they already have` : "; the app's live data starts empty"}. You can roll back in Releases.`}
        confirmLabel="Publish"
        onCancel={() => setConfirm(false)}
        onConfirm={() => void publish()}
        data-non-agent="publishing is the builder's own decision"
      />
    </div>
  );
}
