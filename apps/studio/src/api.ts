/* The studio API, from the browser. */
import type { ActionResult, AppDefinition, DataClient, HistoryEntry, Identity, Snapshot } from "@ux-builder/app-runtime/contract";
import type { AppStatus } from "./status-strip";
export type { AppStatus };

export type Diagnostic = { code: string; path: string; message: string; severity: "error" | "warning" };
export type Verdict = { valid: boolean; renderable: boolean; errors: Diagnostic[]; warnings: Diagnostic[] };
export type VersionMeta = { version: number; at: string; by: string; summary: string; operations: Array<{ op: string }> };
export type AppRights = { owner: string | null; edit: boolean; share: boolean; mine: boolean; team: { id: string; name: string } | null };
export type AppView = { definition: AppDefinition; summary: any; verdict: Verdict; version: number; history: VersionMeta[]; access?: AppRights };
export type CatalogEntry = { id: string; name: string; description?: string; useCase?: string; version: string; revision: number; updatedAt?: string; variantOf: { id: string; version: string } | null; theme?: string; brandKit?: string | null; brandKitVersion?: number | null; access?: AppRights; lifecycle?: Lifecycle; peopleThisMonth?: number; published?: boolean };

/* An app's lifecycle, use and notices (server/lifecycle.ts, usage.ts, notices.ts). */
export type Lifecycle = { state: "active" | "archiving" | "archived"; archiveAt: string | null; archivedBy: string | null; reason: string | null };
export type SchemaStats = { exists: boolean; tables: Array<{ record: string; rows: number; bytes: number }>; rows: number; bytes: number; audit: { rows: number; bytes: number } };
export type Activity = {
  usage: {
    people7: number; people30: number; visits30: number; changes30: number; lastUsed: string | null;
    days: Array<{ day: string; people: number; visits: number; changes: number }>;
    releases: Array<{ release: number; people: number; lastUsed: string }>;
    people?: Array<{ person: string; name: string | null; lastUsed: string; visits30: number; changes30: number; release: number }>;
  };
  data: { draft: SchemaStats; live: SchemaStats | null };
  releases: Array<{ release: number; version: number; at: string }>;
  channels: Record<Channel, number | null>;
  lifecycle: Lifecycle;
  purge: { lastActivity: string | null; idleDays: number; afterDays: number; purgeableAt: string | null; canPurge: boolean; why: string };
  rights: { owner: boolean };
};
export type NoticeTone = "info" | "warning" | "success" | "error";
export type NoticeAudience = { everyone: true } | { roles?: string[]; groups?: string[] };
export type AppNotice = { id: string; tone: NoticeTone; title?: string; message: string; startsAt?: string; endsAt?: string; audience: NoticeAudience; dismissible: boolean; source?: "archive"; by: string; at: string; current?: boolean };
export type NoticeInput = { tone?: NoticeTone; title?: string; message?: string; startsAt?: string | null; endsAt?: string | null; audience?: NoticeAudience; dismissible?: boolean };
export type AppKind = "reporting" | "data-management" | "own-data";
export type AppAccess = { owner: string | null; editors: string[]; users: string[]; roles?: Record<string, string[]>; team?: string | null };

/* What changed between two versions, in plain words (packages/app-definition changes.mjs), and where the preview shows it. */
export type ChangeItem = { change: "added" | "changed" | "removed"; what: string; area: string; screen?: string; region?: string };
export type VersionChanges = { from: number; to: number; items: ChangeItem[]; show: { screen: string; regions: Record<string, "added" | "changed"> } | null };

/* The account (server/account.ts): the organisation, studio roles and teams. */
export type TeamRole = "admin" | "builder" | "member";
export type Team = { id: string; name: string; description: string; members: Array<{ id?: string; principal: string; role: TeamRole }>; createdAt: string; createdBy: string; myRole: TeamRole | null; mayManage: boolean; apps: number; library: number };
export type Account = {
  organisation: { name: string; signIn: string; mode: string; solo: boolean };
  me: { name: string; email: string; groups: string[]; roles: { admin: boolean; builder: boolean } };
  teams: Team[];
  teamRoles: TeamRole[];
  admins?: string[];
};

