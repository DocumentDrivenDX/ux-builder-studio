/* Undo for the people using an app: the changes an action made, kept for a
   while for the person who made them, so they can put them back (the engine's
   recordingStore and undoChanges do the work). Kept in this process's memory
   for ten minutes: an undo is for a mistake just made, not a history.

   A stopgap with no Batten counterpart yet: Batten's actions run in one
   transaction and keep receipts, but have no undo of a run (see the app's
   needs). Nothing here knows any app. */

import { randomBytes } from "node:crypto";
import { MAX_UNDO_ROWS, recordingStore, undoable } from "@ux-builder/app-definition";

type Change = { record: string; key: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null };
type Kept = { appId: string; data: "draft" | "live"; person: string; release: number; changes: Change[]; expires: number };

const KEEP_MS = 10 * 60_000;
const kept = new Map<string, Kept>();
const tidy = () => { const now = Date.now(); for (const [k, v] of kept) if (v.expires < now) kept.delete(k); };

/** Run an action on a store that notes what it changes; an undoable result gets an undo token. */
export async function runUndoable<R extends { ok: boolean }>(idx: any, store: any, action: any, run: (store: any) => Promise<R>, who: { appId: string; data: "draft" | "live"; person: string; release?: number }): Promise<R & { undo?: string }> {
  const recorder = recordingStore(store, idx);
  const result: any = await run(recorder);
  if (!undoable(action, result)) return result;
  const changes: Change[] = await (store.transaction ? store.transaction(() => recorder.changes()) : recorder.changes());
  if (!changes.length || changes.length > MAX_UNDO_ROWS || changes.some((c) => idx.sources?.has(c.record))) return result;
  tidy();
  const token = randomBytes(18).toString("base64url");
  kept.set(token, { appId: who.appId, data: who.data, person: who.person.toLowerCase(), release: who.release ?? 0, changes, expires: Date.now() + KEEP_MS });
  return { ...result, undo: token };
}

/** The changes behind an undo token, for this person on this app's data; null when it is gone or theirs it isn't. */
export function takeUndo(token: unknown, who: { appId: string; data: "draft" | "live"; person: string }) {
  tidy();
  const k = kept.get(String(token ?? ""));
  if (!k || k.appId !== who.appId || k.data !== who.data || k.person !== who.person.toLowerCase()) return null;
  kept.delete(String(token));
  return k;
}

/** Forget an app's undos (its data was reset). */
export const forgetUndos = (appId: string, data?: "draft" | "live") => { for (const [t, k] of kept) if (k.appId === appId && (!data || k.data === data)) kept.delete(t); };
