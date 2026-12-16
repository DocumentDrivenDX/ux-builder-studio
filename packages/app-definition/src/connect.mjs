/* umf.connect: an app's connections to other services, declared in its
   definition and run here. Nothing in this file knows any particular service:
   a connection is a base URL, how requests sign in (by secret purpose), and
   operations whose requests are built from closed umf.app.expr rules. The
   host decides where secrets come from and whether calls go out at all:

   - on sample data (drafts, previews, checks) an operation answers with its
     declared sample and never calls out;
   - on live data the host passes `secret(purpose)`, and requests go only to
     the connection's own host, with a timeout and a size limit.

   Actions run connections through umf.actions handler bindings:
     {kind: "handler", profile: {id: "umf.connect", version: "0.1.0"},
      handler: {id: "import:<import>" | "call:<connection>.<operation>", version: "1"}} */

import { checkExpression, evaluate, parseRule, ExprError } from "./expr.mjs";
import { CONNECT, indexDefinition, refKey } from "./model.mjs";
import { makeScope, readSnapshot } from "./engine.mjs";
import { FILE_FORMATS, FILE_PART_ITEMS, FileError, readFile } from "./files.mjs";
import { AskError, askProblems, runAsk } from "./ask.mjs";

const list = (v) => (Array.isArray(v) ? v : []);
const isRule = (v) => v && typeof v === "object" && v.language === "umf.app.expr";
export const CONNECT_PROFILE = Object.freeze({ id: "umf.connect", version: "0.1.0" });
// row and outer: an item is the row, and inside rows/filter/map the row looked at, with the item as outer.
// each: the value an operation is called once for (operation.each), e.g. one of the repositories a person chose.
const VARS = ["params", "param", "user", "app", "item", "row", "outer", "each"];
export const MAX_EACH = 25;
export const MAX_PAGES = 20;
const PAGING = ["link", "cursor", "page", "offset"];
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_ITEMS = 256;
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/* ---------- what a definition declares ---------- */

export function parseHandler(id) {
  const m = /^(import):([a-z][a-z0-9_-]*)$|^(call):([a-z][a-z0-9_-]*)\.([a-z][a-z0-9_-]*)$|^(ask):([a-z][a-z0-9_-]*)$/.exec(String(id ?? ""));
  if (!m) return null;
  if (m[6]) return { kind: "ask", ask: m[7] };
  return m[1] ? { kind: "import", import: m[2] } : { kind: "call", connection: m[4], operation: m[5] };
}

/* Which connection and operation an action's handler runs (or null). */
export function handlerTarget(connect, handlerId) {
  const h = parseHandler(handlerId);
  if (!h) return null;
  if (h.kind === "ask") return { ...h, ask: list(connect.asks).find((a) => a.id === h.ask) ?? null, askId: h.ask, connection: null, operation: null };
  const imp = h.kind === "import" ? list(connect.imports).find((i) => i.id === h.import) : null;
  if (imp?.file) return { ...h, imp, connection: null, operation: null, file: imp.file };
  const connection = list(connect.connections).find((c) => c.id === (imp ? imp.connection : h.connection));
  const operation = list(connection?.operations).find((o) => o.id === (imp ? imp.operation : h.operation));
  return { ...h, imp, connection, operation };
}

/* Every secret purpose a connection signs in with (and its address, when that is secret). */
export const secretsOf = (c) => [
  c.auth?.secret,
  typeof c.auth?.clientId === "object" ? c.auth.clientId?.secret : null,
  typeof c.baseUrl === "object" ? c.baseUrl.secret : null,
  c.auth?.kind === "jwt-exchange" ? c.auth.privateKey?.secret : null,
  typeof c.auth?.issuer === "object" ? c.auth.issuer?.secret : null,
  ...Object.values(c.auth?.values ?? {}).map((v) => (v && typeof v === "object" ? v.secret : null)),
].filter(Boolean);

/** Does a connection sign in as each person, with their own account (OAuth 2 authorization code)? */
export const signsInAsPerson = (c) => c?.auth?.kind === "oauth2-user";

/** The connections people sign in to with their own account. */
export const personalConnections = (connect) => list(connect?.connections).filter(signsInAsPerson);

/* ---------- semantic validation ---------- */

function ruleProblems(r, path, add, vars = VARS) {
  let tree;
  try {
    tree = parseRule(r);
  } catch (e) {
    return add(e instanceof ExprError ? e.code : "EXPR_INVALID", `${path}/expression`, e.message);
  }
  for (const p of checkExpression(tree, { vars: new Set(vars) })) add("EXPR_INVALID", `${path}/expression${p.path}`, p.message);
}

function valueProblems(v, path, add) {
  if (isRule(v)) return ruleProblems(v, path, add);
  if (Array.isArray(v)) return v.forEach((x, i) => valueProblems(x, `${path}/${i}`, add));
  if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) valueProblems(x, `${path}/${k}`, add);
}

