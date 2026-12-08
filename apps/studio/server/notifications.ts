/* Messages apps send to people: the studio as the host that binds an app's
   notification channels (Batten batten.notify/1, CONTRACT-022).

   An action's `notify` steps say what to send (the engine collects them);
   once the action's changes are committed, the studio renders each message
   from the app's template and delivers it. Every channel, email or chat, is
   delivered to the person's Inbox in the studio (studio.inbox): the app's
   people see it where they use the app. This host has no mail relay or chat
   service bound yet; when it has, the same messages go there too, and the
   app does not change.

   Batten's rules, kept here:
   - a message goes only to someone the host can address: on the draft, one of
     the app's sample people; on the live data, someone the app is shared
     with, given a role, a release group, who has used it, or who is in its
     people record. Anyone else is refused (recipient_refused), not guessed;
   - sending is idempotent by key per app, data and channel: a repeat (a
     schedule's firing retried, say) delivers nothing new;
   - at most RATE_PER_HOUR messages a recipient per app and hour, so a
     mistaken step can't flood anyone (backpressure);
   - the record of what was sent keeps who, which channel and template, and
     the outcome; the message itself is kept only in the recipient's inbox.

   Draft (sample data) and live messages are kept apart: a preview never
   reaches a real person. */

import { randomUUID } from "node:crypto";
import { indexDefinition, renderMessage } from "@ux-builder/app-definition";
import type { AppDefinition } from "@ux-builder/app-runtime/contract";
import { database, type Executor } from "./db.js";
import { readAccess } from "./access.js";
import { identityRecord, readReleases } from "./releases.js";
import { hasUsed } from "./usage.js";

const INBOX = `"studio"."inbox"`;
export const RATE_PER_HOUR = 60;

