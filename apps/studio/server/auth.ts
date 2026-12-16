/* Signing in to the studio, with OpenID Connect.

   STUDIO_AUTH chooses who people are:
   - databricks-cli (the default on a machine signed in to the Databricks
     CLI: DATABRICKS_CONFIG_PROFILE): the person running the studio, as the
     workspace knows them. Their CLI sign-in gives their token; the workspace
     says who they are and their groups (SCIM /Me), and the same token reads
     Unity Catalog as them. The same person, groups and catalog as on the
     deployed studio;
   - none (the default otherwise): no sign-in; one local owner, with no data
     catalog;
   - local: a made-up organisation's identity provider on this machine
     (server/org/idp.ts), for the automated tests only;
   - oidc: the organisation's own provider (OIDC_ISSUER, OIDC_CLIENT_ID,
     OIDC_CLIENT_SECRET; OIDC_GROUPS_CLAIM names the claim holding a person's
     groups, "groups" by default). With a Databricks workspace as the issuer,
     the access token it returns also reads its Unity Catalog as the person;
   - databricks: the studio runs as a Databricks App, so the workspace has
     already signed the person in. Its proxy sends who they are and, with the
     app's user authorization, their own access token (X-Forwarded-Email,
     X-Forwarded-Access-Token). The studio asks the workspace who that token
     belongs to and their groups (SCIM /Me), so the identity is the
     workspace's answer, and the same token reads Unity Catalog as them.

   A session is a random id in an HttpOnly cookie; what it stands for (the
   person, and their token for the data catalog) stays on the server, under
   the studio's data folder, so a restart doesn't sign everyone out. */

import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "./files.js";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NextFunction, Request, Response, Express } from "express";
import * as oidc from "openid-client";
import { needHost, serviceToken } from "./databricks.js";
import { onDatabricksRecordsHost } from "./records.js";

export type User = { id: string; name: string; email: string; groups: string[]; builder: boolean; solo?: boolean };
type Session = { id: string; user: User; catalogToken: string | null; expiresAt: number; createdAt: number };
type Pending = { verifier: string; returnTo: string; at: number };

export type AuthConfig = {
  mode: "local" | "oidc" | "none" | "databricks" | "databricks-cli";
  issuer: string | null;
  clientId: string | null;
  clientSecret: string | null;
  groupsClaim: string;
  builderGroups: string[];
  publicUrl: string;
  resource: string | null;
  /** How people sign in, as people read it. */
  label: string;
  /** The organisation the sign-in belongs to, when it isn't the label (e.g. the Databricks workspace). */
  organisation?: string;
  /** Groups the sign-in already makes admins (on Databricks, the workspace's "admins"). */
  adminGroups?: string[];
};

const here = dirname(fileURLToPath(import.meta.url));
const DATA = () => process.env.STUDIO_DATA_DIR ?? join(here, "..", ".data");
const COOKIE = "studio_session";
export const OWNER: User = { id: "owner", name: "Studio owner", email: "owner@localhost", groups: ["studio-builders"], builder: true, solo: true };

export function publicUrl() {
  return (process.env.STUDIO_PUBLIC_URL ?? `http://localhost:${process.env.STUDIO_WEB_PORT ?? 5173}`).replace(/\/$/, "");
}

export class Auth {
  private sessions = new Map<string, Session>();
  private pending = new Map<string, Pending>();
  private client: Promise<oidc.Configuration> | null = null;
  private file: string;

  constructor(public config: AuthConfig) {
    this.file = join(DATA(), "sessions.json");
    if (existsSync(this.file)) {
      try {
        for (const s of JSON.parse(readFileSync(this.file, "utf8")) as Session[]) if (s.expiresAt > Date.now()) this.sessions.set(s.id, s);
      } catch { /* a damaged file only means signing in again */ }
    }
  }

