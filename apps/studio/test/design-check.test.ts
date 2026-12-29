/* The design check (server/design-check.ts): kept per definition, said while it runs,
   and an error stops a release. The audit itself is packages/app-audit's to test. */
import test from "node:test";
import assert from "node:assert/strict";
import { designBlocks, designCheck, designChecked, startDesignCheck, type DesignReport } from "../server/design-check.ts";

const app = (more: object = {}) => ({ id: "a", extensions: { "umf.app": { name: "A", ...more }, "umf.ux": { screens: [] } } }) as any;
const finding = (severity: "error" | "warning", rule: string) => ({ severity, rule, title: rule, message: `${rule} is wrong`, fix: null, screens: ["home"], seen: ["light@390"], count: 1 }) as any;
const report = (...findings: any[]): DesignReport => ({ theme: "plain", screens: [{ screen: "home", person: "p" }], notOpened: [], errors: findings.filter((f) => f.severity === "error").length, warnings: 0, findings, ms: 1 });
test.after(() => startDesignCheck({ with: null }));

test("off until a studio starts it, and then nothing is blocked", async () => {
  startDesignCheck({ with: null });
  assert.equal(designCheck(app()).status, "off");
  assert.deepEqual(designBlocks(await designChecked(app())), []);
});

test("one check per definition: running, then done; the backlog alone doesn't ask for another", async () => {
  let runs = 0;
  startDesignCheck({ with: async () => { runs++; return report(finding("warning", "nav.compact-destinations"), finding("warning", "theme.sdk-widgets")); } });
  let told = 0;
  assert.equal(designCheck(app(), () => { told++; }).status, "running");
  const r = await designChecked(app({ backlog: [{ id: "later" }] }));
  await new Promise((ok) => setImmediate(ok));
  assert.equal(told, 1);
  assert.equal(runs, 1);
  assert.equal(designCheck(app()).status, "done");
  assert.deepEqual(r.status === "done" && r.report.findings.map((f) => f.whose), ["app", "studio"]);
  assert.deepEqual(designBlocks(r), [], "a warning stops nothing");
  await designChecked(app({ name: "B" }));
  assert.equal(runs, 2, "a changed app is checked again");
});

test("an error stops the release and says what is wrong and where", async () => {
  startDesignCheck({ with: async () => report(finding("error", "theme.contrast")) });
  const [why] = designBlocks(await designChecked(app()));
  assert.match(why, /1 design error: theme\.contrast is wrong \(home\)/);
});

test("a check that can't run says why, stops nothing, and is tried again when asked again", async () => {
  let runs = 0;
  startDesignCheck({ with: async () => { runs++; throw new Error("no browser"); } });
  const r = await designChecked(app());
  assert.match(r.status === "failed" ? r.why : "", /no browser/);
  assert.deepEqual(designBlocks(r), []);
  await designChecked(app());
  assert.equal(runs, 2);
});
