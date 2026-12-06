#!/usr/bin/env node
/* Build an app in a running studio, as a person signed in to it, the way the
   studio builds any app: through its own operations API (each batch a version
   UMF validates), then run the app's checks there and read what it needs from
   the host and its release plan. Nothing here knows any particular app: the
   app is a UMF document (an artifact, configuration only).

     node scripts/build-app.mjs --from ../../examples/apps/timesheets.umf.json \
       --studio https://<app>.databricksapps.com [--id app.x] [--name "X"] [--replace]

     --expert-only  skip building the artifact; only ask the App Expert
     --expert   also ask the studio's App Expert (its real model) to build the
                app from the artifact's use case, in a browser signed in as
                the same person, and report on what it built
     --publishable  fail unless the host could publish it (every need ready)

   Signing in: against a Databricks App the Databricks CLI's token is used
   (DATABRICKS_CONFIG_PROFILE chooses the profile), so the apps are yours and
   show in your catalog when you open the studio. A local studio needs no token
   (STUDIO_AUTH=none) or STUDIO_TOKEN. Writes a report to --out (default _scratch). */

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { documentBatches, withId } from "@ux-builder/app-definition";

const here = dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback = null) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const flag = (name) => process.argv.includes(`--${name}`);
const from = arg("from");
const studio = (arg("studio") ?? "http://127.0.0.1:5273").replace(/\/$/, "");
if (!from) {
  console.error("usage: node scripts/build-app.mjs --from <app.umf.json> --studio <url> [--id <app id>] [--name <name>] [--replace] [--expert]");
  process.exit(2);
}
const source = JSON.parse(readFileSync(resolve(from), "utf8"));
const baseName = source.extensions["umf.app"].name;
const id = arg("id", `${source.id}-built`);
const name = arg("name", `${baseName} (built by the studio test)`);
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 16);
const out = resolve(arg("out", join(here, "..", "..", "..", "_scratch", "build-app", stamp)));
mkdirSync(out, { recursive: true });

/* A workspace token lasts about an hour, and an App Expert build can take longer: ask the CLI again
   every few minutes (it refreshes its token before it expires). */
const databricks = !process.env.STUDIO_TOKEN && /databricksapps\.com/.test(studio);
let held = { token: process.env.STUDIO_TOKEN ?? null, at: Date.now() };
const token = () => {
  if (databricks && (!held.token || Date.now() - held.at > 4 * 60_000)) held = { token: JSON.parse(execFileSync("databricks", ["auth", "token", "-o", "json"], { encoding: "utf8" })).access_token, at: Date.now() };
  return held.token;
};
const auth = () => (token() ? { authorization: `Bearer ${token()}` } : {});
async function api(method, path, body) {
  const res = await fetch(`${studio}${path}`, { method, headers: { "content-type": "application/json", ...auth() }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text.slice(0, 300) }; }
  if (!res.ok) throw Object.assign(new Error(`${method} ${path}: ${res.status} ${data?.code ?? ""} ${data?.message ?? ""}`), { status: res.status, data });
  return data;
}

const results = [];
let failed = 0;
const step = async (title, fn) => {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ title, ok: true, detail, seconds: Math.round((Date.now() - t0) / 1000) });
    console.log(`PASS ${title}${detail ? `: ${detail}` : ""}`);
  } catch (e) {
    failed++;
    results.push({ title, ok: false, detail: String(e?.message ?? e), seconds: Math.round((Date.now() - t0) / 1000) });
    console.log(`FAIL ${title}: ${e?.message ?? e}`);
  }
};
const must = (cond, message) => { if (!cond) throw new Error(message); };
/* The same JSON, whatever order its keys are in. */
const canonical = (v) => (Array.isArray(v) ? v.map(canonical) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v);
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

let me = null;
await step(`Sign in to ${studio}`, async () => {
  const { me: who } = await api("GET", "/api/apps");
  me = who;
  must(me?.email, "the studio did not say who is signed in");
  must(me.builder, `${me.email} is not a studio builder`);
  return `${me.name} <${me.email}>`;
});

