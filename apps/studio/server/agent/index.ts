/* The studio's agent: OUI's realtime server and container agent worker, run
   locally in this process, with conversations kept on disk (./conversations.ts). The agent's
   only way to change an app is the studio UI's own controls and its "app" room
   (OUI surfaces the tab reports on every turn), so everything it does is
   something the person could do by hand, through the same code path. */

import { createHash, createHmac, randomUUID, randomBytes, timingSafeEqual } from "node:crypto";
import express from "express";
import { createRealtimeServer, type RoomPolicy } from "@ouispec/agent-realtime";
import type { AttachmentRef } from "@ouispec/agent-core";
import { createHttpEmitAdapter, historyOf, loadBuiltinTools, startContainerAgentWorker, teeEmitAdapter, type AgentTurnPayload, type TurnHistoryMessage } from "@ouispec/agent-worker";
import { createReading, TURN_RESENT_TOKENS } from "./reading.js";
import { createTurnLog } from "./turn-log.js";
import { generateText } from "ai";
import { pickModel, describeModel, modelOf, TURN_EXTRAS, type ModelSettings } from "./model.js";
import { systemPrompt } from "./knowledge.js";
import { instructions, keyAvailable, KEEP_GOING_ROUNDS, modelSettings, modelStatus, preferencesOf, roundsFor, saveModel, forgetModel, SettingsError } from "./settings.js";
import { isAdmin } from "../account.js";
import { ConversationError, conversations, scopeFor, type Scope } from "./conversations.js";
import type { AppRights } from "../library.js";
import { listApps } from "../apps.js";
import { attach, attachmentStore, detach, forgetFiles, LIMITS, refsFor } from "../attachments.js";
import { sessionOf, userOf } from "../auth.js";

/* Each signed-in person is their own user to OUI: their tab joins only their
   rooms, and the agent's UI actions go only to the tab that asked. The
   realtime token names the person and is signed by this server. */
const ACCOUNT = "studio";
const TOKEN_SECRET = process.env.STUDIO_SESSION_SECRET ?? randomBytes(32).toString("hex");
export const realtimeUserOf = (email: string) => `u-${createHash("sha256").update(email.toLowerCase()).digest("hex").slice(0, 24)}`;
const sign = (userId: string) => createHmac("sha256", TOKEN_SECRET).update(userId).digest("base64url");
const tokenFor = (userId: string) => `${userId}.${sign(userId)}`;
function userOfToken(token: string) {
  const [userId, sig] = String(token).split(".");
  const want = userId ? Buffer.from(sign(userId)) : null;
  const got = Buffer.from(sig ?? "");
  if (!want || want.length !== got.length || !timingSafeEqual(want, got)) throw new Error("unknown session");
  return { userId, accountId: ACCOUNT };
}

/* A turn's rounds, and its last one. Building an app is many changes in a row;
   a turn takes the rounds the person's choices allow (settings.ts: many more
   when they asked it to keep going until done). When a turn uses them, its last
   step calls no tool and writes the reply, so the person always hears what was
   built, what was refused and what is left, never an empty "Used 24 tools". */
const lastStepNote = (rounds: number) => `This is the last step of this turn: you have used the ${rounds} rounds a turn may take, so no tool can run now. Write your reply as text: what you built and checked this turn, any change that was refused (and what you will do about it), what is left, and that you will carry on when the person says go on.`;
const turnPolicy = {
  classifyTurn: () => "normal",
  prepareStep: async ({ steps, turn }: { steps: unknown[]; turn?: { context?: unknown } }) => {
    const rounds = roundsFor(preferencesOf(turn?.context));
    return steps.length >= rounds - 1 ? { toolChoice: "none" as const, note: lastStepNote(rounds) } : {};
  },
};
/* A turn that keeps going has time to: the whole plan built and checked. */
const TURN_DEADLINE_MS = 45 * 60_000;

/* The model each running turn uses, when its person chose one an admin set up. */
const turnModels = new Map<string, ModelSettings>();

/* Which turn runs in each conversation now (only while this process runs), and whose
   each turn is (so a restart can stop it as that person). */
