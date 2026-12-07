/* One Batten service, as the studio offers it: what it is (Batten's own words),
   whether apps built here can use it and how, which provider answers it on
   this host, Batten's providers per host, and Batten's known limits. Shown on
   the Services page and in an app's Services panel. */
import { useEffect, useState } from "react";
import { Card, StatusPill } from "@ux-builder/ui";
import { Cluster, DescriptionList, Stack } from "@ux-builder/ui/patterns";
import { api, type ServiceCatalog, type StudioService } from "../api";

export const BATTEN_STATUS: Record<StudioService["status"], { state: "live" | "evaluation" | "limited"; label: string }> = {
  shipped: { state: "live", label: "Shipped in Batten" },
  designed: { state: "evaluation", label: "Designed in Batten" },
  requested: { state: "limited", label: "Requested of Batten" },
};
export const USE_LABEL: Record<StudioService["use"], string> = {
  apps: "Apps built here use it",
  studio: "The studio itself uses it",
  "not-yet": "Not in the studio yet",
};

/** Batten's services as this studio offers them (read once per page). */
export function useServices() {
  const [catalog, setCatalog] = useState<ServiceCatalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.services().then(setCatalog, (e) => setError(e?.body?.message ?? String(e?.message ?? e))); }, []);
  return { catalog, error };
}

export const interfaceLabel = (s: StudioService) => (s.interface ? `${s.interface.id}/${s.interface.version}` : "No interface yet");

export function ServiceDetail({ service: s, host, actions }: { service: StudioService; host: ServiceCatalog["host"]; actions?: React.ReactNode }) {
  const status = BATTEN_STATUS[s.status];
  const links = ([["contract", "Contract"], ["guide", "Guide"], ["design", "Design record"], ["settings", "Settings schema"]] as const).filter(([k]) => s.links[k]);
  return (
    <Card title={s.title} actions={actions}>
      <Stack gap={3}>
        <Cluster gap={2} align="center">
          <StatusPill state={status.state}>{status.label}</StatusPill>
          <StatusPill state={s.use === "not-yet" ? "closed" : "live"}>{USE_LABEL[s.use]}</StatusPill>
        </Cluster>
        <p>{s.summary}</p>
        <DescriptionList items={[
          { label: "Interface", value: interfaceLabel(s) },
          { label: "In an app", value: s.apps ? s.apps.uses : s.use === "studio" ? "Apps built here can't declare it yet; the studio uses it for itself" : "Apps built here can't declare it yet" },
          ...(s.apps ? [{ label: "To use it", value: s.apps.add }] : []),
          ...(s.apps ? [{ label: "Batten requirement", value: s.apps.requirement ?? "None: the host gives it to every app" }] : []),
          ...(s.studio ? [{ label: "The studio's own need", value: `${s.studio.requirement}${s.studio.required ? "" : " (optional)"}` }] : []),
          { label: `On this host (${host.id})`, value: s.provider ?? "Nothing here provides it" },
          { label: "Batten's providers", value: s.providers.length ? s.providers.map((p) => `${p.name} (${p.host})`).join(", ") : "None yet" },
        ]} />
        {s.gaps.length ? (
          <div>
            <p><strong>Batten's known limits</strong></p>
            <ul className="studio-list">{s.gaps.map((g) => <li key={g}>{g}</li>)}</ul>
          </div>
        ) : null}
        {links.length ? (
          <p className="studio-meta">In Batten:{" "}
            {links.map(([k, label], i) => <span key={k}>{i ? " · " : ""}<a className="studio-link" href={s.links[k]} target="_blank" rel="noreferrer">{label}</a></span>)}
          </p>
        ) : null}
      </Stack>
    </Card>
  );
}
