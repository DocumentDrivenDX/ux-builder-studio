/* Releases: what an app's people use, apart from what its builders are changing.

   The builder works on the draft: the current definition, previewed on sample
   data. Publishing makes a release: a fixed copy of one version, whose data
   model is applied to the app's live data by a migration that keeps every row
   (migrate.ts). Releases are numbered 1, 2, 3…, and kept under the app's
   folder as releases/<n>.json with releases.json listing them.

   Three channels say which release people get:
     alpha  the release groups' alpha people (and the app's editors);
     beta   the beta people, and the alpha people when alpha has no release;
     ga     everyone the app is shared with.
   A person gets the first channel open to them that has a release, so a new
   release can go to alpha, then be promoted to beta and GA. Every channel
   shares the one live schema: migrations only add, so an older release on GA
   keeps working beside a newer one on alpha.

   Which release each channel gives, and who is in the alpha and beta groups,
   are kept on the studio's Batten host (records app_release, release_channel
   and release_group_member, deploy/studio-records.mjs) and changed there by the
   browser (src/releases.ts). Publishing is still this server's (it moves the
   live data): it registers each release there and puts it on the channel the
   publisher chose, as the studio. It reads the rest (records.ts) to work out
   who gets which release. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "./files.js";
import { dirname, join } from "node:path";
import { connectorHandlers, indexDefinition, runChecks } from "@ux-builder/app-definition";
import type { AppDefinition } from "@ux-builder/app-runtime/contract";
import { AppError, dirOf, emitChange, getApp, serialized } from "./apps.js";
import { canEdit, canUse, matches, type AppAccess, type Principal } from "./access.js";
import { database, forgetSchema, liveSchemaFor } from "./db.js";
import { applyMigration, planMigration, type Plan } from "./migrate.js";
import { DataStepRefused, dataStepsOf, madeDataSteps, makeDataSteps, type DataStepResult } from "./data-steps.js";
import { compileDeployment } from "./umf.js";
import type { User } from "./auth.js";
import { designBlocks, designCheck, designChecked, type DesignCheck } from "./design-check.js";
import { appNeeds, hostFacts, type NeedsManifest } from "./needs.js";
import { recordsInUse, rowsOf, serverChange } from "./records.js";

export type Channel = "alpha" | "beta" | "ga";
export const CHANNELS: Channel[] = ["alpha", "beta", "ga"];
export const CHANNEL_LABEL: Record<Channel, string> = { alpha: "Alpha", beta: "Beta", ga: "GA" };
export type Release = { release: number; version: number; at: string; by: string; note: string; digest: string; changes: string[]; warnings: string[]; dataSteps?: DataStepResult[] };
export type ReleaseGroups = { alpha: Principal[]; beta: Principal[] };
export type ReleaseState = { releases: Release[]; channels: Record<Channel, number | null>; groups: ReleaseGroups };

const EMPTY: ReleaseState = { releases: [], channels: { alpha: null, beta: null, ga: null }, groups: { alpha: [], beta: [] } };
const stateFile = (id: string) => join(dirOf(id), "releases.json");
const releaseFile = (id: string, n: number) => join(dirOf(id), "releases", `${String(n).padStart(4, "0")}.json`);
const write = (file: string, value: unknown) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2));
};

/* The releases this server published (its file), with their channels and groups as
   the studio's Batten host keeps them; without a records host, as the file says. */
function readFile(id: string): ReleaseState {
  const f = stateFile(id);
  if (!existsSync(f)) return structuredClone(EMPTY);
  const s = JSON.parse(readFileSync(f, "utf8"));
  return { releases: s.releases ?? [], channels: { ...EMPTY.channels, ...(s.channels ?? {}) }, groups: { ...EMPTY.groups, ...(s.groups ?? {}) } };
}
export function readReleases(id: string): ReleaseState {
  const state = readFile(id);
  if (!recordsInUse()) return state;
  const channels = { ...EMPTY.channels };
  for (const r of rowsOf("release_channel")) if (r.app === id && CHANNELS.includes(r.channel)) channels[r.channel as Channel] = Number(r.number);
  const groups: ReleaseGroups = { alpha: [], beta: [] };
  for (const r of rowsOf("release_group_member")) if (r.app === id && (r.channel === "alpha" || r.channel === "beta")) groups[r.channel as "alpha" | "beta"].push(String(r.principal));
  return { releases: state.releases, channels, groups };
}

