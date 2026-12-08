/* Messages an app sends to people (umf.app `channels` and the `notify` action
   step), carried to Batten as batten.notify/1 (CONTRACT-022).

   The rules are Batten's (docs/helix/guide/developer/notifications.md):
   - a channel is email or chat; the app names it and its templates, never an
     address, a credential or a backend: the host delivers;
   - a message goes to one person the host can address, from a template filled
     from `$name` placeholders with at most 32 values (strings, numbers or
     booleans, at most 1,024 characters each); a missing value, or a line
     break in a subject, is refused;
   - sending is idempotent by key per channel.

   In Batten the template text is the operator's, bound on the host; an app
   built in the studio carries the text it proposes, and the studio (its host)
   binds it as written.

   Pure: shared by the validator, the engine (which collects the messages an
   action sends) and the host (which renders and delivers them). */

export const MAX_VALUES = 32;
export const MAX_VALUE_LENGTH = 1024;
export const MAX_RECIPIENTS = 256;
export const CHANNEL_KINDS = Object.freeze(["email", "chat"]);

const list = (v) => (Array.isArray(v) ? v : []);
const PLACEHOLDER = /\$(?:(\$)|\{([a-z_][a-z0-9_]*)\}|([a-z_][a-z0-9_]*))/gi;

/** The app's channels (umf.app `channels`). */
export const channelsOf = (app) => list(app?.channels);

/** A channel's template, or null. */
export function templateOf(app, channelId, templateId) {
  const ch = channelsOf(app).find((c) => c.id === channelId);
  return ch ? list(ch.templates).find((t) => t.id === templateId) ?? null : null;
}

/** The placeholder names a template's text uses, in order, once each. */
export function placeholders(text) {
  const out = [];
  for (const m of String(text ?? "").matchAll(PLACEHOLDER)) {
    const name = m[2] ?? m[3];
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

const fill = (text, values) => String(text ?? "").replace(PLACEHOLDER, (_, dollar, braced, bare) => {
  if (dollar) return "$";
  const name = braced ?? bare;
  if (!Object.hasOwn(values, name)) throw Object.assign(new Error(`the message needs a value for $${name}`), { code: "NOTIFY_INVALID" });
  return String(values[name]);
});

/**
 * A message as it reads: its template filled with its values.
 * @returns {{subject: string | null, text: string}}
 */
export function renderMessage(app, channelId, templateId, values = {}) {
  const t = templateOf(app, channelId, templateId);
  if (!t) throw Object.assign(new Error(`There is no template ${templateId} on channel ${channelId}`), { code: "NOTIFY_INVALID" });
  const subject = t.subject ? fill(t.subject, values) : null;
  if (subject && /[\r\n]/.test(subject)) throw Object.assign(new Error("A message's subject is one line"), { code: "NOTIFY_INVALID" });
  return { subject, text: fill(t.text, values) };
}

/** A value a message may carry, or a reason it may not. */
export function messageValue(v) {
  if (v == null) return { value: "" };
  if (typeof v === "boolean" || typeof v === "number") return Number.isFinite(v) || typeof v === "boolean" ? { value: v } : { problem: "is not a number" };
  if (typeof v === "string") return v.length > MAX_VALUE_LENGTH ? { problem: `is longer than ${MAX_VALUE_LENGTH} characters` } : { value: v };
  return { problem: "is a list or a row, not one value" };
}

/** The people a message goes to, from what its `to` works out: one, or a list (blank ones dropped, each once). */
export function recipientsOf(v) {
  const out = [];
  for (const x of Array.isArray(v) ? v.flat() : [v]) {
    const s = x && typeof x === "object" ? x.email ?? x.$key : x;
    if (s == null || s === "") continue;
    const r = String(s).trim();
    if (r && !out.includes(r)) out.push(r);
  }
  return out;
}