export function connectSemantics(value, context) {
  const out = [];
  const add = (code, path, message, severity = "error") => out.push({ code, path: context.path + path, message, severity });
  const idx = indexDefinition(context.document);
  const secrets = new Set();
  list(value.secrets).forEach((s, i) => {
    if (secrets.has(s.id)) add("CONNECT_DUPLICATE", `/secrets/${i}/id`, `Secret ${s.id} is declared twice`);
    secrets.add(s.id);
  });
  const used = new Set();
  const connections = new Map();
  list(value.connections).forEach((c, i) => {
    const at = `/connections/${i}`;
    if (connections.has(c.id)) add("CONNECT_DUPLICATE", `${at}/id`, `Connection ${c.id} is declared twice`);
    connections.set(c.id, c);
    for (const s of secretsOf(c)) {
      used.add(s);
      if (!secrets.has(s)) add("CONNECT_SECRET", at, `Connection ${c.id} signs in with secret ${s}, which is not declared in secrets`);
    }
    if (typeof c.baseUrl === "string") {
      let url = null;
      try { url = new URL(c.baseUrl); } catch { add("CONNECT_URL", `${at}/baseUrl`, `${c.baseUrl} is not an address`); }
      if (url && url.protocol !== "https:" && !LOCAL.test(url.hostname)) add("CONNECT_URL", `${at}/baseUrl`, `Connection ${c.id} must use https (plain http only to this machine)`);
      if (url && (url.username || url.password)) add("CONNECT_URL", `${at}/baseUrl`, `Connection ${c.id}'s address holds credentials; declare a secret and an auth kind instead`);
    }
    if (c.auth?.kind === "jwt-exchange") {
      try {
        const t = new URL(String(c.auth.exchange?.url ?? "").replace(/\{[a-z][a-z0-9_]*\}/gi, "x"));
        if (t.protocol !== "https:" && !LOCAL.test(t.hostname)) add("CONNECT_URL", `${at}/auth/exchange/url`, `The token address must use https`);
      } catch { add("CONNECT_URL", `${at}/auth/exchange/url`, `${c.auth.exchange?.url} is not an address`); }
      for (const m of String(c.auth.exchange?.url ?? "").matchAll(/\{([a-z][a-z0-9_]*)\}/gi)) if (!(c.auth.values && m[1] in c.auth.values)) add("CONNECT_PATH", `${at}/auth/exchange/url`, `The token address uses {${m[1]}}, which the auth's values do not give`);
    }
    if (c.auth?.kind === "oauth2-client-credentials" || c.auth?.kind === "oauth2-user") {
      for (const k of c.auth.kind === "oauth2-user" ? ["authorizeUrl", "tokenUrl"] : ["tokenUrl"]) {
        try {
          const t = new URL(c.auth[k]);
          if (t.protocol !== "https:" && !LOCAL.test(t.hostname)) add("CONNECT_URL", `${at}/auth/${k}`, `The ${k === "tokenUrl" ? "token" : "sign-in"} address must use https`);
        } catch { add("CONNECT_URL", `${at}/auth/${k}`, `${c.auth[k]} is not an address`); }
      }
    }
    for (const [k, h] of Object.entries(c.headers ?? {})) if (/^(authorization|cookie|x-api-key)$/i.test(k)) add("CONNECT_HEADER", `${at}/headers/${k}`, `Fixed header ${k} would hold a credential in the definition; use auth with a secret`), void h;
    const ops = new Set();
    list(c.operations).forEach((o, j) => {
      const ot = `${at}/operations/${j}`;
      if (ops.has(o.id)) add("CONNECT_DUPLICATE", `${ot}/id`, `Operation ${o.id} is declared twice in ${c.id}`);
      ops.add(o.id);
      const placeholders = [...String(o.path).matchAll(/\{([a-z][a-z0-9_]*)\}/gi)].map((m) => m[1]);
      for (const p of placeholders) if (!(o.pathParams && p in o.pathParams)) add("CONNECT_PATH", `${ot}/path`, `${o.path} uses {${p}}, which pathParams does not give`);
      for (const part of ["pathParams", "query", "headers", "body"]) if (o[part] !== undefined) valueProblems(o[part], `${ot}/${part}`, add);
      if (o.each) ruleProblems(o.each, `${ot}/each`, add, ["params", "param", "user", "app", "row", "outer"]);
      if (o.paging) {
        const pg = o.paging;
        if (!PAGING.includes(pg.kind)) add("CONNECT_PAGING", `${ot}/paging/kind`, `Paging is one of ${PAGING.join(", ")}`);
        if (pg.kind === "cursor" && !pg.next) add("CONNECT_PAGING", `${ot}/paging`, `Cursor paging says where the next cursor is in the answer (next)`);
        if (pg.kind !== "link" && !pg.param) add("CONNECT_PAGING", `${ot}/paging`, `${pg.kind} paging names the parameter that asks for the next page (param)`);
        if ((pg.in ?? "query") === "body" && pg.param && !String(pg.param).startsWith("/")) add("CONNECT_PAGING", `${ot}/paging/param`, `In the body, the parameter is a JSON pointer, e.g. /variables/after`);
        if (pg.kind === "link" && pg.in === "body") add("CONNECT_PAGING", `${ot}/paging/in`, `Link paging follows the answer's Link header; it has no parameter`);
      }
      if (!o.sample) add("CONNECT_NO_SAMPLE", ot, `Operation ${c.id}.${o.id} has no sample answer, so previews and checks can't run it`, "warning");
    });
  });
  for (const s of secrets) if (!used.has(s)) add("CONNECT_SECRET_UNUSED", "/secrets", `Secret ${s} is declared but no connection uses it`, "warning");

  const imports = new Set();
  list(value.imports).forEach((imp, i) => {
    const at = `/imports/${i}`;
    if (imports.has(imp.id)) add("CONNECT_DUPLICATE", `${at}/id`, `Import ${imp.id} is declared twice`);
    imports.add(imp.id);
    if (imp.file) {
      if (imp.connection || imp.operation) add("CONNECT_IMPORT_SOURCE", at, `Import ${imp.id} reads a file, so it names no connection or operation`);
      const formats = list(imp.file.formats);
      if (!formats.length) add("CONNECT_FILE", `${at}/file/formats`, `Import ${imp.id} must say which files it takes (${FILE_FORMATS.join(", ")})`);
      for (const f of formats) if (!FILE_FORMATS.includes(f)) add("CONNECT_FILE", `${at}/file/formats`, `${f} is not a file format an import takes (${FILE_FORMATS.join(", ")})`);
      if (imp.file.timezone && !validZone(imp.file.timezone)) add("CONNECT_FILE", `${at}/file/timezone`, `${imp.file.timezone} is not a time zone`);
      for (const k of ["from", "to"]) if (imp.file.range?.[k]) ruleProblems(imp.file.range[k], `${at}/file/range/${k}`, add, ["params", "param", "user", "app"]);
    } else if (!imp.connection || !imp.operation) add("CONNECT_IMPORT_SOURCE", at, `Import ${imp.id} needs a connection and operation, or a file`);
    const c = imp.file ? null : connections.get(imp.connection);
    if (imp.file) { /* nothing to resolve */ }
    else if (!c) add("CONNECT_REF", `${at}/connection`, `There is no connection ${imp.connection}`);
    else if (!list(c.operations).some((o) => o.id === imp.operation)) add("CONNECT_REF", `${at}/operation`, `Connection ${imp.connection} has no operation ${imp.operation}`);
    const rec = idx.record(imp.record);
    if (!rec) return add("CONNECT_REF", `${at}/record`, `Record ${refKey(imp.record)} does not exist`);
    if (idx.sources?.has(rec.id)) add("CONNECT_SOURCE", `${at}/record`, `${rec.name} reads the data catalog; an import writes the app's own records`);
    const names = new Set(rec.fields.map((f) => f.name));
    if (!names.has(imp.key)) add("CONNECT_REF", `${at}/key`, `${rec.name} has no field ${imp.key}`);
    if (!(imp.key in (imp.map ?? {}))) add("CONNECT_KEY", `${at}/map`, `The import must map its key field ${imp.key}`);
    if (rec.keyName !== imp.key && !(rec.keyName in (imp.map ?? {}))) add("CONNECT_KEY", `${at}/map`, `The import must map ${rec.name}'s key ${rec.keyName}, so new rows have one`);
    for (const [f, r] of Object.entries(imp.map ?? {})) {
      if (!names.has(f)) add("CONNECT_REF", `${at}/map/${f}`, `${rec.name} has no field ${f}`);
      ruleProblems(r, `${at}/map/${f}`, add);
    }
    for (const f of rec.fields) if (f.nullability === "required" && !(f.name in (imp.map ?? {}))) add("CONNECT_REQUIRED", `${at}/map`, `${rec.name}.${f.name} is required, so the import must map it`);
    if (imp.where) ruleProblems(imp.where, `${at}/where`, add);
  });

  askProblems(value, idx, add);

  // Actions bound to this profile must name something declared here.
  for (const a of idx.actions.values()) {
    if (a.binding?.kind !== "handler" || a.binding.profile?.id !== CONNECT_PROFILE.id) continue;
    const t = handlerTarget(value, a.binding.handler?.id);
    if (!t) add("CONNECT_HANDLER", "/", `Action ${a.id}'s handler ${a.binding.handler?.id} is not import:<id>, ask:<id> or call:<connection>.<operation>`);
    else if (t.kind === "ask") { if (!t.ask) add("CONNECT_HANDLER", "/asks", `Action ${a.id} runs ask ${t.askId}, which is not declared`); }
    else if (t.kind === "import" && !t.imp) add("CONNECT_HANDLER", "/imports", `Action ${a.id} runs import ${t.import}, which is not declared`);
    else if (t.file) continue;
    else if (!t.connection || !t.operation) add("CONNECT_HANDLER", "/connections", `Action ${a.id} calls ${a.binding.handler.id.slice(5)}, which is not declared`);
  }
  return out;
}