/* The library (server/library.ts): things kept once and used in many apps. */
export type AssetKind = "brand-kit" | "connection" | "channel";
export type Scope = { kind: "personal"; owner: string } | { kind: "team"; team: string } | { kind: "organisation" } | { kind: "app"; app: string };
export type LibraryItem = {
  id: string; kind: AssetKind; name: string; description: string; scope: Scope; kept: string; madeIn: { app: string; name: string } | null;
  createdAt: string; createdBy: string; updatedAt: string; version: number; latestVersion: number;
  versions: Array<{ version: number; at: string; by: string; note: string | null }>;
  rights: { change: boolean };
  brandKit?: BrandKit;
  connection?: { title: string; baseUrl: string; auth: string; operations: Array<{ id: string; title: string; method: string; path: string }>; secrets: Array<{ id: string; title: string }> };
  channel?: { title: string; kind: string; templates: Array<{ id: string; subject: string | null; text: string }> };
  content?: any;
  existing?: boolean;
};
export type ScopeInput = { kind: "personal" } | { kind: "team"; team: string } | { kind: "organisation" };

/* Releases: what the app's people use, on its live data. */
export type Channel = "alpha" | "beta" | "ga";
export const CHANNEL_LABEL: Record<Channel, string> = { alpha: "Alpha", beta: "Beta", ga: "GA" };
export type Release = { release: number; version: number; at: string; by: string; note: string; digest: string; changes: string[]; warnings: string[]; dataSteps?: Array<{ id: string; name: string; changed: number }> };
export type ReleaseState = { releases: Release[]; channels: Record<Channel, number | null>; groups: { alpha: string[]; beta: string[] }; mine: { channel: Channel; release: number } | null; rights: { publish: boolean; groups: boolean } };
export type DesignFinding = { severity: "error" | "warning"; rule: string; title: string; message: string; fix: string | null; screens: string[]; seen: string[]; count: number; whose: "app" | "studio" };
export type DesignCheck = { status: "off" | "failed"; why: string } | { status: "running" } | { status: "done"; report: { screens: Array<{ screen: string; person: string }>; notOpened: Array<{ screen: string; why: string }>; errors: number; warnings: number; findings: DesignFinding[] } };
export type ReleasePlan = { design: DesignCheck; version: number; upToDate: boolean; latest: Release | null; blocked: string[]; checks: { ran: number; passed: number; failed: number; failing: Array<{ id: string; title: string; message: string }> }; needs: Needs; migration: { schema: string; first: boolean; changes: string[]; warnings: string[]; blocked: string[]; statements: Array<{ sql: string; why: string }> }; dataSteps: Array<{ id: string; name: string; why?: string; changes: number | null }> };
export type LiveView = { available: true; definition: AppDefinition; release: Release; channel: Channel; identity: Identity; tries: Array<{ id: string; name: string; roles: string[] }>; lifecycle: Lifecycle };
export type LiveAnswer = LiveView | { available: false; reason: "NOT_PUBLISHED" | "NOT_RELEASED_TO_YOU" };
export type AuditEntry = { id: string; at: string; actor: { email: string | null; name: string | null; roles: string[] }; action: string | null; release: number | null; record: string; key: string; change: "insert" | "update" | "delete"; before: Record<string, unknown> | null; after: Record<string, unknown> | null };

