/* The person's assistant panel, outside the routed tree (it is the person's own
   tool, not something the agent operates). It renders OUI's conversation with
   ux-builder's own Conversation, and OUI's approval card with ux-builder
   widgets, so an irreversible step waits for the person's click. */
import { useEffect, useMemo, useRef, useState } from "react";
import { ApprovalCard, useAgent, useAgentStatus } from "@ouispec/agent-react";
import { Button, Card, Icon, MenuButton, Notice, StatusPill, registerIcons } from "@ux-builder/ui";
import { iconSettings } from "@ux-builder/ui/icons";
import { api, type VersionChanges } from "../api";
import { ASK, START, reportBuilding, showChange, type Panel } from "../studio";
import { fitCounts, type Plan } from "../rooms/plan";
import { Conversation } from "@ux-builder/ui/assistant";
import type { AgentSession } from "./AgentRoot";
import { REPLYING_PHRASES } from "./phrases";
import { describeProgress, type ProgressInput } from "./progress";
import { useTurnWatch } from "./turn-watch";
import { useLocationPath } from "../router";
import { HistoryView } from "./HistoryView";
import { DockControls, MinimizedBar, useDock } from "./ChatDock";
import { useAgentPlace, usePresentation } from "./presentation";
import { useSession } from "../session";
import { ACCEPT, overloadReason, readableInSet, setReason } from "../attachment-types";
import { folderDocuments, zipDocuments, type SetDocument } from "./document-set-zip";
import { useThumbnails } from "./thumbnails";
import { FilePreview, type PreviewFile } from "./FilePreview";
import { ExpertSettings } from "./ExpertSettings";
import { loadExpertSettings, useExpertSettings } from "./expert-settings";

registerIcons(iconSettings);

/* Why a message didn't go (OUI's sendMessage answers notSent): said to the person, with their words put back in the box. */
const NOT_SENT: Record<string, string> = {
  file_refused: "Your message wasn't sent: a file on it can't go (it's marked in red). Take it off, then send again.",
  conversation_changed: "Your message wasn't sent: its files were attached in another conversation. Take them off and attach them here again.",
};

const CONVERSATION_STRINGS = { assistant: "App Expert", replying: REPLYING_PHRASES, replyingStatus: "Working on a reply…" };

const ACTION_TITLES: Record<string, (input: any) => string> = {
  app_apply_operations: (i) => `Changed the app: ${i?.summary ?? "applied operations"}`,
  app_set_preview: (i) => `Preview${i?.person ? ` as ${i.person}` : ""}${i?.screen ? ` · ${i.screen}` : ""}${i?.appearance ? ` · ${i.appearance}` : ""}`,
  app_show_panel: (i) => `Showed the ${i?.panel ?? ""} panel`,
  app_create_variant: (i) => `Created variant ${i?.name ?? ""}`,
  app_restore_version: (i) => `Restored version ${i?.version ?? ""}`,
  app_reset_data: () => "Reset the sample data",
  catalog_create_app: (i) => `Created the app ${i?.name ?? ""}`,
  catalog_open_app: (i) => `Opened ${i?.appId ?? "an app"}`,
};

function toolTitle(name: string, args: any) {
  // A restored conversation names a UI action directly, with its input as the arguments.
  if (ACTION_TITLES[name]) return ACTION_TITLES[name](args);
  if (name === "ui_act") {
    const t = ACTION_TITLES[args?.action];
    return t ? t(args?.input) : `Used ${String(args?.action ?? "a control").replace(/_/g, " ")}`;
  }
  if (name === "ui_read" || name === "ui_describe") return "Looked at the page";
  if (name === "ui_wait") return "Waited for the page";
  if (name === "ui_guide") return "Read the studio guide";
  return name.replace(/_/g, " ");
}

/* OUI's built-in tools that ask the person something (they end the turn). */
const ASKS = new Set(["present_options", "confirm_action", "request_user_decision"]);

/* A change the App Expert saved in a turn: the version before, the version it made, and its checks then. */
/* A version a turn saved, and the app it saved it in (unknown in conversations from before apps were named). */
type Applied = { app: string | null; previous: number | null; version: number; checks: { ran: number; failed: number } | null; step: number | null };
const APPLY = "app_apply_operations";
/* A room action's name and input, whether called directly or through ui_act. */
const actionOf = (tc: any): { name: string; input: any } => tc.name === "ui_act" ? { name: String(tc.arguments?.action ?? ""), input: tc.arguments?.input ?? {} } : { name: tc.name, input: tc.arguments ?? {} };
const PLAN_ACTIONS = new Set(["app_propose_plan", "catalog_propose_plan"]);
function appliedBy(tc: any): Applied | null {
  const isApply = actionOf(tc).name === APPLY;
  if (!isApply || tc.status === "running") return null;
  const parsed = typeof tc.result === "string" ? (() => { try { return JSON.parse(tc.result); } catch { return null; } })() : tc.result;
  const r = parsed && typeof parsed === "object" ? parsed : null;
  // Live, the action's answer is { ok, data }; a reopened conversation keeps { result: data }.
  let d = r;
  while (d && typeof d.version !== "number" && (d.data || d.result)) d = d.data ?? d.result;
  if (!d || r?.ok === false || typeof d.version !== "number" || d.unchanged) return null;
  const step = Number(actionOf(tc).input?.step);
  return { app: typeof d.app === "string" ? d.app : null, previous: typeof d.previous === "number" ? d.previous : null, version: d.version, checks: d.checkCount ?? null, step: Number.isInteger(step) && step > 0 ? step : null };
}

