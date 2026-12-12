/* The account and the library over HTTP: the organisation, its admins and
   teams (account.ts), and the library of things apps share (library.ts),
   with each app's own brand kit. */

import type express from "express";
import type { NextFunction, Request, Response } from "express";
import { accountState, admins, changeTeam, createTeam, getTeam, isAdmin, listTeams, mayManageTeam, organisationName, isSolo, removeTeam, setAdmins, studioRoles, teamRole, teamsOf, TEAM_ROLES, type Team } from "./account.js";
import { readAccess, type AppAccess } from "./access.js";
import { AppError, listApps } from "./apps.js";
import { userOf, type User } from "./auth.js";
import { CAPTURE_FILES, kitContent, kitDtcg, kitSources, kitSummary, kitTokens, sendKitSource, type UsedBy } from "./brand/routes.js";
import { addVersion, allAssets, ASSET_KINDS, changeAsset, createAsset, getAsset, latest, mayChange, mayRead, parseScope, removeAsset, scopeLabel, teamAssets, versionOf, type AppRights, type Asset, type AssetKind } from "./library.js";
import { readReleases, releaseDefinition } from "./releases.js";

const wrap = (fn: (req: Request, res: Response) => Promise<unknown> | unknown) => (req: Request, res: Response, next: NextFunction) => Promise.resolve().then(() => fn(req, res)).catch(next);

/* ---------- which apps wear a brand kit ---------- */

/* Every app whose draft, or one of whose releases, wears the kit (at which version). */
export function kitUsage(id: string): UsedBy {
  const out: UsedBy = [];
  for (const a of listApps() as any[]) {
    if (a.brandKit === id) out.push({ id: a.id, name: a.name, version: a.brandKitVersion ?? null });
    for (const r of readReleases(a.id).releases) {
      let look: any = null;
      try { look = releaseDefinition(a.id, r.release).extensions?.["umf.ux"]?.look; } catch { /* a release whose file is gone wears nothing */ }
      if (look?.brandKit === id) out.push({ id: a.id, name: a.name, version: look.brandKitVersion ?? null, release: r.release });
    }
  }
  return out;
}
/* The same, of the apps this person may use: they hear of no others. */
const usageFor = (u: User, rights: AppRights, id: string) => kitUsage(id).filter((x) => rights.canUseApp(u, x.id));
/* The apps wearing it, once each, for saying why it can't be removed. */
const appsWearing = (u: User, rights: AppRights, id: string) => [...new Map(kitUsage(id).map((x) => [x.id, { id: x.id, name: rights.canUseApp(u, x.id) ? x.name : "an app you can't open" }])).values()];
/* Where an item was made, for someone who may use that app. */
const shown = (u: User, rights: AppRights, a: Asset): Asset => (a.madeIn && !rights.canUseApp(u, a.madeIn.app) ? { ...a, madeIn: null } : a);

/* ---------- what is shown of an item ---------- */

function connectionSummary(c: any) {
  const conn = c?.connection ?? {};
  return { title: conn.title ?? conn.id, baseUrl: conn.baseUrl ?? "", auth: conn.auth?.kind ?? "none", operations: (conn.operations ?? []).map((o: any) => ({ id: o.id, title: o.title ?? o.id, method: o.method, path: o.path })), secrets: (c?.secrets ?? []).map((s: any) => ({ id: s.id, title: s.title ?? s.id })) };
}
function channelSummary(c: any) {
  const ch = c?.channel ?? {};
  return { title: ch.title ?? ch.id, kind: ch.kind, templates: (ch.templates ?? []).map((t: any) => ({ id: t.id, subject: t.subject ?? null, text: t.text })) };
}

export function assetView(u: User, rights: AppRights, item: Asset, version?: number | null) {
  const a = shown(u, rights, item);
  const v = versionOf(a, version);
  const base = {
    id: a.id, kind: a.kind, name: a.name, description: a.description, scope: a.scope, kept: scopeLabel(a.scope), madeIn: a.madeIn ?? null,
    createdAt: a.createdAt, createdBy: a.createdBy, updatedAt: a.updatedAt, version: v.version, latestVersion: latest(a).version,
    versions: a.versions.map((x) => ({ version: x.version, at: x.at, by: x.by, note: x.note ?? null })),
    rights: { change: mayChange(u, a, rights) },
  };
  if (a.kind === "brand-kit") return { ...base, brandKit: kitSummary(a, v.version, usageFor(u, rights, a.id)) };
  if (a.kind === "connection") return { ...base, connection: connectionSummary(v.content), content: v.content };
  return { ...base, channel: channelSummary(v.content), content: v.content };
}

