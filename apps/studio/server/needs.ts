/* What an app needs from the host it runs on, worked out from its definition
   and written as a Batten platform-assets declaration (CONTRACT-010:
   {kind, requirement, packages, requirements[{id, required, interface,
   contract, access, readiness, source}]}), with each requirement's status on
   this host: ready, missing, or unchecked (declared, but only a real call
   shows it). The release plan refuses to publish while a required need is
   missing, so an app is never released onto a host that can't run it.

   Nothing here is about any one app: the needs follow from what a definition
   declares (its own records, catalog sources, connections and their secrets,
   organisation roles). */

import { indexDefinition, secretsOf } from "@ux-builder/app-definition";
import type { AppDefinition } from "@ux-builder/app-runtime/contract";
import { binding, hostProfile, secretStore, sha256 } from "./host.js";

export type NeedStatus = "ready" | "missing" | "unchecked";
export type Need = {
  id: string;
  required: boolean;
  interface: { id: string; version: string };
  contract: { id: string; sha256: string };
  access: string[];
  readiness: { profile: { id: string; version: string }; predicates: { id: string; sha256: string } };
  source: { kind: "external"; release: { id: string; sha256: string }; output: string };
  title: string;
  status: NeedStatus;
  detail: string;
  provider: string | null;
  kind: "data" | "catalog" | "secret" | "service" | "identity";
  secret?: string;
};
export type NeedsManifest = { kind: "platform-assets"; requirement: string; packages: []; requirements: Need[]; host: { id: string; mode: string }; ready: boolean; missing: string[] };

export type HostFacts = { database: boolean; catalog: boolean; signIn: boolean };

/* What this host offers right now: set once by the API (sign-in) and asked of the database and catalog. */
let signIn = true;
export const setSignIn = (on: boolean) => { signIn = on; };
export async function hostFacts(): Promise<HostFacts> {
  const { database } = await import("./db.js");
  const { catalogInfo } = await import("./catalog/service.js");
  const db = await database().then(() => true).catch(() => false);
  let catalog = false;
  try { catalog = !!catalogInfo().available; } catch { catalog = false; }
  return { database: db, catalog, signIn };
}

export async function appNeeds(doc: AppDefinition, facts: HostFacts): Promise<NeedsManifest> {
  const idx = indexDefinition(doc);
  const host = hostProfile();
  const contract = { id: `${doc.id}@${idx.app.version ?? "0.1.0"}`, sha256: sha256(doc) };
  const need = (kind: Need["kind"], id: string, iface: string, opts: { title: string; access: string[]; required?: boolean; status: NeedStatus; detail: string; requirement?: string; secret?: string }): Need => {
    const b = binding(opts.requirement ?? iface);
    const predicate = `${iface}:${opts.access.join(",")}`;
    return {
      id,
      required: opts.required ?? true,
      interface: { id: iface, version: "0.1.0" },
      contract,
      access: opts.access,
      readiness: { profile: { id: "uxbs.readiness", version: "0.1.0" }, predicates: { id: `${id}.ready`, sha256: sha256(predicate) } },
      source: { kind: "external", release: { id: host.id, sha256: host.cohort.sha256 }, output: b?.resource ?? "none" },
      title: opts.title,
      status: opts.status,
      detail: opts.detail,
      provider: b?.provider ?? null,
      kind,
      ...(opts.secret ? { secret: opts.secret } : {}),
    };
  };
  const out: Need[] = [];
  const own = [...idx.records.values()].filter((r) => !idx.sources.has(r.id));
  if (own.length) out.push(need("data", "app-data", "uxbs.app-data/postgres", { title: `Tables for ${own.length} record${own.length === 1 ? "" : "s"}`, access: ["read", "write", "migrate"], status: facts.database ? "ready" : "missing", detail: facts.database ? "The host's database is reachable" : "The host has no database the studio can reach" }));
  const sources = [...idx.sources.values()];
  if (sources.length) {
    const changes = sources.some((s: any) => s.access === "change");
    out.push(need("catalog", "catalog", "uxbs.catalog/unity", { title: `${sources.length} table${sources.length === 1 ? "" : "s"} in the data catalog`, access: changes ? ["read", "change"] : ["read"], status: facts.catalog ? "ready" : "missing", detail: facts.catalog ? `Read as each person: ${sources.map((s: any) => s.asset).join(", ")}` : "This host has no data catalog" }));
  }
  if ((idx.app.roles ?? []).some((r: any) => (r.groups ?? []).length)) {
    out.push(need("identity", "sign-in", "uxbs.identity/groups", { title: "People sign in with the organisation's groups", access: ["groups"], requirement: "uxbs.identity/groups", status: facts.signIn ? "ready" : "missing", detail: facts.signIn ? `Groups come from ${host.identity}` : "This studio has no sign-in, so roles can't come from groups" }));
  }
  const connect = idx.connect ?? {};
  const store = secretStore();
  for (const s of connect.secrets ?? []) {
    const set = await store.has(doc.id, s.id).catch(() => null);
    out.push(need("secret", `secret:${s.id}`, "uxbs.secrets", { title: s.title, access: ["read"], required: s.required !== false, secret: s.id, status: set === true ? "ready" : set === false ? "missing" : "unchecked", detail: set === true ? `Set in ${store.where}` : set === false ? `Not set yet: someone who can change the app sets it (kept in ${store.where})` : `${store.where} could not be read` }));
  }
  for (const c of connect.connections ?? []) {
    const where = typeof c.baseUrl === "string" ? new URL(c.baseUrl).host : "an address kept as a secret";
    const secrets = secretsOf(c);
    out.push(need("service", `service:${c.id}`, "uxbs.network/https-out", { title: `${c.title} (${where})`, access: ["call"], status: "unchecked", detail: `Calls go out over https${secrets.length ? `, signed in with ${secrets.join(", ")}` : ""}; on sample data the app uses each operation's sample answer instead` }));
  }
  const missing = out.filter((n) => n.required && n.status === "missing").map((n) => n.title);
  return { kind: "platform-assets", requirement: `uxbs.app-needs/${doc.id}`, packages: [], requirements: out, host: { id: host.id, mode: host.mode }, ready: missing.length === 0, missing };
}
