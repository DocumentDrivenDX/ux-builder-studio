/* Who may read a website's brand, and whose reading it is: builders only, each
   capture its maker's own, while a kit made from one shows where it came from
   to whoever may see the kit. With the sample organisation signed in. */
process.env.STUDIO_PG_MEMORY = "1";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shareAs, useMemoryRecords } from "./records-memory.ts";
import { signInAs } from "./sign-in.ts";

const freePort = () => new Promise<number>((resolve) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => resolve(p)); }); });
const [apiPort, idpPort, catalogPort] = [await freePort(), await freePort(), await freePort()];
const DATA = join(mkdtempSync(join(tmpdir(), "studio-brand-access-")), ".data");
Object.assign(process.env, { STUDIO_DATA_DIR: DATA, STUDIO_AUTH: "local", STUDIO_IDP_PORT: String(idpPort), STUDIO_CATALOG_PORT: String(catalogPort), STUDIO_PUBLIC_URL: `http://127.0.0.1:${apiPort}` });
const { createApi } = await import("../server/api.ts");
const { startOrganisation } = await import("../server/organisation.ts");
const { fresh, useRecords } = await import("../server/records.ts");
const records = useMemoryRecords();
useRecords(true);
const org = await startOrganisation();
const api = createApi({ agent: null, auth: org.auth }).listen(apiPort, "127.0.0.1");
await new Promise((r) => api.once("listening", r));
after(async () => { api.close(); await org.close(); });
const [sam, priya, casey] = await Promise.all(["sam", "priya", "casey"].map((p) => signInAs(`http://127.0.0.1:${apiPort}`, idpPort, p)));

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="18" fill="#0b6e4f"/><path d="M20 8 L30 28 H10 Z" fill="#f2a541"/></svg>';
const logo = { filename: "evergreen-logo.svg", data: Buffer.from(svg).toString("base64") };
let mine: any;

test("only builders read a website's or logo's brand", async () => {
  assert.equal((await casey("POST", "/api/brand/captures", { url: "https://firm.example" })).body.code, "NOT_A_BUILDER");
  assert.equal((await casey("POST", "/api/brand/captures/logo", logo)).body.code, "NOT_A_BUILDER");
  const r = await sam("POST", "/api/brand/captures/logo", logo);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  mine = r.body;
});

test("a capture is its maker's own; one from before captures had owners is an admin's", async () => {
  const choose = { captureId: mine.id, optionId: mine.options[0].id, designSystem: mine.designSystem };
  const theirs = (await priya("POST", "/api/apps", { name: "Priya's app" })).body.definition.id;
  const tries = async (who: typeof sam) => [
    (await who("GET", `/api/brand/captures/${mine.id}`)).status, (await who.raw(mine.logo)).status,
    (await who("POST", `/api/brand/captures/${mine.id}/adjust`, { optionId: mine.options[0].id, designSystem: mine.designSystem, adjust: {} })).status,
  ];
  assert.deepEqual(await tries(sam), [200, 200, 200]);
  assert.deepEqual(await tries(priya), [404, 404, 404]);
  assert.equal((await priya("POST", `/api/apps/${theirs}/brand`, choose)).body.code, "CAPTURE_NOT_FOUND", "nor can it be made another's brand by its id");

  const file = join(DATA, "brand", "captures", mine.id, "capture.json");
  const kept = readFileSync(file, "utf8");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(kept), owner: undefined }));
  // The builder groups run the organisation to start with; then Priya's group alone does.
  await records.run("alex", "add-admin", { id: "litigation", principal: "group:litigation" });
  assert.equal((await records.run("priya", "remove-admin", { target: "admins-builders" })).ok, true);
  await fresh();
  assert.deepEqual(await tries(priya), [200, 200, 200]);
  for (const who of [sam, casey]) assert.deepEqual(await tries(who), [404, 404, 404]);
  writeFileSync(file, kept);
});

test("whoever may see a kit sees where it came from", async () => {
  const id = (await sam("POST", "/api/apps", { name: "Sam's app" })).body.definition.id;
  const kit = (await sam("POST", `/api/apps/${id}/brand`, { captureId: mine.id, optionId: mine.options[0].id, designSystem: mine.designSystem })).body;
  await sam("POST", `/api/apps/${id}/operations`, { operations: [{ op: "setLook", args: { brandKit: kit.id, brandKitVersion: kit.version } }] });
  assert.equal((await casey("GET", `/api/library/${kit.id}/sources`)).status, 404);
  assert.equal((await shareAs(records, "sam", id, { users: ["everyone"] })).ok, true);
  await fresh();
  const seen = (await casey("GET", `/api/library/${kit.id}/sources`)).body;
  const file = await casey.raw(seen.capture.logo);
  assert.equal(file.status, 200);
  assert.match(String(file.headers.get("content-security-policy")), /default-src 'none'/);
  assert.equal((await casey.raw(mine.logo)).status, 404, "the capture itself stays Sam's");
});