/* A release on Batten: registered, then on the channel the publisher chose. */
async function registerRelease(id: string, r: Release, channel: Channel | null) {
  if (!recordsInUse()) return;
  const key = `${id}:${r.release}`;
  if (!rowsOf("app_release").some((x) => x.id === key)) await serverChange("register-release", { id: key, app: id, number: r.release, version: r.version, at: r.at });
  if (!channel) return;
  const on = rowsOf("release_channel").find((x) => x.app === id && x.channel === channel);
  if (on) await serverChange("move-channel", { target: String(on.id), number: r.release });
  else await serverChange("put-channel", { id: `${id}:${channel}`, app: id, channel, number: r.release });
}

/* Once, each registered app's releases, channels and release groups, from its
   releases.json (which keeps the releases this server published; the channels and
   groups there are no longer read). */
export async function importReleases(appIds: string[], valid: (p: string) => boolean) {
  if (!recordsInUse()) return;
  const registered = new Set(rowsOf("app").map((r) => String(r.id)));
  const known = new Set(rowsOf("app_release").map((r) => String(r.app)));
  for (const id of appIds) {
    if (!registered.has(id) || known.has(id)) continue;
    const file = readFile(id);
    if (!file.releases.length) continue;
    for (const r of file.releases) await registerRelease(id, r, null);
    for (const c of CHANNELS) {
      const n = file.channels[c];
      if (n != null && file.releases.some((r) => r.release === n)) await serverChange("put-channel", { id: `${id}:${c}`, app: id, channel: c, number: n });
    }
    for (const c of ["alpha", "beta"] as const) {
      for (const p of new Set(file.groups[c])) if (valid(p)) await serverChange("add-release-group-member", { id: crypto.randomUUID(), app: id, channel: c, principal: p });
    }
  }
}

export const isPublished = (id: string) => readReleases(id).releases.length > 0;

export function releaseDefinition(id: string, n: number): AppDefinition {
  const f = releaseFile(id, n);
  if (!existsSync(f)) throw new AppError(404, "RELEASE_NOT_FOUND", `App ${id} has no release ${n}`);
  return JSON.parse(readFileSync(f, "utf8"));
}

/* ---------- publishing ---------- */

export type ReleasePlan = {
  version: number;
  /** The draft is the latest release already. */
  upToDate: boolean;
  latest: Release | null;
  /** Why the draft cannot be published as it is. */
  blocked: string[];
  /** The draft's checks, run on its sample data. */
  checks: { ran: number; passed: number; failed: number; failing: Array<{ id: string; title: string; message: string }> };
  /** ux-builder's audit of the app's screens; still running, it says so, and publishing waits for it. */
  design: DesignCheck;
  /** What the app needs from this host, and whether each is ready. */
  needs: NeedsManifest;
  migration: Pick<Plan, "schema" | "first" | "changes" | "warnings" | "blocked"> & { statements: Array<{ sql: string; why: string }> };
  /** The data steps publishing will make on the live data, with the rows each would change (tried and undone). */
  dataSteps: Array<{ id: string; name: string; why?: string; changes: number | null }>;
};

