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
import { signInAs } from "./sign-in.ts";

const freePort = () => new Promise<number>((resolve) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => resolve(p)); }); });
const [apiPort, idpPort, catalogPort] = [await freePort(), await freePort(), await freePort()];
const DATA = join(mkdtempSync(join(tmpdir(), "studio-brand-access-")), ".data");
Object.assign(process.env, { STUDIO_DATA_DIR: DATA, STUDIO_AUTH: "local", STUDIO_IDP_PORT: String(idpPort), STUDIO_CATALOG_PORT: String(catalogPort), STUDIO_PUBLIC_URL: `http://127.0.0.1:${apiPort}` });
const { createApi } = await import("../server/api.ts");
const { startOrganisation } = await import("../server/organisation.ts");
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
  for (const who of [sam, priya, casey]) assert.deepEqual(await tries(who), [404, 404, 404], "nobody's, while no admin has been chosen");
  const admin = (await priya("GET", "/api/me")).body.user.email;
  assert.equal((await priya("PUT", "/api/account/admins", { admins: [`user:${admin}`] })).status, 200);
  assert.deepEqual(await tries(priya), [200, 200, 200]);
  assert.deepEqual(await tries(sam), [404, 404, 404]);
  writeFileSync(file, kept);
});

test("whoever may see a kit sees where it came from", async () => {
  const id = (await sam("POST", "/api/apps", { name: "Sam's app" })).body.definition.id;
  const kit = (await sam("POST", `/api/apps/${id}/brand`, { captureId: mine.id, optionId: mine.options[0].id, designSystem: mine.designSystem })).body;
  await sam("POST", `/api/apps/${id}/operations`, { operations: [{ op: "setLook", args: { brandKit: kit.id, brandKitVersion: kit.version } }] });
  assert.equal((await casey("GET", `/api/library/${kit.id}/sources`)).status, 404);
  await sam("PUT", `/api/apps/${id}/access`, { users: ["everyone"] });
  const seen = (await casey("GET", `/api/library/${kit.id}/sources`)).body;
  const file = await casey.raw(seen.capture.logo);
  assert.equal(file.status, 200);
  assert.match(String(file.headers.get("content-security-policy")), /default-src 'none'/);
  assert.equal((await casey.raw(mine.logo)).status, 404, "the capture itself stays Sam's");
});

test("using an app shows the version of a kit it wears, and nothing of other versions or of apps one can't use", async () => {
  const app = async (name: string, look: object) => (await sam("POST", "/api/apps", { name, ...look })).body.definition.id;
  const from = await app("Where it was made", {});
  const choose = (i: number) => sam("POST", `/api/apps/${from}/brand`, { captureId: mine.id, optionId: mine.options[i].id, designSystem: mine.designSystem });
  const own = (await choose(0)).body;
  await choose(1);
  const kit = (await sam("POST", "/api/library", { name: "Sam's kit", scope: { kind: "personal" }, from: { asset: own.id, version: 1 }, madeIn: { app: from } })).body.id;
  await sam("POST", `/api/library/${kit}/versions`, { from: { asset: own.id, version: 2 }, note: "Not shown yet" });
  const shared = await app("Shared app", { brandKit: kit, brandKitVersion: 1 });
  await app("Private app", { brandKit: kit, brandKitVersion: 2 });
  await sam("PUT", `/api/apps/${shared}/access`, { users: ["everyone"] });
  for (const what of ["tokens", "tokens.json", "sources", "sources/logo.svg"]) {
    assert.equal((await casey.raw(`/api/library/${kit}/${what}?version=1`)).status, 200, what);
    assert.equal((await casey.raw(`/api/library/${kit}/${what}?version=2`)).status, 404, what);
  }
  const seen = (await casey("GET", `/api/library/${kit}/sources?version=1`)).body.kit;
  assert.deepEqual(seen.usedBy.map((x: any) => x.name), ["Shared app"]);
  assert.deepEqual(seen.versions.map((v: any) => v.version), [1]);
  assert.equal(seen.madeIn, null);
  assert.equal((await sam("GET", `/api/library/${kit}`)).body.brandKit.usedBy.length, 2);
});

