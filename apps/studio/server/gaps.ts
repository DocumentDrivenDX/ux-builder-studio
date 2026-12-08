/* What people asked the App Expert for that the studio could not build: each
   time the App Expert reaches a real limit (a platform service the studio
   can't build with yet, or something the app's definition can't say), it
   notes it here, in the person's words, so the studio's builders see what to
   add next rather than losing it in one conversation. Kept in the studio's
   data folder (and so in its database when deployed); shown on the Services
   page. This is the studio's own operational record, not configuration. */
import { join } from "node:path";
import { dataDir, existsSync, mkdirSync, readFileSync, writeFileSync } from "./files.js";

export type Gap = {
  at: string;
  /** What the person needed, in their words. */
  need: string;
  /** Why the studio can't build it: the service or what the definition can't say. */
  why: string;
  /** The Batten service it would need, if any (e.g. scheduled-jobs). */
  service?: string;
  appId?: string;
  /** The app's backlog item it blocks, if any. */
  item?: string;
  by: string;
};

const file = () => join(dataDir(), "gaps.jsonl");
const MAX = 2000;

export function noteGap(gap: Omit<Gap, "at">): Gap {
  const entry: Gap = {
    at: new Date().toISOString(),
    need: String(gap.need).trim().slice(0, 1000),
    why: String(gap.why).trim().slice(0, 1000),
    ...(gap.service ? { service: String(gap.service).slice(0, 80) } : {}),
    ...(gap.appId ? { appId: String(gap.appId).slice(0, 120) } : {}),
    ...(gap.appId && gap.item ? { item: String(gap.item).slice(0, 64) } : {}),
    by: gap.by,
  };
  mkdirSync(dataDir(), { recursive: true });
  // Written whole (not appended in place) so the database copy of the folder stays exact; the list is bounded.
  const kept = readGaps().slice(-(MAX - 1));
  writeFileSync(file(), [...kept, entry].map((g) => JSON.stringify(g)).join("\n") + "\n");
  return entry;
}

export function readGaps(): Gap[] {
  if (!existsSync(file())) return [];
  return readFileSync(file(), "utf8").split("\n").filter(Boolean).flatMap((l) => {
    try {
      return [JSON.parse(l) as Gap];
    } catch {
      return [];
    }
  });
}
