/* Sharing an app, on the studio's Batten host (records app and app_share,
   deploy/studio-records.mjs): who it is shared with (as editors, users or one of its
   roles), the team it belongs to, and its owner. Batten checks who may (its owner, its
   team's admins, the organisation's admins) and what is valid.

   A form that says the whole list is saved as the changes between what Batten has
   and what the form says: new shares, then those taken away, then the team, then the
   owner last (giving an app away can take away the right to change the rest). The
   first refusal stops the rest and says why. Afterwards the studio server, which
   checks sharing for its own routes, says what the app's sharing now is. */
import { api, type AppAccess, type AppRights } from "./api";
import { BattenError, change, snapshot } from "./batten";
import type { Me } from "./session";
import { shareSteps, type ShareInput } from "./share-steps";

export type { ShareInput } from "./share-steps";

export async function shareApp(me: Me, appId: string, input: ShareInput): Promise<{ access: AppAccess; rights: AppRights }> {
  const records = await snapshot(me);
  const app = (records.app ?? []).find((r) => r.id === appId);
  if (!app) throw new BattenError("NOT_OWNER", "Only the app's owner, its team's admins or the organisation's admins may share it");
  for (const [action, inputs] of shareSteps(app, (records.app_share ?? []).filter((r) => r.app === appId), input)) await change(me, action, inputs);
  return api.access(appId);
}
