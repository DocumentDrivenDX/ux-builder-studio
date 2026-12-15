/* What the studio keeps about each app besides its definition, changed on the
   studio's Batten host (deploy/studio-records.mjs) with the records' rules:

   - its notices: posted, changed and removed by those who may change the app,
     and dismissed by each person for themselves (records app_notice and
     notice_dismissal);
   - which of its released schedules are paused (record schedule_pause);
   - which release each channel gives, and who is in the alpha and beta groups
     (records release_channel and release_group_member).

   The studio's server reads them to work out what each person sees (which
   notices, which release), since it holds the apps' definitions; the pages read
   that from it as before. A form that says a whole list is saved as the changes
   between what Batten has and what the form says; the first refusal stops the
   rest and says why. */
import type { NoticeInput } from "./api";
import { change, snapshot } from "./batten";
import type { Me } from "./session";

const key = () => crypto.randomUUID();

/* ---------- notices ---------- */

/* A notice's fields as the record keeps them. `clear` sends null for what the form
   emptied (a change), where a new notice leaves it out. */
export function noticeFields(input: NoticeInput, clear = false) {
  const a: any = input.audience ?? { everyone: true };
  const roles = !a.everyone && a.roles?.length ? a.roles.join(",") : null;
  const groups = !a.everyone && a.groups?.length ? a.groups.join(",") : null;
  const opt = (name: string, v: unknown) => (v == null || v === "" ? (clear ? { [name]: null } : {}) : { [name]: v });
  return {
    tone: input.tone ?? "info",
    message: (input.message ?? "").trim(),
    ...opt("title", input.title?.trim()),
    ...opt("starts_at", input.startsAt),
    ...opt("ends_at", input.endsAt),
    ...opt("audience_roles", roles),
    ...opt("audience_groups", groups),
    dismissible: input.dismissible ?? true,
  };
}

export const postNotice = (me: Me, appId: string, input: NoticeInput) => change(me, "post-notice", { id: key(), app: appId, ...noticeFields(input) });
export const changeNotice = (me: Me, notice: string, input: NoticeInput) => change(me, "change-notice", { target: notice, ...noticeFields(input, true) });
export const removeNotice = (me: Me, notice: string) => change(me, "remove-notice", { target: notice });
export const dismissNotice = (me: Me, notice: string) => change(me, "dismiss-notice", { id: key(), notice });

/* ---------- schedules ---------- */

export async function setPaused(me: Me, appId: string, schedule: string, paused: boolean) {
  if (paused) return change(me, "pause-schedule", { id: key(), app: appId, schedule });
  const row = ((await snapshot(me)).schedule_pause ?? []).find((r) => r.app === appId && r.schedule === schedule);
  if (row) await change(me, "resume-schedule", { target: String(row.id) });
}

/* ---------- releases ---------- */

export type Channel = "alpha" | "beta" | "ga";

/* The changes that make the channels give these releases (null: none): put a release
   on a channel that has none, move one that has another, take one away. */
export function channelSteps(appId: string, rows: Array<Record<string, any>>, want: Partial<Record<Channel, number | null>>): Array<[string, Record<string, unknown>]> {
  const out: Array<[string, Record<string, unknown>]> = [];
  for (const [channel, number] of Object.entries(want) as Array<[Channel, number | null]>) {
    const on = rows.find((r) => r.app === appId && r.channel === channel);
    if (number == null) { if (on) out.push(["clear-channel", { target: String(on.id) }]); continue; }
    if (!on) out.push(["put-channel", { id: `${appId}:${channel}`, app: appId, channel, number }]);
    else if (Number(on.number) !== number) out.push(["move-channel", { target: String(on.id), number }]);
  }
  return out;
}

/* The changes that make the alpha and beta groups these people and groups: new ones first, then those taken out. */
export function groupSteps(appId: string, rows: Array<Record<string, any>>, want: { alpha: string[]; beta: string[] }): Array<[string, Record<string, unknown>]> {
  const out: Array<[string, Record<string, unknown>]> = [];
  const takeOut: Array<[string, Record<string, unknown>]> = [];
  for (const channel of ["alpha", "beta"] as const) {
    const have = rows.filter((r) => r.app === appId && r.channel === channel);
    const wanted = [...new Set(want[channel])];
    for (const p of wanted) if (!have.some((r) => String(r.principal).toLowerCase() === p.toLowerCase())) out.push(["add-release-group-member", { id: key(), app: appId, channel, principal: p }]);
    for (const r of have) if (!wanted.some((p) => p.toLowerCase() === String(r.principal).toLowerCase())) takeOut.push(["remove-release-group-member", { target: String(r.id) }]);
  }
  return [...out, ...takeOut];
}

export async function setChannels(me: Me, appId: string, want: Partial<Record<Channel, number | null>>) {
  const rows = (await snapshot(me)).release_channel ?? [];
  for (const [action, inputs] of channelSteps(appId, rows, want)) await change(me, action, inputs);
}

export async function setReleaseGroups(me: Me, appId: string, want: { alpha: string[]; beta: string[] }) {
  const rows = (await snapshot(me)).release_group_member ?? [];
  for (const [action, inputs] of groupSteps(appId, rows, want)) await change(me, action, inputs);
}