async function plan(id: string) {
  const { definition, verdict, version } = await getApp(id);
  const blocked: string[] = [];
  if (!verdict.valid) blocked.push(`Version ${version} has ${verdict.errors.length} problem${verdict.errors.length === 1 ? "" : "s"}: fix them (Check and publish, Rules) before publishing`);
  else if (!verdict.renderable) blocked.push(`Version ${version} cannot render: fix it before publishing`);
  // Every check must pass, and every required need be ready on this host.
  const run = await runChecks(definition, { handlers: connectorHandlers({ mode: "sample" }) });
  const failing = (run.checks as any[]).filter((c: any) => !c.ok).map((c: any) => ({ id: c.id, title: c.title, message: c.steps.at(-1)?.message ?? "It failed" }));
  if (failing.length) blocked.push(`${failing.length} of ${run.ran} check${run.ran === 1 ? "" : "s"} fail${failing.length === 1 ? "s" : ""}: ${failing.map((f: any) => f.title).join("; ")}`);
  const needs = await appNeeds(definition, await hostFacts());
  if (!needs.ready) blocked.push(`This host is missing what the app needs: ${needs.missing.join("; ")}`);
  const db = await database();
  const deployment = await compileDeployment(definition, liveSchemaFor(id));
  const migration = await planMigration(db, deployment);
  const made = await madeDataSteps(db, migration.schema);
  const pending = dataStepsOf(definition).filter((d) => !made.has(d.id));
  return { definition, version, blocked: [...blocked, ...migration.blocked], migration, pending, checks: { ran: run.ran, passed: run.passed, failed: run.failed, failing }, needs };
}

/* Move the live data to the plan's release, with its data steps, in one
   transaction; a dry run does it all and undoes it (the plan's preview). */
async function migrate(p: Awaited<ReturnType<typeof plan>>, n: number, by: string, dryRun = false) {
  return applyMigration(await database(), p.migration, n, {
    dryRun,
    then: (tx) => makeDataSteps(tx, { doc: p.definition, schema: p.migration.schema, release: n, actor: { email: by, name: by, roles: [] }, first: p.migration.first }),
  });
}

/* What publishing would do now. Serialized with publishing, since it tries the data steps on the live data. */
export function planRelease(id: string, by = "release-plan"): Promise<ReleasePlan> {
  return serialized(id, () => planNow(id, by));
}

/* The backlog says what the app is for and where it stands; it changes nothing
   the app does, so a draft that differs from the latest release only in its
   backlog has nothing to publish. */
function sameButBacklog(id: string, release: number, draft: AppDefinition) {
  const strip = (doc: any) => {
    const d = structuredClone(doc);
    if (d?.extensions?.["umf.app"]) delete d.extensions["umf.app"].backlog;
    return JSON.stringify(d);
  };
  try {
    return strip(releaseDefinition(id, release)) === strip(draft);
  } catch {
    return false;
  }
}

/** The draft is the latest release (or differs from it only in its backlog): there is nothing new to publish. */
export const draftIsReleased = (id: string, latest: Release, version: number, draft: AppDefinition) =>
  latest.version === version || sameButBacklog(id, latest.release, draft);

async function planNow(id: string, by: string): Promise<ReleasePlan> {
  const p = await plan(id);
  const design = designCheck(p.definition, () => emitChange(id, p.version, "design"));
  const latest = readReleases(id).releases.at(-1) ?? null;
  const { schema, first, changes, warnings, blocked, statements } = p.migration;
  const blockedNow = [...p.blocked, ...designBlocks(design)];
  let dataSteps: ReleasePlan["dataSteps"] = p.pending.map((d) => ({ id: d.id, name: d.name ?? d.id, ...(d.why ? { why: d.why } : {}), changes: first ? 0 : null }));
  // Try the data steps on the live data, then undo them: how many rows each changes, or why one can't be made.
  if (p.pending.length && !first && !p.migration.blocked.length) {
    try {
      const tried = (await migrate(p, (latest?.release ?? 0) + 1, by, true)).then ?? [];
      dataSteps = dataSteps.map((d) => ({ ...d, changes: tried.find((t) => t.id === d.id)?.changed ?? 0 }));
    } catch (e: any) {
      blockedNow.push(e instanceof DataStepRefused ? e.message : `Trying this release on the live data failed, so it can't be published: ${e?.message ?? e}`);
    }
  }
  return { version: p.version, upToDate: !!latest && draftIsReleased(id, latest, p.version, p.definition), latest, blocked: blockedNow, checks: p.checks, design, needs: p.needs, migration: { schema, first, changes, warnings, blocked, statements: statements.map(({ sql, why }) => ({ sql, why })) }, dataSteps };
}