/* The organisation's data catalog, as the signed-in person sees it. */
export type TableAccess = { read: boolean; change: boolean; readVia: string | null; changeVia: string | null };
export type CatalogInfo = { available: boolean; label: string; local: boolean; host: string | null };
export type CatalogTree = Array<{ name: string; comment: string | null; schemas: Array<{ name: string; fullName: string; comment: string | null; tables: Array<{ name: string; fullName: string; comment: string | null; access: TableAccess }> }> }>;
export type CatalogColumn = { name: string; type: string; typeName: string; comment: string | null; nullable: boolean; mask: { function: string; comment: string | null } | null; values: string[] | null };
export type CatalogTable = {
  fullName: string; catalog: string; schema: string; name: string; comment: string | null; owner: string | null;
  columns: CatalogColumn[]; primaryKey: string | null; foreignKeys: Array<{ column: string; parent: string; parentColumn: string }>;
  rowFilter: { function: string; columns: string[]; comment: string | null } | null; access: TableAccess;
};
export type ApiError = { ok: false; code: string; message: string; details?: any };
export type ChecksAfterChange = { ran: number; passed: number; failed: number; failing: Array<{ id: string; title: string; step: number; message: string }> };
export type CheckStep = { index: number; as: string; note?: string; kind: "assert" | "action"; action?: string; ok: boolean; expected?: string; got?: string; message?: string };
export type CheckRun = { version: number; ran: number; passed: number; failed: number; checks: Array<{ id: string; title: string; ok: boolean; total: number; steps: CheckStep[] }> };
export type Need = { id: string; requirement: string | null; interface: { id: string; version: string }; title: string; kind: "data" | "catalog" | "secret" | "service" | "identity" | "schedule" | "messages"; required: boolean; status: "ready" | "missing" | "unchecked"; detail: string; provider: string | null; secret?: string; access: string[] };
/** The app's requirements document (a HELIX PRD) as data: @ux-builder/app-definition prdOf. */
export type PrdRequirement = { id: string; ref: string; refGiven: boolean; title: string; detail: string | null; area: string | null; source: string | null; priority: "now" | "next" | "later" | null; status: string; statusLabel: string; blocked: { why: string; service: string | null } | null; checks: Array<{ id: string; title: string; ok: boolean | null }> };
export type Prd = {
  kind: "product";
  title: string;
  app: { id: string; name: string; version: string | null; revision: number | null; release: number | null };
  subtitle: string | null;
  summary: { text: string | null; facts: string[] };
  problem: string | null;
  goals: string[];
  metrics: Array<{ metric: string; target: string | null; method: string | null; basis: "hypothesis" | "supported" }>;
  nonGoals: string[];
  personas: Array<{ name: string; primary: boolean; who: string | null; goals: string | null; painPoints: string | null; role: { id: string; name: string } | null; fromRoles: boolean }>;
  segments: Array<{ user: string; context?: string; needs?: string[]; evidence?: string; confidence?: string; status?: string }>;
  needs: Array<{ need: string; importance?: string; evidence?: string; confidence?: string; status?: string }>;
  requirements: { now: PrdRequirement[]; next: PrdRequirement[]; later: PrdRequirement[]; unprioritised: PrdRequirement[]; dropped: PrdRequirement[] };
  subsystems: Array<{ name: string; requirements: PrdRequirement[] }>;
  acceptance: Array<{ id: string; title: string; requirements: Array<{ ref: string; title: string; priority: string | null }>; input: string; scenario: string[]; expected: string; ok: boolean | null }>;
  technical: {
    platform: string[];
    roles: Array<{ name: string; description: string | null; groups: string[] }>;
    data: Array<{ name: string; description: string | null; fields: string[] }>;
    sources: Array<{ table: string; access: string; record?: string }>;
    connections: Array<{ title: string; address: string; operations: number; description: string | null }>;
    schedules: Array<{ title: string; when: string; action: string; role: string }>;
    channels: Array<{ title: string; kind: string; templates: number }>;
  };
  constraints: Array<{ kind: "technical" | "business" | "legal" | null; text: string }>;
  assumptions: Array<{ text: string; detail: string | null; status: string; source: string | null }>;
  decisions: Array<{ title: string; answer: string | null; source: string | null }>;
  dependencies: string[];
  risks: Array<{ risk: string; probability: string | null; impact: string | null; mitigation: string | null }>;
  questions: Array<{ title: string; detail: string | null; assumed: string | null; blocks: string[] }>;
  successCriteria: { items: string[]; checks: { ran: number; passed: number; failed: number } | null; built: number; total: number };
  gaps: Array<{ section: string; what: string }>;
};

