/* The studio's library: things made once and used in many apps.

   An item has a kind, an owner scope and versions:
   - kinds: a brand kit (an organisation's look, as DTCG design tokens), a
     connection to another service (umf.connect: its address, how it signs in
     and its operations, with the secrets it needs declared but never their
     values), and a message channel (umf.app: its templates);
   - scope: someone's own ("personal"), a team's, or the organisation's. A
     brand an app made for itself is the app's ("app") and stays out of the
     library until someone saves it there;
   - versions: an item changes by a new version, never in place. An app wears
     a brand kit at a version (umf.ux look.brandKitVersion), so a release keeps
     its look when the kit moves on; the app is offered the newer one.

   Sharing is a step of its own: saving an item to the library makes it the
   person's own; moving it to a team or the organisation shares it. Using it
   in an app shares nothing.

   Who may do what (account.ts for teams and admins):
   - see and use: its owner; a team's members; everyone, for the
     organisation's; an app's editors, for its own kit. Anyone else has a
     brand kit only at the versions the apps they use wear (assetFor);
   - change (new version, rename, move, remove): its owner; a team's
     builders; the organisation's admins; an app's editors, for its own kit.
   An item in use by an app (its draft or a release) can't be removed.

   Kept in the studio's data folder (library/<id>.json). Kits made before the
   library had owners move in once, as the organisation's. */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir, mkdirSync, renameSync, rmSync, writeFileSync } from "./files.js";
import { getTeam, isAdmin, isSolo, mayBuildIn, teamRole } from "./account.js";
import { readAccess } from "./access.js";
import { AppError, listApps } from "./apps.js";
import { readReleases, releaseDefinition } from "./releases.js";
import type { User } from "./auth.js";

export type AssetKind = "brand-kit" | "connection" | "channel";
export const ASSET_KINDS: AssetKind[] = ["brand-kit", "connection", "channel"];
export type Scope = { kind: "personal"; owner: string } | { kind: "team"; team: string } | { kind: "organisation" } | { kind: "app"; app: string };
export type AssetVersion = { version: number; at: string; by: string; note?: string; hash: string; content: any };
export type Asset = {
  id: string;
  kind: AssetKind;
  name: string;
  description: string;
  scope: Scope;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  /** Where it came from: the app it was made in, if any. */
  madeIn?: { app: string; name: string } | null;
  versions: AssetVersion[];
};
/** What the library asks of the studio about apps: who may use or change one, and who is shown its draft, or a release of it. */
export type AppRights = { canUseApp(u: User, appId: string): boolean; canEditApp(u: User, appId: string): boolean; isShown(u: User, appId: string, release?: number): boolean };

const ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
const dir = () => join(dataDir(), "library");
const fileOf = (id: string) => { if (!ID.test(id)) throw new AppError(400, "ASSET_ID", `Invalid library id ${id}`); return join(dir(), `${id}.json`); };
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "item";

/* A stable hash of an item's content: the same content, whatever its key order, is the same version. */
const stable = (v: unknown): unknown => Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, stable((v as any)[k])])) : v;
export const hashOf = (content: unknown) => createHash("sha256").update(JSON.stringify(stable(content))).digest("hex").slice(0, 16);

