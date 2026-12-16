/* The studio's own records (deploy/studio-records.mjs) on Batten's local host.

   The definition must be one Batten's local profile accepts. When Batten's local
   runtime is built (npm run batten:local -- --setup), the records are also run
   on a real Batten host, in a store of their own, and used as the studio uses
   them (src/batten.ts): a person signs in through Batten's local session and
   notes a gap; the host records who noted it and when, whatever the page
   sends; only builders read gaps. The organisation's admins and teams are
   changed as the account page changes them, and read as the studio server
   reads them (server/records.ts), with the host's own rules. */

import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { exportBytes } from "@ux-builder/app-definition";
import { prepareLocalApp } from "../../../packages/app-definition/src/local-postgres-program.mjs";
import { STUDIO_PEOPLE, studioRecords } from "../deploy/studio-records.mjs";
import { battenRecordsHost } from "../server/records.ts";
import { shareAs } from "./records-memory.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const RUNTIME = join(ROOT, "vendor/batten/.cache/approval-runtime/bin/batten");
const runnable = existsSync(RUNTIME) && spawnSync("sh", ["-c", "command -v bun"]).status === 0;

test("the studio's records are an app Batten's local host can run", () => {
  const prepared = prepareLocalApp(exportBytes(studioRecords()));
  assert.deepEqual(prepared.actors.map((a: any) => a.id).sort(), STUDIO_PEOPLE.map((p) => p.id).sort());
});

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = createServer().listen(0, "127.0.0.1", () => {
    const port = (s.address() as { port: number }).port;
    s.close(() => resolve(port));
  }).on("error", reject);
});

