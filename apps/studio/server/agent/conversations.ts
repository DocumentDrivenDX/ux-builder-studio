/* The App Expert's conversations, kept on disk so they survive a reload, a
   restart and a new tab: one JSON file per conversation under
   .data/conversations (or STUDIO_DATA_DIR/conversations). Each holds the turns'
   messages as the agent worker hands them back (the model's history), plus
   what the history list shows: a title, when it was active, the app it is
   about (its scope) and whether it is archived. */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "../files.js";
import { dirname, join } from "node:path";
import { listApps } from "../apps.js";
import { fileURLToPath } from "node:url";
import type { TurnHistoryMessage } from "@ouispec/agent-worker";
import type { AttachmentKind, AttachmentRef } from "@ouispec/agent-core";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(process.env.STUDIO_DATA_DIR ?? join(here, "..", "..", ".data"), "conversations");

export type Scope = { id: string; name: string };
/** A file the person attached (attachments.ts keeps its bytes): the conversation's own record of it. */
export type FileRecord = {
  id: string;
  name: string;
  /** The checked media type. */
  mediaType: string;
  kind: AttachmentKind;
  bytes: number;
  /** A picture's rendition: its size in pixels and type. */
  width?: number;
  height?: number;
  modelType?: string;
  /** A PDF's pages. */
  pages?: number;
  /** The length of the text the model is given, for a document read as text. */
  textChars?: number;
  /** A document set (a .zip of a folder): how many documents it has, how many were left out, and where its index ends. */
  set?: { documents: number; leftOut: number; indexChars: number };
  /** Who attached it (their email), when, and its bytes' SHA-256. */
  owner: string;
  at: string;
  sha256: string;
  removed?: boolean;
  removedAt?: string;
};
/** One stored message; cutOff marks the note that a reply was cut off (cutOffNote). */
type Entry = { turnId: string; at: string; msg: TurnHistoryMessage; cutOff?: true };
type Conversation = {
  conversationId: string;
  /** The person's own name for it; null means it is named after its first message. */
  title: string | null;
  createdAt: string;
  updatedAt: string;
  lastActiveAt: string;
  archivedAt: string | null;
  scope: Scope | null;
  /** Whose conversation it is (their email); conversations from before sign-in have none: the admins may open those. */
  owner?: string | null;
  entries: Entry[];
  /** The files attached in it, removed ones marked. */
  files?: FileRecord[];
  /** The turn answering now: set when the person's message starts it, cleared when it ends.
      Still set when the studio starts, it was cut off (cutOffAll). Its progress is what it
      has done so far (OUI's checkpointMessages), kept after each round so a crash loses none of it.
      Absent in conversations from before it was kept. */
  turn?: { turnId: string; at: string; progress?: TurnHistoryMessage[] } | null;
};

/* What the conversation says, as the App Expert's reply, when a restart cut a reply off:
   the person reads why, and the model, given it as its own words, knows where things stand. */
export const CUT_OFF_NOTE =
  "My reply to this was cut off: the studio restarted while I was working on it. Anything I had already saved to the app is kept; the step I was in the middle of isn't. Say \"continue\" and I'll pick up from where the app is now.";

export type Summary = {
  conversationId: string;
  title: string | null;
  preview: string | null;
  createdAt: string;
  updatedAt: string;
  lastActiveAt: string;
  scope: Scope | null;
  archivedAt: string | null;
  matches?: Array<{ messageId: string; role: "user" | "assistant"; excerpt: string; createdAt: string }>;
};

export class ConversationError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

const ID = /^[\w-]{1,80}$/;
const fileOf = (id: string) => {
  if (!ID.test(id)) throw new ConversationError(400, "BAD_ID", `Not a conversation id: ${id}`);
  return join(ROOT, `${id}.json`);
};
const now = () => new Date().toISOString();

const cache = new Map<string, Conversation>();
function load(id: string): Conversation | null {
  const hit = cache.get(id);
  if (hit) return hit;
  const file = fileOf(id);
  if (!existsSync(file)) return null;
  const c = JSON.parse(readFileSync(file, "utf8")) as Conversation;
  cache.set(id, c);
  return c;
}
function save(c: Conversation) {
  mkdirSync(ROOT, { recursive: true });
  const file = fileOf(c.conversationId);
  // Written whole, then moved into place, so a crash never leaves half a file.
  writeFileSync(`${file}.tmp`, JSON.stringify(c, null, 1));
  renameSync(`${file}.tmp`, file);
  cache.set(c.conversationId, c);
}
function need(id: string) {
  const c = load(id);
  if (!c) throw new ConversationError(404, "NOT_FOUND", "That conversation no longer exists");
  return c;
}

