/* How much of a person's files one reply may read.

   Two limits, because a file read once is sent to the model again on every
   later step of the reply:

   - what a reply may read (here): 200,000 tokens of text, more than the largest
     document set (attachment-types.ts), so a reply can read a whole product's
     documents. It bounds how much of the model's context files take up. A model
     whose context is small, or not known, gets 30,000.
   - what a reply may send again (OUI's turn allowance, which adds up every step):
     enough to carry a set the size of a HELIX package through a build of some 80
     steps. The model's prompt cache makes those re-sends cheap (model.ts).

   OUI's own allowance alone can't do this: it counts re-sends only, so at its
   default (30,000) a 5,000-token document used it up in six steps, and raised far
   enough for a build it no longer bounds the context. */

import type { ModelSettings } from "./model.js";

/** Tokens of files a reply's steps may send in all, counted again at each step. */
export const TURN_RESENT_TOKENS = 4_000_000;
export const READ_TOKENS = 200_000;
export const READ_TOKENS_SMALL = 30_000;
/** OUI's estimate, which these limits are in. HELIX documents measured nearer 2.5 characters a
    token on Claude, so 200,000 here is some 320,000 of its tokens: well within a million. */
const CHARS_PER_TOKEN = 4;

/* Models known to take about a million tokens: Claude from 4.6 on (not Haiku 4.5
   or older), and GPT-4.1. */
function largeContext({ provider, model }: ModelSettings) {
  if (provider === "openai") return /^gpt-4\.1/.test(model);
  if (provider !== "anthropic" && provider !== "databricks") return false;
  const v = /claude-(?:opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2})(?!\d))?/.exec(model);
  if (!v) return false;
  const [major, minor] = [Number(v[1]), Number(v[2] ?? 0)];
  return major > 4 || (major === 4 && minor >= 6);
}

/** The text one reply may read of the conversation's files with this model, in tokens. */
export const readTokensFor = (settings: ModelSettings | null | undefined) => (settings && !largeContext(settings) ? READ_TOKENS_SMALL : READ_TOKENS);

/** What the running replies have read: `take` counts a read, or says why it can't be given. */
export function createReading(turnOf: (conversationId: string) => { turnId: string; settings: ModelSettings | null } | null) {
  const read = new Map<string, number>();
  return {
    take(conversationId: string, chars: number): string | null {
      const turn = turnOf(conversationId);
      if (!turn) return null;
      const most = readTokensFor(turn.settings) * CHARS_PER_TOKEN;
      const so = read.get(turn.turnId) ?? 0;
      if (so + chars > most) {
        const left = most - so;
        return `Not read: a reply reads at most ${most.toLocaleString("en-US")} characters of files, and this one has ${left.toLocaleString("en-US")} left${left >= 1_000 ? " (a smaller limit may fit)" : ""}. Go on with what you have read, say which documents you did not read, and read them in your next reply.`;
      }
      read.set(turn.turnId, so + chars);
      return null;
    },
    end(turnId: string) { read.delete(turnId); },
  };
}