/** What an app needs from its host: a Batten application document (batten.application), with a row per thing to set up. */
/** A Batten capability as this studio offers it (GET /api/services; server/services.ts). */
export type StudioService = {
  id: string; title: string; summary: string; status: "shipped" | "designed" | "requested";
  interface: { id: string; version: string } | null;
  providers: Array<{ host: string; name: string; majors: number[] }>;
  gaps: string[];
  links: { contract?: string; guide?: string; design?: string; settings?: string };
  use: "apps" | "studio" | "not-yet";
  apps: { requirement: string | null; uses: string; add: string } | null;
  studio: { requirement: string; required: boolean } | null;
  provider: string | null;
};
export type ServiceCatalog = { host: { name: string; id: string; mode: string; identity: string }; source: { repository: string; branch: string }; services: StudioService[] };
export type Needs = { application: { id: string; extensions: Record<string, any> }; requirements: Need[]; gaps: Array<{ what: string; why: string }>; host: { id: string; mode: string; identity: string }; ready: boolean; missing: string[] };

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  // A sign-in that has expired in front of the studio (a Databricks App's own proxy) answers with no JSON at all: say so, never an empty error.
  const data = await res.json().catch(() => (res.status === 401 || res.status === 403
    ? { ok: false, code: "SIGNED_OUT", message: "Your sign-in has expired: reload the page to sign in again (nothing you saved is lost)" }
    : { ok: false, code: "BAD_RESPONSE", message: `The studio answered ${res.status}${res.statusText ? ` ${res.statusText}` : ""}` }));
  if (res.status === 401 && data?.code === "SIGNED_OUT" && typeof window !== "undefined") window.dispatchEvent(new Event("studio:signed-out"));
  if (!res.ok) throw Object.assign(new Error(data.message ?? res.statusText), { status: res.status, body: data as ApiError });
  return data as T;
}

