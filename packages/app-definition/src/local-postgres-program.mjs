/* Prepare the complete local app inventory without modifying the source. */
import { createHash } from "node:crypto";
import { checkProfile } from "./profile.mjs";
import { indexDefinition } from "./model.mjs";
import { battenId } from "./batten.mjs";
import { indexedFields } from "./local-postgres-selectors.mjs";
import { sampleRows } from "./engine.mjs";
import { withTables } from "./postgres-tables.mjs";
import { isStepsAction, singleChange } from "./steps.mjs";

const ROLES = (action) => action.authorization?.profile?.id === "umf.app.roles" &&
  action.authorization.profile.version === "1" && action.atomicity === "single-store" &&
  !action.postconditions.length;

/* umf.app.local-postgres/2: several row changes and messages in one transaction,
   from a recipe with several effects or an action carried out in steps. */
const severalChanges = (action) => {
  const { binding } = action;
  if (!ROLES(action)) return false;
  if (isStepsAction(action)) return true;
  return binding.kind === "recipe" && binding.profile.id === "graph-write" &&
    ["1", "2"].includes(binding.profile.version) && binding.effects.length >= 1 &&
    binding.effects.every(({ kind }) => ["create", "set", "delete", "link", "unlink"].includes(kind));
};

/* umf.app.local-postgres/1 admits singleChange (steps.mjs): one row change per action. */

/** The preparation profile an app needs: "1" while every action makes one change, "2" when one makes several or sends messages. */
export function localProfile(idx) {
  const actions = [...idx.actions.values()];
  for (const action of actions) {
    if (!singleChange(idx, action) && !severalChanges(action)) throw new Error(`Unsupported local app action ${action.id}`);
  }
  return actions.every((action) => singleChange(idx, action)) ? "1" : "2";
}

/* The channels a /2 command may emit to, as Batten's messaging requirements:
   one queue for each channel the app declares, named for it, with the single `work` subscription Batten allows a queue. */
function channelsOf(idx) {
  return Object.fromEntries(list(idx.app.channels).map(({ id }) => [id, {
    resource: battenId(id), mode: "queue", subscriptions: ["work"], profile: "json",
  }]));
}

const list = (v) => (Array.isArray(v) ? v : []);

export function prepareLocalApp(source) {
  const document = JSON.parse(source);
  const invalid = checkProfile(document);
  if (invalid.length) throw new Error("Unsupported UMF app profile");
  const idx = indexDefinition(document);
  if (idx.sources.size || document.modules.length !== 1 || idx.actions.has("snapshot")) {
    throw new Error("Local app requires one module, owned tables, and an unreserved action inventory");
  }
  const actions = [...idx.actions.values()];
  const multi = localProfile(idx) === "2";
  const channels = multi ? channelsOf(idx) : {};
  // Fields set-wide steps look rows up by: the host trusts this list, so the tables carry an index for each.
  const indexed = multi ? indexedFields(idx) : new Map();
  return {
    format: multi ? "umf.app.local-postgres/2" : "umf.app.local-postgres/1",
    ...(multi ? { max_messages_per_action: 256 } : {}),
    sourceSha256: createHash("sha256").update(source).digest("hex"),
    physical: withTables(document, { deferred: multi, indexed }),
    seed: sampleRows(idx).map(({ record, rows }) => ({ record: { element: record }, rows })),
    records: [...idx.records.values()].map(({ id, keyName, fields }) => ({
      id, key: keyName, fields: fields.map(({ name }) => name),
      ...(indexed.get(id)?.size ? { indexed: [...indexed.get(id)].sort() } : {}),
    })),
    actors: idx.app.samples.identities,
    operations: actions.map(({ id }) => id),
    ...(Object.keys(channels).length ? { channels } : {}),
  };
}
