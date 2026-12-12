/* The studio's agent: OUI's realtime server and container agent worker, run
   locally in this process, with conversations kept on disk (./conversations.ts). The agent's
   only way to change an app is the studio UI's own controls and its "app" room
   (OUI surfaces the tab reports on every turn), so everything it does is
   something the person could do by hand, through the same code path. */

import { createHash, createHmac, randomUUID, randomBytes, timingSafeEqual } from "node:crypto";
import express from "express";
import { createRealtimeServer, type RoomPolicy } from "@ouispec/agent-realtime";
import type { AttachmentRef } from "@ouispec/agent-core";
import { historyOf, loadBuiltinTools, startContainerAgentWorker, type AgentTurnPayload, type TurnHistoryMessage } from "@ouispec/agent-worker";
import { generateText } from "ai";
import { pickModel, describeModel } from "./model.js";
import { systemPrompt } from "./knowledge.js";
import { ConversationError, conversations, scopeFor, type Scope } from "./conversations.js";
import type { AppRights } from "../library.js";
import { attach, attachmentStore, detach, forgetFiles, LIMITS, refsFor } from "../attachments.js";
import { mayOpenUnowned } from "../account.js";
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
   when a turn uses its rounds, its last step calls no tool and writes the
   reply, so the person always hears what was built, what was refused and what
   is left, never an empty "Used 24 tools". */
const MAX_ROUNDS = 24;
const LAST_STEP_NOTE = `This is the last step of this turn: you have used the ${MAX_ROUNDS} rounds a turn may take, so no tool can run now. Write your reply as text: what you built and checked this turn, any change that was refused (and what you will do about it), what is left, and that you will carry on when the person says go on.`;
const turnPolicy = {
  classifyTurn: () => "normal",
  prepareStep: async ({ steps }: { steps: unknown[] }) => (steps.length >= MAX_ROUNDS - 1 ? { toolChoice: "none" as const, note: LAST_STEP_NOTE } : {}),
};

/* Which turn runs in each conversation now (only while this process runs). */
const running = new Map<string, string>();

/* The app a message is about: the one open in the studio when it was sent. */
const appOfPath = (path: unknown) => {
  const m = typeof path === "string" ? /^\/apps\/([^/?#]+)/.exec(path) : null;
  return m ? decodeURIComponent(m[1]) : null;
};

const store = {
  create: (id: string, owner: string | null = null) => conversations.create(id, owner),
  appendUser(conversationId: string, turnId: string, content: string, scope: Scope | null, attachments: AttachmentRef[] = []) {
    conversations.appendUser(conversationId, turnId, content, scope, attachments);
    running.set(conversationId, turnId);
  },
  historyFor: (conversationId: string, turnId: string): TurnHistoryMessage[] => conversations.historyFor(conversationId, turnId),
  persist: (conversationId: string, turnId: string, msgs: TurnHistoryMessage[]) => conversations.persist(conversationId, turnId, msgs),
  runningTurn: (conversationId: string) => running.get(conversationId) ?? null,
  turnEnded(turnId: string) { for (const [c, t] of running) if (t === turnId) running.delete(c); },
};

export async function startAgent({ webOrigins, realtimePort = 3331, workerPort = 8091 }: { webOrigins: string[]; realtimePort?: number; workerPort?: number }) {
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

  const { model, modelFor, extras, label } = pickModel();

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
      await generateText({ model, prompt: "Reply with the word ok.", maxOutputTokens: 8, ...(extras.temperature === null ? {} : {}) } as any);
      health.ok = true;
      health.problem = null;
    } catch (e: any) {
      health.ok = false;
      const raw = e?.data?.error?.message ?? e?.message ?? String(e);
      health.problem = /credit balance/i.test(raw)
        ? "The AI provider account has no credits. Add credits in the Claude Console (Settings → Billing); the assistant starts working as soon as they land."
        : /api.key|authentication|x-api-key|401/i.test(raw)
          ? "The AI provider rejected the API key. Check ANTHROPIC_API_KEY / OPENAI_API_KEY in apps/studio/.env and restart the studio."
          : `The AI model is not available: ${raw}`;
    }
    health.checkedAt = new Date().toISOString();
    if (!health.ok) setTimeout(check, 60000).unref();
  };
  void check();
  const worker = await startContainerAgentWorker({
    model,
    // Asked once per turn: the model is called with that person's token.
    ...(modelFor ? { modelFactory: (turn: { userToken?: string }) => modelFor(turn) } : {}),
    ...extras,
    realtime: { url: realtimeUrl, apiKey: internalKey },
    systemPrompt: () => systemPrompt(),
    // OUI's own ways to ask the person: a choice as buttons (present_options), a yes or no
    // (confirm_action) and an open decision (request_user_decision). Each ends the turn;
    // the panel shows the choices as buttons, and the one clicked is the person's reply.
    tools: loadBuiltinTools(),
    // The files a person attaches: given to the model with their message, and reachable with the attachment tools.
    attachments: { store: attachmentStore(realtimeUserOf), perMessage: LIMITS.perMessage, pdfAsDocument: false },
    maxRounds: MAX_ROUNDS,
    turnPolicy,
    // Building an app runs UMF validation and a Postgres deploy inside a page action;
    // give the tab time to answer.
    uiActions: { resultTimeoutMs: 240000 },
    toolTimeoutMs: 240000,
    getDb: async () => ({}),
    getHistory: async (conversationId: string, _db: unknown, turn: { turnId: string }) => store.historyFor(conversationId, turn.turnId),
    persistMessages: async ({ turnId, conversationId, messages }: any) => { store.persist(conversationId, turnId, historyOf(messages)); },
    onTurnEnd: (outcome: any) => store.turnEnded(outcome.turnId),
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
    const scopeOf = (req: express.Request) => (appId: string | null) => scopeFor(appId, (id) => canUseApp(userOf(req), id));
    app.get("/api/agent/session", (req, res) => {
      res.json({ realtimeUrl: publicRealtimeUrl, token: tokenFor(realtimeUserOf(userOf(req).email)), model: label, description: describeModel(label), available: health.ok, problem: health.problem, checkedAt: health.checkedAt });
    });
    // Each person's conversations are their own; one with no owner is a chosen admin's.
    const reader = (req: express.Request) => ({ email: userOf(req).email, admin: mayOpenUnowned(userOf(req)) });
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
        const { content = "", context, approval, resume } = req.body ?? {};
        // A message's files travel by reference: each must be one of this conversation's, not removed.
        const attachments = approval || resume ? [] : refsFor(conversationId, req.body?.attachments);
        if (!approval && !resume && !String(content).trim() && !attachments.length) return res.status(400).json({ ok: false, code: "EMPTY", message: "Write a message or attach a file" });
        const turnId = randomUUID();
        const socketRoom = `turn:${turnId}`;
        const userId = realtimeUserOf(userOf(req).email);
        const previous = !approval && !resume ? store.runningTurn(conversationId) : null;
        if (previous) await internal(`/internal/turns/${previous}/stop`, { userId, reason: "superseded" }).catch(() => {});
        conversations.claim(conversationId, userOf(req).email);
        store.appendUser(conversationId, turnId, approval || resume ? "" : content, scopeOf(req)(appOfPath(context?.currentPath)), attachments);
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
        if (sent.status !== 202) return res.status(502).json({ ok: false, code: "WORKER", message: `The agent did not take the turn: ${sent.status} ${await sent.text()}` });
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
    async close() {
      await worker.close?.();
      await realtime.close();
    },
  };
}
