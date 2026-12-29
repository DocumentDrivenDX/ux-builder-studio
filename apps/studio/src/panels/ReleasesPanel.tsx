/* Releases: publishing the draft for the app's people, on its live data.

   Publishing shows first what it will do to the live data (the migration
   UMF's SQL and the last release imply), then makes a release on a channel.
   Channels (alpha, beta, GA) say which release each audience gets; release
   groups say who is in alpha and beta; roles say who has which role on the
   live data, beyond the groups the definition names. Before publishing, the
   app's checks run on its sample data and the services it needs are checked
   against this host (set up, secrets included, in the Services panel). The audit trail lists the
   latest changes to the live data. Publishing, channels and groups are the
   builder's own decisions here: the App Expert can show this panel, not act in it. */
import { useCallback, useEffect, useState } from "react";
import { Card, DataTable, Notice, StatusPill } from "@ux-builder/ui";
import { Cluster, DescriptionList, Stack } from "@ux-builder/ui/patterns";
import { Button, Select, TextArea, TextField } from "../agent/generated/bound/ux-builder-ui";
import { DesignResult } from "./DesignResult";
import { NEED_STATE } from "./ServicesPanel";
import { api, CHANNEL_LABEL, onChange, type AuditEntry, type Channel, type Need, type ReleasePlan, type ReleaseState } from "../api";
import { useStudio } from "../studio";
import { useSession } from "../session";
import { shareApp } from "../sharing";
import { setChannels as saveChannels, setReleaseGroups as saveReleaseGroups } from "../app-records";

const CHANNELS: Channel[] = ["alpha", "beta", "ga"];
const NOT_AGENT = { nonAgent: "publishing and choosing who gets a release are the builder's own decisions" };
const message = (e: any) => String(e?.body?.message ?? e?.message ?? e);

/* People and groups, one per line: an email, group:<name>, a bare group name, or everyone. */
const toPrincipals = (text: string) =>
  [...new Set(text.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean).map((s) => (s === "everyone" || s.startsWith("user:") || s.startsWith("group:") ? s : s.includes("@") ? `user:${s}` : `group:${s}`)))];
const fromPrincipals = (ps: string[] | undefined) => (ps ?? []).map((p) => (p.startsWith("user:") ? p.slice(5) : p)).join("\n");

