/* Get it ready for people: three plain steps (it works, who can use it,
   publish); the first not done is the one to do now, the ones after it wait. */
import test from "node:test";
import assert from "node:assert/strict";
import { readySteps, sharedWith, type ReadyInput } from "../src/ready.ts";

const base: ReadyInput = {
  problems: 0,
  checks: { ran: 14, passed: 14, failed: 0 },
  sharedWith: "",
  services: { ready: true, missing: [] },
  blocked: [],
  version: 25,
  latest: null,
  upToDate: false,
  first: true,
};
const states = (r: ReadyInput) => readySteps(r).map((s) => `${s.id}:${s.state}`).join(" ");

test("a working draft nobody else can use asks who can use it, and publish waits", () => {
  assert.equal(states(base), "works:done who:now publish:later");
  const [works, who, publish] = readySteps(base);
  assert.equal(works.says, "14 of 14 checks pass on the sample people.");
  assert.match(who.says, /^Pick people or groups/);
  assert.match(publish.says, /Their data starts empty/);
});

test("failing checks or problems come first", () => {
  const failing = { ...base, checks: { ran: 14, passed: 12, failed: 2 }, blocked: ["2 of 14 checks fail: A; B"] };
  assert.equal(states(failing), "works:now who:later publish:later");
  assert.equal(readySteps(failing)[0].says, "12 of 14 checks pass on the sample people; 2 checks still fail.");
  assert.equal(readySteps(failing)[2].blocked, undefined, "step 1 already says the checks fail");
  assert.match(readySteps({ ...base, problems: 1 })[0].says, /^1 problem stops it from working/);
});

test("an app with no checks can go ahead, with a warning", () => {
  const none = readySteps({ ...base, checks: null });
  assert.equal(none[0].state, "done");
  assert.match(none[0].warn ?? "", /No checks prove its rules yet/);
});

test("once shared, publishing is the step, and says what stops it", () => {
  const shared = { ...base, sharedWith: "the Staff group", services: { ready: false, missing: ["Secret: Everhour key"] }, blocked: ["This host is missing what the app needs: Secret: Everhour key"] };
  assert.equal(states(shared), "works:done who:done publish:now");
  assert.deepEqual(readySteps(shared)[2].blocked, ["This host is missing what the app needs: Secret: Everhour key"]);
  assert.equal(readySteps(shared)[1].says, "Shared with the Staff group.");
});

test("after the first release, publishing keeps people's data; up to date, every step is done", () => {
  const later = { ...base, sharedWith: "ana@example.com", latest: { release: 2, version: 20 }, first: false };
  assert.match(readySteps(later)[2].says, /the data they already have is kept\. You can roll back to release 2\./);
  const live = { ...later, latest: { release: 3, version: 25 }, upToDate: true };
  assert.equal(states(live), "works:done who:done publish:done");
  assert.equal(readySteps(live)[2].says, "Release 3 is live: people use version 25.");
});

test("who it is shared with, in words", () => {
  assert.equal(sharedWith({ owner: "wes@example.com", editors: [], users: ["user:wes@example.com"] }), "");
  assert.equal(sharedWith({ owner: "wes@example.com", editors: ["user:ana@example.com"], users: ["group:staff", "everyone"] }, null, (id) => (id === "staff" ? "Staff" : id)),
    "ana@example.com, the Staff group and everyone in the organisation");
  assert.equal(sharedWith({ owner: "wes@example.com", editors: [], users: [], team: "t1" }, "Operations"), "its team, Operations");
});