export function publish(id: string, { by, note = "", channel = "alpha" }: { by: string; note?: string; channel?: Channel }) {
  if (!CHANNELS.includes(channel)) throw new AppError(400, "CHANNEL_UNKNOWN", `There is no channel ${channel}; use alpha, beta or ga`);
  return serialized(id, async () => {
    const p = await plan(id);
    if (!p.blocked.length) p.blocked.push(...designBlocks(await designChecked(p.definition)));
    if (p.blocked.length) throw new AppError(422, "RELEASE_BLOCKED", `Version ${p.version} can't be published: ${p.blocked.join(" ")}`, { blocked: p.blocked });
    const state = readReleases(id);
    const n = (state.releases.at(-1)?.release ?? 0) + 1;
    const { warnings, then: made } = await migrate(p, n, by).catch((e: any) => {
      if (e instanceof DataStepRefused) throw new AppError(422, "DATA_STEP_REFUSED", `${e.message}, so nothing was published`);
      throw new AppError(422, e?.code === "MIGRATION_BLOCKED" ? "RELEASE_BLOCKED" : "MIGRATION_FAILED", `The live data could not be moved to version ${p.version}, so nothing was published: ${e?.message ?? e}`);
    });
    forgetSchema(p.migration.schema);
    write(releaseFile(id, n), p.definition);
    const release: Release = { release: n, version: p.version, at: new Date().toISOString(), by, note: String(note).slice(0, 500), digest: p.migration.digest, changes: p.migration.changes, warnings, ...(made?.length ? { dataSteps: made } : {}) };
    const file = readFile(id);
    write(stateFile(id), { ...file, releases: [...file.releases, release], ...(recordsInUse() ? {} : { channels: { ...file.channels, [channel]: n } }) });
    await registerRelease(id, release, channel);
    emitChange(id, p.version, "release");
    return { release, state: readReleases(id) };
  });
}

/* Moving releases between channels and choosing the release groups are the browser's,
   on Batten (src/releases.ts). */

/* ---------- who gets which release ---------- */

export function channelsOpenTo(user: User, access: AppAccess, state: ReleaseState): Channel[] {
  if (!access.owner) return []; // closed, to its release groups too
  const inAlpha = canEdit(user, access) || state.groups.alpha.some((p) => matches(user, p));
  const inBeta = inAlpha || state.groups.beta.some((p) => matches(user, p));
  const inGa = inBeta || canUse(user, access);
  return CHANNELS.filter((c) => (c === "alpha" ? inAlpha : c === "beta" ? inBeta : inGa));
}

/* The release this person gets, if any. */
export function releaseFor(user: User, access: AppAccess, state: ReleaseState): { channel: Channel; release: number } | null {
  for (const c of channelsOpenTo(user, access, state)) {
    const r = state.channels[c];
    if (r != null) return { channel: c, release: r };
  }
  return null;
}

/* May this person use the app at all: shared with them, or in a release group. */
export const inAudience = (user: User, access: AppAccess, state: ReleaseState) => channelsOpenTo(user, access, state).length > 0;

/* ---------- people on live data ---------- */

/* The roles a person has in a released app: those whose groups (in the
   definition) include one of theirs, and those the owner gave them in the
   studio. Union, so two roles give what either allows. */
export function liveRoles(user: User, doc: AppDefinition, access: AppAccess): string[] {
  const declared: Array<{ id: string; groups?: string[] }> = doc.extensions?.["umf.app"]?.roles ?? [];
  const out = new Set<string>();
  for (const r of declared) {
    if ((r.groups ?? []).some((g) => g === "*" || user.groups.includes(g))) out.add(r.id);
    if ((access.roles?.[r.id] ?? []).some((p) => matches(user, p))) out.add(r.id);
  }
  return [...out];
}

/* The person's own row in the app's identity record (its person record), by
   email: the key the app's rules use as user.key. */
export function identityRecord(doc: AppDefinition) {
  const idx = indexDefinition(doc);
  const ref = idx.app.identity?.record;
  const rec = ref ? idx.record(ref) : null;
  if (!rec) return null;
  const email = rec.fields.find((f: any) => f.name === "email") ?? rec.fields.find((f: any) => /email/i.test(f.name));
  return email ? { record: rec.id, emailField: email.name as string, keyName: rec.keyName as string } : null;
}
