/* The host the studio runs on, as a Batten host profile: a batten.host UMF
   document (Batten CONTRACT-004 and CONTRACT-014) binding each requirement to
   one provider, placement, ownership and resource. The requirements are the
   studio's own, declared in deploy/studio.application.umf.json (a
   batten.application document), whose exact bytes every binding pins as its
   consumer. The profiles are configuration (deploy/hosts/*.host.umf.json);
   swapping where the studio runs is choosing another profile, never changing
   an app.

     STUDIO_HOST=local       (default) one machine: files, PGlite or Postgres
     STUDIO_HOST=databricks  a Databricks App: Lakebase, Unity Catalog, a
                             workspace secret scope, model serving

   This module also provides the host's secret store for app connections
   (umf.connect): secrets are kept by purpose, per app, never in a definition
   and never sent to a browser. */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BATTEN_APPLICATION, BATTEN_HOST, battenPayload } from "@ux-builder/app-definition";
import localDocument from "../deploy/hosts/local.host.umf.json" with { type: "json" };
import databricksDocument from "../deploy/hosts/databricks.host.umf.json" with { type: "json" };
import studioApplication from "../deploy/studio.application.umf.json" with { type: "json" };
import { dataDir } from "./files.js";
import { needHost, serviceToken } from "./databricks.js";

export type HostBinding = { requirement: string; provider: string; placement: string; ownership: string; resource: string; settings: Record<string, unknown>; consumer: { id: string; sha256: string }; title?: string };
export type HostProfile = { kind: "host"; id: string; version: string; mode: string; description?: string; modules: Array<{ id: string; version: string }>; identity: string; limits: Record<string, number>; cohort: { id: string; sha256: string }; bindings: HostBinding[] };
export type UmfDocument = { umf: string; id: string; vocabularies: Record<string, { version: string }>; modules: unknown[]; extensions: Record<string, any> };

const DOCUMENTS: Record<string, UmfDocument> = { local: localDocument as UmfDocument, databricks: databricksDocument as UmfDocument };

/** The studio's own batten.application document: what it needs from any host. */
export const studioApplicationDocument = () => studioApplication as UmfDocument;
export const studioRequirements = () => (battenPayload(studioApplication, BATTEN_APPLICATION)?.requires ?? []) as Array<{ id: string; interface: { id: string; version: string }; required: boolean; settings?: Record<string, unknown> }>;

export function hostName() {
  const named = process.env.STUDIO_HOST?.trim();
  if (named) return named;
  return process.env.STUDIO_AUTH === "databricks" && process.env.DATABRICKS_CLIENT_ID ? "databricks" : "local";
}

/** The batten.host document of the host the studio runs on. */
export function hostDocument(): UmfDocument {
  const d = DOCUMENTS[hostName()];
  if (!d) throw new Error(`There is no host profile ${hostName()}; use one of ${Object.keys(DOCUMENTS).join(", ")}`);
  return d;
}

export const hostProfile = (): HostProfile => battenPayload(hostDocument(), BATTEN_HOST) as HostProfile;

/** This host's binding for one of the studio's requirements (by requirement id, e.g. "secrets"). */
export const binding = (requirement: string) => hostProfile().bindings.find((b) => b.requirement === requirement) ?? null;

/* ---------- secrets ---------- */

export type SecretStore = {
  provider: string;
  /** Where secrets live, said plainly (no values). */
  where: string;
  has(appId: string, secret: string): Promise<boolean>;
  get(appId: string, secret: string): Promise<string | null>;
  put(appId: string, secret: string, value: string): Promise<void>;
  remove(appId: string, secret: string): Promise<void>;
};

const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, "_");

/* On one machine: a file per secret under the data folder, readable only by
   the studio's user. The folder is never copied to the studio's database. */