/* Handler-bound actions that name umf.connect, in a document with no umf.connect at all. */
export function danglingConnectorActions(doc) {
  if (doc?.extensions?.[CONNECT]) return [];
  return [...indexDefinition(doc).actions.values()].filter((a) => a.binding?.kind === "handler" && a.binding.profile?.id === CONNECT_PROFILE.id).map((a) => a.id);
}

/* ---------- running ---------- */

export class ConnectorError extends Error {
  constructor(code, message, connect) {
    super(message);
    this.code = code;
    if (connect) this.connect = connect;
  }
}

const pointer = (doc, p) => {
  if (!p) return doc;
  let cur = doc;
  for (const raw of p.slice(1).split("/")) {
    const k = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    cur = cur == null ? undefined : Array.isArray(cur) ? cur[Number(k)] : cur[k];
  }
  return cur;
};

const render = (v, scope) => {
  if (isRule(v)) return evaluate(parseRule(v), scope);
  if (Array.isArray(v)) return v.map((x) => render(x, scope));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, render(x, scope)]));
  return v;
};

const coerce = (f, v) => {
  if (v === undefined || v === null || v === "") return null;
  switch (f?.scalarType) {
    case "decimal": case "float": { const n = Number(v); return Number.isNaN(n) ? null : n; }
    case "integer": { const n = Math.trunc(Number(v)); return Number.isNaN(n) ? null : n; }
    case "boolean": return v === true || v === "true" || v === 1;
    case "date": return String(v).slice(0, 10);
    default: return typeof v === "object" ? JSON.stringify(v) : String(v);
  }
};

