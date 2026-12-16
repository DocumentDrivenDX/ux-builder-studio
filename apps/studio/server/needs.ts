/* What an app needs from the host it runs on, in Batten's terms, and whether
   this host has each.

   The needs are a batten.application document (Batten CONTRACT-014), written
   from the app's definition by @ux-builder/app-definition (batten.mjs): its
   requirements name capabilities in Batten's service inventory and carry
   settings in each capability's own schema. It pins the app's exact UMF
   bytes, the same bytes `app:export` writes. What the app declares that
   Batten can't express yet comes back as gaps.

   For people, the same needs are rows: one per thing someone may have to set
   up (the app's tables, its catalog tables, each secret, each connection,
   sign-in with groups, each schedule, its messages), each with a status on this host: ready, missing, or
   unchecked (declared, but only a real call shows it). The release plan
   refuses to publish while a required need is missing, so an app is never
   released onto a host that can't run it.

   Nothing here is about any one app. */

import { battenApplication, describeWhen, exportBytes, indexDefinition, secretsOf } from "@ux-builder/app-definition";
import type { AppDefinition } from "@ux-builder/app-runtime/contract";
import { binding, hostProfile, secretStore, sha256, type UmfDocument } from "./host.js";
import { capability } from "./batten.js";
import { STUDIO_PROVIDES } from "./services.js";
import { callbackAddress } from "./person-connections.js";

export type NeedStatus = "ready" | "missing" | "unchecked";
export type Need = {
  id: string;
  /** The Batten requirement this row is part of (null: the host's identity, not a requirement). */
  requirement: string | null;
  interface: { id: string; version: string };
  required: boolean;
  title: string;
  status: NeedStatus;
  detail: string;
  /** Which provider answers it on this host. */
  provider: string | null;
  kind: "data" | "catalog" | "secret" | "service" | "identity" | "schedule" | "messages";
  access: string[];
  secret?: string;
};
export type NeedsGap = { what: string; why: string };
export type NeedsManifest = {
  /** The app's needs as a batten.application UMF document. */
  application: UmfDocument;
  requirements: Need[];
  /** What the app declares that Batten's interfaces can't express yet. */
  gaps: NeedsGap[];
  host: { id: string; mode: string; identity: string };
  ready: boolean;
  missing: string[];
};

export type HostFacts = { database: boolean; catalog: boolean; signIn: boolean; model?: string | null };

/* What this host offers right now: set once by the API (sign-in) and asked of the database and catalog. */
let signIn = true;
export const setSignIn = (on: boolean) => { signIn = on; };
export async function hostFacts(): Promise<HostFacts> {
  const { database } = await import("./db.js");
  const { catalogInfo } = await import("./catalog/service.js");
  const db = await database().then(() => true).catch(() => false);
  let catalog = false;
  try { catalog = !!catalogInfo().available; } catch { catalog = false; }
  const { appModelLabel } = await import("./app-model.js");
  return { database: db, catalog, signIn, model: appModelLabel() };
}

/** The app's needs as a batten.application document, pinning its exact exported bytes. */
export function appApplication(doc: AppDefinition) {
  const idx = indexDefinition(doc);
  const version = String(idx.app.version ?? "0.1.0");
  return battenApplication(doc, { version, release: { id: doc.id, sha256: sha256(exportBytes(doc)) } });
}