function fileSecrets(): SecretStore {
  const root = () => join(dataDir(), "secrets");
  const file = (appId: string, secret: string) => join(root(), safe(appId), safe(secret));
  return {
    provider: "uxbs.file-secrets",
    where: "files in the studio's data folder (secrets/)",
    async has(appId, secret) { return existsSync(file(appId, secret)); },
    async get(appId, secret) { return existsSync(file(appId, secret)) ? readFileSync(file(appId, secret), "utf8") : null; },
    async put(appId, secret, value) {
      mkdirSync(join(root(), safe(appId)), { recursive: true, mode: 0o700 });
      writeFileSync(file(appId, secret), value, { mode: 0o600 });
    },
    async remove(appId, secret) { rmSync(file(appId, secret), { force: true }); },
  };
}

/* As a Databricks App: a workspace secret scope the studio's service
   principal may write (one key per app and purpose). */
function scopeSecrets(scope: string, keyFormat: string): SecretStore {
  const key = (appId: string, secret: string) => keyFormat.replace("{app}", safe(appId)).replace("{secret}", safe(secret));
  let listed: { at: number; keys: Set<string> } | null = null;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${needHost()}${path}`, { method, headers: { authorization: `Bearer ${await serviceToken()}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const out: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e: any = new Error(`The secret scope ${scope} refused (${res.status}): ${out.message ?? out.error_code ?? "no reason given"}`);
      e.status = res.status;
      e.code = out.error_code;
      throw e;
    }
    return out;
  };
  const keys = async () => {
    if (listed && Date.now() - listed.at < 15_000) return listed.keys;
    const out = await call("GET", `/api/2.0/secrets/list?scope=${encodeURIComponent(scope)}`);
    listed = { at: Date.now(), keys: new Set((out.secrets ?? []).map((s: any) => s.key)) };
    return listed.keys;
  };
  return {
    provider: "databricks.secret-scope",
    where: `the workspace secret scope ${scope}`,
    async has(appId, secret) { return (await keys()).has(key(appId, secret)); },
    async get(appId, secret) {
      try {
        const out = await call("GET", `/api/2.0/secrets/get?scope=${encodeURIComponent(scope)}&key=${encodeURIComponent(key(appId, secret))}`);
        return out.value == null ? null : Buffer.from(out.value, "base64").toString("utf8");
      } catch (e: any) {
        if (e.status === 404 || e.code === "RESOURCE_DOES_NOT_EXIST") return null;
        throw e;
      }
    },
    async put(appId, secret, value) {
      await call("POST", "/api/2.0/secrets/put", { scope, key: key(appId, secret), string_value: value });
      listed = null;
    },
    async remove(appId, secret) {
      await call("POST", "/api/2.0/secrets/delete", { scope, key: key(appId, secret) }).catch((e: any) => { if (e.status !== 404 && e.code !== "RESOURCE_DOES_NOT_EXIST") throw e; });
      listed = null;
    },
  };
}

let store: SecretStore | null = null;
export function secretStore(): SecretStore {
  if (store) return store;
  const b = binding("secrets");
  if (b?.provider === "databricks.secret-scope") {
    const scope = process.env.STUDIO_SECRET_SCOPE ?? String(b.settings.defaultScope ?? "uxstudio-apps");
    store = scopeSecrets(scope, String(b.settings.key ?? "{app}--{secret}"));
  } else store = fileSecrets();
  return store;
}

/* For tests: forget the chosen store (e.g. after changing STUDIO_DATA_DIR). */
export const resetSecretStore = () => { store = null; };

/* Which of an app's secrets are set, by purpose (never their values). */
export async function secretsSet(appId: string, purposes: string[]) {
  const s = secretStore();
  const out: Record<string, boolean | null> = {};
  for (const p of purposes) out[p] = await s.has(appId, p).catch(() => null);
  return out;
}

/* Everything a deleted app kept on this machine (file secrets only; a scope's keys are removed one by one). */
export async function forgetSecrets(appId: string, purposes: string[]) {
  const s = secretStore();
  for (const p of purposes) await s.remove(appId, p).catch(() => {});
  const dir = join(dataDir(), "secrets", safe(appId));
  if (s.provider === "uxbs.file-secrets" && existsSync(dir) && !readdirSync(dir).length) rmSync(dir, { recursive: true, force: true });
}

export const sha256 = (v: unknown) => createHash("sha256").update(typeof v === "string" ? v : JSON.stringify(v)).digest("hex");