/* What was asked for, and what the studio can and can't build of it: first on the plan, so nothing is a surprise later. */
function fitSections(asked?: Plan["asked"]) {
  if (!asked?.length) return [];
  const n = fitCounts(asked);
  const group = (label: string, fit: string, detail: boolean) => {
    const items = asked.filter((a) => a.fit === fit);
    return items.length ? [
      { type: "TextBlock", text: `${label} (${items.length})`, weight: "Bolder", spacing: "Small", wrap: true, ...(fit === "cannot" ? { color: "Attention" } : fit === "partly" ? { color: "Warning" } : {}) },
      { type: "TextBlock", text: items.map((a) => `- ${a.what}${detail ? `: ${a.how}${a.instead ? `. Meanwhile: ${a.instead}` : ""}` : ""}`).join("\n"), wrap: true },
    ] : [];
  };
  return [
    { type: "TextBlock", text: `What you asked for: ${n.builds} of ${n.asked} can be built${n.partly ? `, ${n.partly} partly` : ""}${n.cannot ? `, ${n.cannot} not yet` : ""}`, weight: "Bolder", spacing: "Medium", wrap: true },
    ...group("Can't build yet", "cannot", true),
    ...group("Only partly", "partly", true),
    ...group("Can build", "builds", false),
  ];
}

/* The App Expert's plan, as the card the person approves (its answers are present_options buttons). */
function planCard(p: Plan) {
  const section = (label: string, items?: string[], ordered = false) => (items?.length ? [
    { type: "TextBlock", text: label, weight: "Bolder", spacing: "Medium", wrap: true },
    { type: "TextBlock", text: items.map((x, i) => `${ordered ? `${i + 1}.` : "-"} ${x}`).join("\n"), wrap: true },
  ] : []);
  return {
    type: "AdaptiveCard", version: "1.5",
    body: [
      { type: "TextBlock", text: `Here is my plan: ${p.title}`, weight: "Bolder", size: "Medium", wrap: true },
      { type: "TextBlock", text: p.summary, wrap: true },
      ...fitSections(p.asked),
      ...section("People and roles", p.people),
      ...section("What it keeps", p.keeps),
      ...section("Screens", p.screens),
      ...section("Rules it will check", p.checks),
      ...section("How I'll build it", (p.steps ?? []).map((x) => `${x.title}${x.does ? `: ${x.does}` : ""}`), true),
      ...section(`Questions it still has: ${p.questions?.length ?? 0}`, p.questions),
      ...(p.minutes ? [{ type: "TextBlock", text: `Time: about ${p.minutes} minute${p.minutes === 1 ? "" : "s"}`, spacing: "Medium", wrap: true, isSubtle: true }] : []),
    ],
  };
}

function toConversation(messages: any[]) {
  const out: any[] = [];
  let turn: any = null;
  for (const original of messages) {
    // A refused provider request reads "No output generated…"; the panel's notice says why.
    const m = original.role === "assistant" && /^No output generated/i.test(original.content ?? "")
      ? { ...original, content: "I couldn't reply: the AI model refused the request. See the notice above." }
      : original;
    if (m.role === "user") {
      out.push({ id: m.id, role: "user", status: "done", text: m.content ?? "", ...(m.attachments?.length ? { attachments: m.attachments } : {}) });
      turn = null;
      continue;
    }
    if (m.role === "staff") continue;
    if (!turn) {
      turn = { id: `t-${m.id}`, role: "assistant", status: "done", parts: [], applied: [] as Applied[] };
      out.push(turn);
    }
    if (m.role === "tool" && m.toolCall) { const a = appliedBy(m.toolCall); if (a) turn.applied.push(a); }
    if (m.role === "tool" && m.toolCall && PLAN_ACTIONS.has(actionOf(m.toolCall).name) && m.toolCall.status !== "running") {
      // The plan reads as a card in the reply, not as a step.
      const plan = actionOf(m.toolCall).input as Plan;
      if (plan?.title && Array.isArray(plan.steps)) { turn.plan = plan; turn.parts.push({ type: "adaptive-card", id: `plan-${m.toolCall.id}`, card: planCard(plan) }); }
      continue;
    }
    if (m.role === "tool" && m.toolCall && ASKS.has(m.toolCall.name)) {
      // OUI's way to ask the person (present_options and the like): the question reads as
      // part of the reply, and its answers are buttons under the conversation.
      const a = m.toolCall.arguments ?? {};
      const question = String(a.prompt ?? a.message ?? a.question ?? "").trim();
      const described = (a.options ?? []).filter((o: any) => o?.description).map((o: any) => `- **${o.label}:** ${o.description}`);
      if (question || described.length) turn.parts.push({ type: "text", text: [question && `**${question}**`, ...described].filter(Boolean).join("\n") });
    } else if (m.role === "tool" && m.toolCall) {
      const tc = m.toolCall;
      const failed = tc.status === "error" || (tc.result && typeof tc.result === "object" && (tc.result as any).ok === false);
      turn.parts.push({ type: "tool", id: tc.id, name: tc.name, title: toolTitle(tc.name, tc.arguments), status: tc.status === "running" ? "running" : failed ? "failed" : "done", input: tc.arguments, output: tc.result, error: failed ? (tc.result as any)?.message ?? "Refused" : undefined });
    } else if (m.role === "assistant" && m.content) {
      turn.parts.push({ type: "text", text: m.content });
    }
    if (m.isStreaming) { turn.status = "streaming"; if (m.role === "assistant") turn.writing = true; }
  }
  return out;
}

