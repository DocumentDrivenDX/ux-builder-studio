/* The home page opens on the App Expert: a greeting, a line on what needs the
   builder, and a row per app that wants something, worst first. Where the App
   Expert sits follows the page: the middle of the home page for a builder,
   beside every other page. */
import test from "node:test";
import assert from "node:assert/strict";
import { greeting, needsYou, summaryLine } from "../src/home.ts";
import type { AppStatus } from "../src/status-strip.ts";

// presentation.tsx imports React components; its rule is a pure function.
const { placeFor } = await import("../src/agent/presentation.tsx");

const live: AppStatus = {
  version: 4, renderable: true, problems: 0, warnings: 0,
  checks: { ran: 3, passed: 3, failed: 0 },
  services: { ready: true, missing: [] },
  release: { release: 2, version: 4, at: "2026-01-01T00:00:00Z" }, upToDate: true,
  sharing: { shared: true, principals: 2, team: false },
  people: 5,
};

test("the greeting uses the first name and the time of day", () => {
  assert.equal(greeting("Alex Morgan", 9), "Good morning, Alex.");
  assert.equal(greeting("Alex", 14), "Good afternoon, Alex.");
  assert.equal(greeting("Alex", 20), "Good evening, Alex.");
  assert.equal(greeting("", 9), "Good morning.");
});

test("an app live and up to date needs nobody; the others say their next step, worst first", () => {
  const items = needsYou([
    { id: "a", name: "Time", status: live, share: true },
    { id: "b", name: "Requests", status: { ...live, release: null, upToDate: false, sharing: { shared: false, principals: 0, team: false } }, share: true },
    { id: "c", name: "School", status: { ...live, checks: { ran: 3, passed: 2, failed: 1 } }, share: true },
  ]);
  assert.deepEqual(items.map((i) => [i.appId, i.go, i.tone]), [["c", "rules", "bad"], ["b", "ready", "neutral"]]);
  assert.equal(items[0].ask, "Help me with School: fix the failing check.");
  assert.equal(summaryLine(items, 3), "2 apps need you: 1 has something to fix, and 1 is ready to share or publish.");
  assert.equal(summaryLine([], 3), "Your 3 apps are live and up to date. What would you like to make or change?");
  assert.match(summaryLine([], 0), /^Describe an app/);
});

test("the App Expert is in the middle of the home page for a builder, and beside every other page", () => {
  assert.equal(placeFor("/", true, "middle"), "hero");
  assert.equal(placeFor("/apps/time", true, "middle"), "side");
  assert.equal(placeFor("/", true, "side"), "side");
  assert.equal(placeFor("/", false, "middle"), "side");
});
