/* How the audit starts its browser: Playwright's own Chromium, or the one
   APP_AUDIT_BROWSER describes (Playwright's launch options, as JSON), where that
   download can't be used. Either way it looks no name up: the page and all it needs
   are on this machine, and what a definition links to elsewhere isn't fetched. */
import { availableParallelism } from "node:os";

export function launchOptions(env = process.env) {
  const given = env.APP_AUDIT_BROWSER ? JSON.parse(env.APP_AUDIT_BROWSER) : {};
  return {
    ...given,
    args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", ...(given.args ?? [])],
    ...(given.env ? { env: { ...env, ...given.env } } : {}),
  };
}

/* Pages audited side by side, each with its own browser: three, or fewer on a small machine. */
export const LANES = Math.max(1, Math.min(3, availableParallelism()));