export function ChatPanel({ session }: { session: AgentSession | null }) {
  if (!session) {
    return (
      <aside className="studio-chat" aria-label="Assistant">
        <Card title="App Expert unavailable">The studio server is running without its agent. Everything still works by hand.</Card>
      </aside>
    );
  }
  return <LiveChat session={session} />;
}

/* The model's availability, re-read while it has a problem so the notice clears itself. */
function useModelProblem(initial: string | null | undefined) {
  const [problem, setProblem] = useState<string | null>(initial ?? null);
  useEffect(() => {
    if (!problem) return;
    const t = setInterval(() => { api.agentSession().then((s: any) => setProblem(s.problem ?? null), () => {}); }, 30000);
    return () => clearInterval(t);
  }, [problem]);
  return problem;
}

/* The conversation as a file: Markdown for people, the full OUI session record
   (every call with its arguments and outcome, and the logs) as JSON. */
function download(name: string, type: string, body: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sessionMarkdown(messages: any[], session: AgentSession) {
  const appId = decodeURIComponent(window.location.pathname.split("/apps/")[1] ?? "") || null;
  const lines = [
    "# UX Builder Studio: assistant session",
    "",
    `- Exported: ${new Date().toISOString()}`,
    `- Model: ${session.model}`,
    ...(appId ? [`- App: ${appId}`] : []),
    "",
  ];
  for (const m of messages) {
    const when = m.timestamp ? new Date(m.timestamp).toISOString().replace("T", " ").slice(0, 19) : "";
    if (m.role === "user") lines.push(`## You · ${when}`, "", m.content ?? "", ...(m.attachments?.length ? ["", `Attached: ${m.attachments.map((a: any) => `${a.name}${a.removed ? " (removed)" : ""}`).join(", ")}`] : []), "");
    else if (m.role === "assistant" && m.content) lines.push(`## Assistant · ${when}`, "", m.content, "");
    else if (m.role === "tool" && m.toolCall) {
      const tc = m.toolCall;
      lines.push(`### Step: ${toolTitle(tc.name, tc.arguments)} (${tc.status})`, "", "```json", JSON.stringify({ tool: tc.name, arguments: tc.arguments, result: tc.result }, null, 2), "```", "");
    }
  }
  return lines.join("\n");
}

/* The change card that ends a turn which changed the app (O5 in the product
   assessment): what was added, changed or removed, whether the checks still
   pass, Show me (the preview on the changed screen, the change marked) and
   Undo (back to the version before the turn). Built from the turn's own saved
   versions, so a reopened conversation shows it too. */
type CardState = { changes?: VersionChanges; failed?: string; undone?: number; refused?: string };
const AREA_PANEL: Record<string, Panel> = { data: "data", samples: "data", actions: "actions", rules: "rules", checks: "rules", schedules: "schedules", backlog: "backlog", look: "brand", overview: "overview", people: "overview", screens: "screens" };
const CHANGE_WORD = { added: "Added", changed: "Changed", removed: "Removed" } as const;
const SHOWN = 8;
export function rangeOf(applied: Applied[]) {
  if (!applied.length) return null;
  const to = applied.at(-1)!.version;
  const from = applied[0].previous ?? applied[0].version - 1;
  return from < to ? { from, to, checks: applied.at(-1)!.checks } : null;
}
function changeCard(range: { from: number; to: number; checks: Applied["checks"] }, st: CardState | undefined) {
  const versions = range.to - range.from > 1 ? `versions ${range.from + 1} to ${range.to}` : `version ${range.to}`;
  const body: any[] = [{ type: "TextBlock", text: st?.undone ? `Undone: back to version ${range.from}` : `Done: ${versions}`, weight: "Bolder", size: "Medium", wrap: true }];
  if (st?.undone) body.push({ type: "TextBlock", text: `The app is as it was before this change (saved as version ${st.undone}). Versions keeps both, so nothing is lost.`, wrap: true });
  else if (st?.failed) body.push({ type: "TextBlock", text: `Couldn't say what changed: ${st.failed}`, wrap: true });
  else if (!st?.changes) body.push({ type: "TextBlock", text: "Working out what changed…", wrap: true, isSubtle: true });
  else {
    const items = st.changes.items;
    body.push({ type: "FactSet", facts: items.slice(0, SHOWN).map((x) => ({ title: CHANGE_WORD[x.change], value: x.what })) });
    if (items.length > SHOWN) body.push({ type: "TextBlock", text: `…and ${items.length - SHOWN} more (Versions lists every change).`, wrap: true, isSubtle: true });
  }
  if (!st?.undone) {
    const c = range.checks;
    body.push({ type: "TextBlock", wrap: true, text: !c ? "Checks: this app has none yet." : c.failed ? `Checks: ${c.failed} of ${c.ran} fail.` : `Checks: all ${c.ran} pass.` });
  }
  if (st?.refused) body.push({ type: "TextBlock", text: st.refused, wrap: true, color: "Attention" });
  const actions = st?.undone ? [] : [
    { type: "Action.Execute", title: "Show me", verb: "show", data: { from: range.from, to: range.to } },
    { type: "Action.Execute", title: "Undo this change", verb: "undo", style: "destructive", data: { from: range.from, to: range.to, "ux-builder": { consequence: `The app goes back to version ${range.from}, as it was before this change. Versions keeps this change too, so you can bring it back.` } } },
  ];
  return { type: "AdaptiveCard", version: "1.5", body, actions };
}

/* Ways to start, for where the person is: a new app from the catalog, or more
   work on the app that is open. Shown while the conversation is empty. */
const START_NEW = [
  { label: "Build a time tracker", prompt: "I need a time tracking and invoicing app: employees log time from their calendar, put it on invoices with expenses and receipts, and submit them to accounts payable, who review, return or approve them and mark them paid." },
  { label: "What can the studio build?", prompt: "What kinds of apps can the studio build, and what do you need from me to start one?" },
];
const START_OPEN = [
  { label: "Bring in our brand", prompt: "Dress this app in our organisation's brand. Ask me for our website, read its brand, and walk me through the options." },
  { label: "Add a feature", prompt: "I'd like to add a feature to this app. Ask me what it should do, then suggest how it fits the app's data, screens and roles." },
  { label: "Explain this app", prompt: "Explain how this app works: its people and roles, its data, and what each screen is for." },
  { label: "Check it for problems", prompt: "Check this app for problems (validation warnings, missing screens or actions, gaps for any role) and suggest fixes." },
];

/* A model id as people say it: "anthropic:claude-sonnet-5-5" (or a serving
   endpoint such as "databricks-claude-sonnet-5-5") is Claude Sonnet 5.5. An id
   that isn't a Claude model is shown as it is. */
export function modelName(id: string) {
  const m = /claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d+))?/i.exec(id);
  if (!m) return id;
  return `Claude ${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}${m[3] ? `.${m[3]}` : ""}`;
}