function save(a: Asset) {
  mkdirSync(dir(), { recursive: true });
  const f = fileOf(a.id);
  const tmp = `${f}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(a, null, 2));
  renameSync(tmp, f);
}
const readFile = (f: string): Asset | null => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };

/* ---------- moving the old brand kit library in ---------- */

let migrated = false;
function migrate() {
  if (migrated) return;
  migrated = true;
  const old = join(dataDir(), "brand", "kits");
  if (!existsSync(old)) return;
  for (const f of readdirSync(old).filter((x) => x.endsWith(".json"))) {
    const kit = readFile(join(old, f)) as any;
    if (!kit?.id || !ID.test(kit.id) || existsSync(fileOf(kit.id))) continue;
    const { id, name, createdAt, ...content } = kit;
    // Kits from before owners: the organisation's, so every app that wears one still finds it, and an admin can tidy them.
    save({ id, kind: "brand-kit", name: String(name ?? id), description: "Kept before the library had owners", scope: isSolo() ? { kind: "personal", owner: "" } : { kind: "organisation" }, createdAt, createdBy: "", updatedAt: createdAt, madeIn: null, versions: [{ version: 1, at: createdAt, by: "", hash: hashOf(content), content }] });
  }
  for (const f of readdirSync(old).filter((x) => x.endsWith(".json"))) rmSync(join(old, f));
}

/* ---------- reading ---------- */

export function allAssets(): Asset[] {
  migrate();
  if (!existsSync(dir())) return [];
  return readdirSync(dir()).filter((f) => f.endsWith(".json")).map((f) => readFile(join(dir(), f))).filter((a): a is Asset => !!a)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
export function getAsset(id: string): Asset | null {
  migrate();
  if (!ID.test(id)) return null;
  const f = fileOf(id);
  return existsSync(f) ? readFile(f) : null;
}
export const latest = (a: Asset) => a.versions[a.versions.length - 1];
export function versionOf(a: Asset, version?: number | null): AssetVersion {
  const v = version == null ? latest(a) : a.versions.find((x) => x.version === Number(version));
  if (!v) throw new AppError(404, "ASSET_VERSION_NOT_FOUND", `${a.name} has no version ${version}; it has ${a.versions.map((x) => x.version).join(", ")}`);
  return v;
}
/* ---------- who may do what ---------- */

const mine = (u: User, owner: string) => u.solo ? true : !!owner && owner.toLowerCase() === u.email.toLowerCase();

export function mayRead(u: User, a: Asset, apps: AppRights): boolean {
  switch (a.scope.kind) {
    case "personal": return mine(u, a.scope.owner) || (!a.scope.owner && isAdmin(u));
    case "team": return !!teamRole(u, a.scope.team) || isAdmin(u);
    case "organisation": return true;
    case "app": return apps.canEditApp(u, a.scope.app);
  }
}
export function mayChange(u: User, a: Asset, apps: AppRights): boolean {
  switch (a.scope.kind) {
    case "personal": return u.builder && (mine(u, a.scope.owner) || (!a.scope.owner && isAdmin(u)));
    case "team": return mayBuildIn(u, a.scope.team) || isAdmin(u);
    case "organisation": return isAdmin(u);
    case "app": return apps.canEditApp(u, a.scope.app);
  }
}

/* Every app whose draft, or one of whose releases, wears the kit (at which version). */
export type UsedBy = Array<{ id: string; name: string; version: number | null; release?: number }>;
export function kitUsage(apps: AppRights, id: string): UsedBy {
  const out: UsedBy = [];
  for (const a of listApps() as any[]) {
    if (a.brandKit === id) out.push({ id: a.id, name: a.name, version: a.brandKitVersion ?? null });
    for (const r of readReleases(a.id).releases) {
      let look: any = null;
      try { look = releaseDefinition(a.id, r.release).extensions?.["umf.ux"]?.look; } catch { /* a release whose file is gone wears nothing */ }
      if (look?.brandKit === id) out.push({ id: a.id, name: a.name, version: look.brandKitVersion ?? null, release: r.release });
    }
  }
  // A look stored without a version wears the newest one the app's owner may see (what only a group gives them isn't known here).
  const kit = getAsset(id);
  return out.map((x) => {
    if (x.version != null || !kit) return x;
    const email = readAccess(x.id).owner ?? "";
    return { ...x, version: versionsFor({ id: email, name: email, email, groups: [], builder: true, solo: isSolo() }, apps, kit, () => out).at(-1)?.version ?? null };
  });
}
/** The same, of the apps and releases this person is shown: they hear of no others. */
export const usageFor = (u: User, apps: AppRights, id: string) => kitUsage(apps, id).filter((x) => apps.isShown(u, x.id, x.release));

/* Whoever may read an item has every version of it; anyone else, of a brand kit, those worn by an app they are shown. */
function versionsFor(u: User, apps: AppRights, a: Asset, worn: () => UsedBy) {
  if (mayRead(u, a, apps)) return a.versions;
  const shown = a.kind === "brand-kit" ? worn().filter((x) => apps.isShown(u, x.id, x.release)) : [];
  return a.versions.filter((v) => shown.some((x) => x.version === v.version));
}

/** The one way to an item for a person: with the versions they may see and no others, or it isn't there. Where no version is said, theirs is the newest of those. */
export function assetFor(u: User, apps: AppRights, id: string, version?: number | null): Asset {
  const a = getAsset(id);
  const versions = a ? versionsFor(u, apps, a, () => kitUsage(apps, id)) : [];
  if (!a || !versions.length) throw new AppError(404, "ASSET_NOT_FOUND", `There is no library item ${id}`);
  const seen = { ...a, versions, ...(a.madeIn && !apps.canUseApp(u, a.madeIn.app) ? { madeIn: null } : {}) };
  versionOf(seen, version);
  return seen;
}
/** May they dress this app in the look? It keeps the version they see now. `from`: the app it is a variant of, whose own kit it gets a copy of. */
export function checkWear(u: User, apps: AppRights, appId: string, look: { brandKit?: string; brandKitVersion?: number }, from?: string) {
  if (!look.brandKit) return;
  const a = assetFor(u, apps, look.brandKit, look.brandKitVersion);
  if (a.scope.kind === "app" && a.scope.app !== appId && a.scope.app !== from) throw new AppError(403, "BRAND_KIT_DENIED", `${a.name} is another app's own brand; save it to the library to use it in other apps`);
  look.brandKitVersion ??= latest(a).version;
}
/** May they put something in this scope (make it there, or move it there)? */
export function mayPlace(u: User, s: Scope, apps: AppRights): boolean {
  switch (s.kind) {
    case "personal": return u.builder && mine(u, s.owner);
    case "team": return !!getTeam(s.team) && (mayBuildIn(u, s.team) || isAdmin(u));
    case "organisation": return isAdmin(u);
    case "app": return apps.canEditApp(u, s.app);
  }
}

