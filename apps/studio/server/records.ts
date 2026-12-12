/* The studio's own records (deploy/studio-records.mjs), where no Batten host
   runs beside the studio: the deployed build.

   In development Batten's local host serves them and Vite sends these paths to
   it. That host signs in sample people and listens on this machine only, so the
   deployed studio's server answers the same paths itself: the same definition,
   the same engine (@ux-builder/app-definition's worker, which decides every
   rule on both hosts), and Batten's own answers, as the person signed in with
   their own groups. test/studio-records.test.ts sends the same requests to both
   hosts and compares what they say.

   There is no rule about the records here. This file only does what a host does:
   who is asking, one transaction per change, and a receipt per key so that a
   change sent twice is applied once. */

import { createHash, randomUUID } from "node:crypto";
import express, { type ErrorRequestHandler, type Express, type NextFunction, type Request, type Response } from "express";
import { indexDefinition } from "@ux-builder/app-definition";
import { execute } from "@ux-builder/app-definition/postgres-worker";
import { studioRecords } from "../deploy/studio-records.mjs";
import { publicUrl, type Auth, type User } from "./auth.js";
import { database, ident, personRole, pgStore, type Executor } from "./db.js";
import { appliedSteps, applyMigration, planMigration } from "./migrate.js";
import { compileDeployment } from "./umf.js";

/* Not an app's schema: those start with app_ or live_ (db.ts). */
const SCHEMA = "studio_records";
const RECEIPTS = `${ident(SCHEMA)}.${ident("_receipts")}`;
/** The most a request may hold, as on Batten's host (max_body_bytes). */
const MAX_BODY = 16_384;

const doc = studioRecords();
const idx = indexDefinition(doc);

type Outcome = { status: "succeeded" | "denied" | "invalid" | "precondition_failed" | "unavailable" | "uncertain"; invocation: string; result: Record<string, unknown>; code: string | null };
type Call = { operation: string; inputs: Record<string, unknown>; key: string | null; phase: string };

const HTTP: Partial<Record<Outcome["status"], number>> = { denied: 403, invalid: 400, precondition_failed: 409, unavailable: 503, uncertain: 202 };
const refuse = (status: Outcome["status"], invocation: string, code: string): Outcome => ({ status, invocation, result: {}, code });