function LiveChat({ session }: { session: AgentSession }) {
  const agent = useAgent() as any;
  const dock = useDock();
  const path = useLocationPath();
  const inApp = path.startsWith("/apps/");
  // In the middle of the home page, or beside the studio (presentation.tsx).
  const place = useAgentPlace();
  const hero = place === "hero";
  const presentation = usePresentation();
  const { me } = useSession();
  const appId = inApp ? decodeURIComponent(path.split("/apps/")[1]?.split("/")[0] ?? "") || null : null;
  const [historyOpen, setHistoryOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const expert = useExpertSettings();
  // This person's App Expert settings, which ride with each of their messages.
  useEffect(() => { if (me) void loadExpertSettings(me); }, [me?.id]);
  const studioLabel = session.model === "scripted" ? "scripted builder" : modelName(session.model);
  const chosenModel = expert.models.find((m) => m.id === expert.preferences.model) ?? null;
  const historyAvailable = !!agent.history?.available;
  const problem = useModelProblem(session.problem);
  const status = (useAgentStatus() as any) ?? {};
  const state: string = status.state ?? "idle";
  // From the moment a message is sent until the turn shows it is working (or ends),
  // the panel says so: the model can take a few seconds before its first word.
  const [pending, setPending] = useState<number | null>(null);
  useEffect(() => {
    if (pending == null) return;
    if (state === "working") return;
    // A turn that ends on a choice for the person (present_options) waits for them: it is no longer working.
    if (state === "needs-you" && agent.presentedOptions && Date.now() - pending > 500) { setPending(null); return; }
    if ((state === "done" || state === "problem") && Date.now() - pending > 500) setPending(null);
    const t = setTimeout(() => setPending(null), 120000);
    return () => clearTimeout(t);
  }, [pending, state, agent.presentedOptions]);
  const busy = pending != null || state === "working" || !!agent.isProcessing || !!agent.isStreaming;
  // A reply the server no longer writes (the studio restarted mid-turn): stop waiting, and say why.
  const turnWatch = useTurnWatch(agent, busy);
  useEffect(() => { if (turnWatch.notice) setPending(null); }, [turnWatch.notice]);
  const thumbs = useThumbnails();
  const [previewing, setPreviewing] = useState<PreviewFile | null>(null);
  const [cards, setCards] = useState<Record<string, CardState>>({});
  const turns = useMemo(() => thumbs.messages(toConversation(agent.messages ?? [])), [agent.messages, thumbs]);
  // Each finished turn that saved versions of the open app gets its change card.
  const ranges = useMemo(() => {
    const out = new Map<string, { from: number; to: number; checks: Applied["checks"] }>();
    if (!appId) return out;
    turns.forEach((t: any, i: number) => {
      if (t.role !== "assistant" || (busy && i === turns.length - 1)) return;
      // Only the versions saved in the app that is open: the same conversation stays open in another app.
      const r = rangeOf((t.applied ?? []).filter((a: Applied) => !a.app || a.app === appId));
      if (r) out.set(t.id, r);
    });
    return out;
  }, [turns, busy, appId]);
  const keyOf = (r: { from: number; to: number }) => `${appId}:${r.from}:${r.to}`;
  useEffect(() => {
    for (const r of ranges.values()) {
      const k = keyOf(r);
      if (cards[k]) continue;
      setCards((c) => ({ ...c, [k]: {} }));
      api.changes(appId!, r.from, r.to).then(
        (changes) => setCards((c) => ({ ...c, [k]: { ...c[k], changes } })),
        (e) => setCards((c) => ({ ...c, [k]: { ...c[k], failed: String(e?.body?.message ?? e?.message ?? e) } })),
      );
    }
  }, [ranges, appId]);
  const onCardAction = async ({ messageId, action }: any) => {
    const r = ranges.get(messageId);
    if (!r || !appId) return;
    const k = keyOf(r);
    const st = cards[k];
    if (action?.verb === "show") {
      const first = st?.changes?.items[0];
      showChange({ appId, version: r.to, show: st?.changes?.show ?? null, panel: st?.changes?.show ? null : AREA_PANEL[first?.area ?? "overview"] ?? "versions" });
    } else if (action?.verb === "undo") {
      try {
        const now = await api.app(appId);
        if (now.version !== r.to) {
          setCards((c) => ({ ...c, [k]: { ...c[k], refused: `Not undone: version ${now.version} came after this change, and undoing would lose it too. Restore an earlier version under Versions, or ask the App Expert.` } }));
          return;
        }
        const back = await api.restore(appId, r.from, "person");
        setCards((c) => ({ ...c, [k]: { ...c[k], undone: back.version, refused: undefined } }));
      } catch (e: any) {
        setCards((c) => ({ ...c, [k]: { ...c[k], refused: `Not undone: ${String(e?.body?.message ?? e?.message ?? e)}` } }));
      }
    }
  };
  // Building a plan in view: while a turn builds, the studio shows the step and the preview follows each change.
  const followed = useRef<number | null>(null);
  useEffect(() => {
    const last: any = turns.at(-1);
    const plan: Plan | undefined = [...turns].reverse().find((t: any) => t.plan)?.plan;
    const a: Applied | undefined = busy && last?.role === "assistant" ? (last.applied ?? []).filter((x: Applied) => x.step && (!x.app || x.app === appId)).at(-1) : undefined;
    if (!appId || !a || !plan) { reportBuilding({ appId, done: true }); return; }
    reportBuilding({ appId, step: a.step!, of: plan.steps.length, title: plan.steps[a.step! - 1]?.title ?? "" });
    if (followed.current === a.version) return;
    followed.current = a.version;
    api.changes(appId, a.previous ?? a.version - 1, a.version).then((c) => { if (c.show) showChange({ appId, version: a.version, show: c.show, panel: null }); }, () => {});
  }, [turns, busy, appId]);
  const conversation = useMemo(() => {
    const out = turns.map((t: any) => {
      const r = ranges.get(t.id);
      return r ? { ...t, parts: [...t.parts, { type: "adaptive-card", id: `change-${r.to}`, card: changeCard(r, cards[keyOf(r)]) }] } : t;
    });
    const last = out.at(-1);
    // An assistant reply in progress before its first word or step; and one between its steps is still in progress.
    if (busy && (!last || last.role === "user")) out.push({ id: "pending-reply", role: "assistant", status: "streaming", parts: [] });
    else if (busy && last.role === "assistant" && last.status === "done") out[out.length - 1] = { ...last, status: "streaming" };
    return out;
  }, [turns, ranges, cards, busy]);
  // A conversation is filed under the app it worked on: the one open when a turn
  // ends (a build that starts in the catalog ends in the new app).
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy && appId && agent.conversationId && agent.history?.manage?.update) {
      agent.history.update([agent.conversationId], { scopeId: appId }).catch(() => {});
    }
    wasBusy.current = busy;
  }, [busy, appId, agent.conversationId]);
  // Where the work stands, at the foot of the conversation: the step running, the plan step, the time, an estimate.
  const progress = useProgress({ turns, busy, state, problem, offered: !!agent.presentedOptions?.options?.length, appId, conversationId: agent.conversationId ?? null });
  const activity = busy ? (progress?.text ?? status.activity ?? null) : null;
  const label = busy ? "Working" : state === "needs-you" ? "Needs you" : state === "problem" ? "Problem" : "Ready";
  const tone = busy ? "evaluation" : state === "needs-you" ? "limited" : state === "problem" ? "closed" : "live";
  // A choice the App Expert offered (OUI's present_options): its answers are buttons; a
  // click, or anything typed instead, is the person's reply and puts the choice away.
  const offered: Array<{ label: string; value: string }> = !busy && agent.presentedOptions?.options?.length ? agent.presentedOptions.options : [];
  // Files and messages the App Expert won't take: refused whole, with why, never half-taken.
  const [refusal, setRefusal] = useState<string | null>(null);
  // Documents refused one by one that can go as one document set, if the person chooses.
  const [asSet, setAsSet] = useState<{ name: string; documents: SetDocument[] } | null>(null);
  useEffect(() => { setRefusal(null); setAsSet(null); }, [agent.conversationId]);
  const refuse = (why: string | null, set: { name: string; documents: SetDocument[] } | null = null) => { setRefusal(why); setAsSet(why ? set : null); };
  const attach = (files: Iterable<File> | ArrayLike<File>) => {
    const adding = Array.from(files as ArrayLike<File>);
    const items = (agent.attachments?.items ?? []).filter((i: any) => i.status !== "refused");
    const onMessage = items.map((i: any) => ({ name: i.name, size: i.bytes, type: i.mediaType }));
    const inConversation = (agent.messages ?? []).flatMap((m: any) => m.attachments ?? []).filter((r: any) => !r.removed).length + items.length;
    const why = overloadReason({ adding: adding.map((f) => ({ name: f.name, size: f.size, type: f.type })), onMessage, inConversation });
    if (why) {
      const documents = adding.filter((f) => readableInSet(f.name)).map((file) => ({ path: file.name, file }));
      refuse(why, documents.length > 1 ? { name: "Documents", documents } : null);
      return;
    }
    refuse(null);
    thumbs.attached(adding);
    agent.attachments.attach(adding);
  };
  // A document set: the documents zipped as one file, read by the App Expert index first.
  const attachSet = async (name: string, documents: SetDocument[]) => {
    const why = setReason(documents.map((d) => ({ name: d.path, size: d.file.size, type: d.file.type })));
    if (why) { refuse(why); return; }
    try {
      attach([await zipDocuments(name, documents)]);
    } catch {
      refuse("The studio couldn't put those documents together as one set. Zip the folder yourself and attach the .zip.");
    }
  };
  const folderInput = useRef<HTMLInputElement | null>(null);
  const pickFolder = (files: FileList | null) => {
    if (!files?.length) return;
    const { name, documents } = folderDocuments(files);
    void attachSet(name, documents);
  };
  const send = (text: string) => {
    refuse(null);
    setPending(Date.now());
    if (agent.presentedOptions) return agent.selectOption(text);
    const sent = agent.sendMessage(text);
    // Not sent (a refused file on it): no "Thinking", the words back in the box, and why.
    Promise.resolve(sent).then((r: any) => {
      const reason = r?.notSent?.reason;
      if (!reason) return;
      setPending(null);
      setDraftRequest({ id: Date.now(), text: r.notSent.content ?? text });
      if (NOT_SENT[reason]) setRefusal(NOT_SENT[reason]);
    }, () => {});
    return sent;
  };
  const exportMarkdown = () => download(`studio-session-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.md`, "text/markdown", sessionMarkdown(agent.messages ?? [], session));
  const exportJson = () => {
    const record = agent.debug?.sessionRecord?.() ?? { messages: agent.messages ?? [] };
    const appId = decodeURIComponent(window.location.pathname.split("/apps/")[1] ?? "") || null;
    download(`studio-session-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`, "application/json", JSON.stringify({ studio: { model: session.model, appId, exportedAt: new Date().toISOString() }, ...record }, null, 2));
  };
  const minimized = !hero && !!dock?.state.minimized;
  // "Ask to change this" elsewhere in the studio: the panel opens with the start of a message in its box.
  const [draftRequest, setDraftRequest] = useState<{ id: number; text: string } | null>(null);
  useEffect(() => {
    const ask = (e: Event) => {
      const text = (e as CustomEvent<{ text: string }>).detail?.text ?? "";
      dock?.setMinimized(false);
      setHistoryOpen(false);
      setDraftRequest({ id: Date.now(), text });
    };
    window.addEventListener(ASK, ask);
    return () => window.removeEventListener(ASK, ask);
  }, [dock]);
  // The guided start on the home page: a new conversation that opens with the person's description.
  // While the App Expert is busy with something else it waits in the box, to send when they choose.
  const [queued, setQueued] = useState<string | null>(null);
  useEffect(() => {
    const start = (e: Event) => {
      const text = ((e as CustomEvent<{ text: string }>).detail?.text ?? "").trim();
      if (!text) return;
      dock?.setMinimized(false);
      setHistoryOpen(false);
      if (busy) { setDraftRequest({ id: Date.now(), text }); return; }
      if ((agent.messages ?? []).length || agent.conversationId) agent.startNewConversation?.();
      setQueued(text);
    };
    window.addEventListener(START, start);
    return () => window.removeEventListener(START, start);
  }, [dock, busy, agent]);
  useEffect(() => {
    if (queued == null || (agent.messages ?? []).length || agent.conversationId || agent.isLoadingConversation) return;
    setQueued(null);
    send(queued);
  }, [queued, agent.messages, agent.conversationId, agent.isLoadingConversation]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
    {hero ? null : <MinimizedBar status={<StatusPill state={tone}>{label}</StatusPill>} activity={activity} busy={busy} onAsk={send} hint={inApp ? "Ask for a change, e.g. a Friday reminder…" : "Describe an app to build…"} />}
    <aside className="studio-chat" aria-label="App Expert" hidden={minimized} data-place={place}>
      <header className="studio-chat__head" {...(hero ? {} : dock?.gripProps ?? {})}>
        <div className="studio-chat__title-row">
          <strong className="studio-chat__title">App Expert</strong>
          <StatusPill state={tone}>{label}</StatusPill>
          <span className="studio-chat__spacer" />
          {hero ? (
            <Button variant="text" size="sm" onClick={() => presentation?.setHome("side")} aria-label="Move the App Expert beside the page" title="Move beside the page">
              <Icon name="panel-right" />
            </Button>
          ) : (
            <>
              {path === "/" && me?.builder ? (
                <Button variant="text" size="sm" onClick={() => presentation?.setHome("middle")} aria-label="Bring the App Expert to the middle of the home page" title="Bring to the middle">
                  <Icon name="maximize-2" />
                </Button>
              ) : null}
              <DockControls />
            </>
          )}
          <Button variant="text" size="sm" onClick={() => setSettingsOpen(true)} aria-label="App Expert settings: how it works with you, and its model" title="Settings">
            <Icon name="settings" />
          </Button>
          <MenuButton icon="more" buttonLabel="More: export this conversation" variant="text" size="sm" align="end" items={[
            { label: "Export conversation (Markdown)", onSelect: exportMarkdown, disabled: !(agent.messages ?? []).length },
            { label: "Export full session record (JSON)", onSelect: exportJson, disabled: !(agent.messages ?? []).length },
          ]} />
        </div>
        <div className="studio-chat__tools">
          <Button variant="text" size="sm" disabled={busy} onClick={() => { setPending(null); setHistoryOpen(false); agent.startNewConversation?.(); }}>New chat</Button>
          {historyAvailable ? (
            <Button variant="text" size="sm" aria-pressed={historyOpen} onClick={() => setHistoryOpen((o) => !o)}>History</Button>
          ) : null}
          {agent.attachments?.enabled && !historyOpen ? (
            <>
              <Button variant="text" size="sm" onClick={() => folderInput.current?.click()} title="Attach a folder of documents as one document set: the App Expert reads its index first, then the documents it needs">Attach a folder</Button>
              <input ref={folderInput} type="file" multiple hidden aria-label="Choose a folder of documents" data-testid="attach-folder" {...({ webkitdirectory: "", directory: "" } as any)}
                onChange={(e) => { pickFolder(e.currentTarget.files); e.currentTarget.value = ""; }} />
            </>
          ) : null}
        </div>
      </header>
      <p className="studio-chat__model" title={chosenModel ? `${chosenModel.provider}:${chosenModel.model}` : session.model === "scripted" ? session.description : `${session.model}: ${session.description}`}>{chosenModel ? chosenModel.label : session.model === "scripted" ? "Scripted builder (no AI model configured)" : studioLabel}</p>
      <ExpertSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} studioLabel={studioLabel} />
      {problem ? <Notice tone="warning" title="The App Expert can't reply yet">{problem}</Notice> : null}
      {refusal ? (
        <Notice tone="error" role="alert" title="The App Expert can't take that">
          {refusal}{" "}
          {asSet ? (
            <Button variant="secondary" size="sm" onClick={() => { const s = asSet; refuse(null); void attachSet(s.name, s.documents); }}>Attach the {asSet.documents.length} documents as one set</Button>
          ) : null}{" "}
          <Button variant="text" size="sm" onClick={() => refuse(null)}>Dismiss</Button>
        </Notice>
      ) : null}
      {turnWatch.notice?.kind === "cut-off" ? (
        <Notice tone="warning" role="alert" title="This reply was cut off">
          The studio restarted while the App Expert was working on your message. Anything it had already saved to the app is kept.{" "}
          <Button variant="secondary" size="sm" onClick={() => { turnWatch.clear(); send("Continue where you left off."); }}>Continue</Button>{" "}
          <Button variant="text" size="sm" onClick={turnWatch.clear}>Dismiss</Button>
        </Notice>
      ) : turnWatch.notice?.kind === "ended-unheard" ? (
        <Notice tone="info" role="status" title="This reply ended while the page wasn't connected">
          Reload the page to see how it ended.{" "}
          <Button variant="secondary" size="sm" onClick={() => window.location.reload()}>Reload</Button>{" "}
          <Button variant="text" size="sm" onClick={turnWatch.clear}>Dismiss</Button>
        </Notice>
      ) : null}
      <ApprovalCard
        components={{
          Card: ({ title, subtitle, children, actions }: any) => (
            <Card title={title} actions={actions}>
              {subtitle ? <p>{subtitle}</p> : null}
              {children}
            </Card>
          ),
          Button: ({ variant, onClick, disabled, children }: any) => (
            <Button variant={variant === "primary" ? "primary" : "secondary"} onClick={onClick} disabled={disabled}>{children}</Button>
          ),
        } as any}
      />
      {historyOpen ? (
        <HistoryView agent={agent} appId={appId} busy={busy} onClose={() => setHistoryOpen(false)} />
      ) : agent.isLoadingConversation ? (
        <p className="studio-meta" role="status">Opening the conversation…</p>
      ) : (
      <Conversation
        messages={conversation}
        onSend={send}
        onStop={busy ? () => { setPending(null); agent.stopTurn(); } : undefined}
        suggestions={offered.length ? offered.map((o) => ({ label: o.label, prompt: o.value || o.label })) : conversation.length ? [] : inApp ? START_OPEN : START_NEW}
        attachments={agent.attachments?.enabled ? { items: thumbs.composerItems(agent.attachments.items).map((i: any) => (i.ref?.name ? { ...i, name: i.ref.name } : i)), onAttach: attach, onRemove: agent.attachments.remove, accept: ACCEPT, waiting: agent.attachments.waitingToSend } : undefined}
        composerLabel="Message the App Expert"
        strings={CONVERSATION_STRINGS as any}
        label="Conversation with the App Expert"
        onOpenFile={(f: PreviewFile) => setPreviewing(f)}
        onCardAction={onCardAction}
        draftRequest={draftRequest ?? undefined}
        progress={progress ?? undefined}
      />
      )}
      <FilePreview file={previewing} load={thumbs.fileOf} onClose={() => setPreviewing(null)} />
    </aside>
    </>
  );
}