export function scopeLabel(s: Scope): string {
  switch (s.kind) {
    case "personal": return s.owner ? `Personal (${s.owner})` : "Personal";
    case "team": return `Team: ${getTeam(s.team)?.name ?? s.team}`;
    case "organisation": return "Organisation";
    case "app": return `This app's own (${s.app})`;
  }
}

export function parseScope(u: User, raw: unknown): Scope {
  const r = (raw ?? {}) as any;
  if (r.kind === "personal") return { kind: "personal", owner: u.solo ? "" : u.email };
  if (r.kind === "team" && typeof r.team === "string") {
    if (!getTeam(r.team)) throw new AppError(404, "TEAM_NOT_FOUND", `There is no team ${r.team}`);
    return { kind: "team", team: r.team };
  }
  if (r.kind === "organisation") return { kind: "organisation" };
  if (r.kind === "app" && typeof r.app === "string") return { kind: "app", app: r.app };
  throw new AppError(400, "SCOPE_REQUIRED", "Say where it goes: personal, a team ({kind: \"team\", team}) or the organisation");
}

/* ---------- changing ---------- */

const why = (s: Scope) => s.kind === "organisation" ? "Only the organisation's admins may put things in its library"
  : s.kind === "team" ? `Only ${getTeam(s.team)?.name ?? s.team}'s builders and admins may put things in its library`
  : s.kind === "app" ? "Only the app's editors may change its own brand" : "Only studio builders keep things in a library";

