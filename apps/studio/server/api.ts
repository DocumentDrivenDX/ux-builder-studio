/* The studio's HTTP API (JSON), served on 127.0.0.1 and proxied by Vite under
   /api. The studio UI uses it, and so does the agent, through the UI's own
   controls and rooms (OUI) — never around them.

   Everything but signing in needs a signed-in person (auth.ts). What they
   may do with an app is the app's sharing (access.ts); what they may see of
   the organisation's data is the data catalog's own answer, asked as them. */

import { join, resolve } from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import manifest from "@ux-builder/tokens/manifest.json" with { type: "json" };
import { connectorHandlers, describeChanges, indexDefinition, prdOf, readSnapshot, runAction, runActionEach, runChecks, summarize } from "@ux-builder/app-definition";
import type { AppDefinition } from "@ux-builder/app-runtime/contract";
import { AppError, applyOperations, createAppRecord, createVariant, deleteApp, emitChange, getApp, getVersion, listApps, onAppChange, resetData, restoreVersion, type Operation } from "./apps.js";
import { forgetSecrets, hostDocument, hostName, hostProfile, secretStore, studioApplicationDocument } from "./host.js";
import { appApplication, appNeeds, hostFacts, setSignIn } from "./needs.js";
import { serviceCatalog } from "./services.js";
import { appStore, describeDatabase, dropAppData, liveSchemaFor, readAudit, schemaFor, schemaStats, type AuditEntry, type StoreContext } from "./db.js";
import { appActivity, peopleThisMonth, recordUse } from "./usage.js";
import { appStatus } from "./status.js";
import { deliver, forgetMessages, inboxOf, liveAddressFor, markRead, sampleAddressing, type Outgoing } from "./notifications.js";
import { importPauses, scheduleStatus, tryScheduleOnDraft } from "./schedules.js";
import { archiveApp, archiveNoticeNow, isArchived, lifecycleOf, purgeApp, purgeState, refuseIfArchived, restoreApp } from "./lifecycle.js";
import { importNotices, isCurrent, noticesFor, readNotices } from "./notices.js";
import { compileDeployment, loadUmf, validateBattenDocument } from "./umf.js";
import { designCheck, designChecked } from "./design-check.js";
import { identityRecord, importReleases, inAudience, isPublished, liveRoles, planRelease, publish, readReleases, releaseDefinition, releaseFor, type Channel } from "./releases.js";
import { mountBrand } from "./brand/routes.js";
import { configureAccount, getTeam, isAdmin, isSolo, mayBuildIn, teamRole } from "./account.js";
import { fresh, onDatabricksRecordsHost, recordsInUse, recordsUnavailableReason, seedFirstAdmins, useRecords } from "./records.js";
import { copyOwnKit, mountAccount } from "./account-routes.js";
import { forgetAppAssets, getAsset, mayRead, type AppRights } from "./library.js";
import { Auth, sessionOf, userOf, type User } from "./auth.js";
import { appModelFor } from "./app-model.js";
import { forgetUndos, runUndoable, takeUndo } from "./undo.js";
import { HistoryRefused, undoChanges, visibleHistory } from "@ux-builder/app-definition";
import { callbackAddress, connectionsFor, disconnect, finishConnect, personTokens, startConnect } from "./person-connections.js";
import { canEdit, canShare, canUse, isOwner, readAccess, validPrincipal, type AppAccess } from "./access.js";
import { importSharing, recordChanges, registerApp, unregisterApp } from "./sharing.js";
import { catalogFor, catalogInfo, describeTable, mountCatalog } from "./catalog/service.js";
import { accessProblem, scaffoldOperations, sourceArgs, type Kind } from "./catalog/scaffold.js";
import { liveStore } from "./catalog/store.js";
import { CatalogError } from "./catalog/unity.js";
import { GROUPS, ORG, PEOPLE } from "./org/sample-org.js";

type AgentRoutes = { mount(app: express.Express, rights: AppRights): void } | null;

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

const NO_AUTH = new Auth({ mode: "none", issuer: null, clientId: null, clientSecret: null, groupsClaim: "groups", builderGroups: ["studio-builders"], publicUrl: "", resource: null, label: "No sign-in" });

