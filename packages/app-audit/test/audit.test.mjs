/* An app is checked, run and audited from its definition alone: these tests start no
   studio, server, database or model. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { addressOf, auditApp, serveApp, visitsFor } from "../src/index.mjs";

const timesheets = () => JSON.parse(readFileSync(new URL("../../../examples/apps/timesheets.umf.json", import.meta.url), "utf8"));
const ux = (d) => d.extensions["umf.ux"];

test("every screen is visited once as someone who may see it, and everyone is seen", async () => {
  const doc = timesheets();
  const { visits, notOpened } = await visitsFor(doc);
  const people = new Map(doc.extensions["umf.app"].samples.identities.map((p) => [p.id, p]));
  assert.deepEqual(notOpened, []);
  assert.deepEqual(ux(doc).screens.map((s) => s.id).filter((id) => !visits.some((v) => v.screen === id)), []);
  assert.deepEqual([...people.keys()].filter((id) => !visits.some((v) => v.person === id)), []);
  for (const v of visits) {
    const s = ux(doc).screens.find((x) => x.id === v.screen);
    assert.ok(!s.roles?.length || s.roles.some((r) => people.get(v.person).roles.includes(r)), `${v.person} on ${v.screen}`);
    assert.equal(v.param != null, !!s.param, v.screen);
  }
});

test("a screen nobody can open is said, with why", async () => {
  const doc = timesheets();
  ux(doc).screens[1].roles = ["nobody"];
  const { notOpened } = await visitsFor(doc);
  assert.deepEqual(notOpened.map((n) => n.screen), [ux(doc).screens[1].id]);
  assert.match(notOpened[0].why, /no sample person/);
});

test("the app runs on its own page: each screen has an address, and going to another changes it", async () => {
  const doc = timesheets();
  const served = await serveApp(doc);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const elsewhere = [];
    page.on("request", (r) => { if (!r.url().startsWith(served.url) && !r.url().startsWith("data:")) elsewhere.push(r.url()); });
    const person = doc.extensions["umf.app"].samples.identities[0].id;
    const { visits } = await visitsFor(doc);
    const [a, b] = visits.filter((v) => v.person === person && v.param == null && ux(doc).shell.navigation.some((n) => n.screen === v.screen));
    const shown = (screen) => page.waitForSelector(`[data-piq-screen="${screen}"]:not([aria-busy])`, { timeout: 10_000 });
    await page.goto(addressOf(served.url, a));
    await shown(a.screen);
    await page.click(`nav a[href="#${b.screen}"]`);
    await shown(b.screen);
    assert.equal(new URL(page.url()).hash, `#${b.screen}`);
    await page.reload();
    await shown(b.screen);
    await page.goBack();
    await shown(a.screen);
    assert.deepEqual(elsewhere, [], "nothing but the page's own files");
  } finally { await browser.close(); await served.close(); }
});

test("Timesheets has no design errors; a screen that fails to draw is one, naming it", async () => {
  const good = timesheets();
  const bad = timesheets();
  const broken = ux(bad).screens.find((s) => s.id === "projects");
  broken.regions = [{ id: "x", kind: "stats", tiles: 5 }];
  const [a, b] = await Promise.all([auditApp(good, { widths: [1280], appearances: ["light"] }), auditApp({ ...bad, extensions: { ...bad.extensions, "umf.ux": { ...ux(bad), screens: [broken], shell: { ...ux(bad).shell, navigation: [], home: [] } } } }, { widths: [1280], appearances: ["light"] })]);
  assert.equal(a.errors, 0, JSON.stringify(a.findings.filter((f) => f.severity === "error"), null, 1));
  assert.ok(a.screens.length >= 14);
  assert.deepEqual(b.findings.filter((f) => f.rule === "screen.opens").map((f) => f.screens), [["projects"]]);
});

test("Timesheets has no design errors in the plain theme either, whose muted text is closest to the contrast minimum", async () => {
  const doc = timesheets();
  ux(doc).look.theme = "plain";
  const r = await auditApp(doc, { appearances: ["light"] });
  assert.deepEqual(r.findings.filter((f) => f.severity === "error"), []);
});
