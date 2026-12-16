/* Apps made with the studio are configuration, never code: each is a UMF
   document (examples/apps/*.umf.json, an export of what the studio stores) or
   a recording of the operation batches the App Expert sent
   (fixtures/recordings/*.json). For every one of them, whatever it is: it is
   valid UMF and renders, it deploys through UMF's table compiler, a studio
   can build it back up batch by batch (each batch a valid version), a variant
   of it is valid, and every check it declares passes on its sample data, in
   memory and on PostgreSQL. Nothing here names an app. */
process.env.STUDIO_PG_MEMORY = "1";
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv from "ajv";
import { apply, applyPatch, connectorHandlers, documentBatches, makeVariant, OPERATION_SCHEMAS, OPERATIONS_INPUT, recordingBatches, replayRecording, runChecks, withId } from "@ux-builder/app-definition";
import { starterDefinition } from "../server/apps.ts";
import { validateDefinition } from "../server/umf.ts";
import { appStore, deployApp } from "../server/db.ts";

const here = dirname(fileURLToPath(import.meta.url));
const EXAMPLES = join(here, "..", "..", "..", "examples", "apps");
const RECORDINGS = join(here, "..", "fixtures", "recordings");
const json = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const documents = readdirSync(EXAMPLES).filter((f) => f.endsWith(".umf.json")).map((f) => ({ name: f.replace(/\.umf\.json$/, ""), doc: json(join(EXAMPLES, f)) }));
const recordings = readdirSync(RECORDINGS).filter((f) => f.endsWith(".json")).map((f) => ({ name: f.replace(/\.json$/, ""), rec: json(join(RECORDINGS, f)) }));
const handlers = connectorHandlers({ mode: "sample" });
const problems = (v: any) => v.errors.map((e: any) => `${e.code} ${e.path} ${e.message}`);

test("app artifacts hold no code", () => {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
  const files = [...walk(EXAMPLES), ...walk(RECORDINGS)];
  assert.ok(documents.length >= 1 && recordings.length >= 1);
  assert.deepEqual(files.filter((f) => !/\.json$/.test(f) && !/README\.md$/.test(f)), [], "only JSON documents (and a README)");
});

for (const { name, rec } of recordings) {
  test(`recording ${name}: every batch matches the room's schema and each operation's`, () => {
    const ajv = new Ajv({ allErrors: true, strict: false });
    const room = ajv.compile(OPERATIONS_INPUT as object) as ((d: unknown) => boolean) & { errors?: any };
    for (const batch of recordingBatches(rec) as any[]) {
      assert.ok(room(batch), `${batch.summary}: ${ajv.errorsText(room.errors)}`);
      for (const o of batch.operations) {
        const check = ajv.compile((OPERATION_SCHEMAS as any)[o.op].args);
        assert.ok(check(o.args), `${o.op}: ${ajv.errorsText(check.errors)}`);
      }
    }
  });
  test(`recording ${name}: replayed, it is a valid app whose checks pass`, async () => {
    const doc = replayRecording(apply, starterDefinition({ id: `app.${name}-replay`, name: rec.app.name }), rec);
    const v = await validateDefinition(doc);
    assert.deepEqual(problems(v), []);
    assert.equal(v.renderable, true);
    assert.deepEqual(v.unaccepted.map((e: any) => `${e.code} ${e.path} ${e.message}`), [], "no open UX warnings");
    const r = await runChecks(doc, { handlers });
    assert.ok(r.ran > 0, "it declares checks");
    assert.equal(r.failed, 0, JSON.stringify(r.checks.filter((c: any) => !c.ok), null, 1));
  });
}

for (const { name, doc } of documents) {
  test(`app ${name}: valid UMF, renderable, deploys to PostgreSQL`, async () => {
    const v = await validateDefinition(doc);
    assert.deepEqual(problems(v), []);
    assert.equal(v.renderable, true);
    const dep = await deployApp(withId(doc, `app.${name}-artifact`));
    assert.ok(dep.steps.some((s: any) => s.kind === "table"));
  });

  test(`app ${name}: a studio builds it back up batch by batch, each batch a valid version`, async () => {
    const target = withId(doc, `app.${name}-rebuilt`);
    let built: any = starterDefinition({ id: target.id, name: target.extensions["umf.app"].name });
    for (const b of documentBatches(target)) {
      built = applyPatch(built, b.operations);
      assert.deepEqual(problems(await validateDefinition(built)), [], b.summary);
    }
    assert.deepEqual(built, target, "the same document");
  });

  test(`app ${name}: a variant is valid`, async () => {
    assert.deepEqual(problems(await validateDefinition(makeVariant(doc, { id: `app.${name}-variant`, name: "A variant" }))), []);
  });

  test(`app ${name}: every check passes, in memory and on PostgreSQL`, async () => {
    const memory = await runChecks(doc, { handlers });
    assert.ok(memory.ran > 0, "it declares checks");
    assert.equal(memory.failed, 0, JSON.stringify(memory.checks.filter((c: any) => !c.ok), null, 1));
    const pg = withId(doc, `app.${name}-checks`);
    const onPg = await runChecks(pg, { handlers, store: async () => { await deployApp(pg); return appStore(pg); } });
    assert.equal(onPg.failed, 0, JSON.stringify(onPg.checks.filter((c: any) => !c.ok), null, 1));
  });
}

test("a check that no longer holds fails, saying which step and why", async () => {
  const { doc } = documents[0];
  const broken = structuredClone(doc);
  const check = broken.extensions["umf.app"].checks.find((c: any) => c.steps.some((s: any) => s.outcome && s.outcome !== "refused"));
  const step = check.steps.find((s: any) => s.outcome && s.outcome !== "refused");
  step.outcome = "ok";
  const r = await runChecks(broken, { only: [check.id], handlers });
  assert.equal(r.failed, 1);
  const last = r.checks[0].steps.at(-1);
  assert.equal(last.ok, false);
  assert.match(last.message, /was refused with/);
  const bad = structuredClone(doc);
  bad.extensions["umf.app"].checks[0].steps[0].as = "nobody";
  assert.ok((await validateDefinition(bad)).errors.some((e: any) => e.code === "APP_CHECK_PERSON"));
});

test("an export loads in batches that each name only what is already there", () => {
  const doc: any = {
    umf: "1.0.0", id: "app.x", vocabularies: {}, modules: [{ id: "app", extensions: { "umf.actions": { actions: [{ id: "a" }] } } }],
    extensions: { "umf.app": { name: "X", roles: [], actionSteps: [{ action: "a" }], schedules: [{ id: "s", action: "a" }], checks: [{ id: "c" }], backlog: [{ id: "b", checks: ["c"] }], samples: { identities: [], records: [] } }, "umf.ux": { screens: [] } },
  };
  const batches = documentBatches(doc) as any[];
  const holding = (path: string) => batches.findIndex((b) => b.operations.some((o: any) => o.path === path || JSON.stringify(o.value ?? null).includes(`"${path.split("/").pop()}":`)));
  const at = (summary: RegExp) => batches.findIndex((b) => summary.test(b.summary));
  assert.equal(holding("/extensions/umf.app/actionSteps"), at(/^Actions$/), "steps come with the actions");
  assert.equal(holding("/extensions/umf.app/schedules"), at(/^Actions$/), "schedules come with the actions");
  assert.equal(holding("/extensions/umf.app/backlog"), at(/^Checks/), "the backlog comes with the checks");
  const noChecks = structuredClone(doc);
  delete noChecks.extensions["umf.app"].checks;
  assert.equal((documentBatches(noChecks) as any[]).at(-1).summary, "Backlog");
});