export function createApi({ agent, auth = NO_AUTH, webDir = null }: { agent: AgentRoutes; auth?: Auth; webDir?: string | null }) {
  const app = express();
  app.disable("x-powered-by");
  setSignIn(auth.config.mode !== "none");
  // The organisation is this studio and its sign-in; with no sign-in it is one person's.
  configureAccount({
    solo: auth.config.mode === "none",
    adminGroups: auth.config.adminGroups ?? [],
    name: process.env.STUDIO_ORG_NAME ?? (auth.config.mode === "local" ? ORG.name : auth.config.mode === "none" ? "Your studio" : auth.config.organisation ?? auth.config.label),
  });
  /* Connections (umf.connect): on sample data an operation answers with its
     sample and never calls out; a release calls the service with this host's
     secrets for the app. */
  const sampleHandlers = connectorHandlers({ mode: "sample" });
  const liveHandlers = (appId: string, req?: Request) => connectorHandlers({ mode: "live", appId, secret: (purpose: string) => secretStore().get(appId, purpose), model: appModelFor(req ? sessionOf(req)?.catalogToken : null) as any, person: personTokens(appId) as any });
  if (webDir) serveWeb(app, webDir);
  // A file brought into an app arrives read, in parts, in one request (at most 10 MB of file).
  app.use(express.json({ limit: "16mb" }));

  app.get("/api/health", wrap(async (_req, res) => {
    const { version } = await loadUmf();
    res.json({ ok: true, umf: version, database: await describeDatabase(), agent: !!agent, auth: auth.config.mode, catalog: catalogInfo().available });
  }));
  auth.mount(app);
  app.use(auth.guard());
  /* The studio's records its routes check (who runs the organisation, the
     teams), read again from Batten before each request (records.ts). */
  useRecords(true);
  // Said once, when the server's checks can't read the records (on Databricks, until Batten's SD-023).
  if (!recordsInUse() && onDatabricksRecordsHost()) console.warn(`records: ${recordsUnavailableReason()}`);
  /* Once, what apps kept in their folders before it moved to Batten: their sharing
     (sharing.ts), notices (notices.ts), paused schedules (schedules.ts), and release
     channels and groups (releases.ts). After each read, the apps whose records changed on
     Batten say so, so the pages showing them read them again. */
  let imported: Promise<unknown> | null = null;
  const importAll = async () => {
    // A new store with no admin gets the first admins this studio names (STUDIO_FIRST_ADMINS).
    for (const p of await seedFirstAdmins()) console.log(`records: ${p} made a first admin`);
    const ids = listApps().map((a: any) => a.id);
    await importSharing(ids);
    await importNotices(ids);
    await importPauses(ids);
    await importReleases(ids, validPrincipal);
  };
  const records = async () => {
    await fresh();
    if (!recordsInUse()) return;
    await (imported ??= importAll().catch((e) => { imported = null; throw e; }));
    for (const c of recordChanges(listApps().map((a: any) => a.id))) emitChange(c.appId, 0, c.kind as any);
  };
  app.use((_req, res, next) => {
    records().then(() => next(), (e) => res.status(503).json({ code: "RECORDS_UNAVAILABLE", message: `The studio's records host isn't answering: ${e?.message ?? e}. Start the studio with npm run dev, which starts it.` }));
  });

  app.get("/api/themes", (_req, res) => {
    const m = manifest as any;
    res.json({ themes: m.themes.map((t: any) => ({ name: t.name, title: t.title, brand: t.brand, designSystem: t.designSystem, appearances: t.appearances, default: t.default })), designSystems: m.designSystems ?? [] });
  });

  /* The organisation's groups and people, for sharing and for roles. With the
     organisation's own sign-in the studio knows only the groups of the people
     who have signed in, so sharing with others is by typed name. */
  app.get("/api/directory", (req, res) => {
    if (auth.config.mode === "local") return res.json({ groups: GROUPS.map((g) => ({ id: g.id, name: g.name, description: g.description })), people: PEOPLE.map((p) => ({ email: p.email, name: p.name, title: p.title })) });
    const u = userOf(req);
    res.json({ groups: u.groups.map((g) => ({ id: g, name: g, description: "" })), people: [{ email: u.email, name: u.name, title: "" }] });
  });

  /* ---------- apps and who may use them ---------- */

  const accessOf = (id: string) => readAccess(id);
  // Shared with the person, or in one of its release groups.
  const audience = (u: User, id: string, a = accessOf(id)) => canUse(u, a) || inAudience(u, a, readReleases(id));
  const mayUse = (req: Request, id: string) => {
    const a = accessOf(id);
    if (!audience(userOf(req), id, a)) throw new AppError(404, "APP_NOT_FOUND", `There is no app ${id}`);
    return a;
  };
  const mayEdit = (req: Request, id: string) => {
    const a = mayUse(req, id);
    const u = userOf(req);
    if (!canEdit(u, a)) throw new AppError(403, "READ_ONLY", u.builder ? "You may use this app, but not change it; ask its owner to make you an editor" : "Only studio builders may change apps");
    return a;
  };
  const rights = (u: User, a: AppAccess) => ({ owner: a.owner, edit: canEdit(u, a), share: canShare(u, a), mine: isOwner(u, a), ...spaceOf(a) });
  /* What the library asks about apps: who may use one, and who may change it. */
  const appRights: AppRights = {
    canUseApp: (u, id) => listApps().some((x) => x.id === id) && audience(u, id),
    canEditApp: (u, id) => listApps().some((x) => x.id === id) && canEdit(u, accessOf(id)),
  };
  /* May the person dress an app in this kit? Their own app's kit, or one from the library they may see. */
  const mayWear = (u: User, appId: string | null, ops: unknown) => {
    for (const o of Array.isArray(ops) ? ops : []) {
      const kit = o?.op === "setLook" ? o.args?.brandKit : undefined;
      if (!kit) continue;
      const a = getAsset(String(kit));
      if (!a) continue; // the look check says there is no such kit
      if (a.scope.kind === "app" ? a.scope.app !== appId : !mayRead(u, a, appRights)) throw new AppError(403, "BRAND_KIT_DENIED", a.scope.kind === "app" ? `${a.name} is another app's own brand; save it to the library to use it in other apps` : `You may not use the brand kit ${a.name}`);
    }
  };

  /* The apps this person may use. An archived app is hidden, except from those who may change it (who see it marked, to restore or purge it). */
  app.get("/api/apps", wrap(async (req, res) => {
    const u = userOf(req);
    const people = await peopleThisMonth().catch(() => new Map<string, number>());
    const apps = listApps()
      .filter((x) => audience(u, x.id))
      .map((x) => ({ x, a: accessOf(x.id), lc: lifecycleOf(x.id) }))
      .filter(({ a, lc }) => lc.state !== "archived" || canEdit(u, a))
      .map(({ x, a, lc }) => ({ ...x, access: rights(u, a), released: releasedTo(u, x.id), published: readReleases(x.id).releases.length > 0, lifecycle: lc, peopleThisMonth: people.get(x.id) ?? 0 }));
    res.json({ apps, me: u });
  }));

  app.post("/api/apps", wrap(async (req, res) => {
    const u = userOf(req);
    if (!u.builder) throw new AppError(403, "NOT_A_BUILDER", "Only studio builders may make apps");
    const { name, description, useCase, theme, brandKit, brandKitVersion, designSystem, appearance, id, definition, kind, sources, team } = req.body ?? {};
    if (!name && !definition) throw new AppError(400, "NAME_REQUIRED", "Give the app a name");
    if (!recordsInUse() && !isSolo()) throw new AppError(503, "RECORDS_UNAVAILABLE", recordsUnavailableReason() ?? "The studio's records host isn't answering");
    // A new app starts in its maker's own space, or in a team they build in; it may wear a library kit they may use.
    if (team && !getTeam(String(team))) throw new AppError(404, "TEAM_NOT_FOUND", `There is no team ${team}`);
    if (team && !mayBuildIn(u, String(team)) && !isAdmin(u)) throw new AppError(403, "NOT_TEAM_BUILDER", `Only ${getTeam(String(team))!.name}'s builders may make apps in it`);
    if (brandKit) mayWear(u, null, [{ op: "setLook", args: { brandKit } }]);
    let operations: Operation[] = [];
    if (kind === "reporting" || kind === "data-management") {
      // An app on the organisation's data starts from the tables chosen, read as the person.
      const wanted: Array<{ asset: string; access?: "read" | "change" }> = Array.isArray(sources) ? sources : [];
      if (!wanted.length) throw new AppError(400, "SOURCES_REQUIRED", "Choose at least one table from the data catalog");
      const { catalog, token, user } = catalogFor(req);
      const chosen = [];
      for (const w of wanted) {
        const access = kind === "reporting" ? "read" : w.access === "change" ? "change" : "read";
        const table = await describeTable(catalog, token, user, String(w.asset));
        const problem = accessProblem(table, access);
        if (problem) throw new AppError(403, "CATALOG_ACCESS", problem);
        chosen.push({ table, access } as const);
      }
      if (kind === "data-management" && !chosen.some((c) => c.access === "change")) throw new AppError(400, "NOTHING_TO_CHANGE", "A data management app changes at least one table; choose one you may change");
      operations = scaffoldOperations({ kind: kind as Kind, chosen, appName: name, user: u }) as Operation[];
    }
    const rec = await createAppRecord({ id, name: name ?? definition.extensions["umf.app"].name, description, useCase, theme, brandKit, brandKitVersion: brandKitVersion == null ? undefined : Number(brandKitVersion), designSystem, appearance, definition, by: req.body?.by ?? "person", operations, kind: kind === "own-data" ? "own-data" : undefined });
    await registerOrRemove(rec.definition.id, { owner: u.email, team: team ? String(team) : null });
    res.status(201).json(view(rec, u));
  }));

  app.get("/api/apps/:id", wrap(async (req, res) => {
    mayUse(req, String(req.params.id));
    res.json(view(await getApp(String(req.params.id)), userOf(req)));
  }));

  /* A new app is registered on Batten with its owner (sharing.ts); one that can't be is removed again. */
  const registerOrRemove = async (id: string, who: { owner: string; team: string | null }) => {
    try { await registerApp(id, who); } catch (e) { await deleteApp(id).catch(() => {}); throw e; }
  };

  /* An admin may see and change any app's sharing (to recover one whose owner has left), without being able to use it. */
  const sharingOf = (req: Request, id: string) => {
    const u = userOf(req);
    if (isAdmin(u) && listApps().some((x) => x.id === id)) return accessOf(id);
    return mayUse(req, id);
  };
  app.get("/api/apps/:id/access", wrap(async (req, res) => {
    const a = sharingOf(req, String(req.params.id));
    res.json({ access: a, rights: rights(userOf(req), a) });
  }));
  /* Sharing it, moving it to a team and giving it a new owner are changed on Batten (src/batten.ts). */

  app.post("/api/apps/:id/operations", wrap(async (req, res) => {
    const id = String(req.params.id);
    mayEdit(req, id);
    refuseIfArchived(id);
    const { operations, summary, by } = req.body ?? {};
    mayWear(userOf(req), id, operations);
    const resolved = await resolveSources(req, operations);
    const rec = await applyOperations(id, resolved, { summary, by: by ?? "person" });
    // An app with checks: say at once whether they still pass, so whoever changed it (a person or the App Expert) sees what broke.
    let checks = null;
    if ((rec.definition.extensions?.["umf.app"]?.checks ?? []).length) {
      const r = await runChecks(rec.definition, { handlers: sampleHandlers }).catch(() => null);
      if (r) checks = { ran: r.ran, passed: r.passed, failed: r.failed, failing: (r.checks as any[]).filter((c) => !c.ok).map((c) => ({ id: c.id, title: c.title, step: (c.steps.at(-1)?.index ?? 0) + 1, message: c.steps.at(-1)?.message ?? "" })) };
    }
    res.json({ ...view(rec, userOf(req)), redeployed: rec.redeployed, checks, ...("unchanged" in rec ? { unchanged: true } : {}) });
  }));

  app.get("/api/apps/:id/versions/:version", wrap(async (req, res) => {
    mayUse(req, String(req.params.id));
    res.json({ definition: await getVersion(String(req.params.id), Number(req.params.version)) });
  }));
  // What changed from one version to another, in plain words (the App Expert's change card).
  app.get("/api/apps/:id/changes", wrap(async (req, res) => {
    const id = String(req.params.id);
    mayUse(req, id);
    const from = Number(req.query.from), to = Number(req.query.to);
    if (!Number.isInteger(to) || to < 1 || !Number.isInteger(from) || from >= to) throw new AppError(400, "BAD_RANGE", "Give from and to, two versions with from before to");
    if (from < 1) return res.json({ from, to, items: [{ change: "added", what: "the app", area: "overview" }], show: null });
    res.json({ from, to, ...describeChanges(await getVersion(id, from), await getVersion(id, to)) });
  }));
  app.post("/api/apps/:id/versions/:version/restore", wrap(async (req, res) => {
    mayEdit(req, String(req.params.id));
    refuseIfArchived(String(req.params.id));
    res.json(view(await restoreVersion(String(req.params.id), Number(req.params.version), req.body?.by ?? "person"), userOf(req)));
  }));

  app.post("/api/apps/:id/variants", wrap(async (req, res) => {
    const u = userOf(req);
    const from = mayUse(req, String(req.params.id));
    if (!u.builder) throw new AppError(403, "NOT_A_BUILDER", "Only studio builders may make apps");
    const { id: newId, name, note, by } = req.body ?? {};
    let rec: any = await createVariant(String(req.params.id), { newId, name, note, by });
    // It stays in the team the app is in, when its maker builds there; otherwise it is the maker's own.
    await registerOrRemove(rec.definition.id, { owner: u.email, team: from.team && mayBuildIn(u, from.team) ? from.team : null });
    // The variant gets its own copy of the app's own brand (a library kit is worn as it is).
    const look = rec.definition.extensions?.["umf.ux"]?.look ?? {};
    const copied = copyOwnKit(u, appRights, String(req.params.id), rec.definition.id, look.brandKit, look.brandKitVersion);
    if (copied) rec = await applyOperations(rec.definition.id, [{ op: "setLook", args: copied }], { summary: "Its own copy of the brand", by: by ?? "person" });
    res.status(201).json(view(rec, u));
  }));

  /* The UMF-compiled deployment for an app: reviewable SQL, nothing applied. */
  app.get("/api/apps/:id/deployment", wrap(async (req, res) => {
    mayUse(req, String(req.params.id));
    const { definition } = await getApp(String(req.params.id));
    res.json(await compileDeployment(definition, schemaFor(definition.id)));
  }));

  /* ---------- running an app: its draft ---------- */

  /* Who is using the draft. On sample data: one of its sample people. On the
     organisation's data: the signed-in person, with the roles their groups
     give them; someone who may change the app can try it with one role
     ("as"), but the catalog still answers as them. */
  const identityOf = (req: Request, doc: AppDefinition, who: unknown) => {
    const idx = indexDefinition(doc);
    if (idx.sources.size) {
      const u = userOf(req);
      // "*" is everyone the app is shared with.
      const roles: string[] = (doc.extensions?.["umf.app"]?.roles ?? []).filter((r: any) => (r.groups ?? []).some((g: string) => g === "*" || u.groups.includes(g))).map((r: any) => r.id);
      const tryRole = typeof who === "string" && who.startsWith("role:") ? who.slice(5) : null;
      const a = accessOf(doc.id);
      const asRole = tryRole && canEdit(u, a) && (doc.extensions?.["umf.app"]?.roles ?? []).some((r: any) => r.id === tryRole) ? [tryRole] : null;
      const effective = asRole ?? (roles.length ? roles : canEdit(u, a) ? (doc.extensions?.["umf.app"]?.roles ?? []).map((r: any) => r.id) : []);
      return { id: u.email, name: u.name, email: u.email, roles: effective, attributes: { groups: u.groups }, live: true, ...(asRole ? { note: `Trying the app as ${tryRole}` } : !roles.length && effective.length ? { note: "None of your groups has a role in this app; as someone who can change it, you see every role" } : {}) };
    }
    const ids = doc.extensions?.["umf.app"]?.samples?.identities ?? [];
    const found = ids.find((p: any) => p.id === who) ?? ids[0];
    if (!found) throw new AppError(400, "NO_IDENTITY", "This app has no sample people to sign in as yet");
    return found;
  };
  /* The engine's store: the app's own tables in one schema (draft or live),
     and the data catalog for records that read it. */
  const storeFor = (req: Request, doc: AppDefinition, ctx: StoreContext & { schema?: string } = {}) => {
    const own = appStore(doc, ctx);
    if (!indexDefinition(doc).sources.size) return { store: own, reports: null };
    let access = null;
    try { access = catalogFor(req); } catch { access = null; }
    const s = liveStore(doc, own, access);
    return { store: s, reports: s.reports };
  };
  const clockOf = (doc: AppDefinition) => (indexDefinition(doc).sources.size ? undefined : doc.extensions?.["umf.app"]?.samples?.clock);
  const actorOf = (u: User, identity: any) => ({ email: u.email, name: identity?.name && identity.name !== u.name ? `${u.name} (as ${identity.name})` : u.name, roles: identity?.roles ?? [] });
  const actionRefused = (e: any) => {
    if (e?.code && /^(FORBIDDEN|NOT_FOUND|NO_CATALOG|CATALOG_|PERMISSION_DENIED|DUPLICATE_KEY)/.test(e.code)) return { ok: false as const, code: e.code, message: e.message };
    if (e?.code === "23505") return { ok: false as const, code: "DUPLICATE_KEY", message: "That already exists" };
    throw e;
  };
  /* Once an app is published, its draft is for those who may change it; everyone else uses a release. */
  const mayUseDraft = (req: Request, id: string) => {
    const a = mayUse(req, id);
    if (isPublished(id) && !canEdit(userOf(req), a)) throw new AppError(403, "USE_THE_RELEASE", "This app is published: open it to use its released version");
    return a;
  };

  /* Messages an action sent (its notify steps), delivered once its changes are
     saved: on the draft to its sample people, on the live data to people the
     app knows (notifications.ts). The answer says how many went, and to whom
     not and why, instead of the messages themselves. */
  const sendMessages = async (doc: AppDefinition, data: "draft" | "live", result: any, { address, sender, version }: { address: Parameters<typeof deliver>[3]["address"]; sender: string; version: number }) => {
    const { notifications, ...rest } = result ?? {};
    const outgoing: Outgoing[] = result?.ok ? notifications ?? [] : [];
    if (!outgoing.length) return rest;
    const delivery = await deliver(doc, data, outgoing, { address, sender });
    if (delivery.sent) emitChange(doc.id, version, "inbox");
    return { ...rest, notified: { sent: delivery.sent, refused: delivery.refused } };
  };
  /* A person's messages from the app: on the draft, the sample person the preview is signed in as; on a release, the signed-in person. */
  app.get("/api/apps/:id/runtime/inbox", wrap(async (req, res) => {
    mayUseDraft(req, String(req.params.id));
    const { definition } = await getApp(String(req.params.id));
    const identity = identityOf(req, definition, req.query.as);
    res.json(await inboxOf(definition.id, "draft", String(identity.id)));
  }));
  app.post("/api/apps/:id/runtime/inbox/read", wrap(async (req, res) => {
    mayUseDraft(req, String(req.params.id));
    const { definition } = await getApp(String(req.params.id));
    const identity = identityOf(req, definition, req.body?.as);
    await markRead(definition.id, "draft", String(identity.id), req.body?.id ? String(req.body.id) : undefined);
    emitChange(definition.id, 0, "inbox");
    res.json({ ok: true });
  }));
  app.get("/api/apps/:id/live/inbox", wrap(async (req, res) => {
    const id = String(req.params.id);
    mayUse(req, id);
    res.json(await inboxOf(id, "live", userOf(req).email.toLowerCase()));
  }));
  app.post("/api/apps/:id/live/inbox/read", wrap(async (req, res) => {
    const id = String(req.params.id);
    mayUse(req, id);
    await markRead(id, "live", userOf(req).email.toLowerCase(), req.body?.id ? String(req.body.id) : undefined);
    emitChange(id, 0, "inbox");
    res.json({ ok: true });
  }));

  /* The app's schedules: each one's state, next firings and last runs; and running one now
     on the sample data. Pausing and resuming are on Batten (src/schedules.ts). */
  app.get("/api/apps/:id/schedules", wrap(async (req, res) => {
    const id = String(req.params.id);
    mayUse(req, id);
    const { definition } = await getApp(id);
    res.json(await scheduleStatus(id, definition));
  }));
  app.post("/api/apps/:id/runtime/schedules/:schedule/run", wrap(async (req, res) => {
    const id = String(req.params.id);
    mayEdit(req, id);
    refuseIfArchived(id);
    res.json(await tryScheduleOnDraft(id, String(req.params.schedule)));
  }));

  app.get("/api/apps/:id/runtime/snapshot", wrap(async (req, res) => {
    const a = mayUseDraft(req, String(req.params.id));
    const { definition, version } = await getApp(String(req.params.id));
    const idx = indexDefinition(definition);
    const identity = identityOf(req, definition, req.query.as);
    const { store, reports } = storeFor(req, definition);
    const read = () => readSnapshot(idx, store, identity, { now: clockOf(definition) });
    const snap = await (reports ? read() : store.transaction(read)).catch(catalogProblem);
    // Building is not using: the draft counts as use only for those who can't change the app.
    const u = userOf(req);
    if (!canEdit(u, a)) recordUse({ appId: definition.id, person: u.email, name: u.name, release: 0, kind: "visit" });
    res.json({ records: snap.records, now: snap.now, revision: version, identity, ...(reports ? { sources: [...reports.values()] } : {}) });
  }));
  app.post("/api/apps/:id/runtime/actions/:action", wrap(async (req, res) => {
    const a = mayUseDraft(req, String(req.params.id));
    refuseIfArchived(String(req.params.id));
    const { definition, version } = await getApp(String(req.params.id));
    const idx = indexDefinition(definition);
    const identity = identityOf(req, definition, req.body?.as);
    const action = String(req.params.action);
    const { store } = storeFor(req, definition, { actor: actorOf(userOf(req), identity), action });
    const opts = { now: clockOf(definition), handlers: sampleHandlers };
    const u0 = userOf(req);
    const result = await runUndoable(idx, store, idx.actions.get(action), (st) => (Array.isArray(req.body?.each) ? runActionEach(idx, st, identity, action, req.body.each, opts) : runAction(idx, st, identity, action, req.body?.params ?? {}, opts)), { appId: definition.id, data: "draft", person: `${u0.email}/${identity.id}` }).catch(actionRefused);
    if (result.ok) {
      emitChange(definition.id, version, "data");
      const u = userOf(req);
      if (!canEdit(u, a)) recordUse({ appId: definition.id, person: u.email, name: u.name, release: 0, kind: "change", count: (result as any).runs ?? 1 });
    }
    // Messages the action sent go to the sample people's inboxes, once its changes are saved.
    const sent = await sendMessages(definition, "draft", result, { address: sampleAddressing(definition), sender: identity.name, version });
    res.status(result.ok ? 200 : 422).json(sent);
  }));
  /* Undo what an action just did, for the person who did it (undo.ts), while nobody has changed those rows since. */
  app.post("/api/apps/:id/runtime/undo", wrap(async (req, res) => {
    mayUseDraft(req, String(req.params.id));
    refuseIfArchived(String(req.params.id));
    const { definition, version } = await getApp(String(req.params.id));
    const idx = indexDefinition(definition);
    const identity = identityOf(req, definition, req.body?.as);
    const kept = takeUndo(req.body?.undo, { appId: definition.id, data: "draft", person: `${userOf(req).email}/${identity.id}` });
    if (!kept) return res.status(422).json({ ok: false, code: "UNDO_GONE", message: "This can no longer be undone" });
    const { store } = storeFor(req, definition, { actor: actorOf(userOf(req), identity), action: "undo" });
    const result = await undoChanges(idx, store, kept.changes);
    if (result.ok) emitChange(definition.id, version, "data");
    res.status(result.ok ? 200 : 422).json(result);
  }));
  app.post("/api/apps/:id/runtime/reset", wrap(async (req, res) => {
    mayEdit(req, String(req.params.id));
    refuseIfArchived(String(req.params.id));
    await resetData(String(req.params.id));
    await forgetMessages(String(req.params.id), "draft");
    forgetUndos(String(req.params.id), "draft");
    res.json({ ok: true });
  }));
  /* An app's history as one of its people may read it (its history regions): the records a
     history region shows them, and of those only the rows they may see now. */
  const historyFor = async (schema: string, doc: AppDefinition, identity: any, records: Record<string, unknown[]>, req: Request) => {
    const q = auditQuery(req);
    const idx = indexDefinition(doc);
    const rec = q.record ? idx.recordById(q.record) : undefined;
    const entries = await readAudit(schema, { record: rec?.id ?? q.record, key: q.key, limit: 500 });
    try {
      const seen = visibleHistory(idx, identity, records, entries, { record: q.record, key: q.key, limit: req.query.limit ? Number(req.query.limit) : 50 });
      return seen.map((e: AuditEntry) => ({ id: e.id, at: e.at, actor: { email: e.actor.email, name: e.actor.name }, action: e.action, record: e.record, key: e.key, change: e.change, before: e.before, after: e.after }));
    } catch (e) {
      if (e instanceof HistoryRefused) throw new AppError(403, (e as { code: string }).code, (e as Error).message);
      throw e;
    }
  };
  app.get("/api/apps/:id/runtime/history", wrap(async (req, res) => {
    mayUseDraft(req, String(req.params.id));
    const { definition } = await getApp(String(req.params.id));
    const idx = indexDefinition(definition);
    const identity = identityOf(req, definition, req.query.as);
    const { store, reports } = storeFor(req, definition, { audit: false });
    const read = () => readSnapshot(idx, store, identity, { now: clockOf(definition) });
    const snap = await (reports ? read() : store.transaction(read)).catch(catalogProblem);
    res.json({ entries: await historyFor(schemaFor(definition.id), definition, identity, snap.records, req) });
  }));
  app.get("/api/apps/:id/runtime/audit", wrap(async (req, res) => {
    mayEdit(req, String(req.params.id));
    res.json({ entries: await readAudit(schemaFor(String(req.params.id)), auditQuery(req)) });
  }));

  /* ---------- running an app: its release, on live data ---------- */

  /* The release this person gets, and who they are in it: the signed-in
     person, with the roles their groups and the owner's assignments give them,
     and their own row in the app's person record (matched by email) as
     user.key. Someone who may change the app and has no role gets every role,
     and may try one ("as": "role:<id>"); their changes are still recorded as
     theirs. */
  const releasedTo = (u: User, id: string) => {
    const state = readReleases(id);
    if (!state.releases.length) return null;
    return releaseFor(u, accessOf(id), state);
  };
  const liveContext = async (req: Request, id: string, who: unknown, ctx: StoreContext = {}) => {
    mayUse(req, id);
    const u = userOf(req);
    const a = accessOf(id);
    const state = readReleases(id);
    const got = releaseFor(u, a, state);
    if (!got) throw new AppError(404, state.releases.length ? "NOT_RELEASED_TO_YOU" : "NOT_PUBLISHED", state.releases.length ? "This app has not been released to you yet" : "This app has not been published yet");
    const doc = releaseDefinition(id, got.release);
    const declared: string[] = (doc.extensions?.["umf.app"]?.roles ?? []).map((r: any) => r.id);
    const mine = liveRoles(u, doc, a);
    const tryRole = typeof who === "string" && who.startsWith("role:") ? who.slice(5) : null;
    const asRole = tryRole && canEdit(u, a) && declared.includes(tryRole) ? [tryRole] : null;
    const roles = asRole ?? (mine.length ? mine : canEdit(u, a) ? declared : []);
    const schema = liveSchemaFor(id);
    const probe = storeFor(req, doc, { schema, audit: false }).store;
    const ir = identityRecord(doc);
    let key: string | null = null;
    if (ir) {
      const rows = await probe.all(ir.record).catch(() => []);
      const row = rows.find((r: any) => String(r[ir.emailField] ?? "").toLowerCase() === u.email.toLowerCase());
      key = row ? String(row[ir.keyName]) : null;
    }
    const identity = {
      id: asRole ? `role:${tryRole}` : "me", name: u.name, email: u.email, roles, key: key ?? undefined, attributes: { groups: u.groups }, live: true,
      ...(asRole ? { note: `Trying the app as ${tryRole}, on its live data` } : !mine.length && roles.length ? { note: "You have no role in this app; as someone who can change it, you have every role" } : ir && !key ? { note: `You are not in this app's ${ir.record} list yet: ask its administrator to add ${u.email}` } : {}),
    };
    const { store, reports } = storeFor(req, doc, { schema, release: got.release, actor: actorOf(u, asRole ? { name: `role ${tryRole}`, roles } : { name: u.name, roles }), ...ctx });
    return { u, a, state, got, doc, identity, store, reports };
  };

  /* Opening an app: its release for this person, or why there is none (not an error: the app runs its draft until it is published). */
  app.get("/api/apps/:id/live", wrap(async (req, res) => {
    const id = String(req.params.id);
    mayUse(req, id);
    const state = readReleases(id);
    if (!releaseFor(userOf(req), accessOf(id), state)) return res.json({ available: false, reason: state.releases.length ? "NOT_RELEASED_TO_YOU" : "NOT_PUBLISHED" });
    const c = await liveContext(req, id, req.query.as);
    const declared: Array<{ id: string; name?: string }> = c.doc.extensions?.["umf.app"]?.roles ?? [];
    const tries = canEdit(c.u, c.a) ? declared.map((r) => ({ id: `role:${r.id}`, name: `You, as ${r.name ?? r.id}`, roles: [r.id] })) : [];
    const rel = c.state.releases.find((r) => r.release === c.got.release)!;
    // Live data runs on today's date, never the sample data's clock.
    const definition = structuredClone(c.doc);
    if (definition.extensions?.["umf.app"]?.samples) delete definition.extensions["umf.app"].samples.clock;
    res.json({ available: true, definition, release: rel, channel: c.got.channel, identity: c.identity, tries, lifecycle: lifecycleOf(id) });
  }));
  app.get("/api/apps/:id/live/snapshot", wrap(async (req, res) => {
    const c = await liveContext(req, String(req.params.id), req.query.as, { audit: false });
    const idx = indexDefinition(c.doc);
    // Live data runs on today's date: the engine would otherwise fall back to the sample data's clock.
    const read = () => readSnapshot(idx, c.store, c.identity, { now: new Date().toISOString() });
    const snap = await (c.reports ? read() : c.store.transaction(read)).catch(catalogProblem);
    recordUse({ appId: c.doc.id, person: c.u.email, name: c.u.name, release: c.got.release, kind: "visit" });
    res.json({ records: snap.records, now: snap.now, revision: c.got.release, identity: c.identity, ...(c.reports ? { sources: [...c.reports.values()] } : {}) });
  }));
  app.post("/api/apps/:id/live/actions/:action", wrap(async (req, res) => {
    const action = String(req.params.action);
    refuseIfArchived(String(req.params.id));
    const c = await liveContext(req, String(req.params.id), req.body?.as, { action });
    const opts = { now: new Date().toISOString(), handlers: liveHandlers(c.doc.id, req) };
    const idx = indexDefinition(c.doc);
    const result = await runUndoable(idx, c.store, idx.actions.get(action), (st) => (Array.isArray(req.body?.each) ? runActionEach(idx, st, c.identity, action, req.body.each, opts) : runAction(idx, st, c.identity, action, req.body?.params ?? {}, opts)), { appId: c.doc.id, data: "live", person: `${c.u.email}/${c.identity.id}`, release: c.got.release }).catch(actionRefused);
    if (result.ok) {
      emitChange(c.doc.id, c.got.release, "live");
      recordUse({ appId: c.doc.id, person: c.u.email, name: c.u.name, release: c.got.release, kind: "change", count: (result as any).runs ?? 1 });
    }
    // A person who hasn't connected their own account to the service is sent to connect it.
    const signIn = (result as any).connect;
    if (signIn?.connection) signIn.url = `/api/apps/${encodeURIComponent(c.doc.id)}/live/connections/${encodeURIComponent(signIn.connection)}/connect`;
    const sent = await sendMessages(c.doc, "live", result, { address: await liveAddressFor(c.doc, c.store), sender: c.u.name, version: c.got.release });
    res.status(result.ok ? 200 : 422).json(sent);
  }));

  /* People's own accounts on the app's services (umf.connect oauth2-user):
     which they have connected, connecting one (to the service and back), and
     disconnecting. Their tokens are kept per app, connection and person. */
  app.get("/api/apps/:id/live/connections", wrap(async (req, res) => {
    const c = await liveContext(req, String(req.params.id), undefined, { audit: false });
    res.json({ connections: await connectionsFor(c.doc.id, c.doc, c.u), callback: callbackAddress() });
  }));
  app.get("/api/apps/:id/live/connections/:connection/connect", wrap(async (req, res) => {
    const c = await liveContext(req, String(req.params.id), undefined, { audit: false });
    const conn = (c.doc.extensions?.["umf.connect"]?.connections ?? []).find((x: any) => x.id === String(req.params.connection) && x.auth?.kind === "oauth2-user");
    if (!conn) throw new AppError(404, "CONNECTION_NOT_FOUND", "This app has no service people connect their own account to by that name");
    res.redirect(302, await startConnect(c.doc.id, conn, c.u, req.query.return));
  }));
  app.get("/api/connections/callback", wrap(async (req, res) => {
    try {
      res.redirect(302, await finishConnect(req.query as Record<string, unknown>, userOf(req)));
    } catch (e: any) {
      res.status(e?.status ?? 502).type("text/plain").send(`${e?.message ?? e}`);
    }
  }));
  app.delete("/api/apps/:id/live/connections/:connection", wrap(async (req, res) => {
    const c = await liveContext(req, String(req.params.id), undefined, { audit: false });
    await disconnect(c.doc.id, String(req.params.connection), c.u);
    res.json({ ok: true });
  }));
  app.post("/api/apps/:id/live/undo", wrap(async (req, res) => {
    refuseIfArchived(String(req.params.id));
    const c = await liveContext(req, String(req.params.id), req.body?.as, { action: "undo" });
    const kept = takeUndo(req.body?.undo, { appId: c.doc.id, data: "live", person: `${c.u.email}/${c.identity.id}` });
    if (!kept || kept.release !== c.got.release) return res.status(422).json({ ok: false, code: "UNDO_GONE", message: "This can no longer be undone" });
    const result = await undoChanges(indexDefinition(c.doc), c.store, kept.changes);
    if (result.ok) {
      emitChange(c.doc.id, c.got.release, "live");
      recordUse({ appId: c.doc.id, person: c.u.email, name: c.u.name, release: c.got.release, kind: "change", count: 1 });
    }
    res.status(result.ok ? 200 : 422).json(result);
  }));
  app.get("/api/apps/:id/live/history", wrap(async (req, res) => {
    const c = await liveContext(req, String(req.params.id), req.query.as, { audit: false });
    const idx = indexDefinition(c.doc);
    const read = () => readSnapshot(idx, c.store, c.identity, { now: new Date().toISOString() });
    const snap = await (c.reports ? read() : c.store.transaction(read)).catch(catalogProblem);
    res.json({ entries: await historyFor(liveSchemaFor(c.doc.id), c.doc, c.identity, snap.records, req) });
  }));
  app.get("/api/apps/:id/live/audit", wrap(async (req, res) => {
    const id = String(req.params.id);
    mayEdit(req, id);
    res.json({ entries: await readAudit(liveSchemaFor(id), auditQuery(req)) });
  }));

  /* ---------- checks, needs and secrets ---------- */

  /* Run the draft's checks (umf.app checks) on its sample data, in memory: the live data is never touched. */
  app.post("/api/apps/:id/checks", wrap(async (req, res) => {
    mayUse(req, String(req.params.id));
    const { definition, version } = await getApp(String(req.params.id));
    const only = Array.isArray(req.body?.only) ? req.body.only.map(String) : undefined;
    res.json({ version, ...(await runChecks(definition, { only, handlers: sampleHandlers })) });
  }));

  /* The draft's design check (design-check.ts): as it is now, started if need be; ?wait=1 answers when it is done. */
  app.get("/api/apps/:id/design-check", wrap(async (req, res) => {
    const id = String(req.params.id);
    mayUse(req, id);
    const { definition, version, verdict } = await getApp(id);
    if (!verdict.renderable) throw new AppError(422, "NOT_RENDERABLE", "This version cannot render, so its screens can't be checked: fix its problems first");
    res.json({ version, ...(req.query.wait ? await designChecked(definition) : designCheck(definition, () => emitChange(id, version, "design"))) });
  }));

  /* ---------- the requirements document ---------- */

  /* The app's requirements document (a HELIX PRD) made from its definition,
     with its checks run on the sample data so it says which pass. Its editors
     see the draft's, or a release's (?release=N); anyone else who may use a
     published app sees the release that is open to them. The browser makes
     the Markdown and PDF files from this data (no server-side rendering). */
  const requirementsOf = async (req: Request, id: string) => {
    const a = mayUse(req, id);
    const u = userOf(req);
    const state = readReleases(id);
    const editor = canEdit(u, a);
    const asked = req.query.release == null || req.query.release === "" ? null : Number(req.query.release);
    if (asked != null && !Number.isInteger(asked)) throw new AppError(400, "RELEASE_INVALID", "release is a release number");
    let release: number | null = null;
    if (asked != null && editor) release = asked;
    else if (asked != null || (state.releases.length && !editor)) {
      const open = releaseFor(u, a, state);
      if (!open) throw new AppError(404, state.releases.length ? "NOT_RELEASED_TO_YOU" : "NOT_PUBLISHED", state.releases.length ? "This app has not been released to you yet" : "This app has not been published yet");
      if (asked != null && asked !== open.release) throw new AppError(404, "RELEASE_NOT_FOUND", `Release ${asked} of this app is not open to you`);
      release = open.release;
    }
    const r = release == null ? null : state.releases.find((x) => x.release === release);
    if (release != null && !r) throw new AppError(404, "RELEASE_NOT_FOUND", `App ${id} has no release ${release}`);
    const { definition, version } = r ? { definition: releaseDefinition(id, r.release), version: r.version } : await getApp(id);
    const results = await runChecks(definition, { handlers: sampleHandlers }).catch(() => null);
    const prd = prdOf(definition, { version, release, results });
    const releases = editor ? state.releases.map((x) => ({ release: x.release, version: x.version, note: x.note })) : [];
    return { prd, releases };
  };
  app.get("/api/apps/:id/prd", wrap(async (req, res) => {
    const { prd, releases } = await requirementsOf(req, String(req.params.id));
    res.json({ prd, releases });
  }));

  /* What the app needs from this host (a batten.application document, with a row per thing to set up), and whether each is ready. */
  app.get("/api/apps/:id/needs", wrap(async (req, res) => {
    mayUse(req, String(req.params.id));
    const { definition } = await getApp(String(req.params.id));
    res.json(await appNeeds(definition, await hostFacts()));
  }));

  /* The app's needs as a Batten application document (UMF, batten.application 0.1.0), as UMF validates it. ?download for the file alone. */
  app.get("/api/apps/:id/batten-application", wrap(async (req, res) => {
    const id = String(req.params.id);
    mayUse(req, id);
    const { definition } = await getApp(id);
    const { document, gaps } = appApplication(definition);
    if (req.query.download !== undefined) {
      res.setHeader("content-disposition", `attachment; filename="${document.id}.umf.json"`);
      return res.type("application/json").send(JSON.stringify(document, null, 2) + "\n");
    }
    res.json({ document, gaps, validation: await validateBattenDocument(document) });
  }));

  /* Set or clear one of the app's declared secrets. Values go to the host's secret store and never come back. */
  const declaredSecret = async (id: string, secret: string) => {
    const { definition } = await getApp(id);
    const s = (definition.extensions?.["umf.connect"]?.secrets ?? []).find((x: any) => x.id === secret);
    if (!s) throw new AppError(404, "SECRET_UNKNOWN", `The app declares no secret ${secret}`);
    return s;
  };
  app.put("/api/apps/:id/secrets/:secret", wrap(async (req, res) => {
    const id = String(req.params.id);
    mayEdit(req, id);
    await declaredSecret(id, String(req.params.secret));
    const value = req.body?.value;
    if (typeof value !== "string" || !value.trim() || value.length > 16384) throw new AppError(400, "SECRET_VALUE", "Give the secret's value (up to 16 KB of text)");
    await secretStore().put(id, String(req.params.secret), value.trim());
    emitChange(id, 0, "release");
    res.json({ ok: true, secret: String(req.params.secret), set: true, where: secretStore().where });
  }));
  app.delete("/api/apps/:id/secrets/:secret", wrap(async (req, res) => {
    const id = String(req.params.id);
    mayEdit(req, id);
    await declaredSecret(id, String(req.params.secret));
    await secretStore().remove(id, String(req.params.secret));
    emitChange(id, 0, "release");
    res.json({ ok: true, secret: String(req.params.secret), set: false });
  }));

  /* The host the studio runs on: its batten.host document (bindings name providers and resources, never secrets), and the studio's own batten.application document. */
  app.get("/api/host", (_req, res) => {
    res.json({ name: hostName(), profile: hostProfile(), document: hostDocument(), application: studioApplicationDocument(), secrets: { provider: secretStore().provider, where: secretStore().where } });
  });

  /* Batten's services as this studio offers them: every capability in Batten's inventory, what apps built here use, what the studio itself uses, and which provider answers each on this host. */
  app.get("/api/services", (_req, res) => {
    res.json(serviceCatalog());
  });

  /* Remove an app that was never published (its owner only). */
  app.delete("/api/apps/:id", wrap(async (req, res) => {
    const id = String(req.params.id);
    const a = mayUse(req, id);
    if (!isOwner(userOf(req), a)) throw new AppError(403, "NOT_OWNER", "Only the app's owner may remove it");
    const definition = await deleteApp(id);
    await unregisterApp(id);
    await forgetSecrets(id, (definition.extensions?.["umf.connect"]?.secrets ?? []).map((s: any) => s.id));
    // Its draft data goes too: the draft schema and the roles UMF made for it, named exactly.
    const roles = await compileDeployment(definition, schemaFor(id)).then((d) => d.roles, () => [] as string[]);
    await dropAppData([schemaFor(id)], roles);
    forgetAppAssets(id);
    res.status(204).end();
  }));

  /* ---------- activity, lifecycle and notices ---------- */

  /* How the app is used and what its data holds. Those who may change it see the numbers; its owner sees who. */
  app.get("/api/apps/:id/activity", wrap(async (req, res) => {
    const id = String(req.params.id);
    const a = mayEdit(req, id);
    const u = userOf(req);
    const { definition } = await getApp(id);
    const state = readReleases(id);
    const latest = state.releases.at(-1);
    const liveDoc = latest ? releaseDefinition(id, latest.release) : null;
    const [usage, draft, live, purge] = await Promise.all([
      appActivity(id, { withPeople: isOwner(u, a) }),
      schemaStats(definition, schemaFor(id)),
      liveDoc ? schemaStats(liveDoc, liveSchemaFor(id)) : Promise.resolve(null),
      purgeState(id),
    ]);
    res.json({ usage, data: { draft, live }, releases: state.releases.map((r) => ({ release: r.release, version: r.version, at: r.at })), channels: state.channels, lifecycle: purge.lifecycle, purge, rights: { owner: isOwner(u, a) } });
  }));

  const mayOwn = (req: Request, id: string) => {
    const a = mayUse(req, id);
    if (!isOwner(userOf(req), a)) throw new AppError(403, "NOT_OWNER", "Only the app's owner may archive, restore or purge it");
    return a;
  };
  app.post("/api/apps/:id/archive", wrap(async (req, res) => {
    const id = String(req.params.id);
    mayOwn(req, id);
    res.json(await archiveApp(id, { at: req.body?.at ?? null, reason: req.body?.reason ?? null, by: userOf(req).email }));
  }));
  app.post("/api/apps/:id/restore", wrap(async (req, res) => {
    const id = String(req.params.id);
    mayOwn(req, id);
    res.json(await restoreApp(id, userOf(req).email));
  }));
  app.post("/api/apps/:id/purge", wrap(async (req, res) => {
    const id = String(req.params.id);
    mayOwn(req, id);
    const purged = await purgeApp(id, { confirm: String(req.body?.confirm ?? ""), by: userOf(req).email });
    await unregisterApp(id);
    res.json(purged);
  }));

  /* The person's roles in the app (for a notice's audience): from the release they get, or the draft. */
  const rolesIn = (u: User, id: string, a: AppAccess) => {
    const got = releasedTo(u, id);
    const doc = got ? releaseDefinition(id, got.release) : null;
    return doc ? liveRoles(u, doc, a) : [];
  };
  /* The notices this person sees now; ?all for everything, to manage (those who may change
     the app). Posting, changing, removing and dismissing them are on Batten (src/notices.ts). */
  app.get("/api/apps/:id/notices", wrap(async (req, res) => {
    const id = String(req.params.id);
    const a = mayUse(req, id);
    const u = userOf(req);
    const lc = lifecycleOf(id);
    if (req.query.all !== undefined) {
      if (!canEdit(u, a)) throw new AppError(403, "READ_ONLY", "Only those who may change the app manage its notices");
      return res.json({ notices: readNotices(id).map((n) => ({ ...archiveNoticeNow(n, lc), current: isCurrent(n) })), lifecycle: lc });
    }
    const draftRoles = !isPublished(id) ? (await getApp(id)).definition.extensions?.["umf.app"]?.roles?.filter((r: any) => (r.groups ?? []).some((g: string) => g === "*" || u.groups.includes(g))).map((r: any) => r.id) ?? [] : [];
    const notices = await noticesFor(id, { email: u.email, roles: [...rolesIn(u, id, a), ...draftRoles], groups: u.groups });
    res.json({ notices: notices.map((n) => archiveNoticeNow(n, lc)), lifecycle: lc });
  }));
  /* ---------- releases ---------- */

  app.get("/api/apps/:id/releases", wrap(async (req, res) => {
    const id = String(req.params.id);
    const a = mayUse(req, id);
    const u = userOf(req);
    const state = readReleases(id);
    res.json({ ...state, mine: releaseFor(u, a, state), rights: { publish: canEdit(u, a), groups: canShare(u, a) } });
  }));
  // Where the app stands, for the builder's status strip: its checks, services, latest release, sharing and use.
  app.get("/api/apps/:id/status", wrap(async (req, res) => {
    const id = String(req.params.id);
    const a = mayEdit(req, id);
    const [rec, used] = await Promise.all([getApp(id), peopleThisMonth()]);
    res.json(await appStatus(id, rec, a, used.get(id) ?? 0));
  }));
  app.get("/api/apps/:id/releases/plan", wrap(async (req, res) => {
    mayEdit(req, String(req.params.id));
    res.json(await planRelease(String(req.params.id), userOf(req).email));
  }));
  app.post("/api/apps/:id/releases", wrap(async (req, res) => {
    const id = String(req.params.id);
    mayEdit(req, id);
    refuseIfArchived(id);
    const channel = (req.body?.channel ?? "alpha") as Channel;
    const out = await publish(id, { by: userOf(req).email, note: String(req.body?.note ?? ""), channel });
    res.status(201).json(out);
  }));
  /* Moving releases between channels and choosing the release groups are on Batten (src/releases.ts). */

  /* Server-sent events: definition and data changes, so every open studio and
     preview refreshes when the agent (or anyone) changes the app. */
  app.get("/api/events", (req, res) => {
    res.set({ "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    res.flushHeaders();
    res.write(`event: hello\ndata: {}\n\n`);
    const u = userOf(req);
    const off = onAppChange((e) => { if (audience(u, e.appId)) res.write(`event: change\ndata: ${JSON.stringify(e)}\n\n`); });
    const ping = setInterval(() => res.write(`: ping\n\n`), 20000);
    req.on("close", () => { off(); clearInterval(ping); });
  });

  mountCatalog(app);
  mountBrand(app);
  mountAccount(app, { rights: appRights, auth: { mode: auth.config.mode, label: auth.config.label } });
  agent?.mount(app, appRights);

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) return res.status(err.status).json({ ok: false, code: err.code, message: err.message, details: err.details ?? null });
    if (err instanceof CatalogError) return res.status(err.status >= 400 && err.status < 600 ? err.status : 502).json({ ok: false, code: err.code, message: err.message });
    console.error(err);
    res.status(500).json({ ok: false, code: "INTERNAL", message: String((err as Error)?.message ?? err) });
  });
  return app;
}