/* The records' tables, made or moved forward once per start; tried again on the next call if it failed. */
let ready: Promise<void> | null = null;
export function prepareRecords(): Promise<void> {
  ready ??= (async () => {
    const db = await database();
    const deployment = await compileDeployment(doc, SCHEMA);
    const applied = await appliedSteps(db, SCHEMA);
    if (applied && JSON.stringify(applied.steps) === JSON.stringify(deployment.steps)) return;
    await applyMigration(db, await planMigration(db, deployment), (applied?.release ?? 0) + 1, {
      then: (tx) => tx.exec(`CREATE TABLE IF NOT EXISTS ${RECEIPTS} ("key" text PRIMARY KEY, "binding" text NOT NULL, "result" jsonb NOT NULL, "at" timestamptz NOT NULL DEFAULT now())`),
    });
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

const identity = (u: User) => ({ id: u.id, name: u.name, email: u.email, roles: [u.builder ? "builder" : "person"], attributes: { groups: u.groups } });

/* What the engine said, as Batten says it. */
function said(invocation: string, outcome: any, marker: "snapshot" | "applied" | "recovered"): Outcome {
  if (outcome.ok) return { status: "succeeded", invocation, result: { ...outcome, status: marker }, code: null };
  const status = outcome.code === "FORBIDDEN" || outcome.code === "NOT_FOUND" ? "denied" : "precondition_failed";
  return { status, invocation, result: { ...outcome, status: marker === "applied" ? "rejected" : marker }, code: outcome.code };
}

/* Run one operation on the rows as they are, and write what it changed, in the transaction given. */
async function run(tx: Executor, user: User, call: Call) {
  const who = identity(user);
  await tx.exec(`SET LOCAL ROLE ${ident(personRole(SCHEMA))}`);
  const store = pgStore(idx, SCHEMA, tx, { actor: who, action: call.operation });
  const records = [];
  for (const r of idx.records.values() as Iterable<{ id: string }>) records.push({ record: r.id, rows: await store.all(r.id) });
  const { outcome, effects } = (await execute(idx, who, { operation: call.operation, inputs: call.inputs, records }, undefined)) as { outcome: any; effects: any[] };
  // One change per action, as on Batten's host.
  if (effects.length !== (outcome.ok && call.operation !== "snapshot" ? 1 : 0)) throw new Error(`${call.operation} made ${effects.length} changes`);
  for (const e of effects) {
    if (e.kind === "insert") await store.insert(e.record, e.values);
    else if (e.kind === "update") await store.update(e.record, e.key, e.values);
    else await store.remove(e.record, e.key);
  }
  await tx.exec("RESET ROLE");
  return outcome;
}

const sorted = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v;

async function change(tx: Executor, user: User, call: Call, key: string): Promise<Outcome> {
  // One change at a time, so each sees the rows and receipts of the one before.
  await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [SCHEMA]);
  const binding = createHash("sha256").update(JSON.stringify([user.id, call.operation, sorted(call.inputs)])).digest("hex");
  const [prior] = await tx.query<{ binding: string; result: any }>(`SELECT "binding", "result" FROM ${RECEIPTS} WHERE "key" = $1`, [key]);
  if (prior) return prior.binding === binding ? said(key, typeof prior.result === "string" ? JSON.parse(prior.result) : prior.result, "recovered") : refuse("invalid", key, "invocation_conflict");
  if (call.phase === "observe") return refuse("uncertain", key, "outcome_not_observed");
  const outcome = await run(tx, user, call);
  await tx.query(`INSERT INTO ${RECEIPTS} ("key", "binding", "result") VALUES ($1, $2, $3)`, [key, binding, JSON.stringify(outcome)]);
  return said(key, outcome, "applied");
}

async function invoke(user: User, call: Call): Promise<Outcome> {
  const invocation = call.key ?? randomUUID().replaceAll("-", "");
  if (call.key !== null && !/^[a-f0-9-]{32,36}$/.test(call.key)) return refuse("invalid", randomUUID().replaceAll("-", ""), "invalid_key");
  const read = call.operation === "snapshot";
  if (!read && !idx.actions.has(call.operation)) return refuse("denied", invocation, "not_admitted");
  if (read ? call.phase !== "invoke" || Object.keys(call.inputs).length > 0 : !call.key) return refuse("invalid", invocation, "invalid");
  try {
    await prepareRecords();
    const db = await database();
    return await db.transaction(async (tx) => (read ? said(invocation, await run(tx, user, call), "snapshot") : change(tx, user, call, call.key!)));
  } catch (e: any) {
    if (e?.code === "23505") return refuse("precondition_failed", invocation, "DUPLICATE_KEY");
    if (e?.code === "23503") return refuse("precondition_failed", invocation, "FOREIGN_KEY");
    console.error(`records: ${call.operation}: ${e?.message ?? e}`);
    return refuse(read ? "unavailable" : "uncertain", invocation, "provider_unconfirmed");
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/* The paths Batten's host answers (src/batten.ts calls them). Mounted before
   the API's own sign-in check and body parser, because somebody who isn't
   signed in, or a body that can't be read, gets Batten's answer here too. */
export function mountRecords(app: Express, auth: Auth) {
  const denied = (res: Response) => res.status(403).json({ status: "denied", code: "denied" });
  const signedIn = (req: Request) => auth.resolve(req).then((s) => s?.user ?? null, (e) => { if (e?.code === "SIGNED_OUT") return null; throw e; });
  // Only the studio's own page may change anything. As on Batten's host, a change has to come from exactly the
  // address people open the studio at; a browser that says it comes from another website is refused as well.
  const own = new URL(publicUrl()).origin;
  const ownPage: express.RequestHandler = (req, res, next) => {
    const from = req.get("sec-fetch-site");
    if (req.get("origin") !== own || (from && from !== "same-origin")) return void res.status(403).json({ code: "denied" });
    next();
  };

  app.get("/api/session", (req, res, next) => {
    signedIn(req).then((u) => res.set("cache-control", "no-store").json({ actor: u && identity(u) }), next);
  });
  // The studio's own sign-out ends the session; the records have none of their own here.
  app.post("/api/logout", ownPage, (_req, res) => void res.json({ status: "succeeded" }));

  app.post("/api/operations/:operation", ownPage, (req: Request, res: Response, next: NextFunction) => {
    signedIn(req).then((u) => {
      if (!u) return void denied(res);
      res.locals.user = u;
      next();
    }, next);
  }, express.json({ limit: MAX_BODY, type: "application/json" }), (req: Request, res: Response, next: NextFunction) => {
    const b: unknown = req.body;
    const { inputs, key = null, phase = "invoke" } = isObject(b) ? b : {};
    if (!isObject(b) || !isObject(inputs) || Object.keys(b).some((k) => !["inputs", "key", "phase"].includes(k)) || (key !== null && typeof key !== "string") || (phase !== "invoke" && phase !== "observe")) return void res.status(400).json({ status: "invalid" });
    invoke(res.locals.user as User, { operation: String(req.params.operation), inputs, key, phase }).then((o) => res.status(HTTP[o.status] ?? 200).set("cache-control", "no-store").json(o), next);
  }, ((err, _req, res, next) => {
    // A body that can't be read: not JSON, or too long.
    if (err?.type && err?.status >= 400 && err.status < 500) return void res.status(400).json({ status: "invalid" });
    next(err);
  }) as ErrorRequestHandler);
}
