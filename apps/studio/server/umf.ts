/* UMF, as the studio server uses it: the SDK (installed by scripts/setup-umf.mjs
   from UMF's GitHub release), one registry carrying UMF's own vocabularies plus
   umf.app and umf.ux, document validation into the studio's verdict, and table
   deployment SQL compiled by UMF from umf.tables declarations. */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import Ajv from "ajv";
import { dirname, join, resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { checkProfile, verdict } from "@ux-builder/app-definition";
import { withTables } from "@ux-builder/app-definition/postgres-tables";
import type { AppDefinition } from "@ux-builder/app-runtime/contract";

const here = dirname(fileURLToPath(import.meta.url));
const SDK_DIR = resolve(process.env.UMF_SDK_DIR ?? join(here, "..", ".umf"));

export type Diagnostic = { code: string; path: string; message: string; severity: "error" | "warning" };
export type Verdict = ReturnType<typeof verdict>;
type Validation = { valid: boolean; complete: boolean; diagnostics: Diagnostic[] };

/* UMF runs in its own thread (umf-worker.ts); this side keeps the caches and
   speaks to it by message. */
type UmfWorker = { call(msg: Record<string, unknown>): Promise<any>; version: string };
let worker: UmfWorker | null = null;
let starting: Promise<UmfWorker> | null = null;

export function loadUmf() {
  if (worker) return Promise.resolve(worker);
  return (starting ??= new Promise<UmfWorker>((resolve, reject) => {
    const w = new Worker(new URL("./umf-worker.mjs", import.meta.url), { workerData: { sdkDir: SDK_DIR }, execArgv: [] });
    // Referenced while it starts or has calls in flight, so a script waiting on
    // UMF stays alive; unreferenced when idle, so it never keeps a process running.
    const pending = new Map<number, (r: any) => void>();
    let seq = 0;
    w.on("message", (m: any) => {
      if ("ready" in m) {
        if (!m.ready) return reject(new Error(m.error));
        worker = {
          version: m.version,
          call: (msg) => new Promise((res) => {
            const id = ++seq;
            if (pending.size === 0) w.ref();
            pending.set(id, res);
            w.postMessage({ ...msg, id });
          }),
        };
        w.unref();
        return resolve(worker);
      }
      pending.get(m.id)?.(m);
      pending.delete(m.id);
      if (pending.size === 0) w.unref();
    });
    w.on("error", reject);
    w.on("exit", (code) => { if (!worker) reject(new Error(`UMF's worker exited (${code}) before it was ready`)); });
  }));
}

const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const verdicts = new Map<string, Verdict>();
const actionValidations = new Map<string, Validation>();

async function validateIn(op: "validate" | "validateActions" | "validateBatten", doc: unknown): Promise<Validation> {
  const umf = await loadUmf();
  const r = await umf.call({ op, doc });
  return r.ok ? r.value : { valid: false, complete: false, diagnostics: [{ ...r.error, severity: "error" }] };
}

/* Validate an app definition: app profile 0.1, then UMF (core, umf.app, umf.ux,
   and umf.actions). Verdicts are cached by the definition's content. */
export async function validateDefinition(doc: AppDefinition): Promise<Verdict> {
  const key = hash(doc);
  const cached = verdicts.get(key);
  if (cached) return cached;
  const profile = checkProfile(doc);
  const actionsDoc = { umf: doc.umf, id: "app-actions", vocabularies: { "umf.actions": doc.vocabularies["umf.actions"] }, modules: doc.modules };
  const akey = hash(actionsDoc);
  const hasActions = doc.modules.some((m: any) => (m.extensions?.["umf.actions"]?.actions ?? []).length > 0);
  const [main, actions] = await Promise.all([
    // Pass 1: core, umf.app and umf.ux (umf.actions is pass 2, so its "unknown here" notice is not a finding).
    validateIn("validate", doc).then((v) => ({ ...v, diagnostics: v.diagnostics.filter((d) => !(d.code === "UNKNOWN_EXTENSION" && d.path === "/vocabularies/umf.actions")) })),
    // Pass 2: UMF's umf.actions validator, on the records and actions only, once per change to them.
    actionValidations.get(akey) ?? (hasActions ? validateIn("validateActions", actionsDoc).then((v) => (actionValidations.set(akey, v), v)) : Promise.resolve({ valid: true, complete: true, diagnostics: [] as Diagnostic[] })),
  ]);
  const combined = {
    valid: main.valid && actions.valid,
    complete: main.complete && actions.complete,
    diagnostics: [...main.diagnostics, ...actions.diagnostics.filter((d) => !main.diagnostics.some((m) => m.code === d.code && m.path === d.path))],
  };
  const result = verdict({ ...combined, diagnostics: withAllowedValues(doc, combined.diagnostics) }, profile);
  verdicts.set(key, result);
  return result;
}

/* UMF says only "must be equal to one of the allowed values" when an extension's value is
   not one its vocabulary allows. The vocabulary's own schema, checked here, names them, so
   whoever reads the message (a person or the App Expert) can pick one without guessing. */
const require = createRequire(import.meta.url);
const ajv = new Ajv({ allErrors: true, strict: false, validateSchema: false });
const extensionChecks = new Map<string, ReturnType<typeof ajv.compile> | null>();
function extensionCheck(id: string) {
  if (!extensionChecks.has(id)) {
    let check: ReturnType<typeof ajv.compile> | null = null;
    try {
      const file = require.resolve(`@ux-builder/app-definition/vocabularies/${id}.0.1.0.json`);
      const { schema } = JSON.parse(readFileSync(file, "utf8"));
      const { $schema: _ignored, ...rest } = schema;
      check = ajv.compile(rest);
    } catch { check = null; }
    extensionChecks.set(id, check);
  }
  return extensionChecks.get(id) ?? null;
}
function withAllowedValues(doc: AppDefinition, diagnostics: Diagnostic[]): Diagnostic[] {
  const vague = (d: Diagnostic) => d.code === "EXTENSION_STRUCTURE" && /allowed values$/.test(d.message) && d.path.startsWith("/extensions/");
  if (!diagnostics.some(vague)) return diagnostics;
  const allowed = new Map<string, unknown[]>();
  for (const id of new Set(diagnostics.filter(vague).map((d) => d.path.split("/")[2]))) {
    const check = extensionCheck(id);
    if (!check || check((doc.extensions as Record<string, unknown>)?.[id])) continue;
    for (const e of check.errors ?? []) if (e.keyword === "enum") allowed.set(`/extensions/${id}${e.instancePath}`, (e.params as { allowedValues: unknown[] }).allowedValues);
  }
  return diagnostics.map((d) => (vague(d) && allowed.has(d.path) ? { ...d, message: `${d.message}: ${allowed.get(d.path)!.map((v) => JSON.stringify(v)).join(", ")}` } : d));
}

/* Validate a Batten document (batten.application, batten.host or
   batten.environment) with UMF, against the packages Batten publishes. */
export async function validateBattenDocument(doc: unknown): Promise<Validation> {
  return validateIn("validateBatten", doc);
}

export { withTables };

export type Deployment = { schema: string; roles: string[]; steps: Array<{ id: string; kind: string; sql: string }>; digest: string };

/** The name of one of a schema's roles (owner, person, batch), as UMF's policies name them. */
export const roleName = (schema: string, s: string) => `${schema}_${s}`.slice(0, 63);

const deployments = new Map<string, Deployment>();

/* UMF's table compiler is CPU-heavy; a definition's deployment never changes, so
   compile it once (when the version is saved) and serve that afterwards. */
export async function compileDeployment(doc: AppDefinition, schema: string): Promise<Deployment> {
  const key = `${schema}:${hash([doc.modules, doc.extensions?.["umf.app"]?.foreignKeys, doc.extensions?.["umf.app"]?.sources])}`;
  const cached = deployments.get(key);
  if (cached) return cached;
  const result = await compileDeploymentUncached(doc, schema);
  deployments.set(key, result);
  return result;
}

async function compileDeploymentUncached(doc: AppDefinition, schema: string): Promise<Deployment> {
  const umf = await loadUmf();
  const physical = withTables(doc);
  // Every record reads the data catalog: nothing to deploy but the schema.
  if (!physical.modules[0].elements.some((e: any) => e.kind === "record")) return { schema, roles: [], steps: [], digest: "catalog-only" };
  const role = (s: string) => roleName(schema, s);
  const configuration = { module: physical.modules[0].id, schema, ownerRole: role("owner"), personRole: role("person"), batchRole: role("batch"), groupRoles: {} };
  const reply = await umf.call({ op: "compile", text: JSON.stringify(physical), configuration });
  if (!reply.ok) throw Object.assign(new Error(`UMF could not compile the table deployment: ${reply.error.message}`), { code: "DEPLOYMENT_BLOCKED" });
  const result = reply.value;
  if (result.status !== "compiled") {
    const why = (result.diagnostics ?? []).map((d: any) => `${d.code ?? ""} ${d.path ?? ""} ${d.message ?? ""}`.trim()).join("; ");
    throw Object.assign(new Error(`UMF could not compile the table deployment: ${why}`), { code: "DEPLOYMENT_BLOCKED", diagnostics: result.diagnostics });
  }
  return {
    schema,
    roles: [configuration.ownerRole, configuration.personRole, configuration.batchRole],
    steps: result.bundle.steps.map((s: any) => ({ id: s.id, kind: s.kind, sql: s.sql })),
    digest: result.bundle.bundleDigest,
  };
}