test("a kit's version is held to the same rule on every way out of the studio and into an app", async () => {
  const app = async (name: string, rest: object = {}) => (await sam("POST", "/api/apps", { name, ...rest })).body.definition.id;
  const from = await app("Where the look was made");
  const choose = async (i: number) => (await sam("POST", `/api/apps/${from}/brand`, { captureId: mine.id, optionId: mine.options[i].id, designSystem: mine.designSystem })).body;
  const own = await choose(0);
  await choose(1);
  const kit = (await sam("POST", "/api/library", { name: "Sam's second kit", scope: { kind: "personal" }, from: { asset: own.id, version: 1 } })).body.id;
  await sam("POST", `/api/library/${kit}/versions`, { from: { asset: own.id, version: 2 } });
  const shared = await app("Shared with Priya", { brandKit: kit, brandKitVersion: 1 });
  await sam("PUT", `/api/apps/${shared}/access`, { users: ["everyone"] });
  // Priya builds, and uses one app that wears version 1: that version she has, everywhere; the next one nowhere.
  const hers = (await priya("POST", "/api/apps", { name: "Priya's look" })).body.definition;
  const look = (version: number) => ({ brandKit: kit, brandKitVersion: version });
  const imported = (version: number) => { const d = structuredClone(hers); d.id = `app.imported-${version}`; Object.assign(d.extensions["umf.ux"].look, look(version)); return d; };
  const ways: Record<string, (v: number) => Promise<{ status: number; body: any }>> = {
    item: (v) => priya("GET", `/api/library/${kit}?version=${v}`),
    copy: (v) => priya("POST", "/api/library", { name: `Copy ${v}`, scope: { kind: "personal" }, from: { asset: kit, version: v } }),
    wear: (v) => priya("POST", `/api/apps/${hers.id}/operations`, { operations: [{ op: "setLook", args: look(v) }] }),
    "another version of what it wears": (v) => priya("POST", `/api/apps/${hers.id}/operations`, { operations: [{ op: "setLook", args: { brandKitVersion: v } }, { op: "setShell", args: { title: `v${v}` } }] }),
    "new app": (v) => priya("POST", "/api/apps", { name: `New ${v}`, ...look(v) }),
    import: (v) => priya("POST", "/api/apps", { definition: imported(v) }),
  };
  const got: Record<string, unknown> = {};
  for (const [way, go] of Object.entries(ways)) got[way] = [(await go(1)).status < 300, (await go(2)).status];
  assert.deepEqual(got, Object.fromEntries(Object.keys(ways).map((way) => [way, [true, 404]])));
  assert.deepEqual((await ways.item(1)).body.versions.map((v: any) => v.version), [1]);
  // Someone who only uses an app sees its own brand as the app wears it, not what is being made next.
  await sam("POST", `/api/apps/${from}/operations`, { operations: [{ op: "setLook", args: { brandKit: own.id, brandKitVersion: 1 } }] });
  await sam("PUT", `/api/apps/${from}/access`, { users: ["everyone"] });
  assert.deepEqual(await Promise.all([1, 2].map(async (v) => (await casey("GET", `/api/library/${own.id}/tokens?version=${v}`)).status)), [200, 404]);
});

test("a look keeps the version of a kit it was saved with, and one stored without a version has the newest its app's owner has", async () => {
  const app = async (who: typeof sam, name: string, look: object = {}) => (await who("POST", "/api/apps", { name, ...look })).body.definition;
  const from = (await app(sam, "Where the third kit was made")).id;
  const choose = async (i: number) => (await sam("POST", `/api/apps/${from}/brand`, { captureId: mine.id, optionId: mine.options[i].id, designSystem: mine.designSystem })).body;
  const own = await choose(0);
  await choose(1);
  const kit = (await sam("POST", "/api/library", { name: "Sam's third kit", scope: { kind: "personal" }, from: { asset: own.id, version: 1 } })).body.id;
  const open = (who: typeof sam, id: string) => who("PUT", `/api/apps/${id}/access`, { users: ["everyone"] });
  const sams = await app(sam, "Sam's third app", { brandKit: kit });
  await open(sam, sams.id);
  const priyas = await app(priya, "Priya's third app", { brandKit: kit });
  await open(priya, priyas.id);
  await sam("POST", `/api/library/${kit}/versions`, { from: { asset: own.id, version: 2 } });
  assert.deepEqual([sams, priyas].map((d) => d.extensions["umf.ux"].look.brandKitVersion), [1, 1]);

  const file = join(DATA, "apps", priyas.id, "definition.json");
  const stored = JSON.parse(readFileSync(file, "utf8"));
  delete stored.extensions["umf.ux"].look.brandKitVersion;
  writeFileSync(file, JSON.stringify(stored));
  for (const who of [priya, casey]) {
    assert.equal((await who("GET", `/api/library/${kit}/tokens?version=2`)).status, 404);
    assert.equal((await who("GET", `/api/library/${kit}`)).body.version, 1);
  }
});