/* The progress line's facts, from the conversation: what is running, the plan
   being built and its step, and when the turn started and last moved. */
function useProgress({ turns, busy, state, problem, offered, appId, conversationId }: { turns: any[]; busy: boolean; state: string; problem: string | null; offered: boolean; appId: string | null; conversationId: string | null }) {
  const last: any = turns.at(-1)?.role === "assistant" ? turns.at(-1) : null;
  const runningPart = last ? [...last.parts].reverse().find((p: any) => p.type === "tool" && p.status === "running") : null;
  const textLength = last ? last.parts.filter((p: any) => p.type === "text").reduce((n: number, p: any) => n + String(p.text ?? "").length, 0) : 0;
  // The turn's clock: kept for the conversation in this tab, so a reload mid-turn keeps counting.
  const key = conversationId ? `ux-builder-studio.turnStarted.${conversationId}` : null;
  const [clock, setClock] = useState<{ startedAt: number | null; lastMs: number | null }>({ startedAt: null, lastMs: null });
  const was = useRef(false);
  useEffect(() => { setClock({ startedAt: null, lastMs: null }); was.current = false; }, [conversationId]);
  useEffect(() => {
    if (busy && !was.current) {
      const stored = key ? Number(sessionStorage.getItem(key) ?? 0) : 0;
      const startedAt = stored && Date.now() - stored < 6 * 3600_000 ? stored : Date.now();
      if (key) sessionStorage.setItem(key, String(startedAt));
      setClock({ startedAt, lastMs: null });
    } else if (busy && key && clock.startedAt && !sessionStorage.getItem(key)) {
      sessionStorage.setItem(key, String(clock.startedAt));
    } else if (!busy && was.current) {
      setClock((c) => ({ startedAt: null, lastMs: c.startedAt ? Date.now() - c.startedAt : null }));
      if (key) sessionStorage.removeItem(key);
    }
    was.current = busy;
  }, [busy, key]); // eslint-disable-line react-hooks/exhaustive-deps
  // When anything last happened: a new step, a step finishing, more words.
  const signature = `${turns.length}:${last?.parts.length ?? 0}:${runningPart?.id ?? ""}:${textLength}`;
  const [lastEventAt, setLastEventAt] = useState<number | null>(null);
  useEffect(() => { setLastEventAt(Date.now()); }, [signature]);
  // Building a plan it showed: the plan, the steps saved before this turn, and the step saved last.
  const building = useMemo<ProgressInput["building"]>(() => {
    if (!busy) return null;
    let planAt = -1;
    turns.forEach((t: any, i: number) => { if (t.plan) planAt = i; });
    const plan = planAt >= 0 ? turns[planAt].plan : null;
    const current = turns.length - 1;
    if (!plan?.steps?.length || planAt >= current || !last) return null;
    const stepsIn = (t: any) => (t.applied ?? []).filter((a: any) => a.step && (!a.app || !appId || a.app === appId)).map((a: any) => a.step as number);
    const before = Math.max(0, ...turns.slice(planAt + 1, current).flatMap(stepsIn));
    const now = Math.max(0, ...stepsIn(last));
    if (!now && !before && planAt !== current - 2) return null;
    const step = Math.max(before, now);
    if (before >= plan.steps.length) return null;
    return { step, of: plan.steps.length, title: plan.steps[step - 1]?.title ?? "", nextTitle: plan.steps[step]?.title, planMinutes: plan.minutes ?? null, before };
  }, [turns, busy, last, appId]);
  const replied = !!last && last.parts.some((p: any) => p.type === "text" && String(p.text ?? "").trim());
  return useMemo(() => {
    const base: Omit<ProgressInput, "now"> = {
      busy, state, problem, offered, building,
      running: runningPart ? { name: runningPart.name, args: runningPart.input } : null,
      writing: !!last?.writing && !runningPart,
      startedAt: clock.startedAt, lastEventAt,
      last: last && (last.status === "done" || last.status === "streaming") ? { ms: clock.lastMs, replied } : null,
    };
    const p = describeProgress({ ...base, now: Date.now() });
    if (!p) return null;
    return { text: p.text, state: p.state, lines: busy ? (now: number) => describeProgress({ ...base, now })?.lines ?? [] : p.lines };
  }, [busy, state, problem, offered, building, runningPart, last, clock, lastEventAt, replied]);
}