const attachmentsOf = (m: TurnHistoryMessage): AttachmentRef[] => ((m as any).role === "user" ? ((m as any).attachments ?? []) : []);
/* A message's text, or what it attached when it is files alone. */
const userText = (m: TurnHistoryMessage) => (m.content ? String(m.content) : attachmentsOf(m).length ? `Attached ${attachmentsOf(m).map((a) => a.name).join(", ")}` : "");
const firstUser = (c: Conversation) => {
  const e = c.entries.find((x) => x.msg.role === "user" && userText(x.msg));
  return e ? userText(e.msg) : undefined;
};
const oneLine = (s: string, max: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};
const messageId = (e: Entry, i: number) => `${e.turnId}-${i}`;

function summary(c: Conversation): Summary {
  const first = firstUser(c);
  return {
    conversationId: c.conversationId,
    title: c.title,
    preview: first ? oneLine(first, 140) : null,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    lastActiveAt: c.lastActiveAt,
    scope: c.scope,
    archivedAt: c.archivedAt,
  };
}

/** The app a conversation is filed under, with its name: one its person may use, or none. */
export function scopeFor(appId: string | null | undefined, canUse: (appId: string) => boolean): Scope | null {
  const app: any = appId ? listApps().find((a: any) => a.id === appId) : null;
  return app && canUse(app.id) ? { id: app.id, name: app.name ?? app.id } : null;
}

/** Who is asking: their email, and whether they are an admin, who may open what belongs to nobody. */
export type Reader = { email: string; admin: boolean };
const opens = (c: Conversation, who: Reader) => (c.owner ? c.owner.toLowerCase() === who.email.toLowerCase() : who.admin);

