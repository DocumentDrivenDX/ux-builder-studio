/* Signing in to a running studio from a script (build-app.mjs, export-app.mjs):
   STUDIO_TOKEN if it is set; against a Databricks App, a token of the Databricks
   CLI for the profile in DATABRICKS_CONFIG_PROFILE; otherwise none.

   Without a profile the CLI would give a token of its DEFAULT one, whichever
   workspace that is, and the script would send it to the studio: so it stops. */

import { execFileSync } from "node:child_process";

export function studioToken(studio) {
  if (process.env.STUDIO_TOKEN || !/databricksapps\.com/.test(studio)) return () => process.env.STUDIO_TOKEN || null;
  const profile = process.env.DATABRICKS_CONFIG_PROFILE;
  if (!profile) {
    console.error("Which workspace? Set DATABRICKS_CONFIG_PROFILE to the Databricks CLI profile of the studio's workspace, or STUDIO_TOKEN to a token for it.");
    process.exit(1);
  }
  /* A workspace token lasts about an hour, and an App Expert build can take longer: ask the CLI again
     every few minutes (it refreshes its token before it expires). */
  let held = null;
  return () => {
    if (!held || Date.now() - held.at > 4 * 60_000) held = { token: JSON.parse(execFileSync("databricks", ["auth", "token", "--profile", profile, "-o", "json"], { encoding: "utf8" })).access_token, at: Date.now() };
    return held.token;
  };
}