if (!flag("expert-only")) {
if (flag("replace")) {
  await step(`Remove the previous ${id}`, async () => {
    const { apps } = await api("GET", "/api/apps");
    if (!apps.some((a) => a.id === id)) return "there was none";
    await api("DELETE", `/api/apps/${encodeURIComponent(id)}`);
    return "removed";
  });
}

const target = withId(source, id, name);
await step(`Create ${name}`, async () => {
  const v = await api("POST", "/api/apps", { id, name, description: source.extensions["umf.app"].description, useCase: source.extensions["umf.app"].useCase, by: "build test" });
  return `version ${v.version}, owner ${v.access?.owner ?? "?"}`;
});

const batches = documentBatches(target);
for (const [i, b] of batches.entries()) {
  await step(`Batch ${i + 1} of ${batches.length}: ${b.summary}`, async () => {
    const v = await api("POST", `/api/apps/${encodeURIComponent(id)}/operations`, { summary: b.summary, operations: [{ op: "applyPatch", args: b.operations }], by: "build test" });
    must(v.verdict.valid && v.verdict.renderable, `UMF refused it: ${v.verdict.errors.map((e) => e.message).join("; ")}`);
    return `version ${v.version}, valid${v.verdict.warnings.length ? `, ${v.verdict.warnings.length} warning(s)` : ""}${v.redeployed ? ", tables deployed" : ""}`;
  });
}

let built = null;
await step("The studio holds exactly the artifact", async () => {
  built = await api("GET", `/api/apps/${encodeURIComponent(id)}`);
  writeFileSync(join(out, "built.umf.json"), JSON.stringify(built.definition, null, 2));
  must(same(built.definition, target), "the stored document differs from the artifact");
  const s = built.summary;
  return `${s.records.length} records, ${s.actions.length} actions, ${s.screens.length} screens, ${s.roles.length} roles; ${built.history.length} versions`;
});

await step("Its checks pass in the studio, on its sample data", async () => {
  const r = await api("POST", `/api/apps/${encodeURIComponent(id)}/checks`, {});
  writeFileSync(join(out, "checks.json"), JSON.stringify(r, null, 2));
  for (const c of r.checks) console.log(`  ${c.ok ? "ok  " : "FAIL"} ${c.title}${c.ok ? "" : `: step ${c.steps.at(-1).index + 1}: ${c.steps.at(-1).message}`}`);
  must(r.ran > 0, "the app declares no checks");
  must(r.failed === 0, `${r.failed} of ${r.ran} fail`);
  return `${r.passed} of ${r.ran}`;
});

await step("The draft runs: each sample person's snapshot reads", async () => {
  const people = built.definition.extensions["umf.app"].samples?.identities ?? [];
  for (const p of people) {
    const snap = await api("GET", `/api/apps/${encodeURIComponent(id)}/runtime/snapshot?as=${encodeURIComponent(p.id)}`);
    must(snap.records && Object.keys(snap.records).length, `${p.name} sees nothing`);
  }
  return `${people.length} people`;
});

await step("What it needs from this host, and its release plan", async () => {
  const needs = await api("GET", `/api/apps/${encodeURIComponent(id)}/needs`);
  const plan = await api("GET", `/api/apps/${encodeURIComponent(id)}/releases/plan`);
  writeFileSync(join(out, "needs.json"), JSON.stringify(needs, null, 2));
  // The same needs in Batten's terms: a batten.application document, as UMF validates it.
  const batten = await api("GET", `/api/apps/${encodeURIComponent(id)}/batten-application`);
  writeFileSync(join(out, "batten.application.umf.json"), JSON.stringify(batten.document, null, 2) + "\n");
  must(batten.validation.valid, `the Batten application document is not valid: ${JSON.stringify(batten.validation.diagnostics)}`);
  for (const g of batten.gaps) console.log(`  not in Batten yet: ${g.what}: ${g.why}`);
  writeFileSync(join(out, "plan.json"), JSON.stringify(plan, null, 2));
  for (const n of needs.requirements) console.log(`  ${n.status.padEnd(9)} ${n.title}: ${n.detail}`);
  must(plan.checks.failed === 0, "the plan says checks fail");
  // --publishable: this host must be able to run it (e.g. the Databricks studio); otherwise what blocks it is reported.
  if (flag("publishable")) must(!plan.blocked.length, `publishing is blocked: ${plan.blocked.join("; ")}`);
  return `host ${needs.host.id}; ${needs.requirements.length} needs, ${needs.ready ? "all ready" : `missing ${needs.missing.join(", ")}`}; ${plan.blocked.length ? `not publishable here: ${plan.blocked.join("; ")}` : `publishable (${plan.migration.changes.length} change(s) to live data)`}`;
});

}

if (flag("expert") || flag("expert-only")) await expertBuild();

writeFileSync(join(out, "report.json"), JSON.stringify({ studio, by: me?.email ?? null, app: id, source: from, results }, null, 2));
console.log(`\n${results.length - failed}/${results.length} passed · report in ${out}`);
process.exit(failed ? 1 : 0);

/* The App Expert, with its real model, builds the app from the artifact's use
   case in a browser signed in as the same person. The tab must stay open:
   the assistant acts through the studio's own UI. */
