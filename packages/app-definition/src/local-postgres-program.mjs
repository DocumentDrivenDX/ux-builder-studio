/* Prepare the complete local app inventory without modifying the source.

   Profile umf.app.local-postgres/2 (Batten SD-006): an action may make several
   row changes, applied by the host in one transaction (at most 256). Actions that
   send messages are not prepared yet: the program declares no channels. */
import { createHash } from "node:crypto";
import { checkProfile } from "./profile.mjs";
import { indexDefinition } from "./model.mjs";
import { sampleRows } from "./engine.mjs";
import { withTables } from "./postgres-tables.mjs";
import { actionMessages } from "./steps.mjs";

export function prepareLocalApp(source) {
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
    if (!roles || action.atomicity !== "single-store" || action.postconditions.length || actionMessages(idx, action).length) {
      throw new Error(`Unsupported local app action ${action.id}`);
    }
  }
  return {
    format: "umf.app.local-postgres/2",
    sourceSha256: createHash("sha256").update(source).digest("hex"),
    physical: withTables(document),
    seed: sampleRows(idx).map(({ record, rows }) => ({ record: { element: record }, rows })),
    records: [...idx.records.values()].map(({ id, keyName, fields }) => ({
      id, key: keyName, fields: fields.map(({ name }) => name),
    })),
    actors: idx.app.samples.identities,
    operations: actions.map(({ id }) => id),
  };
}