export function ReleasesPanel() {
  const { me } = useSession();
  const { appId, view, setPanel } = useStudio();
  const [state, setState] = useState<ReleaseState | null>(null);
  const [plan, setPlan] = useState<ReleasePlan | null>(null);
  const [audit, setAudit] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [channel, setChannel] = useState<Channel>("alpha");
  const [channels, setChannels] = useState<Record<Channel, string>>({ alpha: "", beta: "", ga: "" });
  const [groups, setGroups] = useState({ alpha: "", beta: "" });
  const [roles, setRoles] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([api.releases(appId), api.releasePlan(appId)]);
      setState(s);
      setPlan(p);
      setChannels({ alpha: String(s.channels.alpha ?? ""), beta: String(s.channels.beta ?? ""), ga: String(s.channels.ga ?? "") });
      setGroups({ alpha: fromPrincipals(s.groups.alpha), beta: fromPrincipals(s.groups.beta) });
      if (s.releases.length) api.audit(appId, "live", { limit: 50 }).then((r) => setAudit(r.entries), () => setAudit([]));
      if (s.rights.groups) api.access(appId).then((r) => setRoles(Object.fromEntries(Object.entries(r.access.roles ?? {}).map(([k, v]) => [k, fromPrincipals(v)]))), () => {});
      setError(null);
    } catch (e) {
      setError(message(e));
    }
  }, [appId]);
  useEffect(() => { void load(); }, [load, view?.version]);
  useEffect(() => onChange((e) => { if (e.appId === appId && (e.kind === "design" || e.kind === "release" || e.kind === "live")) void load(); }), [appId, load]);

  const act = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    setDone(null);
    try {
      await fn();
      // Say it is done once the panel shows the new state (the plan reruns the checks, which takes a moment).
      await load();
      setDone(what);
      setError(null);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  if (!view) return null;
  if (error && !state) return <Notice tone="error" title="Could not read the releases">{error}</Notice>;
  if (!state || !plan) return <p className="studio-meta">Reading the releases…</p>;

  const appRoles: Array<{ id: string; name: string; groups?: string[] }> = view.definition.extensions?.["umf.app"]?.roles ?? [];
  const releaseOptions = [{ value: "", label: "No release" }, ...[...state.releases].reverse().map((r) => ({ value: String(r.release), label: `Release ${r.release} (version ${r.version})` }))];
  const onChannel = (c: Channel) => state.channels[c];
  const m = plan.migration;

  return (
    <Stack gap={4}>
      {error ? <Notice tone="error" title={error} role="alert" /> : done ? <Notice tone="success" title={done} /> : null}
      <Notice tone="info" title={state.releases.length ? "People use a release; you change the draft" : "Not published yet"}>
        {state.releases.length
          ? `Changes you make here are the draft, on sample data. People get the release on their channel, on the live data: ${CHANNELS.map((c) => `${CHANNEL_LABEL[c]} ${onChannel(c) ? `release ${onChannel(c)}` : "none"}`).join(" · ")}.`
          : "Until you publish, the app runs only on its sample data, in the preview. Publishing creates its live data, empty, and makes the first release."}
      </Notice>

      <BeforePublishing needs={plan.needs.requirements} checks={plan.checks} design={plan.design} hostId={plan.needs.host.id} onServices={() => setPanel("services")} />

      <Card title={plan.upToDate ? (plan.latest?.version === plan.version ? `Version ${plan.version} is published` : `Release ${plan.latest?.release} is up to date`) : `Publish version ${plan.version}`}>
        <Stack gap={3}>
          {plan.upToDate ? (
            plan.latest?.version === plan.version
              ? <p>Version {plan.version} is release {plan.latest?.release}. Change the app, and the next version can be published here.</p>
              : <p>Since release {plan.latest?.release} (version {plan.latest?.version}), only the app's backlog has changed, and that changes nothing its people use. Change the app, and the next version can be published here.</p>
          ) : (
            <>
              {plan.blocked.length ? (
                <Notice tone="error" title="This version can't be published yet">
                  <ul>{plan.blocked.map((b) => <li key={b}>{b}</li>)}</ul>
                </Notice>
              ) : null}
              <div>
                <p><strong>What happens to the live data</strong></p>
                {m.changes.length ? <ul>{m.changes.map((c) => <li key={c}>{c}</li>)}</ul> : <p className="studio-meta">Nothing: this version changes the screens, rules or actions only.</p>}
                {m.warnings.length ? <><p><strong>Kept as they are</strong></p><ul>{m.warnings.map((w) => <li key={w}>{w}</li>)}</ul></> : null}
                <p className="studio-meta">Nothing that holds data is removed: retired fields and records stay in the database with their values.</p>
              </div>
              {plan.dataSteps.length ? (
                <div>
                  <p><strong>Changes to the rows already there</strong></p>
                  <ul>
                    {plan.dataSteps.map((d) => (
                      <li key={d.id}>
                        {d.name}: {m.first ? "nothing to change yet (the live data starts empty)" : d.changes == null ? "not tried yet" : `${d.changes} row${d.changes === 1 ? "" : "s"}`}
                        {d.why ? <span className="studio-meta"> {d.why}</span> : null}
                      </li>
                    ))}
                  </ul>
                  <p className="studio-meta">Made once, in the same transaction as the change above, so the release is published with them or not at all. Each changed row is in the audit trail under your name.</p>
                </div>
              ) : null}
              {m.statements.length ? (
                <details>
                  <summary className="studio-meta">The SQL ({m.statements.length} statement{m.statements.length === 1 ? "" : "s"}, in one transaction, in schema {m.schema})</summary>
                  <pre className="studio-sql" tabIndex={0}>{m.statements.map((s) => `-- ${s.why}\n${s.sql};`).join("\n")}</pre>
                </details>
              ) : null}
              <Cluster gap={3} align="end">
                <TextField label="What's new (optional)" value={note} onChange={(e: any) => setNote(e.target.value)} agent={NOT_AGENT} />
                <Select label="Release it to" value={channel} options={CHANNELS.map((c) => ({ value: c, label: CHANNEL_LABEL[c] }))} onChange={(e: any) => setChannel(e.target.value)} agent={NOT_AGENT} />
                <Button disabled={busy || plan.blocked.length > 0 || !state.rights.publish} onClick={() => act(`Version ${plan.version} is published to ${CHANNEL_LABEL[channel]}`, () => api.publish(appId, { note, channel }).then(() => setNote("")))} agent={NOT_AGENT}>
                  {busy ? "Publishing…" : `Publish version ${plan.version}`}
                </Button>
              </Cluster>
            </>
          )}
        </Stack>
      </Card>

      {state.releases.length ? (
        <Card title="Channels">
          <Stack gap={3}>
            <p className="studio-meta">Alpha: the alpha group and the app's editors. Beta: the beta group, and alpha's people when alpha has no release. GA: everyone the app is shared with. Each person gets the first of their channels that has a release. Every channel uses the same live data.</p>
            <Cluster gap={3} align="end">
              {CHANNELS.map((c) => (
                <Select key={c} label={CHANNEL_LABEL[c]} value={channels[c]} options={releaseOptions} onChange={(e: any) => setChannels((x) => ({ ...x, [c]: e.target.value }))} agent={NOT_AGENT} />
              ))}
              <Button variant="secondary" disabled={busy || !state.rights.publish} onClick={() => act("Channels saved", () => saveChannels(me!, appId, Object.fromEntries(CHANNELS.map((c) => [c, channels[c] ? Number(channels[c]) : null]))))} agent={NOT_AGENT}>Save channels</Button>
            </Cluster>
          </Stack>
        </Card>
      ) : null}

      {state.rights.groups ? (
        <Card title="Who gets alpha and beta">
          <Stack gap={3}>
            <p className="studio-meta">One per line: an email, a group name, or everyone. Being in a release group lets someone open the app even if it isn't shared with them.</p>
            <Cluster gap={3} align="start">
              <TextArea label="Alpha" rows={4} value={groups.alpha} onChange={(e: any) => setGroups((g) => ({ ...g, alpha: e.target.value }))} agent={NOT_AGENT} />
              <TextArea label="Beta" rows={4} value={groups.beta} onChange={(e: any) => setGroups((g) => ({ ...g, beta: e.target.value }))} agent={NOT_AGENT} />
            </Cluster>
            <div><Button variant="secondary" disabled={busy} onClick={() => act("Release groups saved", () => saveReleaseGroups(me!, appId, { alpha: toPrincipals(groups.alpha), beta: toPrincipals(groups.beta) }))} agent={NOT_AGENT}>Save release groups</Button></div>
          </Stack>
        </Card>
      ) : null}

      {state.rights.groups && appRoles.length ? (
        <Card title="Who has each role">
          <Stack gap={3}>
            <p className="studio-meta">On the live data, a person has every role whose groups (set in the app) include one of theirs, and every role you give them here. Two roles give what either allows. One per line: an email or a group name.</p>
            <Cluster gap={3} align="start">
              {appRoles.map((r) => (
                <TextArea key={r.id} label={`${r.name}${r.groups?.length ? ` (also: ${r.groups.map((g) => (g === "*" ? "everyone it's shared with" : g)).join(", ")})` : ""}`} rows={3} value={roles[r.id] ?? ""} onChange={(e: any) => setRoles((x) => ({ ...x, [r.id]: e.target.value }))} agent={NOT_AGENT} />
              ))}
            </Cluster>
            <div><Button variant="secondary" disabled={busy} onClick={() => act("Roles saved", async () => { if (me) await shareApp(me, appId, { roles: Object.fromEntries(appRoles.map((r) => [r.id, toPrincipals(roles[r.id] ?? "")])) }); })} agent={NOT_AGENT}>Save roles</Button></div>
          </Stack>
        </Card>
      ) : null}

      {state.releases.length ? (
        <Card title="Releases">
          <DataTable
            caption="Releases"
            pageSize={20}
            columns={[{ key: "release", label: "Release" }, { key: "on", label: "On" }, { key: "when", label: "Published" }, { key: "what", label: "What changed" }]}
            rows={[...state.releases].reverse().map((r) => ({
              id: String(r.release),
              release: `${r.release} (version ${r.version})`,
              on: CHANNELS.filter((c) => state.channels[c] === r.release).map((c) => CHANNEL_LABEL[c]).join(", ") || "—",
              when: `${new Date(r.at).toLocaleString()} by ${r.by}`,
              what: [r.note, ...r.changes, ...(r.dataSteps ?? []).map((d) => `${d.name} (${d.changed} row${d.changed === 1 ? "" : "s"})`), ...r.warnings].filter(Boolean).join("; ") || "Screens, rules or actions",
            }))}
          />
        </Card>
      ) : null}

      {state.releases.length ? (
        <Card title="Latest changes to the live data">
          {audit === null ? <p className="studio-meta">Reading…</p> : audit.length ? (
            <DataTable
              caption="Audit trail"
              pageSize={20}
              columns={[{ key: "when", label: "When" }, { key: "who", label: "Who" }, { key: "what", label: "What" }, { key: "detail", label: "Values" }]}
              rows={audit.map((a) => ({
                id: a.id,
                when: new Date(a.at).toLocaleString(),
                who: a.actor.name ?? a.actor.email ?? "—",
                what: `${a.change === "insert" ? "Added" : a.change === "update" ? "Changed" : "Removed"} ${a.record} ${a.key}${a.action ? ` (${a.action})` : ""}${a.release ? `, release ${a.release}` : ""}`,
                detail: describeChange(a),
              }))}
            />
          ) : <p className="studio-meta">No changes yet.</p>}
        </Card>
      ) : null}

      <DescriptionList items={[{ label: "Live data", value: state.releases.length ? `Schema ${m.schema}` : "Created by the first release" }, { label: "You get", value: state.mine ? `Release ${state.mine.release} (${CHANNEL_LABEL[state.mine.channel]})` : "No release" }]} />
      {state.releases.length ? <StatusPill state="live">{`${state.releases.length} release${state.releases.length === 1 ? "" : "s"}`}</StatusPill> : null}
    </Stack>
  );
}