export const api = {
  health: () => call<{ ok: boolean; umf: string; database: string; agent: boolean }>("GET", "/api/health"),
  themes: () => call<{ themes: Array<{ name: string; title: string; designSystem: string; default: string }> }>("GET", "/api/themes"),
  apps: () => call<{ apps: CatalogEntry[] }>("GET", "/api/apps"),
  createApp: (input: { name: string; useCase?: string; description?: string; theme?: string; brandKit?: string; brandKitVersion?: number; team?: string; designSystem?: string; appearance?: string; by?: string; kind?: AppKind; sources?: Array<{ asset: string; access?: "read" | "change" }> }) => call<AppView>("POST", "/api/apps", input),
  access: (id: string) => call<{ access: AppAccess; rights: AppRights }>("GET", `/api/apps/${encodeURIComponent(id)}/access`),
  directory: () => call<{ groups: Array<{ id: string; name: string; description: string }>; people: Array<{ email: string; name: string; title: string }> }>("GET", "/api/directory"),
  catalog: () => call<CatalogInfo>("GET", "/api/catalog"),
  catalogTree: () => call<{ catalog: CatalogInfo; tree: CatalogTree }>("GET", "/api/catalog/tree"),
  catalogTable: (fullName: string) => call<CatalogTable>("GET", `/api/catalog/tables/${encodeURIComponent(fullName)}`),
  catalogRows: (fullName: string, limit = 20) => call<{ columns: string[]; rows: Array<Record<string, string | null>> }>("GET", `/api/catalog/tables/${encodeURIComponent(fullName)}/rows?limit=${limit}`),
  app: (id: string) => call<AppView>("GET", `/api/apps/${encodeURIComponent(id)}`),
  releases: (id: string) => call<ReleaseState>("GET", `/api/apps/${encodeURIComponent(id)}/releases`),
  status: (id: string) => call<AppStatus>("GET", `/api/apps/${encodeURIComponent(id)}/status`),
  releasePlan: (id: string) => call<ReleasePlan>("GET", `/api/apps/${encodeURIComponent(id)}/releases/plan`),
  publish: (id: string, input: { note?: string; channel?: Channel }) => call<{ release: Release }>("POST", `/api/apps/${encodeURIComponent(id)}/releases`, input),
  live: (id: string, as?: string) => call<LiveAnswer>("GET", `/api/apps/${encodeURIComponent(id)}/live${as ? `?as=${encodeURIComponent(as)}` : ""}`),
  audit: (id: string, where: "live" | "draft", q: { record?: string; key?: string; limit?: number } = {}) =>
    call<{ entries: AuditEntry[] }>("GET", `/api/apps/${encodeURIComponent(id)}/${where === "live" ? "live" : "runtime"}/audit?${new URLSearchParams(Object.entries(q).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])).toString()}`),
  apply: (id: string, operations: Array<{ op: string; args?: unknown }>, summary?: string, by = "person") => call<AppView & { redeployed: boolean; checks: ChecksAfterChange | null; unchanged?: true }>("POST", `/api/apps/${encodeURIComponent(id)}/operations`, { operations, summary, by }),
  variant: (id: string, input: { name: string; note?: string; by?: string }) => call<AppView>("POST", `/api/apps/${encodeURIComponent(id)}/variants`, input),
  changes: (id: string, from: number, to: number) => call<VersionChanges>("GET", `/api/apps/${encodeURIComponent(id)}/changes?from=${from}&to=${to}`),
  restore: (id: string, version: number, by = "person") => call<AppView>("POST", `/api/apps/${encodeURIComponent(id)}/versions/${version}/restore`, { by }),
  reset: (id: string) => call<{ ok: boolean }>("POST", `/api/apps/${encodeURIComponent(id)}/runtime/reset`, {}),
  designCheck: (id: string, wait = false) => call<DesignCheck & { version: number }>("GET", `/api/apps/${encodeURIComponent(id)}/design-check${wait ? "?wait=1" : ""}`),
  checks: (id: string, only?: string[]) => call<CheckRun>("POST", `/api/apps/${encodeURIComponent(id)}/checks`, only ? { only } : {}),
  services: () => call<ServiceCatalog>("GET", "/api/services"),
  needs: (id: string) => call<Needs>("GET", `/api/apps/${encodeURIComponent(id)}/needs`),
  setSecret: (id: string, secret: string, value: string) => call<{ ok: true }>("PUT", `/api/apps/${encodeURIComponent(id)}/secrets/${encodeURIComponent(secret)}`, { value }),
  clearSecret: (id: string, secret: string) => call<{ ok: true }>("DELETE", `/api/apps/${encodeURIComponent(id)}/secrets/${encodeURIComponent(secret)}`),
  deployment: (id: string) => call<{ schema: string; steps: Array<{ id: string; kind: string; sql: string }>; digest: string }>("GET", `/api/apps/${encodeURIComponent(id)}/deployment`),
  agentSession: () => call<{ realtimeUrl: string | null; token: string; model: string; description: string }>("GET", "/api/agent/session"),
  designSystems: () => call<{ designSystems: DesignSystemInfo[]; /** Why this studio reads no websites, if it doesn't. */ noWebsites: string | null }>("GET", "/api/brand/design-systems"),
  captureBrand: (url: string, designSystem?: string) => call<BrandCapture>("POST", "/api/brand/captures", { url, designSystem }),
  brandCapture: (id: string, designSystem?: string) => call<BrandCapture>("GET", `/api/brand/captures/${encodeURIComponent(id)}${designSystem ? `?designSystem=${encodeURIComponent(designSystem)}` : ""}`),
  brandFromLogo: (filename: string, data: string, designSystem?: string) => call<BrandCapture>("POST", "/api/brand/captures/logo", { filename, data, designSystem }),
  adjustBrandOption: (captureId: string, input: { optionId: string; designSystem: string; adjust: Record<string, number> }) => call<PaletteOption>("POST", `/api/brand/captures/${encodeURIComponent(captureId)}/adjust`, input),
  /** The option chosen in an app's brand step, as the app's own kit (a new version when it has one). */
  saveAppBrand: (appId: string, input: { captureId: string; optionId: string; designSystem: string; name?: string; adjust?: Record<string, number> }) => call<BrandKit>("POST", `/api/apps/${encodeURIComponent(appId)}/brand`, input),
  brandKitSources: (id: string, version?: number | null) => call<KitSources>("GET", `/api/library/${encodeURIComponent(id)}/sources${version ? `?version=${version}` : ""}`),
  brandKitTokens: (id: string, version?: number | null) => call<KitTokens>("GET", `/api/library/${encodeURIComponent(id)}/tokens${version ? `?version=${version}` : ""}`),
  brandKitDownload: (id: string, version?: number | null) => `/api/library/${encodeURIComponent(id)}/tokens.json${version ? `?version=${version}` : ""}`,
  account: () => call<Account>("GET", "/api/account"),
  /** What still belongs to a team; it is removed on Batten (src/batten.ts) only when nothing does. */
  teamUse: (id: string) => call<{ apps: string[]; library: string[] }>("GET", `/api/teams/${encodeURIComponent(id)}/use`),
  accountApps: () => call<{ apps: Array<{ id: string; name: string; owner: string | null; team: string | null; teamName: string | null; updatedAt?: string }> }>("GET", "/api/account/apps"),
  library: (kind?: AssetKind) => call<{ items: LibraryItem[] }>("GET", `/api/library${kind ? `?kind=${kind}` : ""}`),
  libraryItem: (id: string, version?: number | null) => call<LibraryItem>("GET", `/api/library/${encodeURIComponent(id)}${version ? `?version=${version}` : ""}`),
  keepInLibrary: (input: { kind?: AssetKind; name: string; description?: string; scope: ScopeInput; content?: unknown; from?: { asset: string; version?: number }; madeIn?: { app: string; name: string } }) => call<LibraryItem>("POST", "/api/library", input),
  newLibraryVersion: (id: string, input: { content?: unknown; from?: { asset: string; version?: number }; note?: string }) => call<LibraryItem>("POST", `/api/library/${encodeURIComponent(id)}/versions`, input),
  changeLibraryItem: (id: string, input: { name?: string; description?: string; scope?: ScopeInput }) => call<LibraryItem>("PUT", `/api/library/${encodeURIComponent(id)}`, input),
  removeLibraryItem: (id: string) => call<{ ok: true }>("DELETE", `/api/library/${encodeURIComponent(id)}`),
  prd: (id: string, release?: number | null) => call<{ prd: Prd; releases: Array<{ release: number; version: number; note: string }> }>("GET", `/api/apps/${encodeURIComponent(id)}/prd${release != null ? `?release=${release}` : ""}`),
  activity: (id: string) => call<Activity>("GET", `/api/apps/${encodeURIComponent(id)}/activity`),
  archive: (id: string, input: { at?: string | null; reason?: string }) => call<Lifecycle>("POST", `/api/apps/${encodeURIComponent(id)}/archive`, input),
  unarchive: (id: string) => call<Lifecycle>("POST", `/api/apps/${encodeURIComponent(id)}/restore`, {}),
  purge: (id: string, confirm: string) => call<{ app: string; schemas: string[]; roles: string[]; kept: string[]; secrets: number; conversations: number }>("POST", `/api/apps/${encodeURIComponent(id)}/purge`, { confirm }),
  removeApp: (id: string) => call<void>("DELETE", `/api/apps/${encodeURIComponent(id)}`),
  notices: (id: string) => call<{ notices: AppNotice[]; lifecycle: Lifecycle }>("GET", `/api/apps/${encodeURIComponent(id)}/notices`),
  allNotices: (id: string) => call<{ notices: AppNotice[]; lifecycle: Lifecycle }>("GET", `/api/apps/${encodeURIComponent(id)}/notices?all`),
  // Posting, changing, removing and dismissing notices are on Batten (app-records.ts).
  /* The services people connect their own account to (umf.connect oauth2-user), as the signed-in person. */
  connections: (id: string) => call<{ connections: Array<{ id: string; title: string; connected: boolean }>; callback: string }>("GET", `/api/apps/${encodeURIComponent(id)}/live/connections`),
  disconnect: (id: string, connection: string) => call<{ ok: true }>("DELETE", `/api/apps/${encodeURIComponent(id)}/live/connections/${encodeURIComponent(connection)}`),
  connectAddress: (id: string, connection: string, back: string) => `/api/apps/${encodeURIComponent(id)}/live/connections/${encodeURIComponent(connection)}/connect?return=${encodeURIComponent(back)}`,
  inbox: (id: string, { live, as }: { live: boolean; as?: string }) => call<{ messages: InboxMessage[]; unread: number }>("GET", live ? `/api/apps/${encodeURIComponent(id)}/live/inbox` : `/api/apps/${encodeURIComponent(id)}/runtime/inbox?as=${encodeURIComponent(as ?? "")}`),
  inboxRead: (id: string, { live, as, message }: { live: boolean; as?: string; message?: string }) => call<{ ok: true }>("POST", `/api/apps/${encodeURIComponent(id)}/${live ? "live" : "runtime"}/inbox/read`, { as, id: message }),
  schedules: (id: string) => call<{ release: number | null; schedules: ScheduleState[] }>("GET", `/api/apps/${encodeURIComponent(id)}/schedules`),
  runSchedule: (id: string, schedule: string) => call<ScheduleRunResult>("POST", `/api/apps/${encodeURIComponent(id)}/runtime/schedules/${encodeURIComponent(schedule)}/run`, {}),
  // Pausing and resuming a schedule are on Batten (app-records.ts).
};