/* The built web UI: its files, and index.html for every other page path (the
   UI routes in the browser). Hashed assets are cached for good; index.html
   never is, so a new version shows on the next load. */
function serveWeb(app: express.Express, webDir: string) {
  const dir = resolve(webDir);
  app.use("/assets", express.static(join(dir, "assets"), { immutable: true, maxAge: "1y", index: false, fallthrough: false }));
  app.use(express.static(dir, { index: false }));
  app.use((req, res, next) => {
    if ((req.method !== "GET" && req.method !== "HEAD") || req.path.startsWith("/api/") || req.path.startsWith("/socket.io/")) return next();
    // Relative to root: the folder may sit under a dot-folder, which sendFile refuses in a full path.
    res.set("cache-control", "no-cache").sendFile("index.html", { root: dir });
  });
}

/* A catalog that refuses or can't be reached, said plainly. */
const auditQuery = (req: Request) => ({ record: req.query.record ? String(req.query.record) : undefined, key: req.query.key ? String(req.query.key) : undefined, limit: req.query.limit ? Number(req.query.limit) : 100 });

function catalogProblem(e: any): never {
  if (e instanceof CatalogError) throw e;
  if (e?.code && /^(FORBIDDEN|NO_CATALOG|CATALOG_)/.test(e.code)) throw new AppError(e.code === "NO_CATALOG" ? 401 : 403, e.code, e.message);
  throw e;
}

