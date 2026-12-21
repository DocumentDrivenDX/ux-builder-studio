/* Whether the App Expert's reply this tab waits on is still being written.

   A tab hears a turn's end over its socket. When the studio restarts mid-turn
   (a deploy), that end never comes: the tab would say "Thinking…" for ever.
   So while it waits, and whenever its socket reconnects, it asks the server
   (GET /api/agent/conversations/:id/turn) which turn runs there now and whether
   a restart cut its reply off, and stops waiting when the turn is gone. */

import { useEffect, useRef, useState } from "react";

/** The server's answer: the turn running in the conversation now, and the turn a restart cut off, when that is the latest. */
export type TurnCheck = { running: string | null; cutOff: string | null };
/** What the tab says: the reply was cut off by a restart, or it ended while the tab wasn't listening. */
export type TurnNotice = { kind: "cut-off" | "ended-unheard"; turnId: string };

/** How often a waiting tab asks. */
export const CHECK_EVERY_MS = 45_000;

/**
 * What one answer means for the tab's turn. A turn the server no longer runs
 * while the tab still waits ends the wait: at once when a restart cut it off or
 * the socket has just come back, else after a second answer says so (a turn
 * that ended a moment ago may have its end still on the way).
 */
export function judgeTurn(i: { myTurn: string | null; busy: boolean; check: TurnCheck; misses: number; reconnected: boolean }): { stop: boolean; notice: TurnNotice | null; misses: number } {
  const none = { stop: false, notice: null, misses: 0 };
  if (!i.myTurn || i.check.running === i.myTurn) return none;
  if (i.check.cutOff === i.myTurn) return { stop: i.busy, notice: { kind: "cut-off", turnId: i.myTurn }, misses: 0 };
  if (!i.busy) return none;
  const misses = i.misses + 1;
  if (misses >= 2 || i.reconnected) return { stop: true, notice: { kind: "ended-unheard", turnId: i.myTurn }, misses: 0 };
  return { stop: false, notice: null, misses };
}

/** Watches the tab's turn; returns what to tell the person, and a way to clear it. */
export function useTurnWatch(agent: any, busy: boolean, fetcher: typeof fetch = fetch): { notice: TurnNotice | null; clear: () => void } {
  const [notice, setNotice] = useState<TurnNotice | null>(null);
  const myTurn = useRef<string | null>(null);
  const misses = useRef(0);
  const conversationId: string | null = agent.conversationId ?? null;
  const turnId: string | null = agent.currentTurnId ?? null;
  // The tab's turn: the latest it started, kept after it ends (a restart's note names it).
  useEffect(() => {
    if (turnId && turnId !== myTurn.current) { myTurn.current = turnId; misses.current = 0; setNotice(null); }
  }, [turnId]);
  useEffect(() => { myTurn.current = null; misses.current = 0; setNotice(null); }, [conversationId]);

  const busyRef = useRef(busy);
  busyRef.current = busy;
  const check = async (reconnected: boolean) => {
    const id = conversationId;
    if (!id || !myTurn.current) return;
    let answer: TurnCheck;
    try {
      const res = await fetcher(`/api/agent/conversations/${encodeURIComponent(id)}/turn`);
      if (!res.ok) return;
      answer = await res.json();
    } catch {
      return;
    }
    if (id !== (agent.conversationId ?? null)) return;
    const out = judgeTurn({ myTurn: myTurn.current, busy: busyRef.current, check: answer, misses: misses.current, reconnected });
    misses.current = out.misses;
    if (out.notice) setNotice((n) => (n?.turnId === out.notice!.turnId && n.kind === out.notice!.kind ? n : out.notice));
    if (out.stop) agent.stopTurn?.();
  };

  // While waiting: ask every so often.
  useEffect(() => {
    if (!busy || !conversationId) return;
    const t = setInterval(() => void check(false), CHECK_EVERY_MS);
    return () => clearInterval(t);
  }, [busy, conversationId]); // eslint-disable-line react-hooks/exhaustive-deps
  // The socket is back (the studio may have restarted): ask now.
  const wasConnected = useRef<boolean>(!!agent.connected);
  useEffect(() => {
    const now = !!agent.connected;
    if (now && !wasConnected.current) void check(true);
    wasConnected.current = now;
  }, [agent.connected]); // eslint-disable-line react-hooks/exhaustive-deps

  return { notice, clear: () => setNotice(null) };
}