/* The request an operation makes, with nothing secret in it yet. */
export function buildRequest(connection, operation, scope) {
  const path = String(operation.path ?? "").replace(/\{([a-z][a-z0-9_]*)\}/gi, (_, name) => encodeURIComponent(String(render(operation.pathParams?.[name], scope) ?? "")));
  const query = Object.entries(operation.query ?? {}).map(([k, v]) => [k, render(v, scope)]).filter(([, v]) => v !== null && v !== undefined && v !== "");
  const headers = { accept: "application/json", ...(connection.headers ?? {}), ...Object.fromEntries(Object.entries(operation.headers ?? {}).map(([k, v]) => [k, String(render(v, scope) ?? "")])) };
  const body = operation.body === undefined ? undefined : render(operation.body, scope);
  return { method: operation.method, path, query, headers, body };
}

const tokens = new Map(); // connection key -> {token, expiresAt}

/* The value of a credential that is a literal or a secret purpose. */
const credential = async (v, need) => (v && typeof v === "object" ? need(v.secret) : v);

/* A person's own access token for a connection: their stored one while it lasts,
   else a fresh one from their refresh token. `person` is the host's store of
   each person's tokens ({get, put, remove}); without a stored token the person
   must connect their account first. */
async function personToken(c, { need, fetcher, person, identity }) {
  const signIn = () => new ConnectorError("CONNECTOR_SIGN_IN", `Connect your ${c.title} account first`, { connection: c.id, title: c.title });
  if (!person || !identity?.email) throw signIn();
  const held = await person.get(c.id, identity);
  if (!held) throw signIn();
  if (held.access_token && (!held.expires_at || held.expires_at - 60_000 > Date.now())) return held.access_token;
  if (!held.refresh_token) { await person.remove(c.id, identity); throw signIn(); }
  const res = await fetcher(c.auth.tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: held.refresh_token, client_id: String(await credential(c.auth.clientId, need)), client_secret: await need(c.auth.secret) }),
    redirect: "error",
    signal: AbortSignal.timeout(c.timeoutMs ?? 15000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    // A refresh token the service no longer takes (revoked, expired): the person connects again.
    if (res.status === 400 || res.status === 401) { await person.remove(c.id, identity); throw signIn(); }
    throw new ConnectorError("CONNECTOR_FAILED", `${c.title} refused to sign you in (${res.status})`);
  }
  await person.put(c.id, identity, { ...held, access_token: body.access_token, refresh_token: body.refresh_token ?? held.refresh_token, expires_at: Date.now() + Number(body.expires_in ?? 3600) * 1000 });
  return body.access_token;
}