test("on a running Batten host: gaps record who and when; admins, teams, app sharing, notices, pauses and channels follow the host's rules", { skip: runnable ? false : "Batten's local runtime isn't built (npm run batten:local -- --setup)", timeout: 300_000 }, async () => {
  const port = await freePort();
  const stores = mkdtempSync(join(tmpdir(), "studio-records-"));
  const host = spawn(process.execPath, [join(ROOT, "scripts/batten-local.mjs"), "--studio", "--port", String(port)], {
    env: { ...process.env, STUDIO_BATTEN_STORES: stores },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let errors = "";
  host.stderr.on("data", (d) => { errors += d; });
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let up = false; !up;) {
      if (host.exitCode !== null) assert.fail(`the Batten host stopped: ${errors}`);
      up = await fetch(`${base}/api/session`).then((r) => r.ok, () => false);
      if (!up) await new Promise((r) => setTimeout(r, 500));
    }
    const as = async (person: string) => {
      const res = await fetch(`${base}/api/local-session`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ actor: person }) });
      assert.equal(res.status, 200, `signing in ${person}`);
      const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      return async (op: string, inputs: Record<string, unknown>) => {
        const r = await fetch(`${base}/api/operations/${op}`, { method: "POST", headers: { "content-type": "application/json", origin: base, cookie }, body: JSON.stringify({ inputs, ...(op === "snapshot" ? {} : { key: crypto.randomUUID(), issued_at: new Date().toISOString() }) }) });
        return r.json() as Promise<any>;
      };
    };
    const gap = { need: "Send a weekly email", why: "Apps can't send email yet", service: "notify" };

    const casey = await as("casey");
    const before = Date.now();
    const noted = await casey("note-gap", { id: crypto.randomUUID(), ...gap });
    assert.equal(noted.status, "succeeded", JSON.stringify(noted));
    const forged = await casey("note-gap", { id: crypto.randomUUID(), ...gap, by: "alex.morgan@harborvale.example", at: "2020-01-01T00:00:00Z" });
    assert.equal(forged.status, "succeeded", JSON.stringify(forged));
    assert.equal((await casey("note-gap", { id: crypto.randomUUID(), need: "", why: "why" })).status, "precondition_failed");
    assert.deepEqual((await casey("snapshot", {})).result.records.gap, [], "a person who doesn't build sees no gaps");

    const owner = await as("owner");
    const seen = (await owner("snapshot", {})).result.records.gap;
    assert.deepEqual(seen.map((g: any) => g.by), ["casey.brooks@harborvale.example", "casey.brooks@harborvale.example"], "a 'by' the page sends is ignored");
    for (const g of seen) assert.ok(Date.parse(g.at) >= before - 1000 && Date.parse(g.at) <= Date.now() + 1000, `noted at ${g.at}: the host's clock, not the page's`);

    // The organisation's admins and teams, with Batten's rules (the same ones test/account-library.test.ts runs in memory).
    const records = battenRecordsHost(base);
    const code = async (person: string, action: string, inputs: Record<string, unknown>) => { const r = await records.run(person, action, inputs); return r.ok ? "ok" : r.code; };
    assert.equal(await code("casey", "create-team", { id: "nope", name: "Nope" }), "NOT_A_BUILDER");
    assert.equal(await code("priya", "create-team", { id: "lit", name: "Litigation tools" }), "ok");
    assert.equal(await code("priya", "add-team-member", { id: "m-sam", team: "lit", principal: "user:sam.okafor@harborvale.example", role: "builder" }), "ok");
    assert.equal(await code("priya", "add-team-member", { id: "m-corp", team: "lit", principal: "group:corporate", role: "member" }), "ok");
    assert.deepEqual((await records.snapshot("casey")).team.map((t: any) => t.id), ["lit"], "Casey is in it through the corporate group");
    assert.deepEqual((await records.snapshot("casey")).studio_admin, [], "only admins see who the admins are");
    const server = await records.snapshot("studio-server");
    assert.deepEqual([server.team.length, server.team_member.length, server.studio_admin.length], [1, 3, 2], "the studio server reads every team and admin");
    const mine = server.team_member.find((m: any) => m.role === "admin")!.id;
    assert.equal(await code("priya", "remove-team-member", { target: mine }), "TEAM_ADMIN_REQUIRED");
    assert.equal(await code("alex", "add-admin", { id: "partners", principal: "group:partners" }), "ok");
    assert.equal(await code("alex", "remove-admin", { target: "admins-builders" }), "ok");
    assert.equal(await code("sam", "change-team", { target: "lit", name: "Mine" }), "NOT_TEAM_ADMIN", "with the builder group no longer admins, Sam (a team builder) doesn't run the team");
    assert.equal(await code("priya", "change-team-member", { target: "m-sam", role: "admin" }), "ok");
    // Apps: the studio's server registers them; their owner shares them, as the share dialog does.
    assert.equal(await code("priya", "register-app", { id: "app.deadlines", owner: "priya.shah@harborvale.example" }), "denied", "only the studio's server registers an app");
    assert.equal(await code("studio-server", "register-app", { id: "app.deadlines", owner: "priya.shah@harborvale.example", team: "lit" }), "ok");
    assert.equal(await code("studio-server", "register-app", { id: "app.other", owner: "jordan.lee@harborvale.example", team: "no-such-team" }), "FOREIGN_KEY", "an app's team is a team the records have");
    assert.equal((await shareAs(records, "priya", "app.deadlines", { editors: ["group:finance"], users: ["everyone"], roles: { approver: ["user:casey.brooks@harborvale.example"] } })).ok, true);
    assert.equal((await shareAs(records, "casey", "app.deadlines", { users: [] }) as any).code, "NOT_OWNER");
    const shares = (await records.snapshot("studio-server")).app_share.map((r: any) => [r.as, r.role, r.principal]).sort();
    assert.deepEqual(shares, [["editor", null, "group:finance"], ["role", "approver", "user:casey.brooks@harborvale.example"], ["user", null, "everyone"]]);
    assert.equal((await shareAs(records, "priya", "app.deadlines", { users: [], roles: {} })).ok, true);
    assert.equal((await records.snapshot("studio-server")).app_share.length, 1, "only the editors are left");
    assert.equal(await code("sam", "remove-team", { target: "lit" }), "TEAM_IN_USE");
    assert.equal((await shareAs(records, "priya", "app.deadlines", { team: null })).ok, true);
    // Its notices, paused schedules and release channels, as the app's pages change them (src/app-records.ts):
    // those who may change the app (its owner, and Sam through the finance editors) post and pause; anyone dismisses for themselves.
    assert.equal(await code("priya", "post-notice", { id: "n1", app: "app.deadlines", tone: "warning", message: "Filing deadlines move to Friday", dismissible: true }), "ok");
    assert.equal(await code("jordan", "post-notice", { id: "n2", app: "app.deadlines", tone: "info", message: "Hi", dismissible: true }), "READ_ONLY");
    assert.equal(await code("priya", "post-notice", { id: "n3", app: "app.deadlines", tone: "info", message: "Later", starts_at: "2026-12-10T00:00:00Z", ends_at: "2026-12-09T00:00:00Z", dismissible: true }), "ENDS_BEFORE_START");
    assert.equal(await code("priya", "post-notice", { id: "n4", app: "app.deadlines", tone: "info", message: "Mine", source: "archive", dismissible: false }), "SOURCE_SERVER", "only the studio posts the archive notice");
    assert.equal(await code("priya", "change-notice", { target: "n1", title: "Deadlines" }), "ok");
    assert.equal(await code("sam", "dismiss-notice", { id: "d1", notice: "n1" }), "ok");
    assert.equal(await code("sam", "dismiss-notice", { id: "d2", notice: "n1" }), "DISMISSED");
    assert.equal(await code("sam", "pause-schedule", { id: "p1", app: "app.deadlines", schedule: "friday" }), "ok");
    assert.equal(await code("priya", "pause-schedule", { id: "p2", app: "app.deadlines", schedule: "friday" }), "PAUSED");
    assert.equal((await records.snapshot("studio-server")).schedule_pause[0].by, "sam.okafor@harborvale.example", "the host records who paused it");
    assert.equal(await code("priya", "register-release", { id: "app.deadlines:1", app: "app.deadlines", number: 1, version: 1, at: new Date().toISOString() }), "denied", "only the studio's server registers a release");
    assert.equal(await code("studio-server", "register-release", { id: "app.deadlines:1", app: "app.deadlines", number: 1, version: 1, at: new Date().toISOString() }), "ok");
    assert.equal(await code("priya", "put-channel", { id: "app.deadlines:ga", app: "app.deadlines", channel: "ga", number: 2 }), "RELEASE_NOT_FOUND");
    assert.equal(await code("priya", "put-channel", { id: "app.deadlines:ga", app: "app.deadlines", channel: "ga", number: 1 }), "ok");
    assert.equal(await code("priya", "add-release-group-member", { id: "g1", app: "app.deadlines", channel: "alpha", principal: "user:casey.brooks@harborvale.example" }), "ok");
    assert.equal(await code("studio-server", "unregister-app", { target: "app.deadlines" }), "ok");
    const gone = await records.snapshot("studio-server");
    for (const r of ["app_share", "app_notice", "notice_dismissal", "schedule_pause", "app_release", "release_channel", "release_group_member"]) assert.deepEqual(gone[r] ?? [], [], `${r} goes with the app`);

    // The App Expert's models: only the organisation's admins add them; their keys and addresses are never here.
    assert.equal(await code("casey", "add-expert-model", { id: "m1", label: "Opus", provider: "anthropic", model: "claude-opus-5-5" }), "NOT_ADMIN");
    assert.equal(await code("alex", "add-expert-model", { id: "m2", label: "Local", provider: "openai-compatible", model: "qwen" }), "ADDRESS_NEEDED");
    assert.equal(await code("alex", "add-expert-model", { id: "m1", label: "Opus", provider: "anthropic", model: "claude-opus-5-5" }), "ok");
    const model = (await records.snapshot("casey")).expert_model[0];
    assert.equal(model.added_by, "alex.morgan@harborvale.example");
    assert.equal(await code("casey", "rename-expert-model", { target: "m1", label: "Mine" }), "NOT_ADMIN");
    assert.equal(await code("alex", "rename-expert-model", { target: "m1", label: "Claude Opus" }), "ok");
    // Each person's own choices, seen only by them and the studio's server.
    assert.equal(await code("casey", "set-expert-preference", { id: "pc", working: "build-now", thoroughness: "quick", keep_going: true, model: "nope" }), "MODEL_UNKNOWN");
    assert.equal(await code("casey", "set-expert-preference", { id: "pc", working: "build-now", thoroughness: "quick", keep_going: true, model: "m1" }), "ok");
    assert.equal(await code("casey", "set-expert-preference", { id: "pc2", working: "plan-first", thoroughness: "quick", keep_going: false }), "PREFERENCE_EXISTS");
    assert.equal((await records.snapshot("casey")).expert_preference[0].person, "casey.brooks@harborvale.example");
    assert.deepEqual((await records.snapshot("alex")).expert_preference ?? [], [], "someone else's choices are not seen");
    assert.equal(await code("alex", "change-expert-preference", { target: "pc", working: "interview" }), "NOT_FOUND", "nor changed");
    assert.equal(await code("casey", "change-expert-preference", { target: "pc", working: "interview", model: "" }), "ok");
    assert.equal((await records.snapshot("studio-server")).expert_preference[0].working, "interview");

    assert.equal(await code("sam", "remove-team", { target: "lit" }), "ok", "a team admin removes it, with its members, in one transaction");
    assert.deepEqual((await records.snapshot("studio-server")).team_member, []);
  } finally {
    host.kill("SIGTERM");
    await new Promise((r) => host.once("exit", r));
    rmSync(stores, { recursive: true, force: true });
  }
});
