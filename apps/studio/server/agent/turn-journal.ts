/* What a running turn has done so far, from the events it sends its tab.

   OUI's worker hands a turn's messages to the studio only when the turn ends
   (persistMessages). A studio that crashes mid-turn would lose every step the
   turn took from the conversation, though what it saved to the app is kept. So
   the studio watches the turn's events as they are sent (teeEmitAdapter): its
   words, and each tool call with its result, round by round. After each
   finished call or round the conversation keeps them (conversations.checkpoint),
   and a turn cut off by a crash ends with them, then the note
   (conversations.cutOffAll). A turn that ends normally stores OUI's own
   messages instead. */

import type { TurnHistoryMessage } from "@ouispec/agent-worker";

type Call = { id: string; name: string; input: unknown; result?: unknown; done: boolean };
type Round = { text: string; calls: Call[] };

const EVENTS = { token: "agent:token", started: "agent:tool_call_started", complete: "agent:tool_call_complete", roundEnd: "agent:round_end" } as const;

/** The turns being written now, each as its rounds. */
export function createTurnJournal(onProgress: (turnId: string, messages: TurnHistoryMessage[]) => void) {
  const turns = new Map<string, Round[]>();
  const roundsOf = (turnId: string) => {
    let r = turns.get(turnId);
    if (!r) turns.set(turnId, (r = [{ text: "", calls: [] }]));
    return r;
  };
  const current = (turnId: string) => roundsOf(turnId).at(-1)!;
  /* The turn's messages so far, as the conversation keeps them: each round's words and
     finished calls, then their results. A call still running is left out. */
  const messages = (turnId: string): TurnHistoryMessage[] => {
    const out: TurnHistoryMessage[] = [];
    for (const r of turns.get(turnId) ?? []) {
      const calls = r.calls.filter((c) => c.done);
      if (!r.text.trim() && !calls.length) continue;
      out.push({
        role: "assistant",
        content: r.text.trim() ? r.text.replace(/^\s+/, "") : null,
        ...(calls.length ? { tool_calls: calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } })) } : {}),
      } as unknown as TurnHistoryMessage);
      for (const c of calls) out.push({ role: "tool", content: JSON.stringify(c.result ?? null), tool_call_id: c.id, name: c.name } as unknown as TurnHistoryMessage);
    }
    return out;
  };
  return {
    /** One event the turn sent (TurnEventObserver). */
    observe(event: string, data: unknown) {
      const d = (data ?? {}) as any;
      const turnId = typeof d.turnId === "string" ? d.turnId : null;
      if (!turnId) return;
      if (event === EVENTS.token) {
        // A reply read back to the person is not new words.
        if (!d.readback && typeof d.text === "string") current(turnId).text += d.text;
      } else if (event === EVENTS.started) {
        if (typeof d.toolUseId === "string" && typeof d.name === "string") current(turnId).calls.push({ id: d.toolUseId, name: d.name, input: d.input ?? {}, done: false });
      } else if (event === EVENTS.complete) {
        const call = roundsOf(turnId).flatMap((r) => r.calls).find((c) => c.id === d.toolUseId);
        if (!call) return;
        call.result = d.result ?? null;
        call.done = true;
        onProgress(turnId, messages(turnId));
      } else if (event === EVENTS.roundEnd) {
        const r = roundsOf(turnId);
        if (r.at(-1)!.text || r.at(-1)!.calls.length) r.push({ text: "", calls: [] });
        onProgress(turnId, messages(turnId));
      }
    },
    messages,
    /** The turn ended: forget it. */
    end(turnId: string) { turns.delete(turnId); },
  };
}