export async function appNeeds(doc: AppDefinition, facts: HostFacts): Promise<NeedsManifest> {
  const idx = indexDefinition(doc);
  const host = hostProfile();
  const { document, gaps } = appApplication(doc);
  const row = (kind: Need["kind"], id: string, requirement: string | null, iface: string, opts: { title: string; access: string[]; required?: boolean; status: NeedStatus; detail: string; secret?: string }): Need => ({
    id,
    requirement,
    interface: { id: iface, version: capability(iface)?.interface?.version ?? "1" },
    required: opts.required ?? true,
    title: opts.title,
    status: opts.status,
    detail: opts.detail,
    provider: STUDIO_PROVIDES[iface] ?? (requirement ? binding(requirement)?.provider ?? null : host.identity),
    kind,
    access: opts.access,
    ...(opts.secret ? { secret: opts.secret } : {}),
  });
  const out: Need[] = [];
  const own = [...idx.records.values()].filter((r) => !idx.sources.has(r.id));
  if (own.length) out.push(row("data", "app-data", "app-data", "batten.data.relational", { title: `Tables for ${own.length} record${own.length === 1 ? "" : "s"}`, access: ["read", "write", "migrate"], status: facts.database ? "ready" : "missing", detail: facts.database ? "The host's database is reachable" : "The host has no database the studio can reach" }));
  const sources = [...idx.sources.values()];
  if (sources.length) {
    const changes = sources.some((s: any) => s.access === "change");
    out.push(row("catalog", "catalog", "governed_data", "batten.data.catalog", { title: `${sources.length} table${sources.length === 1 ? "" : "s"} in the data catalog`, access: changes ? ["read", "write"] : ["read"], status: facts.catalog ? "ready" : "missing", detail: facts.catalog ? `Read as each person: ${sources.map((s: any) => s.asset).join(", ")}` : "This host has no data catalog" }));
  }
  if ((idx.app.roles ?? []).some((r: any) => (r.groups ?? []).length)) {
    out.push(row("identity", "sign-in", null, "batten.identity", { title: "People sign in with the organisation's groups", access: ["groups"], status: facts.signIn ? "ready" : "missing", detail: facts.signIn ? `Groups come from ${host.identity}` : "This studio has no sign-in, so roles can't come from groups" }));
  }
  const connect = idx.connect ?? {};
  const store = secretStore();
  for (const s of connect.secrets ?? []) {
    const set = await store.has(doc.id, s.id).catch(() => null);
    out.push(row("secret", `secret:${s.id}`, "secrets", "batten.secrets", { title: s.title, access: ["read"], required: s.required !== false, secret: s.id, status: set === true ? "ready" : set === false ? "missing" : "unchecked", detail: set === true ? `Set in ${store.where}` : set === false ? `Not set yet: someone who can change the app sets it (kept in ${store.where})` : `${store.where} could not be read` }));
  }
  for (const c of connect.connections ?? []) {
    const where = typeof c.baseUrl === "string" ? new URL(c.baseUrl).host : "an address kept as a secret";
    const secrets = secretsOf(c);
    const personal = c.auth?.kind === "oauth2-user";
    const installed = c.auth?.kind === "jwt-exchange";
    out.push(row("service", `service:${c.id}`, "connections", "batten.network.egress", { title: `${c.title} (${where})`, access: ["call"], status: "unchecked", detail: personal
      ? `Each person connects their own ${c.title} account, and calls go out as them. Register ${callbackAddress()} as the sign-in return address of the app's client with ${c.title}; its client secret is ${c.auth.secret}.${setupOf(c)} On sample data the app uses each operation's sample answer instead`
      : installed
      ? `The app signs in to ${c.title} as itself, installed in your organisation: install it there, then set its private key (${c.auth.privateKey?.secret})${secrets.length > 1 ? ` and ${secrets.filter((x: string) => x !== c.auth.privateKey?.secret).join(", ")}` : ""}.${setupOf(c)} On sample data the app uses each operation's sample answer instead`
      : `Calls go out over https${secrets.length ? `, signed in with ${secrets.join(", ")}` : ""}; on sample data the app uses each operation's sample answer instead` }));
  }
  const asks = connect.asks ?? [];
  if (asks.length) {
    out.push(row("service", "model", "model", "batten.model", { title: `AI model for ${asks.length} AI step${asks.length === 1 ? "" : "s"} (${asks.map((a: any) => a.title ?? a.id).join(", ")})`, access: ["complete"], status: facts.model ? "ready" : "missing", detail: facts.model ? `Answered by ${facts.model}${/^databricks:/.test(facts.model) ? ", called as the person running the step" : ""}; on sample data each step uses its sample answer` : "This host has no AI model set up (set ANTHROPIC_API_KEY, or STUDIO_MODEL, for the studio)" }));
  }
  for (const s of idx.app.schedules ?? []) {
    out.push(row("schedule", `schedule:${s.id}`, "schedules", "batten.jobs.schedules", { title: `${s.title ?? s.id}: ${describeWhen(s.when, s.timezone)}`, access: ["run"], status: idx.sources.size ? "missing" : facts.database ? "ready" : "missing", detail: idx.sources.size ? "A schedule runs as the app, and the data catalog answers only as a person" : `The studio runs ${s.action} as the app with the ${s.role} role, on the live data of the newest release` }));
  }
  const channels = idx.app.channels ?? [];
  if (channels.length) {
    out.push(row("messages", "channels", "channels", "batten.notify", { title: `Messages to people (${channels.map((c: any) => c.title ?? c.id).join(", ")})`, access: ["send"], status: facts.database ? "ready" : "missing", detail: "Delivered to each person's Inbox in the studio. This host has no mail relay or chat service bound yet, so email and chat messages arrive there too" }));
  }
  const missing = out.filter((n) => n.required && n.status === "missing").map((n) => n.title);
  return { application: document as UmfDocument, requirements: out, gaps, host: { id: host.id, mode: host.mode, identity: host.identity }, ready: missing.length === 0, missing };
}

/* How to set a ready-made service up (useService writes it into the connection's description). */
const setupOf = (c: any) => { const m = /To set it up: (.*)$/s.exec(String(c.description ?? "")); return m ? ` ${m[1]}` : ""; };