export function createAsset(u: User, apps: AppRights, input: { kind: AssetKind; name: string; description?: string; scope: Scope; content: unknown; madeIn?: { app: string; name: string } | null; note?: string }): { asset: Asset; existing: boolean } {
  if (!ASSET_KINDS.includes(input.kind)) throw new AppError(400, "ASSET_KIND", `A library item is one of ${ASSET_KINDS.join(", ")}`);
  if (!mayPlace(u, input.scope, apps)) throw new AppError(403, "LIBRARY_DENIED", why(input.scope));
  const name = String(input.name ?? "").trim();
  if (!name) throw new AppError(400, "NAME_REQUIRED", "Give it a name");
  const hash = hashOf(input.content);
  // The same thing kept twice in one place is one item.
  const same = allAssets().find((a) => a.kind === input.kind && JSON.stringify(a.scope) === JSON.stringify(input.scope) && latest(a).hash === hash);
  if (same) return { asset: same, existing: true };
  let id = slug(name);
  for (let n = 2; getAsset(id); n++) id = `${slug(name)}-${n}`;
  const at = new Date().toISOString();
  const asset: Asset = { id, kind: input.kind, name, description: String(input.description ?? "").trim(), scope: input.scope, createdAt: at, createdBy: u.email, updatedAt: at, madeIn: input.madeIn ?? null, versions: [{ version: 1, at, by: u.email, ...(input.note ? { note: input.note } : {}), hash, content: input.content }] };
  save(asset);
  return { asset, existing: false };
}

const changeable = (u: User, apps: AppRights, id: string) => {
  const name = assetFor(u, apps, id).name, a = getAsset(id)!;
  if (!mayChange(u, a, apps)) throw new AppError(403, "LIBRARY_DENIED", `You may use ${name}, but not change it`);
  return a;
};

export function addVersion(u: User, apps: AppRights, id: string, content: unknown, note?: string): { asset: Asset; version: AssetVersion; existing: boolean } {
  const a = changeable(u, apps, id);
  const hash = hashOf(content);
  if (latest(a).hash === hash) return { asset: a, version: latest(a), existing: true };
  const at = new Date().toISOString();
  const v: AssetVersion = { version: latest(a).version + 1, at, by: u.email, ...(note ? { note } : {}), hash, content };
  const next = { ...a, updatedAt: at, versions: [...a.versions, v] };
  save(next);
  return { asset: next, version: v, existing: false };
}

export function changeAsset(u: User, apps: AppRights, id: string, change: { name?: unknown; description?: unknown; scope?: Scope }): Asset {
  const a = changeable(u, apps, id);
  const next: Asset = { ...a, updatedAt: new Date().toISOString() };
  if (change.name !== undefined) {
    const n = String(change.name).trim();
    if (!n) throw new AppError(400, "NAME_REQUIRED", "Give it a name");
    next.name = n;
  }
  if (change.description !== undefined) next.description = String(change.description).trim();
  if (change.scope) {
    if (change.scope.kind === "app" || a.scope.kind === "app") throw new AppError(400, "SCOPE_APP", "An app's own brand moves into the library by saving it there");
    if (!mayPlace(u, change.scope, apps)) throw new AppError(403, "LIBRARY_DENIED", why(change.scope));
    next.scope = change.scope;
  }
  save(next);
  return next;
}

export function removeAsset(u: User, apps: AppRights, id: string, usedBy: Array<{ id: string; name: string }>) {
  const a = changeable(u, apps, id);
  if (usedBy.length) throw new AppError(409, "ASSET_IN_USE", `${a.name} is worn by ${usedBy.map((x) => x.name).join(", ")}; give ${usedBy.length === 1 ? "it" : "them"} another look first`);
  rmSync(fileOf(id));
}

/* An app's own kits go with it. */
export function forgetAppAssets(appId: string) {
  for (const a of allAssets()) if (a.scope.kind === "app" && a.scope.app === appId) rmSync(fileOf(a.id));
}
/* A team's library items, for removing the team (it is refused while it has any). */
export const teamAssets = (team: string) => allAssets().filter((a) => a.scope.kind === "team" && a.scope.team === team);

