/* A lasting record of each App Expert reply, for finding out what happened.

   A Databricks App keeps only a few hours of its logs. So the studio keeps one
   line per reply in its own files (turn-log/<day>.jsonl, copied to its database
   like every studio file): who asked and in which app, when it started and
   ended, how it ended, each tool call (its name, whether it worked, how long it
   took, and why it was refused), and its rounds. Never what anyone wrote, nor a
   tool's input or result. A reply cut off by a crash is recorded when the studio
   next starts. Kept for 30 days; the organisation's admins read it
   (GET /api/agent/turn-log). */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir, mkdirSync, rmSync, writeFileSync } from "../files.js";

export const KEEP_DAYS = 30;
const dir = () => join(dataDir(), "turn-log");
const fileOf = (day: string) => join(dir(), `${day}.jsonl`);
const dayOf = (iso: string) => iso.slice(0, 10);

export type ToolRecord = { name: string; ok: boolean; ms: number; error?: string };
export type TurnRecord = {
  turnId: string;
  conversationId: string | null;
  person: string | null;
  app: string | null;
  model: string | null;
  startedAt: string | null;
  endedAt: string;
  ms: number | null;
  /** completed, stopped (with why), failed (with why), or cut-off (the studio stopped or crashed mid-reply). */
  end: "completed" | "stopped" | "failed" | "cut-off" | "refused";
  reason?: string;
  rounds?: number;
  tools: ToolRecord[];
};

type Running = { conversationId: string; person: string; app: string | null; model: string | null; startedAt: string; tools: ToolRecord[]; open: Map<string, string> };

/* Why a refused call was refused, in a line: the result's error or message. */
const whyOf = (result: unknown): string | undefined => {
  const r = result as any;
  const why = r?.error ?? r?.message ?? r?.result?.error ?? r?.result?.message;
  if (!why) return undefined;
  return (typeof why === "string" ? why : JSON.stringify(why)).replace(/\s+/g, " ").slice(0, 300);
};

export function createTurnLog(now: () => Date = () => new Date()) {
  const running = new Map<string, Running>();
  const write = (record: TurnRecord) => {
    mkdirSync(dir(), { recursive: true });
    const file = fileOf(dayOf(record.endedAt));
    const before = existsSync(file) ? readFileSync(file, "utf8") : "";
    writeFileSync(file, `${before}${JSON.stringify(record)}\n`);
  };
  return {
    /** A reply starts: who asked, where, with which model. */
    start(turnId: string, t: { conversationId: string; person: string; app: string | null; model: string | null }) {
      running.set(turnId, { ...t, startedAt: now().toISOString(), tools: [], open: new Map() });
    },
    /** One event the reply sent its tab (TurnEventObserver): its tool calls. */
    observe(event: string, data: unknown) {
      const d = (data ?? {}) as any;
      const r = typeof d.turnId === "string" ? running.get(d.turnId) : undefined;
      if (!r) return;
      if (event === "agent:tool_call_started" && typeof d.toolUseId === "string") r.open.set(d.toolUseId, d.name);
      else if (event === "agent:tool_call_complete" && typeof d.toolUseId === "string") {
        r.open.delete(d.toolUseId);
        const ok = d.success !== false && (d.result as any)?.ok !== false;
        r.tools.push({ name: String(d.name ?? "?"), ok, ms: Number(d.durationMs) || 0, ...(ok ? {} : { error: whyOf(d.result) ?? "refused" }) });
      }
    },
    /** The reply ended (the worker's outcome); restarting marks a stop as the restart's. */
    end(outcome: any, restarting = false) {
      const r = running.get(outcome?.turnId);
      if (!r) return;
      running.delete(outcome.turnId);
      const endedAt = now().toISOString();
      const end: TurnRecord["end"] = outcome.status === "stopped" && restarting ? "cut-off" : outcome.status;
      const reason = outcome.status === "stopped" ? (restarting ? "the studio stopped" : outcome.stopReason)
        : outcome.status === "failed" ? String(outcome.error?.message ?? outcome.error?.category ?? "failed").slice(0, 300)
        : outcome.status === "refused" ? outcome.reason : undefined;
      write({
        turnId: outcome.turnId, conversationId: r.conversationId, person: r.person, app: r.app, model: r.model,
        startedAt: r.startedAt, endedAt, ms: Date.parse(endedAt) - Date.parse(r.startedAt), end,
        ...(reason ? { reason } : {}), ...(typeof outcome.rounds === "number" ? { rounds: outcome.rounds } : {}),
        tools: [...r.tools, ...[...r.open.values()].map((name) => ({ name, ok: false, ms: 0, error: "still running when it ended" }))],
      });
    },
    /** A reply the worker never took (it refused the turn): nothing ran. */
    forget(turnId: string) { running.delete(turnId); },
    /** At start-up: the replies the last crash cut off (conversations.cutOffAll), and old days dropped. */
    cutOff(cut: Array<{ conversationId: string; turnId: string; owner: string | null; startedAt: string | null; steps: number }>) {
      const endedAt = now().toISOString();
      for (const c of cut) write({ turnId: c.turnId, conversationId: c.conversationId, person: c.owner, app: null, model: null, startedAt: c.startedAt, endedAt, ms: null, end: "cut-off", reason: `the studio restarted without stopping it (${c.steps} step${c.steps === 1 ? "" : "s"} kept)`, tools: [] });
      if (!existsSync(dir())) return;
      const oldest = dayOf(new Date(now().getTime() - KEEP_DAYS * 86_400_000).toISOString());
      for (const f of readdirSync(dir())) if (f.endsWith(".jsonl") && f.slice(0, 10) < oldest) rmSync(join(dir(), f), { force: true });
    },
    /** The last `days` days of replies, newest first. */
    read(days = 1): TurnRecord[] {
      if (!existsSync(dir())) return [];
      const from = dayOf(new Date(now().getTime() - (Math.max(1, Math.min(days, KEEP_DAYS)) - 1) * 86_400_000).toISOString());
      const out: TurnRecord[] = [];
      for (const f of readdirSync(dir()).filter((x) => x.endsWith(".jsonl") && x.slice(0, 10) >= from).sort()) {
        for (const line of readFileSync(join(dir(), f), "utf8").split("\n")) {
          if (!line.trim()) continue;
          try { out.push(JSON.parse(line)); } catch { /* a torn line */ }
        }
      }
      return out.sort((a, b) => b.endedAt.localeCompare(a.endedAt));
    },
  };
}