/* Messages an app sent a person (its notify steps), and its schedules with their runs. */
export type InboxMessage = { id: string; channel: string; template: string; subject: string | null; body: string; sender: string | null; about: { record: string; key: string } | null; sentAt: string; readAt: string | null };
export type ScheduleRun = { fireAt: string; release: number | null; data: "live" | "draft"; startedAt: string; finishedAt: string | null; outcome: string | null; code: string | null; message: string | null; changed: number; sent: number; refused: number };
export type ScheduleState = {
  schedule: { id: string; title?: string; description?: string; action: string; when: string; timezone: string; catch_up?: "none" | "latest"; role: string };
  inDraft: boolean;
  released: boolean;
  paused: boolean;
  pausedBy: string | null;
  next: string[];
  runs: ScheduleRun[];
};
export type ScheduleRunResult = { ok: boolean; code?: string; message?: string; changed: number; delivery: { sent: number; repeated: number; refused: Array<{ to: string; why: string }> } };

/* Brand: a website's brand, the palette options made from it, and kits. */
export type DesignSystemInfo = { name: string; title: string; summary: string };
export type KitTokens = { light: Record<string, string>; dark: Record<string, string> };
export type ColourFinding = { rule: string; title: string; appearance: "light" | "dark" | "both"; severity: "error" | "review"; message: string };
export type StyleInfo = DesignSystemInfo & { findings: ColourFinding[] };
export type AdjustRange = { name: string; label: string; min: number; max: number; default: number; step: number };
export type Swatches = Record<"structure" | "accent" | "ground" | "surface" | "text", string>;
export type PaletteOption = { id: string; title: string; description: string; strategy: string; tokens: KitTokens; swatches: Record<"light" | "dark", Swatches>; findings: ColourFinding[]; settings: Record<string, number>; adjusted?: Record<string, number> };
export type BrandCapture = {
  id: string; source: "website" | "logo"; url: string; finalUrl: string; title: string; name: string; capturedAt: string; screenshot: string | null; screenshotHeight?: number | null; logo: string | null;
  styles: StyleInfo[]; adjustable: AdjustRange[];
  analysis: {
    colours: Array<{ hex: string; share: number; sources: Array<{ kind: string; label: string }> }>;
    monochrome: boolean;
    page: { appearance: "light" | "dark"; background: string; text: string | null };
    fonts: { body: string; heading: string | null; loaded: string[] };
    style: { buttonRadius: number | null; pill: boolean; designSystem: string; reason: string };
  };
  designSystem: string; options: PaletteOption[]; notes: string[];
};
export type BrandKit = {
  id: string; name: string; description: string; version: number; latestVersion: number;
  versions: Array<{ version: number; at: string; by: string; note: string | null }>;
  scope: Scope; kept: string; madeIn: { app: string; name: string } | null; createdAt: string; createdBy: string;
  source: { url: string; title: string; captureId: string } | null; designSystem: string;
  option: { id: string; title: string; description: string; strategy: string; adjusted?: Record<string, number> };
  swatches: { structure?: string; accent?: string; ground?: string; surface?: string };
  colours: Array<{ hex: string; sources: string[] }>; findings: ColourFinding[]; usedBy: Array<{ id: string; name: string; version: number | null; release?: number }>;
  /** Set on library listings: whether this person may add versions, rename, move or remove it. */
  mayChange?: boolean;
};
/* Where a kit came from (its capture, read-only) and what was chosen from it. */
export type KitSources = {
  kit: BrandKit;
  chosen: { option: { id: string; title: string; description: string; strategy: string }; designSystem: string; settings: Record<string, number> | null; adjusted: Record<string, number> | null; findings: ColourFinding[] };
  capture: null | {
    id: string; source: "website" | "logo"; url: string; finalUrl: string; title: string; name: string; capturedAt: string;
    screenshot: string | null; screenshotHeight: number | null; logo: string | null;
    colours: BrandCapture["analysis"]["colours"]; fonts: BrandCapture["analysis"]["fonts"]; style: BrandCapture["analysis"]["style"]; notes: string[];
  };
  missing: string | null;
};

