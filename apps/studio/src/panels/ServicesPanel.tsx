/* Services: what the app runs on, in Batten's terms. The services the app uses
   (each a capability in Batten's inventory, with what in the app needs it,
   whether this host has it ready, and the provider that answers it here),
   the secrets its connections sign in with (set here, never shown again),
   the services it could also use, and what Batten offers that the studio
   doesn't build with yet. The app's needs download as a Batten application
   document. Secrets are people's own: the App Expert can show this panel, not
   set them. */
import { useCallback, useEffect, useState } from "react";
import { Card, Notice, Skeleton, StatusPill } from "@ux-builder/ui";
import { Cluster, Stack } from "@ux-builder/ui/patterns";
import { Button, TextField } from "../agent/generated/bound/ux-builder-ui";
import { api, onChange, type Need, type Needs, type StudioService } from "../api";
import { BATTEN_STATUS, interfaceLabel, useServices } from "../components/Services";
import { AddFromLibrary, connectionContent, KeepInLibrary } from "../components/Library";
import { navigate } from "../router";
import { useStudio } from "../studio";

export const NEED_STATE: Record<Need["status"], { state: "live" | "limited" | "evaluation"; label: string }> = {
  ready: { state: "live", label: "Ready" },
  missing: { state: "limited", label: "Missing" },
  unchecked: { state: "evaluation", label: "Declared" },
};
const NO_SECRETS = { nonAgent: "secrets are entered by people, never by the assistant" };
const message = (e: any) => String(e?.body?.message ?? e?.message ?? e);

const About = ({ service }: { service: StudioService }) => (
  <a className="studio-link" href={`/services?service=${encodeURIComponent(service.id)}`} onClick={(e) => { e.preventDefault(); navigate(`/services?service=${encodeURIComponent(service.id)}`); }} data-non-agent="the Services page describes each service; it changes nothing">About {service.title.toLowerCase()}</a>
);