const running = new Map<string, string>();
const turnUsers = new Map<string, string>();
/* A lasting record of each reply (turn-log.ts). */
const turnLog = createTurnLog();
/* The studio is stopping: no new turns, and a turn stopped now was cut off by the restart. */
let restarting = false;

/* The app a message is about: the one open in the studio when it was sent. */
const appOfPath = (path: unknown) => {
  const m = typeof path === "string" ? /^\/apps\/([^/?#]+)/.exec(path) : null;
  return m ? decodeURIComponent(m[1]) : null;
};

/* What each running turn has read of its files, with the model it uses (reading.ts). */
let studioModel: ModelSettings | null = null;
const reading = createReading((conversationId) => {
  const turnId = running.get(conversationId);
  return turnId ? { turnId, settings: turnModels.get(turnId) ?? studioModel } : null;
});

const store = {
  create: (id: string, owner: string | null = null) => conversations.create(id, owner),
  appendUser(conversationId: string, turnId: string, content: string, scope: Scope | null, attachments: AttachmentRef[] = []) {
    conversations.appendUser(conversationId, turnId, content, scope, attachments);
    running.set(conversationId, turnId);
  },
  historyFor: (conversationId: string, turnId: string): TurnHistoryMessage[] => conversations.historyFor(conversationId, turnId),
  persist: (conversationId: string, turnId: string, msgs: TurnHistoryMessage[], cutOff = false) => conversations.persist(conversationId, turnId, msgs, { cutOff }),
  runningTurn: (conversationId: string) => running.get(conversationId) ?? null,
  turnEnded(turnId: string) {
    turnUsers.delete(turnId);
    reading.end(turnId);
    for (const [c, t] of running) if (t === turnId) { running.delete(c); conversations.turnEnded(c, turnId); }
  },
};

/* One tiny request, to see that a model answers. */
const ping = (model: unknown) => generateText({ model, prompt: "Reply with the word ok.", maxOutputTokens: 8 } as any);

/* Why a model didn't answer, in plain words. */
function problemOf(e: any, keyHint: string) {
  const raw = e?.data?.error?.message ?? e?.message ?? String(e);
  if (/credit balance/i.test(raw)) return "The AI provider account has no credits. Add credits in the provider's console (for Claude: Settings → Billing); the assistant starts working as soon as they land.";
  if (/api.key|authentication|x-api-key|401/i.test(raw)) return `The AI provider rejected the API key. ${keyHint}`;
  return `The AI model is not available: ${raw}`;
}

export async function startAgent({ webOrigins, realtimePort = 3331, workerPort = 8091 }: { webOrigins: string[]; realtimePort?: number; workerPort?: number }) {
  // Nothing runs yet: a turn still marked as answering was cut off when the studio last stopped.
  const cut = conversations.cutOffAll();
  turnLog.cutOff(cut);
  if (cut.length) console.log(`agent: ${cut.length} conversation(s) had a reply cut off by the last restart; each now says so`);
  const internalKey = randomBytes(24).toString("hex");
  const roomSecret = randomBytes(32).toString("hex");
  const approvalKey = randomBytes(32).toString("hex");
  const workerKey = randomBytes(24).toString("hex");

  const roomPolicy: RoomPolicy = {
    isValidRoom: (room) => /^user:[\w-]+$|^turn:[\w-]+$|^conversation:[\w-]+$/.test(room),
    identityRooms: (user) => [`user:${user.userId}`],
    requiresToken: (room) => room.startsWith("turn:") || room.startsWith("conversation:"),
    canJoin: (room, user) => room === `user:${user.userId}`,
  };
  const realtime = await createRealtimeServer({
    auth: {
      async verify(token: string) {
        return userOfToken(token);
      },
    },
    roomPolicy,
    internalApiKey: internalKey,
    roomTokens: { secret: roomSecret },
    approvals: { signingKey: approvalKey },
    redis: { host: process.env.REDIS_HOST ?? "127.0.0.1", port: Number(process.env.REDIS_PORT ?? 6379), tls: false },
    corsOrigins: webOrigins,
    port: realtimePort,
  } as any);
  const realtimeUrl = `http://127.0.0.1:${realtime.port}`;
  // Tabs reach the realtime server through the studio's own address (/socket.io/, see proxy.ts), unless it is published elsewhere.
  const publicRealtimeUrl = process.env.STUDIO_REALTIME_PUBLIC_URL ?? null;

  const { model, modelFor, settings, label } = pickModel();
  studioModel = settings;
  const extras = label === "scripted" ? {} : TURN_EXTRAS;

  /* Is the model usable right now? A tiny request at start-up, then every
     minute while it is not, so the assistant panel can say why (no credits, a
     bad key, an unknown model) and clear itself once it is fixed. A model
     called as the signed-in person (modelFor) is not probed: there is no person
     at start-up, and the studio makes no workspace call without one (ADR-002).
     Its failures surface on the person's own turn. */
  const health: { ok: boolean; problem: string | null; checkedAt: string | null } = { ok: label === "scripted" || !!modelFor, problem: null, checkedAt: null };
  const check = async () => {
    if (label === "scripted" || modelFor) return;
    try {
      await ping(model);
      health.ok = true;
      health.problem = null;
    } catch (e: any) {
      health.ok = false;
      health.problem = problemOf(e, "Check ANTHROPIC_API_KEY / OPENAI_API_KEY in apps/studio/.env and restart the studio.");
    }
    health.checkedAt = new Date().toISOString();
    if (!health.ok) setTimeout(check, 60000).unref();
  };
  void check();
  const worker = await startContainerAgentWorker({
    model,
    // Asked once per turn: the model the person chose, else the studio's; a
    // Databricks one is called with that person's token.
    modelFactory: ({ turnId, userToken }: { turnId: string; userToken?: string }) => {
      const chosen = turnModels.get(turnId);
      if (chosen) return modelOf(chosen, userToken);
      return modelFor ? modelFor({ userToken }) : model;
    },
    ...extras,
    // Turn events go to the tab's room as usual; the reply record sees each one first.
    realtime: {
      url: realtimeUrl,
      apiKey: internalKey,
      emit: teeEmitAdapter(createHttpEmitAdapter({ url: realtimeUrl, apiKey: internalKey }), (event, data) => turnLog.observe(event, data), (e, event) => console.error(`agent: the reply record could not keep ${event}: ${(e as any)?.message ?? e}`)),
    },
    // The studio's instructions, then how this person asked it to work with them.
    systemPrompt: ({ context }: { context?: unknown }) => `${systemPrompt()}\n\n${instructions(preferencesOf(context))}`,
    // OUI's own ways to ask the person: a choice as buttons (present_options), a yes or no
    // (confirm_action) and an open decision (request_user_decision). Each ends the turn;
    // the panel shows the choices as buttons, and the one clicked is the person's reply.
    tools: loadBuiltinTools(),
    // The files a person attaches: given to the model with their message, and reachable with the attachment tools.
    attachments: { store: attachmentStore(realtimeUserOf, reading), perMessage: LIMITS.perMessage, pdfAsDocument: false, turnTokens: TURN_RESENT_TOKENS, conversationTokens: TURN_RESENT_TOKENS },
    maxRounds: KEEP_GOING_ROUNDS,
    turnPolicy,
    turnDeadlineMs: TURN_DEADLINE_MS,
    // Building an app runs UMF validation and a Postgres deploy inside a page action;
    // give the tab time to answer.
    uiActions: { resultTimeoutMs: 240000 },
    toolTimeoutMs: 240000,
    getDb: async () => ({}),
    getHistory: async (conversationId: string, _db: unknown, turn: { turnId: string }) => store.historyFor(conversationId, turn.turnId),
    // A turn stopped while the studio stops was cut off by the restart: the conversation says so.
    persistMessages: async ({ turnId, conversationId, messages, stopped }: any) => { store.persist(conversationId, turnId, historyOf(messages), restarting && !!stopped); },
    // After each round, what the turn has done so far: a crash then loses none of the finished rounds.
    checkpointMessages: ({ turnId, conversationId, messages }: any) => conversations.checkpoint(conversationId, turnId, historyOf(messages)),
    onTurnEnd: (outcome: any) => {
      turnLog.end(outcome, restarting);
      store.turnEnded(outcome.turnId);
      turnModels.delete(outcome.turnId);
    },
    port: workerPort,
    workerApiKey: workerKey,
  } as any);
  const workerUrl = `http://127.0.0.1:${worker.port}`;

  const internal = async (path: string, body: unknown) => {
    const res = await fetch(`${realtimeUrl}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-api-key": internalKey }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    return res.json() as Promise<any>;
  };

  function mount(app: express.Express, { canUseApp }: Pick<AppRights, "canUseApp">) {
    app.get("/api/agent/session", (req, res) => {
      res.json({ realtimeUrl: publicRealtimeUrl, token: tokenFor(realtimeUserOf(userOf(req).email)), model: label, description: describeModel(label), available: health.ok, problem: health.problem, checkedAt: health.checkedAt });
    });
    /* The App Expert's models, as this server calls them. Everyone may ask which
       of them it can call (never a key); only the organisation's admins set one
       up, check it or remove it. The records keep what people choose from. */
    const settingsRoute = (fn: (req: express.Request) => Promise<unknown>, adminOnly = true) => async (req: express.Request, res: express.Response, next: express.NextFunction) => {
      try {
        if (adminOnly && !isAdmin(userOf(req))) return res.status(403).json({ ok: false, code: "NOT_ADMIN", message: "Only the organisation's admins set up the App Expert's models" });
        res.json(await fn(req));
      } catch (e) {
        if (e instanceof SettingsError) return res.status(e.status).json({ ok: false, code: e.code, message: e.message });
        next(e);
      }
    };
    app.get("/api/expert/models", settingsRoute(async (req) => ({ studio: { label, available: health.ok, problem: health.problem }, models: await modelStatus(String(req.query.ids ?? "").split(",").filter(Boolean)) }), false));
    app.put("/api/expert/models/:id", settingsRoute(async (req) => ({ ok: true, ...(await saveModel(String(req.params.id), req.body ?? {})) })));
    app.delete("/api/expert/models/:id", settingsRoute(async (req) => { await forgetModel(String(req.params.id)); return { ok: true }; }));
    app.post("/api/expert/models/:id/check", settingsRoute(async (req) => {
      const s = await modelSettings(String(req.params.id));
      if (!s) throw new SettingsError(404, "NOT_FOUND", "This studio has no settings for that model: save them first");
      if (!keyAvailable(s)) return { ok: false, problem: "It has no API key, and the studio has none for its provider: add one." };
      try {
        await ping(modelOf(s, sessionOf(req)?.catalogToken ?? null));
        return { ok: true, problem: null };
      } catch (e) {
        return { ok: false, problem: problemOf(e, "Save its key again.") };
      }
    }));
    // Each person's conversations are their own; one with no owner is the admins'.
    const reader = (req: express.Request) => ({ email: userOf(req).email, admin: isAdmin(userOf(req)) });
    const scopeOf = (req: express.Request) => (appId: string | null) => scopeFor(appId, (id) => canUseApp(userOf(req), id));
    const mine = (req: express.Request, ids: string[]) => {
      const who = reader(req);
      if (ids.some((id) => !conversations.mayOpen(id, who))) throw new ConversationError(404, "NOT_FOUND", "There is no such conversation");
    };
    app.post("/api/agent/conversations", (req, res) => {
      const conversationId = randomUUID();
      store.create(conversationId, userOf(req).email);
      res.json({ conversationId });
    });
    app.post("/api/agent/conversations/:id/messages", async (req, res, next) => {
      try {
        const conversationId = String(req.params.id);
        if (!conversations.mayOpen(conversationId, reader(req))) return res.status(404).json({ ok: false, code: "NOT_FOUND", message: "There is no such conversation" });
        if (restarting) return res.status(503).json({ ok: false, code: "RESTARTING", message: "The studio is restarting. Send your message again in a minute." });
        const { content = "", context, approval, resume } = req.body ?? {};
        // A message's files travel by reference: each must be one of this conversation's, not removed.
        const attachments = approval || resume ? [] : refsFor(conversationId, req.body?.attachments);
        if (!approval && !resume && !String(content).trim() && !attachments.length) return res.status(400).json({ ok: false, code: "EMPTY", message: "Write a message or attach a file" });
        // The model the person chose: only ever one an admin set up on this server.
        const chosen = preferencesOf(context).model;
        const settings = chosen ? await modelSettings(chosen) : null;
        if (chosen && (!settings || !keyAvailable(settings))) return res.status(409).json({ ok: false, code: "MODEL_UNAVAILABLE", message: "The model you chose for the App Expert isn't set up on this studio. Choose another in the App Expert's settings (the gear above the conversation)." });
        const turnId = randomUUID();
        if (settings) turnModels.set(turnId, settings);
        const socketRoom = `turn:${turnId}`;
        const userId = realtimeUserOf(userOf(req).email);
        const previous = !approval && !resume ? store.runningTurn(conversationId) : null;
        if (previous) await internal(`/internal/turns/${previous}/stop`, { userId, reason: "superseded" }).catch(() => {});
        conversations.claim(conversationId, userOf(req).email);
        store.appendUser(conversationId, turnId, approval || resume ? "" : content, scopeOf(req)(appOfPath(context?.currentPath)), attachments);
        turnUsers.set(turnId, userId);
        turnLog.start(turnId, { conversationId, person: userOf(req).email, app: appOfPath(context?.currentPath), model: chosen ?? label });
        const { token } = await internal("/internal/room-token", { userId, room: socketRoom });
        const payload: AgentTurnPayload = {
          turnId, conversationId, socketRoom,
          userId, accountId: ACCOUNT,
          ...(sessionOf(req)?.catalogToken ? { userToken: sessionOf(req)!.catalogToken! } : {}),
          content, context: context ?? null,
          ...(attachments.length ? { attachments } : {}),
          ...(approval ? { approval } : {}),
          ...(resume ? { resume } : {}),
          ...(previous ? { supersedes: [previous] } : {}),
        } as AgentTurnPayload;
        const sent = await fetch(`${workerUrl}/turns`, { method: "POST", headers: { "content-type": "application/json", "x-api-key": workerKey }, body: JSON.stringify(payload) });
        if (sent.status !== 202) {
          turnModels.delete(turnId);
          store.turnEnded(turnId);
          turnLog.forget(turnId);
          return res.status(502).json({ ok: false, code: "WORKER", message: `The agent did not take the turn: ${sent.status} ${await sent.text()}` });
        }
        res.json({ turnId, socketRoom, roomToken: token });
      } catch (e) {
        if (e instanceof ConversationError) return res.status(e.status).json({ ok: false, code: e.code, message: e.message });
        next(e);
      }
    });
    /* Files: the person's own, uploaded into one of their conversations (the
       bytes as the body; the name and type in headers, so a JSON file is
       never read as a request). */
    app.get("/api/agent/attachments/limits", (_req, res) => { res.json(LIMITS); });
    app.post("/api/agent/conversations/:id/files", express.raw({ type: () => true, limit: Math.max(...Object.values(LIMITS.maxBytes)) + 1024 }), async (req, res, next) => {
      try {
        const conversationId = String(req.params.id);
        const person = userOf(req).email;
        if (!conversations.mayOpen(conversationId, reader(req))) return res.status(404).json({ ok: false, code: "NOT_FOUND", message: "There is no such conversation" });
        conversations.claim(conversationId, person);
        const name = decodeURIComponent(String(req.get("x-file-name") ?? "unnamed"));
        const type = req.get("x-file-type") ?? null;
        const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        res.json(await attach({ conversationId, person, name, type, bytes }));
      } catch (e) {
        if (e instanceof ConversationError) return res.status(e.status).json({ ok: false, code: e.code, message: e.message });
        if ((e as any)?.type === "entity.too.large") return res.status(413).json({ ok: false, code: "FILE_REFUSED", message: "Too large for the App Expert" });
        next(e);
      }
    });
    app.delete("/api/agent/conversations/:id/files/:fileId", async (req, res, next) => {
      try {
        mine(req, [String(req.params.id)]);
        await detach(String(req.params.id), String(req.params.fileId));
        res.status(204).end();
      } catch (e) {
        if (e instanceof ConversationError) return res.status(e.status).json({ ok: false, code: e.code, message: e.message });
        next(e);
      }
    });
    /* History: the conversations the person can return to. */
    const handle = (fn: (req: express.Request) => unknown, status = 200) => (req: express.Request, res: express.Response, next: express.NextFunction) => {
      try {
        const out = fn(req);
        if (status === 204) res.status(204).end();
        else res.status(status).json(out);
      } catch (e) {
        if (e instanceof ConversationError) res.status(e.status).json({ ok: false, code: e.code, message: e.message });
        else next(e);
      }
    };
    app.get("/api/agent/conversations", handle((req) => {
      const q = req.query as Record<string, string | undefined>;
      return conversations.list({
        limit: Math.min(Number(q.limit ?? 50) || 50, 200),
        offset: Number(q.offset ?? 0) || 0,
        scopeId: q.scopeId === undefined ? undefined : q.scopeId === "" ? null : q.scopeId,
        status: (q.status as any) ?? "active",
        search: q.search,
        who: reader(req),
      });
    }));
    app.get("/api/agent/conversations/:id", handle((req) => { mine(req, [String(req.params.id)]); return conversations.get(String(req.params.id)); }));
    /* Whether the conversation's turn still runs, for a tab that has heard nothing for a while
       or has just reconnected: the turn running here now (none after a restart), and the turn
       whose reply a restart cut off, when that is the latest. */
    app.get("/api/agent/conversations/:id/turn", handle((req) => {
      const id = String(req.params.id);
      mine(req, [id]);
      return { running: running.get(id) ?? null, cutOff: conversations.turnState(id).cutOff };
    }));
    /* The record of the App Expert's replies over the last days (1 to 30), newest first: for the organisation's admins only. */
    app.get("/api/agent/turn-log", (req, res) => {
      if (!isAdmin(userOf(req))) return res.status(403).json({ ok: false, code: "NOT_ADMIN", message: "Only the organisation's admins read the App Expert's reply record" });
      res.json({ replies: turnLog.read(Number(req.query.days ?? 1) || 1) });
    });
    /* How many replies are being written now, for a deploy to wait on (a count, nothing about them). */
    app.get("/api/agent/running", (_req, res) => { res.json({ running: running.size, restarting }); });
    app.patch("/api/agent/conversations/:id", handle((req) => { mine(req, [String(req.params.id)]); return conversations.rename(String(req.params.id), req.body?.title ?? null); }));
    app.post("/api/agent/conversations/update", handle((req) => {
      const ids: string[] = req.body?.conversationIds ?? [];
      mine(req, ids);
      if (ids.some((id) => running.has(id) && req.body?.changes?.archived)) throw new ConversationError(409, "RUNNING", "That conversation is still answering");
      return conversations.update(ids, req.body?.changes ?? {}, scopeOf(req));
    }));
    app.post("/api/agent/conversations/delete", async (req, res, next) => {
      try {
        const ids: string[] = req.body?.conversationIds ?? [];
        mine(req, ids);
        if (ids.some((id) => running.has(id))) throw new ConversationError(409, "RUNNING", "That conversation is still answering");
        // Its files go with it.
        await forgetFiles(ids);
        conversations.remove(ids);
        res.status(204).end();
      } catch (e) {
        if (e instanceof ConversationError) return res.status(e.status).json({ ok: false, code: e.code, message: e.message });
        next(e);
      }
    });
    app.post("/api/agent/turns/:turnId/stop", async (req, res, next) => {
      try {
        await internal(`/internal/turns/${req.params.turnId}/stop`, { userId: realtimeUserOf(userOf(req).email), reason: "user_stop" });
        res.status(204).end();
      } catch (e) {
        next(e);
      }
    });
  }

  return {
    mount,
    realtimePort: realtime.port as number,
    model: label,
    health,
    /* Before the studio stops: no new turns, and every running turn stopped, so each keeps what
       it did with the note that it was cut off. Waits up to ms for them to end; any still
       running is cut off at the next start (conversations.cutOffAll). */
    async stopTurns(ms = 6000) {
      restarting = true;
      const turns = [...running.values()];
      await Promise.all(turns.map((turnId) => internal(`/internal/turns/${turnId}/stop`, { userId: turnUsers.get(turnId) ?? "", reason: "user_stop" }).catch(() => {})));
      const until = Date.now() + ms;
      while (running.size && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
      return { stopped: turns.length - running.size, left: running.size };
    },
    async close() {
      await worker.close?.();
      await realtime.close();
    },
  };
}
