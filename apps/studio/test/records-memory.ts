/* A stand-in for the studio's Batten host, for the studio's own tests: the same
   definition (deploy/studio-records.mjs) run by the same engine Batten's local
   host runs it with (packages/app-definition, the local worker), its rows kept
   in memory. A test changes the records as the browser does on Batten
   (run, as a person), and the studio server reads them as it does from Batten
   (server/records.ts). test/studio-records.test.ts runs the same records on a
   real Batten host. */
import { indexDefinition, memoryStore, readSnapshot, runAction } from "../../../packages/app-definition/src/index.mjs";
import { STUDIO_PEOPLE, studioRecords } from "../deploy/studio-records.mjs";
import { configureRecords, type RecordsHost } from "../server/records.ts";

export function memoryRecords(): RecordsHost {
  const idx = indexDefinition(studioRecords());
  const store = memoryStore(idx);
  const who = (actor: string) => {
    const p = STUDIO_PEOPLE.find((x) => x.id === actor);
    if (!p) throw new Error(`The studio's records don't know ${actor}`);
    return p;
  };
  const strip = (rows: any[]) => rows.map(({ $key, $record, ...r }) => r);
  return {
    async snapshot(actor) {
      const s = await readSnapshot(idx, store, who(actor));
      return Object.fromEntries(Object.entries(s.records).map(([k, v]) => [k, strip(v as any[])]));
    },
    async run(actor, action, inputs) {
      const r = await runAction(idx, store, who(actor), action, inputs);
      return r.ok ? { ok: true, result: r } : { ok: false, code: r.code, message: r.message };
    },
  };
}

/* Serve the studio's records from memory for this test file. */
export function useMemoryRecords(): RecordsHost {
  const host = memoryRecords();
  configureRecords(host);
  return host;
}