export function ServicesPanel() {
  const { appId, view } = useStudio();
  const { catalog, error: catalogError } = useServices();
  const [needs, setNeeds] = useState<Needs | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [secrets, setSecrets] = useState<Record<string, string>>({});

  const load = useCallback(() => api.needs(appId).then((n) => { setNeeds(n); setError(null); }, (e) => setError(message(e))), [appId]);
  useEffect(() => { void load(); }, [load, view?.version]);
  useEffect(() => onChange((e) => { if (e.appId === appId && e.kind === "release") void load(); }), [appId, load]);

  const act = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    setDone(null);
    try {
      await fn();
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
  if (!needs || !catalog) return (catalogError ?? error) ? <Notice tone="error" title="Could not read the app's services">{catalogError ?? error}</Notice> : <Skeleton lines={6} />;

  const canSet = !view.access || view.access.edit;
  const byInterface = new Map<string, Need[]>();
  for (const n of needs.requirements) byInterface.set(n.interface.id, [...(byInterface.get(n.interface.id) ?? []), n]);
  const service = (iface: string) => catalog.services.find((s) => s.interface?.id === iface);
  const used = [...byInterface.keys()];
  const available = catalog.services.filter((s) => s.use === "apps" && !used.includes(s.interface?.id ?? ""));
  const notYet = catalog.services.filter((s) => s.use !== "apps");
  const connect = view.definition.extensions?.["umf.connect"] ?? {};
  const appName = view.summary?.name ?? appId;
  const applicationHref = `/api/apps/${encodeURIComponent(appId)}/batten-application?download`;

  return (
    <Stack gap={4}>
      {error ? <Notice tone="error" title={error} role="alert" /> : done ? <Notice tone="success" title={done} /> : null}
      <p className="studio-meta">
        Apps here run on the services of Batten, the platform they are published to. This host is {catalog.host.id}; publishing waits until every service the app needs is ready on it.
      </p>

      <Card title="What this app uses">
        <Stack gap={4}>
          {used.length ? used.map((iface) => {
            const s = service(iface);
            const rows = byInterface.get(iface)!;
            return (
              <section key={iface} aria-label={s?.title ?? iface} className="studio-service">
                <Cluster gap={2} align="center">
                  <strong>{s?.title ?? iface}</strong>
                  <span className="studio-meta">{s ? interfaceLabel(s) : iface}{rows[0].provider ? `, from ${rows[0].provider}` : ""}</span>
                  {s ? <About service={s} /> : null}
                </Cluster>
                <ul className="studio-list">
                  {rows.map((n) => (
                    <li key={n.id}>
                      <Cluster gap={2} align="center">
                        <StatusPill state={NEED_STATE[n.status].state}>{NEED_STATE[n.status].label}</StatusPill>
                        <span><strong>{n.title}</strong>{n.required ? "" : " (optional)"}: {n.detail}</span>
                      </Cluster>
                      {n.kind === "secret" && canSet ? (
                        <Cluster gap={2} align="end">
                          <TextField label={n.status === "ready" ? `Replace ${n.title}` : `Set ${n.title}`} type="password" autoComplete="off" value={secrets[n.secret!] ?? ""} onChange={(e: any) => setSecrets((x) => ({ ...x, [n.secret!]: e.target.value }))} agent={NO_SECRETS} />
                          <Button variant="secondary" disabled={busy || !(secrets[n.secret!] ?? "").trim()} onClick={() => act(`${n.title} is set`, () => api.setSecret(appId, n.secret!, secrets[n.secret!] ?? "").then(() => setSecrets((x) => ({ ...x, [n.secret!]: "" }))))} agent={NO_SECRETS}>Save</Button>
                          {n.status === "ready" ? <Button variant="text" disabled={busy} onClick={() => act(`${n.title} is cleared`, () => api.clearSecret(appId, n.secret!))} agent={NO_SECRETS}>Clear</Button> : null}
                        </Cluster>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            );
          }) : <p className="studio-meta">Nothing yet. Tell the App Expert what the app keeps track of, or which data catalog tables it works on.</p>}
          {needs.requirements.some((n) => n.kind === "secret") ? <p className="studio-meta">A secret goes straight to the host's secret store; the studio never shows it again, and the app's definition never holds it.</p> : null}
          <p className="studio-meta">These needs are written in Batten's terms, so the app can be published to any host Batten supports: <a className="studio-link" href={applicationHref}>download them as a Batten application document</a>.</p>
          {needs.gaps.length ? (
            <div>
              <p><strong>Not expressible in Batten yet.</strong> This studio runs these, but a Batten host can't take them yet:</p>
              <ul className="studio-list">{needs.gaps.map((g) => <li key={g.what}><strong>{g.what}</strong>: {g.why}</li>)}</ul>
            </div>
          ) : null}
        </Stack>
      </Card>

      {connect.connections?.length || canSet ? (
        <Card title="Connections to other services">
          <Stack gap={3}>
            {connect.connections?.length ? (
              <ul className="studio-list">
                {connect.connections.map((c: any) => (
                  <li key={c.id}>
                    <Cluster gap={2} align="center">
                      <span><strong>{c.title ?? c.id}</strong> <span className="studio-meta">{typeof c.baseUrl === "string" ? c.baseUrl : "address kept as a secret"} · {c.operations?.length ?? 0} operation{c.operations?.length === 1 ? "" : "s"}</span></span>
                      {canSet ? <KeepInLibrary kind="connection" name={c.title ?? c.id} content={connectionContent(connect, c)} app={{ id: appId, name: appName }} /> : null}
                    </Cluster>
                  </li>
                ))}
              </ul>
            ) : <p className="studio-meta">None yet. Ask the App Expert to connect the app to another service's API, or add one kept in the library.</p>}
            {canSet ? <AddFromLibrary kind="connection" appId={appId} have={(connect.connections ?? []).map((c: any) => c.id)} /> : null}
          </Stack>
        </Card>
      ) : null}

      {available.length ? (
        <Card title="It could also use">
          <ul className="studio-list">
            {available.map((s) => (
              <li key={s.id}>
                <strong>{s.title}</strong>: {s.apps?.uses}. <span className="studio-meta">{s.apps?.add}.</span> <About service={s} />
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <details>
        <summary className="studio-meta">More from Batten that apps built here can't use yet ({notYet.length})</summary>
        <ul className="studio-list">
          {notYet.map((s) => (
            <li key={s.id}>
              <Cluster gap={2} align="center">
                <StatusPill state={BATTEN_STATUS[s.status].state}>{BATTEN_STATUS[s.status].label}</StatusPill>
                <span><strong>{s.title}</strong>: {s.summary}</span>
              </Cluster>
            </li>
          ))}
        </ul>
      </details>
    </Stack>
  );
}
