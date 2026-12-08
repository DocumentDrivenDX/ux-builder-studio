/* Batten's services, as this studio offers them: every capability in Batten's
   inventory (vendor/batten, docs/services.json), with what the studio does
   with it.

   - Apps built here use the capabilities in @ux-builder/app-definition's
     BATTEN_BUILDS_WITH: each says what in a definition makes an app use it,
     and how a person asks for it.
   - The studio itself uses the capabilities its own batten.application
     document requires (deploy/studio.application.umf.json).
   - On this host, a capability is answered by the provider its batten.host
     document binds to the studio's requirement for that interface.
   - Everything else is what Batten offers that the studio doesn't build with
     yet: shown as such, never hidden and never imitated.

   Nothing here is copied from Batten: status, summary, providers, settings
   schema and known gaps are read from the inventory as Batten publishes it. */

import { BATTEN_BUILDS_WITH } from "@ux-builder/app-definition";
import { battenServices, BATTEN_SOURCE, type BattenService } from "./batten.js";
import { hostName, hostProfile, studioRequirements, binding } from "./host.js";

export type ServiceUse = "apps" | "studio" | "not-yet";
export type StudioService = {
  id: string;
  title: string;
  summary: string;
  /** Batten's status: shipped (code, contract, guide, tests), designed (contract, no code), requested. */
  status: BattenService["status"];
  interface: { id: string; version: string } | null;
  /** Batten's providers, per Batten host. */
  providers: Array<{ host: string; name: string; majors: number[] }>;
  /** Batten's known limits, in its own words. */
  gaps: string[];
  links: { contract?: string; guide?: string; design?: string; settings?: string };
  /** apps: apps built here can use it; studio: only the studio itself does; not-yet: the studio doesn't build with it. */
  use: ServiceUse;
  /** For apps: the requirement it becomes, what in a definition declares it, and how a person asks for it. */
  apps: { requirement: string | null; uses: string; add: string } | null;
  /** The studio's own requirement for it, if any. */
  studio: { requirement: string; required: boolean } | null;
  /** The provider that answers it on this host (null: nothing here does). */
  provider: string | null;
};
export type ServiceCatalog = {
  host: { name: string; id: string; mode: string; identity: string };
  source: { repository: string; branch: string };
  services: StudioService[];
};

/* "ai-model" → "AI model". */
const ACRONYMS: Record<string, string> = { ai: "AI", api: "API", sql: "SQL" };
export const serviceTitle = (id: string) => id.split("-").map((w, i) => ACRONYMS[w] ?? (i === 0 ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");

type BuildsWith = { interface: string; requirement: string | null; uses: string; add: string };
const BUILDS_WITH = BATTEN_BUILDS_WITH as BuildsWith[];

/* Capabilities the studio answers itself for the apps it hosts, on every host,
   rather than through a binding of its own requirements: it fires apps'
   schedules (schedules.ts) and delivers their messages to people's Inbox
   (notifications.ts). */
export const STUDIO_PROVIDES: Record<string, string> = {
  "batten.jobs.schedules": "uxbs.schedules",
  "batten.notify": "uxbs.inbox",
};

const link = (path?: string) => (path ? `${BATTEN_SOURCE.repository}/blob/${BATTEN_SOURCE.branch}/${path}` : undefined);

export function serviceCatalog(): ServiceCatalog {
  const host = hostProfile();
  const own = studioRequirements();
  const services = battenServices()
    .filter((s) => s.kind === "capability")
    .map((s): StudioService => {
      const iface = s.interface ?? null;
      const builds = iface ? BUILDS_WITH.find((b) => b.interface === iface.id) : undefined;
      const mine = iface ? own.find((r) => r.interface.id === iface.id) : undefined;
      const provider = iface?.id === "batten.identity" ? host.identity : mine ? binding(mine.id)?.provider ?? null : iface ? STUDIO_PROVIDES[iface.id] ?? null : null;
      return {
        id: s.id,
        title: serviceTitle(s.id),
        summary: s.summary,
        status: s.status,
        interface: iface,
        providers: s.providers ?? [],
        gaps: s.gaps ?? [],
        links: { contract: link(s.contract), guide: link(s.guide), design: link(s.design), settings: link(s.settings_schema) },
        use: builds ? "apps" : mine ? "studio" : "not-yet",
        apps: builds ? { requirement: builds.requirement, uses: builds.uses, add: builds.add } : null,
        studio: mine ? { requirement: mine.id, required: mine.required } : null,
        provider,
      };
    });
  const order: Record<ServiceUse, number> = { apps: 0, studio: 1, "not-yet": 2 };
  services.sort((a, b) => order[a.use] - order[b.use]);
  return { host: { name: hostName(), id: host.id, mode: host.mode, identity: host.identity }, source: { ...BATTEN_SOURCE }, services };
}