/* One EventSource for the whole tab: definition and data changes. */
export type ChangeEvent = { appId: string; version: number; kind: "definition" | "data" | "release" | "live" | "notices" | "inbox" | "schedules" | "access" | "design" };
const changeListeners = new Set<(e: ChangeEvent) => void>();
let source: EventSource | null = null;
export function onChange(listener: (e: ChangeEvent) => void) {
  if (!source && typeof EventSource !== "undefined") {
    source = new EventSource("/api/events");
    source.addEventListener("change", (ev) => {
      const e = JSON.parse((ev as MessageEvent).data) as ChangeEvent;
      changeListeners.forEach((l) => l(e));
    });
  }
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

/* The app's DataClient, as one person: the draft's data (the builder's preview), or with live: the live data, as the person who is signed in ("as" a role, for editors trying one). */
export function httpClient(appId: string, identity: Identity, { live = false }: { live?: boolean } = {}): DataClient {
  const base = `/api/apps/${encodeURIComponent(appId)}/${live ? "live" : "runtime"}`;
  return {
    identity,
    async snapshot(): Promise<Snapshot> {
      const s = await call<Snapshot & { identity: Identity }>("GET", `${base}/snapshot?as=${encodeURIComponent(identity.id)}`);
      return { records: s.records, now: s.now, revision: s.revision };
    },
    async run(action, params): Promise<ActionResult> {
      const res = await fetch(`${base}/actions/${encodeURIComponent(action)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ as: identity.id, params }) });
      return (await res.json()) as ActionResult;
    },
    async runEach(action, each): Promise<ActionResult> {
      const res = await fetch(`${base}/actions/${encodeURIComponent(action)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ as: identity.id, each }) });
      return (await res.json()) as ActionResult;
    },
    async undo(token) {
      const res = await fetch(`${base}/undo`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ as: identity.id, undo: token }) });
      return (await res.json()) as { ok: true } | { ok: false; code: string; message: string };
    },
    async history(q): Promise<HistoryEntry[]> {
      const query = new URLSearchParams({ as: identity.id, ...Object.fromEntries(Object.entries(q).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])) });
      return (await call<{ entries: HistoryEntry[] }>("GET", `${base}/history?${query}`)).entries;
    },
    subscribe(listener) {
      // The draft's data changes with definition and data events; the live data with live ones (and new releases).
      return onChange((e) => { if (e.appId === appId && (live ? e.kind === "live" || e.kind === "release" : e.kind === "data" || e.kind === "definition")) listener(); });
    },
  };
}