/* addSource operations name a table; the studio reads its columns from the
   catalog as the person, and refuses what they couldn't do themselves. */
async function resolveSources(req: Request, operations: Operation[]): Promise<Operation[]> {
  if (!Array.isArray(operations) || !operations.some((o) => o?.op === "addSource")) return operations;
  const { catalog, token, user } = catalogFor(req);
  const out: Operation[] = [];
  for (const o of operations) {
    if (o?.op !== "addSource") { out.push(o); continue; }
    const args = (o.args ?? {}) as { asset?: string; access?: "read" | "change"; record?: string; title?: string; description?: string; limit?: number };
    const access = args.access === "change" ? "change" : "read";
    const table = await describeTable(catalog, token, user, String(args.asset ?? ""));
    const problem = accessProblem(table, access);
    if (problem) throw new AppError(403, "CATALOG_ACCESS", `${problem}; nothing was saved`);
    const base = sourceArgs(table, access);
    out.push({ op: "addSource", args: { ...base, ...(args.record ? { record: args.record } : {}), ...(args.title ? { title: args.title } : {}), ...(args.description ? { description: args.description } : {}), ...(args.limit ? { limit: args.limit } : {}) } });
  }
  return out;
}

/* Where an app belongs: its owner's own space, or a team's. */
function spaceOf(a: AppAccess) {
  const team = a.team ? getTeam(a.team) : null;
  return { team: team ? { id: team.id, name: team.name } : null };
}

function view(rec: { definition: any; verdict: any; version: number; history: any[] }, user?: User) {
  const a = readAccess(rec.definition.id);
  return {
    definition: rec.definition,
    summary: summarize(rec.definition),
    verdict: { valid: rec.verdict.valid, renderable: rec.verdict.renderable, errors: rec.verdict.errors, warnings: rec.verdict.unaccepted },
    version: rec.version,
    history: rec.history,
    ...(user ? { access: { owner: a.owner, edit: canEdit(user, a), share: canShare(user, a), mine: isOwner(user, a), ...spaceOf(a) } } : {}),
  };
}