/* The checks, and whether what the app needs from this host is ready (set up in the Services panel). */
function BeforePublishing({ needs, checks, design, hostId, onServices }: { needs: Need[]; checks: ReleasePlan["checks"]; design: ReleasePlan["design"]; hostId: string; onServices: () => void }) {
  const notReady = needs.filter((n) => n.status !== "ready");
  return (
    <Card title="Before publishing: checks and services">
      <Stack gap={3}>
        {checks.ran ? (
          <Notice tone={checks.failed ? "error" : "success"} title={checks.failed ? `${checks.failed} of ${checks.ran} checks fail on the sample data` : `All ${checks.ran} checks pass on the sample data`}>
            {checks.failed ? <ul>{checks.failing.map((f) => <li key={f.id}>{f.title}: {f.message}</li>)}</ul> : null}
          </Notice>
        ) : <p className="studio-meta">This app has no checks yet: nothing proves how it behaves before it is published. Ask the assistant to write them.</p>}
        <DesignResult check={design} brief />
        {notReady.length ? (
          <ul className="studio-list">
            {notReady.map((n) => (
              <li key={n.id}>
                <Cluster gap={2} align="center">
                  <StatusPill state={NEED_STATE[n.status].state}>{NEED_STATE[n.status].label}</StatusPill>
                  <span><strong>{n.title}</strong>{n.required ? "" : " (optional)"}: {n.detail}</span>
                </Cluster>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="studio-meta">
          {needs.length ? (notReady.length ? `${needs.length - notReady.length} of ${needs.length} services the app needs are ready on this host (${hostId}). ` : `Every service the app needs is ready on this host (${hostId}). `) : ""}
          <a className="studio-link" href="?panel=services" onClick={(e) => { e.preventDefault(); onServices(); }} data-non-agent="the Services panel is the app room's show-panel action">See the app's services{needs.some((n) => n.kind === "secret") ? " and set its secrets" : ""}</a>
        </p>
      </Stack>
    </Card>
  );
}

/* What changed in a row, briefly: the fields whose values differ. */
function describeChange(a: AuditEntry) {
  const show = (v: unknown) => (v == null ? "—" : String(v));
  if (a.change === "insert") return Object.entries(a.after ?? {}).filter(([, v]) => v != null && v !== "").slice(0, 6).map(([k, v]) => `${k} ${show(v)}`).join(", ");
  if (a.change === "delete") return "Removed";
  const keys = Object.keys({ ...(a.before ?? {}), ...(a.after ?? {}) }).filter((k) => JSON.stringify(a.before?.[k]) !== JSON.stringify(a.after?.[k]));
  return keys.map((k) => `${k}: ${show(a.before?.[k])} → ${show(a.after?.[k])}`).join(", ") || "No values changed";
}