/* What may be kept for each kind: a connection with the secrets it needs (declared, never their values), or a channel. */
function checkContent(kind: AssetKind, content: any) {
  if (kind === "connection") {
    const c = content?.connection;
    if (!c || typeof c.id !== "string" || typeof c.baseUrl !== "string" || !Array.isArray(c.operations)) throw new AppError(400, "ASSET_CONTENT", "A connection is {connection: {id, baseUrl, auth, operations}, secrets: [...]}, as the app's umf.connect has it");
    const secrets = Array.isArray(content.secrets) ? content.secrets : [];
    for (const s of secrets) if (typeof s?.id !== "string" || "value" in s) throw new AppError(400, "ASSET_CONTENT", "A connection's secrets are declared by id and purpose; their values are never kept in the library");
    return { connection: c, secrets: secrets.map((s: any) => ({ id: s.id, ...(s.title ? { title: s.title } : {}), ...(s.description ? { description: s.description } : {}) })) };
  }
  if (kind === "channel") {
    const ch = content?.channel;
    if (!ch || typeof ch.id !== "string" || !Array.isArray(ch.templates)) throw new AppError(400, "ASSET_CONTENT", "A channel is {channel: {id, kind, title, templates}}, as the app's umf.app channels have it");
    return { channel: ch };
  }
  throw new AppError(400, "ASSET_CONTENT", "A brand kit is saved from an app's brand (from: {asset, version})");
}