async function expertBuild() {
  const require = createRequire(join(here, "..", "package.json"));
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: auth() });
  // Keep the tab signed in for the whole build (the assistant acts through it).
  const refresh = setInterval(() => context.setExtraHTTPHeaders(auth()).catch(() => {}), 60_000);
  const page = await context.newPage();
  const shot = (n) => page.screenshot({ path: join(out, `expert-${n}.png`) }).catch(() => {});
  const expertName = `${baseName} (App Expert test ${stamp.slice(0, 10)} ${stamp.slice(11, 16).replace("-", ":")})`;
  let appId = null;
  await step("The App Expert builds it from the use case", async () => {
    await page.goto(studio, { waitUntil: "networkidle", timeout: 120000 });
    const session = await api("GET", "/api/agent/session");
    must(session.available !== false, `the assistant is not available: ${session.problem ?? ""}`);
    must(session.model !== "scripted", "the studio has no model (scripted builder)");
    const before = new Set((await api("GET", "/api/apps")).apps.map((a) => a.id));
    const composer = page.getByRole("textbox", { name: /Message the App Expert/ });
    await composer.waitFor({ timeout: 60000 });
    await composer.fill(`${source.extensions["umf.app"].useCase}\n\nCall the app "${expertName}". Use the plain theme, build it all without asking me anything, and write its checks.`);
    await shot("request");
    await composer.press("Enter");
    const t0 = Date.now();
    let n = 0, turns = 1, working = false;
    /* One turn of the assistant: until it has worked and then stayed idle for 20 s. */
    const turn = async () => {
      let started = false, idleSince = 0;
      const t = Date.now();
      while (Date.now() - t < 30 * 60 * 1000) {
        await new Promise((r) => setTimeout(r, 10000));
        const head = await page.locator(".studio-chat__head").innerText().catch(() => "");
        if (++n % 6 === 0) await shot(`building-${String(n / 6).padStart(2, "0")}`);
        if (/Working|Needs you/.test(head)) { started = working = true; idleSince = 0; }
        else if (started && /Ready|Problem/.test(head)) { idleSince ||= Date.now(); if (Date.now() - idleSince > 20000) return; }
      }
    };
    await turn();
    /* Like a person would: when it stops with work left (a turn has a limit on its steps), ask it to carry on. */
    const newApp = async () => (await api("GET", "/api/apps")).apps.find((a) => !before.has(a.id) && a.name === expertName) ?? null;
    while (turns < 5) {
      const made = await newApp();
      const doc = made ? (await api("GET", `/api/apps/${encodeURIComponent(made.id)}`)).definition : null;
      const done = doc && (doc.extensions["umf.app"].checks ?? []).length && (doc.extensions["umf.app"].samples?.identities ?? []).length && (doc.extensions["umf.ux"].shell?.navigation ?? []).length > 1;
      if (done) break;
      await composer.fill("Please carry on and finish everything that's still to do: navigation, sample data and people, trying it as each role, and the checks. Don't ask me anything.");
      await composer.press("Enter");
      turns++;
      await turn();
    }
    await shot("built");
    const reply = (await page.locator(".studio-chat .piq-conversation").innerText().catch(() => "")).slice(-4000);
    writeFileSync(join(out, "expert-reply.txt"), reply);
    const made = (await api("GET", "/api/apps")).apps.filter((a) => !before.has(a.id));
    appId = made.find((a) => a.name === expertName)?.id ?? made[0]?.id ?? null;
    must(working, "the assistant never started");
    must(appId, "the assistant did not create an app");
    return `${appId} in ${Math.round((Date.now() - t0) / 60000)} min, ${turns} turn${turns === 1 ? "" : "s"} (${turns - 1} "please carry on")`;
  });
  if (appId) {
    await step("What the App Expert built is valid UMF, and its checks pass", async () => {
      const v = await api("GET", `/api/apps/${encodeURIComponent(appId)}`);
      writeFileSync(join(out, "expert.umf.json"), JSON.stringify(v.definition, null, 2));
      must(v.verdict.valid && v.verdict.renderable, `not valid: ${v.verdict.errors.map((e) => e.message).join("; ")}`);
      const r = await api("POST", `/api/apps/${encodeURIComponent(appId)}/checks`, {});
      writeFileSync(join(out, "expert-checks.json"), JSON.stringify(r, null, 2));
      for (const c of r.checks) console.log(`  ${c.ok ? "ok  " : "FAIL"} ${c.title}${c.ok ? "" : `: ${c.steps.at(-1).message}`}`);
      const s = v.summary;
      must(r.ran > 0, "it wrote no checks");
      must(r.failed === 0, `${r.failed} of ${r.ran} of its checks fail (${s.records.length} records, ${s.actions.length} actions, ${s.screens.length} screens)`);
      return `${s.records.length} records, ${s.actions.length} actions, ${s.screens.length} screens, ${s.roles.length} roles; ${v.history.length - 1} versions; checks ${r.passed}/${r.ran}`;
    });
  }
  clearInterval(refresh);
  await browser.close();
}
