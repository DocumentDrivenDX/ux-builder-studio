/* Prepare the complete local app inventory without modifying the source. */
import { createHash } from "node:crypto";
import { checkProfile } from "./profile.mjs";
import { indexDefinition } from "./model.mjs";
import { sampleRows } from "./engine.mjs";
import { withTables } from "./postgres-tables.mjs";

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
    const { binding } = action;
    if (binding.kind !== "recipe" || binding.profile.id !== "graph-write" ||
        !["1","2"].includes(binding.profile.version) || binding.effects.length !== 1 ||
        !["create","set","delete"].includes(binding.effects[0].kind) ||
        action.authorization?.profile?.id !== "umf.app.roles" ||
        action.authorization.profile.version !== "1" || action.atomicity !== "single-store" ||
        action.postconditions.length) {
      throw new Error(`Unsupported local app action ${action.id}`);
    }
  }
  return {
    format: "umf.app.local-postgres/1",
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