/** The address a person is sent to, to connect their account (OAuth 2 authorization code with PKCE). */
export async function authorizeAddress(c, { secret, state, redirectUri, challenge }) {
  const need = async (purpose) => {
    const v = await secret(purpose);
    if (v == null || v === "") throw new ConnectorError("CONNECTOR_UNBOUND", `${c.title} needs the secret "${purpose}", which is not set up for this app yet`);
    return String(v);
  };
  const url = new URL(c.auth.authorizeUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", String(await credential(c.auth.clientId, need)));
  url.searchParams.set("redirect_uri", redirectUri);
  if (list(c.auth.scopes).length) url.searchParams.set("scope", c.auth.scopes.join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  for (const [k, v] of Object.entries(c.auth.params ?? {})) url.searchParams.set(k, String(v));
  return url.toString();
}

/** Trade the code the service sent back for the person's tokens. */
export async function exchangeCode(c, { secret, code, redirectUri, verifier, fetch: fetcher = globalThis.fetch }) {
  const need = async (purpose) => {
    const v = await secret(purpose);
    if (v == null || v === "") throw new ConnectorError("CONNECTOR_UNBOUND", `${c.title} needs the secret "${purpose}", which is not set up for this app yet`);
    return String(v);
  };
  const res = await fetcher(c.auth.tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier, client_id: String(await credential(c.auth.clientId, need)), client_secret: await need(c.auth.secret) }),
    redirect: "error",
    signal: AbortSignal.timeout(c.timeoutMs ?? 15000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new ConnectorError("CONNECTOR_FAILED", `${c.title} didn't accept the sign-in (${res.status}${body.error ? `: ${body.error}` : ""})`);
  return { access_token: body.access_token, refresh_token: body.refresh_token ?? null, expires_at: body.expires_in ? Date.now() + Number(body.expires_in) * 1000 : null, scope: body.scope ?? null };
}

async function oauthToken(c, secretValue, fetcher, key) {
  const hit = tokens.get(key);
  if (hit && hit.expiresAt - 60_000 > Date.now()) return hit.token;
  const res = await fetcher(c.auth.tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: c.auth.clientId, client_secret: secretValue, ...(list(c.auth.scopes).length ? { scope: c.auth.scopes.join(" ") } : {}) }),
    redirect: "error",
    signal: AbortSignal.timeout(c.timeoutMs ?? 15000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new ConnectorError("CONNECTOR_FAILED", `${c.title} refused to sign in (${res.status})`);
  tokens.set(key, { token: body.access_token, expiresAt: Date.now() + Number(body.expires_in ?? 3600) * 1000 });
  return body.access_token;
}

async function callLive(c, req, { secret, fetch: fetcher = globalThis.fetch, appId, person, identity }) {
  const need = async (purpose) => {
    const v = await secret(purpose);
    if (v == null || v === "") throw new ConnectorError("CONNECTOR_UNBOUND", `${c.title} needs the secret "${purpose}", which is not set up for this app yet`);
    return String(v);
  };
  const base = typeof c.baseUrl === "object" ? await need(c.baseUrl.secret) : c.baseUrl;
  let url;
  // req.url: a whole address the service gave (the next page), still only on the connection's host.
  try { url = new URL(req.url ?? base.replace(/\/$/, "") + req.path); } catch { throw new ConnectorError("CONNECTOR_FAILED", `${c.title}'s address is not valid`); }
  const baseHost = new URL(base).host;
  if (url.host !== baseHost) throw new ConnectorError("CONNECTOR_FAILED", `${c.title}: a request may only go to ${baseHost}`);
  if (url.protocol !== "https:" && !LOCAL.test(url.hostname)) throw new ConnectorError("CONNECTOR_FAILED", `${c.title} must be called over https`);
  if (!req.url) for (const [k, v] of req.query) url.searchParams.set(k, String(v));
  const headers = { ...req.headers };
  const a = c.auth ?? { kind: "none" };
  if (a.kind === "api-key") {
    const v = await need(a.secret);
    if (a.in === "header") headers[a.name] = v;
    else url.searchParams.set(a.name, v);
  } else if (a.kind === "bearer") headers.authorization = `Bearer ${await need(a.secret)}`;
  else if (a.kind === "basic") headers.authorization = `Basic ${btoa(`${a.username}:${await need(a.secret)}`)}`;
  else if (a.kind === "oauth2-client-credentials") headers.authorization = `Bearer ${await oauthToken(c, await need(a.secret), fetcher, `${appId}/${c.id}`)}`;
  else if (a.kind === "oauth2-user") headers.authorization = `Bearer ${await personToken(c, { need, fetcher, person, identity })}`;
  else if (a.kind === "jwt-exchange") headers.authorization = `Bearer ${await exchangedToken(c, { need, fetcher, key: `${appId}/${c.id}` })}`;
  let body;
  if (req.body !== undefined && req.method !== "GET") {
    headers["content-type"] ??= "application/json";
    body = JSON.stringify(req.body);
  }
  let res;
  try {
    res = await fetcher(url, { method: req.method, headers, body, redirect: "error", signal: AbortSignal.timeout(c.timeoutMs ?? 15000) });
  } catch (e) {
    throw new ConnectorError("CONNECTOR_FAILED", `${c.title} could not be reached: ${e?.name === "TimeoutError" ? "it did not answer in time" : "the request failed"}`);
  }
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new ConnectorError("CONNECTOR_FAILED", `${c.title} answered with more than ${MAX_BYTES / 1024 / 1024} MB`);
  if (!res.ok) throw new ConnectorError("CONNECTOR_FAILED", `${c.title} answered ${res.status}${res.statusText ? ` ${res.statusText}` : ""}`);
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, body: json, link: res.headers?.get?.("link") ?? null };
}

/* ---------- signing in as the app with a signed token (jwt-exchange) ----------
   The app proves who it is with a short token it signs with its private key
   (RS256), and the service trades that for an access token for a while: how
   an app installed in an organisation signs in (GitHub Apps do this). Works
   with the Web Crypto API, so it runs on any host. */

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const textBytes = (t) => new TextEncoder().encode(t);
const derLength = (n) => (n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]);
/* A PKCS#1 RSA key ("BEGIN RSA PRIVATE KEY", as GitHub gives it) wrapped as PKCS#8, which Web Crypto reads. */
function pkcs8Of(pem) {
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), (ch) => ch.charCodeAt(0));
  if (!/BEGIN RSA PRIVATE KEY/.test(pem)) return der;
  const algo = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const octet = [0x04, ...derLength(der.length), ...der];
  const body = [0x02, 0x01, 0x00, ...algo, ...octet];
  return Uint8Array.from([0x30, ...derLength(body.length), ...body]);
}
export async function signedToken({ issuer, privateKey, audience, now = Date.now() }) {
  const header = { alg: "RS256", typ: "JWT" };
  const iat = Math.floor(now / 1000) - 60; // a minute's leeway for the service's clock
  const claims = { iss: String(issuer), iat, exp: iat + 600, ...(audience ? { aud: audience } : {}) };
  const unsigned = `${b64url(textBytes(JSON.stringify(header)))}.${b64url(textBytes(JSON.stringify(claims)))}`;
  let key;
  try {
    key = await crypto.subtle.importKey("pkcs8", pkcs8Of(privateKey), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  } catch {
    throw new ConnectorError("CONNECTOR_FAILED", "The app's private key could not be read (a PEM RSA private key is expected)");
  }
  return `${unsigned}.${b64url(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, textBytes(unsigned)))}`;
}
async function exchangedToken(c, { need, fetcher, key }) {
  const hit = tokens.get(key);
  if (hit && hit.expiresAt - 60_000 > Date.now()) return hit.token;
  const a = c.auth;
  const values = {};
  for (const [k, v] of Object.entries(a.values ?? {})) values[k] = String(await credential(v, need));
  const address = String(a.exchange.url).replace(/\{([a-z][a-z0-9_]*)\}/gi, (_, k) => encodeURIComponent(values[k] ?? ""));
  const jwt = await signedToken({ issuer: await credential(a.issuer, need), privateKey: await need(a.privateKey.secret), audience: a.audience });
  const res = await fetcher(address, {
    method: a.exchange.method ?? "POST",
    headers: { authorization: `Bearer ${jwt}`, accept: "application/json", ...(c.headers ?? {}) },
    redirect: "error",
    signal: AbortSignal.timeout(c.timeoutMs ?? 15000),
  });
  const body = await res.json().catch(() => ({}));
  const token = pointer(body, a.exchange.tokenAt ?? "/token");
  if (!res.ok || !token) throw new ConnectorError("CONNECTOR_FAILED", `${c.title} refused the app's sign-in (${res.status})`);
  const until = pointer(body, a.exchange.expiresAt ?? "/expires_at");
  const expiresAt = typeof until === "number" ? (until > 1e12 ? until : until * 1000) : until ? Date.parse(String(until)) : Date.now() + 3600_000;
  tokens.set(key, { token: String(token), expiresAt: Number.isNaN(expiresAt) ? Date.now() + 3600_000 : expiresAt });
  return String(token);
}

/* ---------- paging ----------
   The next page's request, or null when the answer was the last page. */
const nextLink = (link) => /<([^>]+)>\s*;\s*rel="?next"?/i.exec(String(link ?? ""))?.[1] ?? null;
const setPointer = (doc, p, v) => {
  const parts = String(p).slice(1).split("/").map((k) => k.replace(/~1/g, "/").replace(/~0/g, "~"));
  const out = structuredClone(doc ?? {});
  let cur = out;
  for (const k of parts.slice(0, -1)) cur = cur[k] ??= {};
  cur[parts.at(-1)] = v;
  return out;
};
function nextRequest(paging, req, answer, got, page) {
  if (!paging) return null;
  const set = (v) => {
    if ((paging.in ?? "query") === "body") return { ...req, body: setPointer(req.body, paging.param, v) };
    return { ...req, query: [...req.query.filter(([k]) => k !== paging.param), [paging.param, v]] };
  };
  switch (paging.kind) {
    case "link": { const url = nextLink(answer.link); return url ? { ...req, url } : null; }
    case "cursor": {
      if (paging.more && !pointer(answer.body, paging.more)) return null;
      const cursor = pointer(answer.body, paging.next);
      return cursor == null || cursor === "" ? null : set(cursor);
    }
    case "page": return got === 0 || (paging.size && got < paging.size) ? null : set((paging.start ?? 1) + page);
    case "offset": return got === 0 || (paging.size && got < paging.size) ? null : set((paging.start ?? 0) + page * (paging.size ?? got));
    default: return null;
  }
}

/* Handlers for runAction(..., {handlers}). mode "sample" answers every
   operation with its declared sample; mode "live" calls the service, with
   `secret(purpose)` resolving the app's secrets on this host. */
export function connectorHandlers({ mode = "sample", secret = async () => null, fetch, appId = "", model, person } = {}) {
  return {
    [CONNECT_PROFILE.id]: async ({ idx, store, identity, action, params, now }) => {
      const t = handlerTarget(idx.connect, action.binding?.handler?.id);
      if (t?.kind === "ask") {
        if (!t.ask) return { ok: false, code: "ASK_UNBOUND", message: `${action.name}: its AI step is not declared` };
        try {
          return await runAsk(idx, store, t.ask, { params, identity, now, mode, model: model ? (req) => model({ ...req, appId, identity }) : undefined });
        } catch (e) {
          if (e instanceof AskError) return { ok: false, code: e.code, message: e.message };
          if (e instanceof ExprError) return { ok: false, code: "ASK_FAILED", message: `What the AI step is told could not be worked out: ${e.message}` };
          throw e;
        }
      }
      if (t?.file) return importFile(idx, store, t.imp, { params, identity, now });
      if (!t?.connection || !t.operation) return { ok: false, code: "CONNECTOR_UNBOUND", message: `${action.name}: its connection is not declared` };
      try {
        // Request values read what the person may see (rows), e.g. the repositories they chose.
        const snap = await readSnapshot(idx, store, identity, { now });
        const scope = { ...makeScope(idx, snap.all ?? snap.records, identity, now), params, param: params };
        const op = t.operation;
        const eachOf = op.each ? evaluate(parseRule(op.each), scope) : [undefined];
        const eaches = Array.isArray(eachOf) ? eachOf : eachOf == null ? [] : [eachOf];
        if (eaches.length > MAX_EACH) throw new ConnectorError("CONNECTOR_FAILED", `${t.connection.title}: ${op.title ?? op.id} would be called ${eaches.length} times; one run calls it at most ${MAX_EACH} times, so choose fewer`);
        const collected = [];
        let status = 200, more = false;
        const maxPages = Math.min(op.paging?.maxPages ?? 5, MAX_PAGES);
        for (const each of eaches) {
          let req = buildRequest(t.connection, op, { ...scope, each });
          for (let page = 1; req; page++) {
            let answer;
            if (mode === "sample") {
              if (!op.sample) throw new ConnectorError("CONNECTOR_NO_SAMPLE", `${t.connection.title} has no sample answer for ${op.title ?? op.id}, so it can't run on sample data`);
              answer = { status: op.sample.status ?? 200, body: structuredClone(op.sample.body) };
              if (answer.status >= 400) throw new ConnectorError("CONNECTOR_FAILED", `${t.connection.title} answered ${answer.status}`);
            } else {
              answer = await callLive(t.connection, req, { secret, fetch, appId, person, identity });
            }
            status = answer.status;
            if (t.kind === "call") break;
            const found = pointer(answer.body, op.items);
            const items = Array.isArray(found) ? found : found == null ? [] : [found];
            for (const item of items) collected.push({ item, each });
            if (collected.length >= MAX_ITEMS) { more = collected.length > MAX_ITEMS || !!(mode !== "sample" && nextRequest(op.paging, req, answer, items.length, page)); break; }
            req = mode === "sample" ? null : nextRequest(op.paging, req, answer, items.length, page);
            if (req && page >= maxPages) { more = true; req = null; }
          }
          if (collected.length >= MAX_ITEMS) break;
        }
        if (t.kind === "call") return { ok: true, changed: [], status };
        const kept = collected.slice(0, MAX_ITEMS);
        const r = await writeItems(idx, store, t.imp, kept.map((x) => x.item), { params, identity, now, eaches: kept.map((x) => x.each) });
        // More than one run takes: bring in what fits and say so, rather than nothing.
        return more && r.ok ? { ...r, more: true, message: `${t.imp.title}: brought in the first ${Math.min(collected.length, MAX_ITEMS)}; there is more, so narrow it (e.g. a shorter date range) for the rest` } : r;
      } catch (e) {
        if (e instanceof ConnectorError) return { ok: false, code: e.code, message: e.message, ...(e.connect ? { connect: e.connect } : {}) };
        if (e instanceof ExprError) return { ok: false, code: "CONNECTOR_FAILED", message: `A request value could not be computed: ${e.message}` };
        throw e;
      }
    },
  };
}


const validZone = (z) => {
  try { new Intl.DateTimeFormat("en-US", { timeZone: z }); return true; } catch { return false; }
};

/* The items of the file a person brought (params.file): {name, text} as the
   file was chosen, or {name, items} already read from it (the app's upload
   reads it in the browser and sends it in parts of at most 256 items). */
export function fileItemsOf(idx, imp, file, { params = {}, identity, now } = {}) {
  if (!file || typeof file !== "object") throw new FileError("Choose a file to bring in");
  if (Array.isArray(file.items)) return file.items.filter((x) => x && typeof x === "object");
  const scope = { ...makeScope(idx, {}, identity, now), params, param: params };
  const at = (r) => (r ? evaluate(parseRule(r), scope) : undefined);
  const timezone = imp.file.timezone ?? identity?.attributes?.timezone ?? undefined;
  return readFile({ name: file.name, text: file.text }, { accepted: list(imp.file.formats).length ? imp.file.formats : FILE_FORMATS, pointer: imp.file.items, timezone, from: at(imp.file.range?.from) ?? undefined, to: at(imp.file.range?.to) ?? undefined, now }).items;
}

async function importFile(idx, store, imp, { params, identity, now }) {
  let items;
  try {
    items = fileItemsOf(idx, imp, params.file, { params, identity, now });
  } catch (e) {
    if (e instanceof FileError) return { ok: false, code: "FILE_INVALID", message: e.message };
    if (e instanceof ExprError) return { ok: false, code: "FILE_INVALID", message: `The import's dates could not be worked out: ${e.message}` };
    throw e;
  }
  if (items.length > FILE_PART_ITEMS) return { ok: false, code: "FILE_TOO_LARGE", message: `The file holds ${items.length} items; one run brings in at most ${FILE_PART_ITEMS}, so send it in parts (the app's upload does)` };
  return writeItems(idx, store, imp, items, { params, identity, now });
}

async function writeItems(idx, store, imp, items, { params, identity, now, eaches = [] }) {
  const rec = idx.record(imp.record);
  // Like any umf.actions write frame, one run writes at most 256 rows: narrow the request (a date range, a page) for more.
  if (items.length > MAX_ITEMS) return { ok: false, code: "CONNECTOR_FAILED", message: `${imp.title} answered ${items.length} items; one run imports at most ${MAX_ITEMS}, so narrow it (e.g. a shorter date range)` };
  const byName = new Map(rec.fields.map((f) => [f.name, f]));
  const existing = new Map((await store.all(rec.id)).map((r) => [String(r[imp.key]), r]));
  // Rules may look rows up (a project by its name): they see what the person running it may see.
  const snap = await readSnapshot(idx, store, identity, { now });
  const base = makeScope(idx, snap.all ?? snap.records, identity, now);
  const changed = [];
  let created = 0, updated = 0, skipped = 0;
  for (const [i, item] of items.entries()) {
    const scope = { ...base, item, row: item, each: eaches[i], params, param: params };
    if (imp.where && !evaluate(parseRule(imp.where), scope)) { skipped++; continue; }
    const values = {};
    for (const [name, r] of Object.entries(imp.map)) values[name] = coerce(byName.get(name), evaluate(parseRule(r), scope));
    const key = values[imp.key];
    if (key == null) { skipped++; continue; }
    const had = existing.get(String(key));
    if (had) {
      if ((imp.mode ?? "upsert") === "insert") { skipped++; continue; }
      const { [imp.key]: _k, ...rest } = values;
      await store.update(rec.id, String(had[rec.keyName]), rest);
      changed.push({ record: rec.id, key: String(had[rec.keyName]) });
      updated++;
    } else {
      const row = Object.fromEntries(rec.fields.map((f) => [f.name, f.name in values ? values[f.name] : null]));
      await store.insert(rec.id, row);
      existing.set(String(key), row);
      changed.push({ record: rec.id, key: String(row[rec.keyName]) });
      created++;
    }
  }
  return { ok: true, changed, imported: { created, updated, skipped } };
}