  private persist() {
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify([...this.sessions.values()]), { mode: 0o600 });
  }

  private discovery() {
    const c = this.config;
    return (this.client ??= oidc.discovery(new URL(c.issuer!), c.clientId!, c.clientSecret ?? undefined, undefined, c.issuer!.startsWith("http://") ? { execute: [oidc.allowInsecureRequests] } : undefined).catch((e) => {
      this.client = null;
      throw e;
    }));
  }

  /* The session a request carries, if it is still good. */
  session(req: Request): Session | null {
    if (this.config.mode === "none") return { id: "none", user: OWNER, catalogToken: null, expiresAt: Infinity, createdAt: 0 };
    const id = cookieOf(req, COOKIE);
    const s = id ? this.sessions.get(id) : undefined;
    if (!s) return null;
    if (s.expiresAt <= Date.now()) { this.sessions.delete(s.id); this.persist(); return null; }
    return s;
  }

  /* The session a request carries, resolving what needs the identity provider
     (on Databricks: who the forwarded token belongs to, and their groups). */
  async resolve(req: Request): Promise<Session | null> {
    if (this.config.mode === "databricks") return this.databricksSession(req);
    if (this.config.mode === "databricks-cli") return this.cliSession();
    return this.session(req);
  }

  /* On this machine: the person signed in to the Databricks CLI, as the workspace knows them. */
  private async cliSession(): Promise<Session> {
    const token = await serviceToken().catch((e: any) => {
      throw Object.assign(new Error(String(e?.message ?? e)), { status: 401, code: "SIGNED_OUT" });
    });
    return this.sessionForToken(token, null);
  }

  private people = new Map<string, { at: number; user: User }>();
  private async databricksSession(req: Request): Promise<Session | null> {
    const token = headerOf(req, "x-forwarded-access-token");
    const email = headerOf(req, "x-forwarded-email") ?? headerOf(req, "x-forwarded-preferred-username");
    if (!token) {
      // Without user authorization the proxy still says who it is, but the studio cannot read the catalog as them.
      if (!email) return null;
      const user: User = { id: headerOf(req, "x-forwarded-user") ?? email, name: email, email, groups: [], builder: this.config.builderGroups.includes("*") };
      return { id: `dbx:${email}`, user, catalogToken: null, expiresAt: Infinity, createdAt: 0 };
    }
    return this.sessionForToken(token, email);
  }

  /* Who a workspace token belongs to, and their groups (kept ten minutes). */
  private async sessionForToken(token: string, email: string | null): Promise<Session> {
    const key = createHash("sha256").update(token).digest("hex");
    let hit = this.people.get(key);
    if (!hit || Date.now() - hit.at > 10 * 60_000) {
      const res = await fetch(`${needHost()}/api/2.0/preview/scim/v2/Me`, { headers: { authorization: `Bearer ${token}` } });
      if (!res.ok) throw Object.assign(new Error(`The workspace did not say who you are (${res.status}); reload the page to sign in again`), { status: 401, code: "SIGNED_OUT" });
      const me: any = await res.json();
      const groups: string[] = (me.groups ?? []).map((g: any) => String(g.display ?? "")).filter(Boolean);
      const mail = String(me.emails?.find((e: any) => e.primary)?.value ?? me.emails?.[0]?.value ?? me.userName ?? email ?? "");
      hit = {
        at: Date.now(),
        user: { id: String(me.id ?? mail), name: String(me.displayName ?? mail), email: mail, groups, builder: this.config.builderGroups.includes("*") || groups.some((g) => this.config.builderGroups.includes(g)) },
      };
      this.people.set(key, hit);
      for (const [k, v] of this.people) if (Date.now() - v.at > 30 * 60_000) this.people.delete(k);
    }
    return { id: `dbx:${key.slice(0, 16)}`, user: hit.user, catalogToken: token, expiresAt: Infinity, createdAt: 0 };
  }

  mount(app: Express) {
    app.get("/api/auth/login", (req, res, next) => this.login(req, res).catch(next));
    app.get("/api/auth/callback", (req, res, next) => this.callback(req, res).catch(next));
    app.post("/api/auth/logout", (req, res) => {
      const id = cookieOf(req, COOKIE);
      if (id && this.sessions.delete(id)) this.persist();
      res.set("set-cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`).json({ ok: true });
    });
    /* On this machine (the sample organisation's sign-in), the studio can also be used on your own:
       every builder feature, with apps on their own data, and no organisation or data catalog. */
    app.post("/api/auth/solo", (_req, res) => {
      if (this.config.mode !== "local") return res.status(403).json({ ok: false, code: "SIGN_IN_REQUIRED", message: "This studio needs you to sign in with your organisation" });
      const id = randomBytes(24).toString("base64url");
      const ttl = 30 * 24 * 3600 * 1000;
      this.sessions.set(id, { id, user: OWNER, catalogToken: null, expiresAt: Date.now() + ttl, createdAt: Date.now() });
      this.persist();
      res.set("set-cookie", `${COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(ttl / 1000)}`).json({ ok: true, user: OWNER });
    });
    app.get("/api/me", (req, res, next) => {
      this.resolve(req).then((s) => {
        // How the page signs in to the studio's records host (src/batten.ts): on Databricks, the records host reads the same forwarded identity the studio does.
        res.json({ user: s?.user ?? null, catalog: !!s?.catalogToken, auth: { mode: this.config.mode, label: this.config.label, solo: this.config.mode === "local" }, records: { signIn: onDatabricksRecordsHost() ? "forwarded" : "local-session" }, expiresAt: s && Number.isFinite(s.expiresAt) ? new Date(s.expiresAt).toISOString() : null });
      }, next);
    });
  }

  /* Everything under /api needs a signed-in person, except signing in and the health check. */
  guard() {
    return (req: Request, res: Response, next: NextFunction) => {
      if (/^\/api\/(health|auth\/|me$)/.test(req.path)) return next();
      this.resolve(req).then((s) => {
        if (!s) return res.status(401).json({ ok: false, code: "SIGNED_OUT", message: "Sign in to use the studio" });
        (req as Request & { studio?: Session }).studio = s;
        next();
      }, (e: any) => res.status(e?.status ?? 502).json({ ok: false, code: e?.code ?? "SIGN_IN_FAILED", message: String(e?.message ?? e) }));
    };
  }

  private async login(req: Request, res: Response) {
    // On Databricks the workspace signs people in before they reach the studio.
    if (this.config.mode === "none" || this.config.mode === "databricks" || this.config.mode === "databricks-cli") return res.redirect(303, "/");
    const config = await this.discovery();
    const verifier = oidc.randomPKCECodeVerifier();
    const state = oidc.randomState();
    const raw = String(req.query.return ?? "/");
    const returnTo = raw.startsWith("/") && !raw.startsWith("//") ? raw : "/";
    this.pending.set(state, { verifier, returnTo, at: Date.now() });
    for (const [k, p] of this.pending) if (Date.now() - p.at > 15 * 60 * 1000) this.pending.delete(k);
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: `${publicUrl()}/api/auth/callback`,
      scope: `openid profile email ${this.config.mode === "local" ? "groups catalog" : process.env.OIDC_SCOPES ?? "groups"}`.trim(),
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
      state,
      // Always ask who: switching between people is part of trying the studio.
      ...(this.config.mode === "local" ? { prompt: "login" } : {}),
      ...(this.config.resource ? { resource: this.config.resource } : {}),
    });
    res.redirect(303, url.href);
  }

  private async callback(req: Request, res: Response) {
    const config = await this.discovery();
    const state = String(req.query.state ?? "");
    const p = this.pending.get(state);
    if (!p) return res.redirect(303, "/?signin=expired");
    this.pending.delete(state);
    const current = new URL(req.originalUrl, publicUrl());
    const tokens = await oidc.authorizationCodeGrant(config, current, { pkceCodeVerifier: p.verifier, expectedState: state }, this.config.resource ? { resource: this.config.resource } : undefined);
    const claims = tokens.claims() ?? ({} as Record<string, unknown>);
    const groupsValue = claims[this.config.groupsClaim];
    const groups = (Array.isArray(groupsValue) ? groupsValue : typeof groupsValue === "string" ? groupsValue.split(/[ ,]+/) : []).map(String).filter(Boolean);
    const user: User = {
      id: String(claims.sub),
      name: String(claims.name ?? claims.preferred_username ?? claims.email ?? claims.sub),
      email: String(claims.email ?? claims.preferred_username ?? ""),
      groups,
      builder: this.config.builderGroups.includes("*") || groups.some((g) => this.config.builderGroups.includes(g)),
    };
    const id = randomBytes(24).toString("base64url");
    const ttl = Math.min(Number(tokens.expires_in ?? 8 * 3600), 12 * 3600) * 1000;
    this.sessions.set(id, { id, user, catalogToken: tokens.access_token ?? null, expiresAt: Date.now() + ttl, createdAt: Date.now() });
    this.persist();
    res.set("set-cookie", `${COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(ttl / 1000)}`).redirect(303, p.returnTo);
  }
}

export const sessionOf = (req: Request) => (req as Request & { studio?: Session }).studio ?? null;
export const userOf = (req: Request): User => sessionOf(req)?.user ?? OWNER;

function headerOf(req: Request, name: string) {
  const v = req.headers[name];
  const s = Array.isArray(v) ? v[0] : v;
  return s && s.trim() ? s.trim() : null;
}

function cookieOf(req: Request, name: string) {
  for (const part of String(req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}