export const conversations = {
  create(id: string, owner: string | null = null) {
    const t = now();
    save({ conversationId: id, title: null, createdAt: t, updatedAt: t, lastActiveAt: t, archivedAt: null, scope: null, owner, entries: [], turn: null });
  },

  /** Whether a person may see a conversation: their own, or, for an admin, one nobody owns (from before sign-in). One that doesn't exist yet is anyone's to start (claim). */
  mayOpen(id: string, who: Reader) {
    const c = load(id);
    return !c || opens(c, who);
  },

  /** The person is about to write in a conversation they may open: it is theirs, if it is new or had no owner. */
  claim(id: string, owner: string) {
    const c = load(id);
    if (!c) this.create(id, owner);
    else if (!c.owner) { c.owner = owner; save(c); }
  },

  /** The person's message starts a turn. The conversation is filed under the app it is about, when there is one. */
  appendUser(id: string, turnId: string, content: string, scope: Scope | null, attachments: AttachmentRef[] = []) {
    const c = load(id) ?? (this.create(id), need(id));
    const t = now();
    if (content || attachments.length) c.entries.push({ turnId, at: t, msg: { role: "user", content, ...(attachments.length ? { attachments } : {}) } });
    if (scope) c.scope = scope;
    c.turn = { turnId, at: t };
    c.lastActiveAt = t;
    c.updatedAt = t;
    save(c);
  },

  /** A turn ended without storing anything (it failed, or the worker never took it): no longer answering. */
  turnEnded(id: string, turnId: string) {
    const c = load(id);
    if (!c || c.turn?.turnId !== turnId) return;
    c.turn = null;
    save(c);
  },

  /** What the running turn has done so far, kept after each round (OUI's checkpointMessages). */
  checkpoint(id: string, turnId: string, progress: TurnHistoryMessage[]) {
    const c = load(id);
    if (!c || c.turn?.turnId !== turnId) return;
    c.turn = { ...c.turn, progress };
    save(c);
  },

  /** The turn running in a conversation, as stored, and the turn whose reply was cut off when that is the latest. */
  turnState(id: string): { turn: string | null; cutOff: string | null } {
    const c = need(id);
    const last = c.entries.at(-1);
    return { turn: c.turn?.turnId ?? null, cutOff: last?.cutOff ? last.turnId : null };
  },

  /** At start-up, when nothing runs: every turn still marked as answering was cut off by
      the restart, and so was a conversation from before turns were kept that ends on the
      person's message. Each gets the note, so a reload says so; returns which they were. */
  cutOffAll(): Array<{ conversationId: string; turnId: string; owner: string | null; startedAt: string | null; steps: number }> {
    mkdirSync(ROOT, { recursive: true });
    const cut: Array<{ conversationId: string; turnId: string; owner: string | null; startedAt: string | null; steps: number }> = [];
    for (const f of readdirSync(ROOT)) {
      if (!f.endsWith(".json")) continue;
      let c: Conversation | null;
      try { c = load(f.slice(0, -5)); } catch { continue; }
      if (!c) continue;
      const last = c.entries.at(-1);
      const turnId = c.turn?.turnId ?? (c.turn === undefined && last?.msg.role === "user" ? last.turnId : null);
      if (!turnId) continue;
      // What it had done, kept step by step, then the note.
      const t = now();
      const progress = c.turn?.progress ?? [];
      for (const msg of progress) c.entries.push({ turnId, at: t, msg });
      cut.push({ conversationId: c.conversationId, turnId, owner: c.owner ?? null, startedAt: c.turn?.at ?? last?.at ?? null, steps: progress.filter((m) => m.role === "tool").length });
      cutOff(c, turnId);
      save(c);
    }
    return cut;
  },

  /** What the model is given: every stored message except the running turn's (a file removed since says so). */
  historyFor(id: string, turnId: string): TurnHistoryMessage[] {
    const c = load(id);
    return (c?.entries ?? []).filter((e) => e.turnId !== turnId).map((e) => withCurrentFiles(c!, e.msg));
  },

  /* ---------- files ---------- */

  /** The conversation, for a check of whose it is (null when there is none). */
  owned(id: string): { owner: string | null } | null {
    try {
      const c = load(id);
      return c ? { owner: c.owner ?? null } : null;
    } catch {
      return null;
    }
  },
  files(id: string): FileRecord[] {
    return load(id)?.files ?? [];
  },
  addFile(id: string, record: FileRecord) {
    const c = need(id);
    c.files = [...(c.files ?? []), record];
    c.updatedAt = now();
    save(c);
  },
  markFileRemoved(id: string, fileId: string) {
    const c = need(id);
    const f = (c.files ?? []).find((x) => x.id === fileId);
    if (!f || f.removed) return;
    f.removed = true;
    f.removedAt = now();
    c.updatedAt = f.removedAt;
    save(c);
  },

  /** A turn's messages, as it ends; cutOff adds the note (a restart stopped it). */
  persist(id: string, turnId: string, msgs: TurnHistoryMessage[], { cutOff: wasCutOff = false }: { cutOff?: boolean } = {}) {
    const c = load(id) ?? (this.create(id), need(id));
    const t = now();
    c.entries.push(...msgs.map((msg) => ({ turnId, at: t, msg })));
    if (wasCutOff) cutOff(c, turnId);
    if (c.turn?.turnId === turnId) c.turn = null;
    c.lastActiveAt = t;
    c.updatedAt = t;
    save(c);
  },

  list({ limit = 50, offset = 0, scopeId, status = "active", search, who }: { limit?: number; offset?: number; scopeId?: string | null; status?: "active" | "archived" | "all"; search?: string; who?: Reader }) {
    mkdirSync(ROOT, { recursive: true });
    const words = (search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const all: Summary[] = [];
    for (const f of readdirSync(ROOT)) {
      if (!f.endsWith(".json")) continue;
      const c = load(f.slice(0, -5));
      // A conversation the person never wrote in is not history.
      if (!c || !firstUser(c)) continue;
      if (who && !opens(c, who)) continue;
      if (status === "active" && c.archivedAt) continue;
      if (status === "archived" && !c.archivedAt) continue;
      if (scopeId !== undefined && (c.scope?.id ?? null) !== scopeId) continue;
      const s = summary(c);
      if (words.length) {
        const texts = c.entries
          .map((e, i) => ({ e, i }))
          .filter(({ e }) => (e.msg.role === "user" || e.msg.role === "assistant") && e.msg.content);
        // A file's name finds the conversation it was attached in.
        texts.push(...c.entries.map((e, i) => ({ e, i })).filter(({ e }) => attachmentsOf(e.msg).length).map(({ e, i }) => ({ e: { ...e, msg: { ...e.msg, content: userText({ ...e.msg, content: "" } as any) } }, i })));
        const hay = [c.title ?? "", ...texts.map(({ e }) => e.msg.content as string)].join("\n").toLowerCase();
        if (!words.every((w) => hay.includes(w))) continue;
        s.matches = texts
          .filter(({ e }) => words.some((w) => (e.msg.content as string).toLowerCase().includes(w)))
          .slice(0, 3)
          .map(({ e, i }) => {
            const text = (e.msg.content as string).replace(/\s+/g, " ");
            const at = Math.max(0, text.toLowerCase().indexOf(words.find((w) => text.toLowerCase().includes(w)) ?? "") - 40);
            return { messageId: messageId(e, i), role: e.msg.role as "user" | "assistant", excerpt: oneLine(`${at > 0 ? "…" : ""}${text.slice(at)}`, 160), createdAt: e.at };
          });
      }
      all.push(s);
    }
    all.sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
    return { conversations: all.slice(offset, offset + limit), total: all.length };
  },

  /** One conversation with its messages, in the shape OUI's panel restores. */
  get(id: string) {
    const c = need(id);
    const messages = c.entries.map((e, i) => {
      const base = { id: messageId(e, i), createdAt: e.at };
      const m = e.msg as any;
      if (m.role === "assistant") {
        return {
          ...base, role: "assistant", content: m.content ?? null,
          toolCalls: (m.tool_calls ?? []).map((tc: any) => ({ id: tc.id, name: tc.function?.name, arguments: parseArgs(tc.function?.arguments) })),
          ...(m.stopped ? { stopped: m.stopped } : {}),
        };
      }
      if (m.role === "tool") return { ...base, role: "tool", content: m.content ?? null, toolCallId: m.tool_call_id ?? null };
      const attachments = attachmentsOf(withCurrentFiles(c, m));
      return { ...base, role: m.role, content: m.content ?? null, ...(attachments.length ? { attachments } : {}) };
    });
    return { conversationId: c.conversationId, title: c.title ?? (firstUser(c) ? oneLine(firstUser(c)!, 80) : null), messages };
  },

  rename(id: string, title: string | null) {
    const c = need(id);
    c.title = title && title.trim() ? oneLine(title, 120) : null;
    c.updatedAt = now();
    save(c);
    return summary(c);
  },

  update(ids: string[], changes: { scopeId?: string | null; archived?: boolean }, scopeOf: (id: string) => Scope | null) {
    const list = ids.map(need);
    const t = now();
    for (const c of list) {
      if (changes.archived !== undefined) c.archivedAt = changes.archived ? t : null;
      if (changes.scopeId !== undefined) c.scope = changes.scopeId ? scopeOf(changes.scopeId) : null;
      c.updatedAt = t;
      save(c);
    }
    return list.map(summary);
  },

  /** An app is gone (purged): conversations about it stay their person's, no longer filed under it. */
  unscope(scopeId: string) {
    mkdirSync(ROOT, { recursive: true });
    let n = 0;
    for (const f of readdirSync(ROOT)) {
      if (!f.endsWith(".json")) continue;
      const c = load(f.slice(0, -5));
      if (!c || c.scope?.id !== scopeId) continue;
      c.scope = null;
      c.updatedAt = now();
      save(c);
      n++;
    }
    return n;
  },

  remove(ids: string[]) {
    for (const id of ids) need(id);
    for (const id of ids) {
      rmSync(fileOf(id), { force: true });
      cache.delete(id);
    }
  },
};

/* The note that the turn's reply was cut off, and the turn no longer answering. */
function cutOff(c: Conversation, turnId: string) {
  const t = now();
  c.entries.push({ turnId, at: t, msg: { role: "assistant", content: CUT_OFF_NOTE } as TurnHistoryMessage, cutOff: true });
  c.turn = null;
  c.lastActiveAt = t;
  c.updatedAt = t;
}

/* A stored message's files as they are now: one removed since is marked removed. */
function withCurrentFiles(c: Conversation, m: TurnHistoryMessage): TurnHistoryMessage {
  const refs = attachmentsOf(m);
  if (!refs.length) return m;
  const files = c.files ?? [];
  return { ...m, attachments: refs.map((a) => (files.find((f) => f.id === a.id)?.removed ? { ...a, removed: true } : a)) } as TurnHistoryMessage;
}

function parseArgs(s: unknown) {
  if (typeof s !== "string") return (s as Record<string, unknown>) ?? {};
  try {
    return JSON.parse(s);
  } catch {
    return { raw: s };
  }
}