let ready: Promise<void> | null = null;
function ensure(db: Executor) {
  ready ??= db.exec(`CREATE SCHEMA IF NOT EXISTS "studio";
CREATE TABLE IF NOT EXISTS ${INBOX} (
  "id" text PRIMARY KEY,
  "app_id" text NOT NULL,
  "data" text NOT NULL,
  "recipient" text NOT NULL,
  "channel" text NOT NULL,
  "template" text NOT NULL,
  "key" text NOT NULL,
  "subject" text,
  "body" text NOT NULL,
  "sender" text,
  "about_record" text,
  "about_key" text,
  "sent_at" timestamptz NOT NULL,
  "read_at" timestamptz,
  UNIQUE ("app_id", "data", "channel", "key", "recipient")
);
CREATE INDEX IF NOT EXISTS "inbox_recipient" ON ${INBOX} ("app_id", "data", "recipient", "sent_at");`).catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

/** A message an action's notify step asks for (as the engine returns it). */
export type Outgoing = { step: string; channel: string; template: string; to: string[]; values: Record<string, string | number | boolean>; about?: { record: string; key: string } | null };
export type Delivery = { sent: number; repeated: number; refused: Array<{ to: string; why: string }> };
export type InboxMessage = { id: string; channel: string; template: string; subject: string | null; body: string; sender: string | null; about: { record: string; key: string } | null; sentAt: string; readAt: string | null };

/** Who a message may go to, and the inbox address each is kept under. */
export type Addressing = (to: string) => Promise<string | null>;

/** On the draft: the app's sample people, by email, id or key. Their inbox address is their sample id. */
export function sampleAddressing(doc: AppDefinition): Addressing {
  const ids: any[] = doc.extensions?.["umf.app"]?.samples?.identities ?? [];
  return async (to) => {
    const t = to.toLowerCase();
    const p = ids.find((x) => String(x.email ?? "").toLowerCase() === t || String(x.id).toLowerCase() === t || (x.key != null && String(x.key).toLowerCase() === t));
    return p ? String(p.id) : null;
  };
}

/**
 * On the live data: people the app knows. A message names someone by email,
 * or by the key of their row in the app's people record (umf.app identity);
 * either way it goes to their email, if the app is shared with them (by name),
 * gives them a role or a release group, they have used it, or they are in its
 * people record. Their inbox address is their email.
 */
export function liveAddressing({ people, principals, used }: { people: Array<{ key: string; email: string }>; principals: string[]; used: (email: string) => Promise<boolean> }): Addressing {
  const named = new Set(principals.filter((p) => p.startsWith("user:")).map((p) => p.slice(5).toLowerCase()));
  const byEmail = new Set(people.map((p) => p.email.toLowerCase()));
  return async (to) => {
    const t = to.trim().toLowerCase();
    const email = t.includes("@") ? t : people.find((p) => p.key.toLowerCase() === t)?.email.toLowerCase();
    if (!email) return null;
    if (byEmail.has(email) || named.has(email) || (await used(email))) return email;
    return null;
  };
}

/** Live addressing for an app, from its people record (read through the store), its sharing, its release groups and its use. */
export async function liveAddressFor(doc: AppDefinition, store: { all(record: string): Promise<any[]> }): Promise<Addressing> {
  const ir = identityRecord(doc);
  const people = ir ? ((await store.all(ir.record).catch(() => [])) as any[]).filter((r) => r[ir.emailField]).map((r) => ({ key: String(r[ir.keyName]), email: String(r[ir.emailField]) })) : [];
  const a = readAccess(doc.id);
  const st = readReleases(doc.id);
  const principals = [...a.editors, ...a.users, ...Object.values(a.roles ?? {}).flat(), ...st.groups.alpha, ...st.groups.beta, ...(a.owner ? [`user:${a.owner}`] : [])];
  return liveAddressing({ people, principals, used: (e) => hasUsed(doc.id, e) });
}

/**
 * Deliver what an action sent, after its changes are committed.
 * `runKey` makes a repeat (the same schedule firing again) deliver nothing new.
 */
export async function deliver(doc: AppDefinition, data: "draft" | "live", outgoing: Outgoing[], { address, sender, runKey }: { address: Addressing; sender: string; runKey?: string }): Promise<Delivery> {
  const out: Delivery = { sent: 0, repeated: 0, refused: [] };
  if (!outgoing.length) return out;
  const app = indexDefinition(doc).app;
  const db = await database();
  await ensure(db);
  const base = runKey ?? randomUUID();
  const now = new Date();
  for (const [i, m] of outgoing.entries()) {
    let text: { subject: string | null; text: string };
    try {
      text = renderMessage(app, m.channel, m.template, m.values);
    } catch (e: any) {
      for (const to of m.to) out.refused.push({ to, why: e.message });
      continue;
    }
    for (const to of m.to) {
      const recipient = await address(to);
      if (!recipient) {
        out.refused.push({ to, why: data === "draft" ? "not one of the app's sample people" : "not someone this app is shared with or knows" });
        continue;
      }
      const [{ n }] = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${INBOX} WHERE "app_id" = $1 AND "data" = $2 AND "recipient" = $3 AND "sent_at" > $4`, [doc.id, data, recipient, new Date(now.getTime() - 3_600_000).toISOString()]);
      if (n >= RATE_PER_HOUR) {
        out.refused.push({ to, why: `has had ${RATE_PER_HOUR} messages from this app in the last hour` });
        continue;
      }
      const key = `${base}:${m.step}:${m.about?.key ?? i}`;
      const rows = await db.query(
        `INSERT INTO ${INBOX} ("id", "app_id", "data", "recipient", "channel", "template", "key", "subject", "body", "sender", "about_record", "about_key", "sent_at")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT ("app_id", "data", "channel", "key", "recipient") DO NOTHING RETURNING "id"`,
        [randomUUID(), doc.id, data, recipient, m.channel, m.template, key, text.subject, text.text, sender, m.about?.record ?? null, m.about?.key ?? null, now.toISOString()],
      );
      if (rows.length) out.sent++;
      else out.repeated++;
    }
  }
  return out;
}

/** A person's messages from an app, newest first. */
export async function inboxOf(appId: string, data: "draft" | "live", recipient: string, limit = 50): Promise<{ messages: InboxMessage[]; unread: number }> {
  const db = await database();
  await ensure(db);
  const rows = await db.query<any>(`SELECT * FROM ${INBOX} WHERE "app_id" = $1 AND "data" = $2 AND "recipient" = $3 ORDER BY "sent_at" DESC, "id" LIMIT $4`, [appId, data, recipient, Math.min(200, limit)]);
  const [{ n }] = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${INBOX} WHERE "app_id" = $1 AND "data" = $2 AND "recipient" = $3 AND "read_at" IS NULL`, [appId, data, recipient]);
  return {
    unread: n,
    messages: rows.map((r) => ({ id: r.id, channel: r.channel, template: r.template, subject: r.subject, body: r.body, sender: r.sender, about: r.about_record ? { record: r.about_record, key: r.about_key } : null, sentAt: new Date(r.sent_at).toISOString(), readAt: r.read_at ? new Date(r.read_at).toISOString() : null })),
  };
}

/** Mark a person's messages read (all of them, or one). */
export async function markRead(appId: string, data: "draft" | "live", recipient: string, id?: string) {
  const db = await database();
  await ensure(db);
  await db.query(`UPDATE ${INBOX} SET "read_at" = now() WHERE "app_id" = $1 AND "data" = $2 AND "recipient" = $3 AND "read_at" IS NULL${id ? ` AND "id" = $4` : ""}`, id ? [appId, data, recipient, id] : [appId, data, recipient]);
}

/** Forget an app's draft messages (when its sample data is reset), or all of its messages (when it is purged). */
export async function forgetMessages(appId: string, data?: "draft" | "live") {
  const db = await database();
  await ensure(db);
  await db.query(`DELETE FROM ${INBOX} WHERE "app_id" = $1${data ? ` AND "data" = $2` : ""}`, data ? [appId, data] : [appId]);
}
