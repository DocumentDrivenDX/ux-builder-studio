/* Prepare the complete local app inventory without modifying the source. */
import { createHash } from "node:crypto";
import { checkProfile } from "./profile.mjs";
import { indexDefinition } from "./model.mjs";
import { sampleRows } from "./engine.mjs";
import { withTables } from "./postgres-tables.mjs";
import { singleChange } from "./steps.mjs";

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
    if (!singleChange(idx, action)) throw new Error(`Unsupported local app action ${action.id}`);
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
