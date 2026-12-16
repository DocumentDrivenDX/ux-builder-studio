/* People connecting their own accounts to an app's services (umf.connect
   auth oauth2-user): their calendar, their repositories. Each person signs in
   to the service once (OAuth 2 authorization code with PKCE); the studio keeps
   their tokens in the host's secret store, one entry per app, connection and
   person, and the app's calls on that connection go out as them.

   This is a stopgap for a Batten gap: Batten keeps secrets per application
   (batten.secrets) and has no sign-in flow to another service for each person
   yet. Nothing about any service or app is here. */

import { createHash, randomBytes } from "node:crypto";
import { authorizeAddress, exchangeCode, personalConnections } from "@ux-builder/app-definition";
import { publicUrl } from "./auth.js";
import { secretStore } from "./host.js";

type Person = { email?: string | null };
type Held = { access_token?: string; refresh_token?: string | null; expires_at?: number | null; scope?: string | null; connected_at?: string };

/** Where a service sends people back after they connect; registered with the service by whoever sets the app's client up. */
export const callbackAddress = () => `${publicUrl()}/api/connections/callback`;

const purpose = (connection: string, email: string) => `person.${connection}.${createHash("sha256").update(email.trim().toLowerCase()).digest("hex").slice(0, 24)}`;

/** The host's store of each person's tokens for one app, as umf.connect's `person` option wants it. */
export function personTokens(appId: string) {
  const store = secretStore();
  return {
    async get(connection: string, who: Person): Promise<Held | null> {
      if (!who?.email) return null;
      const raw = await store.get(appId, purpose(connection, who.email));
      if (!raw) return null;
      try { return JSON.parse(raw) as Held; } catch { return null; }
    },
    async put(connection: string, who: Person, held: Held) {
      if (!who?.email) return;
      await store.put(appId, purpose(connection, who.email), JSON.stringify(held));
    },
    async remove(connection: string, who: Person) {
      if (!who?.email) return;
      await store.remove(appId, purpose(connection, who.email));
    },
  };
}

/** Which of an app's connections people sign in to with their own account, and whether this person has. */
export async function connectionsFor(appId: string, definition: any, who: Person) {
  const people = personTokens(appId);
  const out = [];
  for (const c of personalConnections(definition?.extensions?.["umf.connect"])) {
    out.push({ id: c.id, title: c.title, connected: !!(await people.get(c.id, who).catch(() => null)) });
  }
  return out;
}

/* Sign-ins under way: the state sent to the service, to the person, app,
   connection, PKCE verifier and page to return to. Ten minutes each. */
type Pending = { appId: string; connection: any; email: string; verifier: string; returnTo: string; expires: number; secret: (p: string) => Promise<string | null> };
const pending = new Map<string, Pending>();
const tidy = () => { const now = Date.now(); for (const [k, p] of pending) if (p.expires < now) pending.delete(k); };

/* Only a path on the studio itself, never another site. */
const safeReturn = (v: unknown) => {
  const s = typeof v === "string" ? v : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.includes("\\") ? s : "/";
};

/** Start a person's sign-in to a connection: the address to send them to. */
export async function startConnect(appId: string, connection: any, who: Person, returnTo: unknown) {
  if (!who?.email) throw Object.assign(new Error("Sign in to the studio first"), { status: 401 });
  tidy();
  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const secret = (p: string) => secretStore().get(appId, p);
  const address = await authorizeAddress(connection, { secret, state, redirectUri: callbackAddress(), challenge });
  pending.set(state, { appId, connection, email: who.email, verifier, returnTo: safeReturn(returnTo), expires: Date.now() + 10 * 60_000, secret });
  return address;
}

/** The service sent the person back: keep their tokens. Returns the page to go back to. */
export async function finishConnect(query: Record<string, unknown>, who: Person, fetcher?: typeof fetch) {
  tidy();
  const state = String(query.state ?? "");
  const p = pending.get(state);
  if (!p) throw Object.assign(new Error("This sign-in has expired or was already used; try connecting again"), { status: 400 });
  pending.delete(state);
  const back = (outcome: string) => `${p.returnTo}${p.returnTo.includes("?") ? "&" : "?"}${outcome}`;
  if (!who?.email || who.email.toLowerCase() !== p.email.toLowerCase()) throw Object.assign(new Error("This sign-in was started by someone else"), { status: 403 });
  if (query.error) return back(`connect-failed=${encodeURIComponent(p.connection.id)}`);
  const held = await exchangeCode(p.connection, { secret: p.secret, code: String(query.code ?? ""), redirectUri: callbackAddress(), verifier: p.verifier, ...(fetcher ? { fetch: fetcher } : {}) });
  await personTokens(p.appId).put(p.connection.id, who, { ...held, connected_at: new Date().toISOString() });
  return back(`connected=${encodeURIComponent(p.connection.id)}`);
}

/** A person disconnects their account from one of the app's connections. */
export async function disconnect(appId: string, connection: string, who: Person) {
  await personTokens(appId).remove(connection, who);
}
