/* Prepare the complete local app inventory without modifying the source.

   Profile umf.app.local-postgres/2 (Batten SD-006): an action may make several
   row changes and send messages, applied by the host in one transaction (at most
   256 together). Each channel the app sends on becomes a Batten queue. */
import { createHash } from "node:crypto";
import { checkProfile } from "./profile.mjs";
import { battenId } from "./batten.mjs";
import { indexDefinition } from "./model.mjs";
import { sampleRows } from "./engine.mjs";
import { withTables } from "./postgres-tables.mjs";
import { actionMessages } from "./steps.mjs";
import { MAX_EFFECTS } from "./local-postgres-reply.mjs";

/* The channels an app's actions send on, as Batten's messaging requirements: one
   queue each, with the single `work` subscription Batten allows a queue. */
const channelsOf = (idx, actions) => Object.fromEntries(
  [...new Set(actions.flatMap((action) => actionMessages(idx, action).map(({ channel }) => channel)))].sort()
    .map((id) => [id, { resource: battenId(id), mode: "queue", subscriptions: ["work"], profile: "json" }]));

/** `deferred`: links between rows are checked once, after an action's last change, so
    an action may touch parents and children in any order. The studio's own records
    turn it off: their deployed store was made without it.
    `worker: false`: for a Batten with no Node worker, whose one format is
    umf.app.postgres/1 (Batten SD-050). Only the format's name differs. */
export function prepareLocalApp(source, { deferred = true, worker = true } = {}) {
  const document = JSON.parse(source);
  const invalid = checkProfile(document);
  if (invalid.length) throw new Error("Unsupported UMF app profile");
  const idx = indexDefinition(document);
  if (idx.sources.size || document.modules.length !== 1 || idx.actions.has("snapshot")) {
    throw new Error("Local app requires one module, owned tables, and an unreserved action inventory");
  }
  const actions = [...idx.actions.values()];
  for (const action of actions) {
    const roles = action.authorization?.profile?.id === "umf.app.roles" && action.authorization.profile.version === "1";
    if (!roles || action.atomicity !== "single-store" || action.postconditions.length) {
      throw new Error(`Unsupported local app action ${action.id}`);
    }
  }
  const channels = channelsOf(idx, actions);
  return {
    format: worker ? "umf.app.local-postgres/2" : "umf.app.postgres/1",
    sourceSha256: createHash("sha256").update(source).digest("hex"),
    physical: withTables(document, { deferred }),
    seed: sampleRows(idx).map(({ record, rows }) => ({ record: { element: record }, rows })),
    records: [...idx.records.values()].map(({ id, keyName, fields }) => ({
      id, key: keyName, fields: fields.map(({ name }) => name),
    })),
    actors: idx.app.samples.identities,
    operations: actions.map(({ id }) => id),
    ...(Object.keys(channels).length ? { channels, max_messages_per_action: MAX_EFFECTS } : {}),
  };
}