export function mountAccount(app: express.Express, { rights, auth }: { rights: AppRights; auth: { mode: string; label: string } }) {
  const teamView = (u: User, t: Team) => ({
    id: t.id, name: t.name, description: t.description, members: t.members, createdAt: t.createdAt, createdBy: t.createdBy,
    myRole: teamRole(u, t), mayManage: mayManageTeam(u, t),
    apps: listApps().filter((a: any) => readAccess(a.id).team === t.id).length,
    library: teamAssets(t.id).length,
  });

  /* ---------- the organisation ---------- */

  app.get("/api/account", (req, res) => {
    const u = userOf(req);
    const roles = studioRoles(u);
    const teams = roles.admin ? listTeams() : teamsOf(u).map((x) => x.team);
    res.json({
      organisation: { name: organisationName(), signIn: auth.label, mode: auth.mode, solo: isSolo() || !!u.solo },
      me: { name: u.name, email: u.email, groups: u.groups, roles },
      teams: teams.map((t) => teamView(u, t)),
      teamRoles: TEAM_ROLES,
      ...accountState(),
      ...(roles.admin ? { admins: admins() } : {}),
    });
  });
  app.put("/api/account/admins", wrap((req, res) => { res.json({ admins: setAdmins(userOf(req), req.body?.admins) }); }));

  /* Every app with its owner and team, for an admin to recover one whose owner has left. */
  app.get("/api/account/apps", wrap((req, res) => {
    const u = userOf(req);
    if (!isAdmin(u)) throw new AppError(403, "NOT_ADMIN", "Only the organisation's admins see every app");
    res.json({ apps: listApps().map((a: any) => { const x: AppAccess = readAccess(a.id); return { id: a.id, name: a.name, owner: x.owner, team: x.team ?? null, teamName: x.team ? getTeam(x.team)?.name ?? x.team : null, updatedAt: a.updatedAt, ...(x.damaged ? { damaged: true } : {}) }; }) });
  }));

  /* ---------- teams ---------- */

  app.post("/api/teams", wrap((req, res) => { const u = userOf(req); res.status(201).json(teamView(u, createTeam(u, req.body ?? {}))); }));
  app.put("/api/teams/:id", wrap((req, res) => { const u = userOf(req); res.json(teamView(u, changeTeam(u, String(req.params.id), req.body ?? {}))); }));
  app.delete("/api/teams/:id", wrap((req, res) => {
    const id = String(req.params.id);
    removeTeam(userOf(req), id, { apps: listApps().filter((a: any) => readAccess(a.id).team === id).map((a: any) => a.name), assets: teamAssets(id).map((a) => a.name) });
    res.json({ ok: true });
  }));

  /* ---------- the library ---------- */

  const found = (u: User, id: string) => {
    const a = getAsset(id);
    if (!a || !mayRead(u, a, rights)) throw new AppError(404, "ASSET_NOT_FOUND", `There is no library item ${id}`);
    return a;
  };
  const versionParam = (req: Request) => (req.query.version == null || req.query.version === "" ? null : Number(req.query.version));

  /* What the person may use: their own, their teams', the organisation's (never an app's own). */
  app.get("/api/library", wrap((req, res) => {
    const u = userOf(req);
    const kind = typeof req.query.kind === "string" ? req.query.kind : null;
    if (kind && !ASSET_KINDS.includes(kind as AssetKind)) throw new AppError(400, "ASSET_KIND", `A library item is one of ${ASSET_KINDS.join(", ")}`);
    const items = allAssets().filter((a) => a.scope.kind !== "app" && (!kind || a.kind === kind) && mayRead(u, a, rights));
    res.json({ items: items.map((a) => assetView(u, rights, a)) });
  }));
  app.get("/api/library/:id", wrap((req, res) => { const u = userOf(req); res.json(assetView(u, rights, found(u, String(req.params.id)), versionParam(req))); }));

  /* Keep something in the library: a connection or channel from an app, or a brand kit (an app's own, or another item's version). */
  app.post("/api/library", wrap((req, res) => {
    const u = userOf(req);
    const { kind, name, description, scope, content, from, madeIn } = req.body ?? {};
    const where = parseScope(u, scope ?? { kind: "personal" });
    if (where.kind === "app") throw new AppError(400, "SCOPE_APP", "An app's own brand is made from the brand step; the library keeps personal, team and organisation items");
    const made = madeIn && typeof madeIn.app === "string" && rights.canUseApp(u, madeIn.app) ? { app: madeIn.app, name: String(madeIn.name ?? madeIn.app) } : null;
    if (from?.asset) {
      const src = found(u, String(from.asset));
      const v = versionOf(src, from.version ?? null);
      const r = createAsset(u, rights, { kind: src.kind, name: String(name ?? src.name), description: description ?? src.description, scope: where, content: v.content, madeIn: made ?? src.madeIn ?? (src.scope.kind === "app" ? { app: src.scope.app, name: listApps().find((a: any) => a.id === (src.scope as any).app)?.name ?? src.scope.app } : null) });
      return res.status(r.existing ? 200 : 201).json({ ...assetView(u, rights, r.asset), existing: r.existing });
    }
    if (!ASSET_KINDS.includes(kind)) throw new AppError(400, "ASSET_KIND", `A library item is one of ${ASSET_KINDS.join(", ")}`);
    const r = createAsset(u, rights, { kind, name: String(name ?? ""), description, scope: where, content: checkContent(kind, content), madeIn: made });
    res.status(r.existing ? 200 : 201).json({ ...assetView(u, rights, r.asset), existing: r.existing });
  }));
  /* A new version: from another item's version (a brand an app made), or new content. */
  app.post("/api/library/:id/versions", wrap((req, res) => {
    const u = userOf(req);
    const a = found(u, String(req.params.id));
    const { content, from, note } = req.body ?? {};
    const next = from?.asset ? versionOf(found(u, String(from.asset)), from.version ?? null).content : checkContent(a.kind, content);
    if (from?.asset && getAsset(String(from.asset))?.kind !== a.kind) throw new AppError(400, "ASSET_KIND", `A ${a.kind}'s new version must be a ${a.kind} too`);
    const r = addVersion(u, rights, a.id, next, typeof note === "string" ? note : undefined);
    res.status(r.existing ? 200 : 201).json({ ...assetView(u, rights, r.asset, r.version.version), existing: r.existing });
  }));
  /* Rename it, or move it: to a team or the organisation shares it; back to personal keeps it to oneself. */
  app.put("/api/library/:id", wrap((req, res) => {
    const u = userOf(req);
    const { name, description, scope } = req.body ?? {};
    const a = changeAsset(u, rights, String(found(u, String(req.params.id)).id), { name, description, ...(scope ? { scope: parseScope(u, scope) } : {}) });
    res.json(assetView(u, rights, a));
  }));
  app.delete("/api/library/:id", wrap((req, res) => {
    const u = userOf(req);
    const a = found(u, String(req.params.id));
    removeAsset(u, rights, a.id, a.kind === "brand-kit" ? appsWearing(u, rights, a.id) : []);
    res.json({ ok: true });
  }));

  /* A kit at a version: any, for whoever may see it in the library; for someone who only uses an app that wears it, the version it wears (an app shared with someone shows its look to them). */
  const kitFor = (req: Request) => {
    const u = userOf(req), id = String(req.params.id);
    const a = getAsset(id);
    if (!a || a.kind !== "brand-kit") throw new AppError(404, "BRAND_KIT_NOT_FOUND", `There is no brand kit ${id}`);
    const whole = mayRead(u, a, rights);
    const version = versionParam(req) ?? latest(a).version;
    if (!whole && !usageFor(u, rights, id).some((x) => (x.version ?? latest(a).version) === version)) throw new AppError(404, "BRAND_KIT_NOT_FOUND", `There is no brand kit ${id}`);
    return { u, a: shown(u, rights, a), version: versionOf(a, version).version, whole };
  };
  app.get("/api/library/:id/tokens", wrap((req, res) => { const { a, version } = kitFor(req); res.json(kitTokens(a, version)); }));
  app.get("/api/library/:id/tokens.json", wrap((req, res) => {
    const { a, version } = kitFor(req);
    res.set("content-disposition", `attachment; filename="${a.id}-v${version}.tokens.json"`).type("application/json").send(JSON.stringify(kitDtcg(a, version), null, 2));
  }));
  app.get("/api/library/:id/sources", wrap((req, res) => {
    const { u, a, version, whole } = kitFor(req);
    res.json(kitSources(a, version, usageFor(u, rights, a.id), !whole));
  }));
  for (const name of CAPTURE_FILES) app.get(`/api/library/:id/sources/${name}`, wrap((req, res) => { const { a, version } = kitFor(req); return sendKitSource(res, a, version, name); }));

  /* ---------- an app's own brand ---------- */

  /* The option chosen in the app's brand step becomes the app's own kit (a new version of it, when it has one). The library is untouched. */
  app.post("/api/apps/:id/brand", wrap((req, res) => {
    const u = userOf(req);
    const appId = String(req.params.id);
    if (!rights.canEditApp(u, appId)) throw new AppError(403, "READ_ONLY", "Only the app's editors may change its brand");
    const { content, name: found } = kitContent(u, req.body ?? {});
    const name = String(req.body?.name ?? "").trim() || found;
    const own = allAssets().find((a) => a.kind === "brand-kit" && a.scope.kind === "app" && a.scope.app === appId);
    const r = own
      ? (() => { const x = addVersion(u, rights, own.id, content); if (name !== own.name) changeAsset(u, rights, own.id, { name }); return { asset: getAsset(own.id)!, version: x.version.version }; })()
      : (() => { const x = createAsset(u, rights, { kind: "brand-kit", name, scope: { kind: "app", app: appId }, content }); return { asset: x.asset, version: latest(x.asset).version }; })();
    res.status(201).json(kitSummary(r.asset, r.version, usageFor(u, rights, r.asset.id)));
  }));
}

/* An app's own kit, copied for a variant: a variant is a new app, with a brand of its own. */
export function copyOwnKit(u: User, rights: AppRights, fromApp: string, toApp: string, kitId: string | undefined, version: number | null | undefined) {
  if (!kitId) return null;
  const a = getAsset(kitId);
  if (!a || a.scope.kind !== "app" || a.scope.app !== fromApp) return null;
  const v = versionOf(a, version ?? null);
  const r = createAsset(u, rights, { kind: "brand-kit", name: a.name, scope: { kind: "app", app: toApp }, content: v.content });
  return { brandKit: r.asset.id, brandKitVersion: latest(r.asset).version };
}
