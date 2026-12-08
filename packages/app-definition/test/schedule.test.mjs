import { test } from "node:test";
import assert from "node:assert/strict";
import { describeWhen, dueFiring, firingsBetween, nextFirings, parseWhen, validTimeZone } from "../src/schedule.mjs";

const at = (iso) => Date.parse(iso);
const iso = (ms) => new Date(ms).toISOString();

test("cron fires on the wall clock of its zone", () => {
  // Fridays at 16:00 in New York (EST, UTC-5, in December).
  const next = nextFirings("0 16 * * 5", "America/New_York", at("2026-12-07T00:00:00Z"), 2).map(iso);
  assert.deepEqual(next, ["2026-12-11T21:00:00.000Z", "2026-12-18T21:00:00.000Z"]);
});

test("cron lists, ranges and steps", () => {
  const got = firingsBetween("*/30 9-10 * * 1-5", "UTC", at("2026-12-07T08:59:00Z"), at("2026-12-07T11:00:00Z")).map(iso);
  assert.deepEqual(got, ["2026-12-07T09:00:00.000Z", "2026-12-07T09:30:00.000Z", "2026-12-07T10:00:00.000Z", "2026-12-07T10:30:00.000Z"]);
  // Weekends never fire.
  assert.deepEqual(firingsBetween("0 9 * * 1-5", "UTC", at("2026-12-12T00:00:00Z"), at("2026-12-13T23:59:00Z")), []);
});

test("day of month and day of week both restricted means either", () => {
  const got = firingsBetween("0 12 1 * 1", "UTC", at("2026-11-29T00:00:00Z"), at("2026-12-08T00:00:00Z")).map(iso);
  // Monday 30 Nov, Tuesday 1 Dec (the 1st), Monday 7 Dec.
  assert.deepEqual(got, ["2026-11-30T12:00:00.000Z", "2026-12-01T12:00:00.000Z", "2026-12-07T12:00:00.000Z"]);
});

test("a time that does not exist does not fire; a repeated hour fires once", () => {
  // 8 March 2026: New York springs forward at 02:00, so 02:30 does not exist.
  assert.deepEqual(firingsBetween("30 2 * * *", "America/New_York", at("2026-03-08T00:00:00Z"), at("2026-03-08T12:00:00Z")), []);
  // 1 November 2026: 01:30 happens twice; it fires once.
  assert.equal(firingsBetween("30 1 * * *", "America/New_York", at("2026-11-01T00:00:00Z"), at("2026-11-01T12:00:00Z")).length, 1);
  // The day after a short day still fires at midnight.
  assert.deepEqual(firingsBetween("0 0 * * *", "America/New_York", at("2026-03-08T05:00:00Z"), at("2026-03-09T05:00:00Z")).map(iso), ["2026-03-09T04:00:00.000Z"]);
});

test("repeating intervals", () => {
  const got = firingsBetween("R/2026-12-07T09:00:00-05:00/PT15M", "UTC", at("2026-12-07T14:00:00Z"), at("2026-12-07T14:31:00Z")).map(iso);
  assert.deepEqual(got, ["2026-12-07T14:15:00.000Z", "2026-12-07T14:30:00.000Z"]);
  assert.equal(firingsBetween("R2/2026-12-07T00:00:00Z/P1D", "UTC", at("2026-12-01T00:00:00Z"), at("2026-12-31T00:00:00Z")).length, 2);
  assert.throws(() => parseWhen("R/2026-12-07T09:00:00Z/PT30S"), /at most once a minute/);
  assert.throws(() => parseWhen("R/2026-12-07T09:00:00/PT15M"), /offset/);
  assert.throws(() => parseWhen("R/2026-12-07T09:00:00Z/P1M"), /duration/);
});

test("refusals are in plain words", () => {
  assert.throws(() => parseWhen("0 16 * * FRI"), /names such as MON are not allowed/);
  assert.throws(() => parseWhen("0 16 * *"), /five fields/);
  assert.throws(() => parseWhen("60 * * * *"), /outside 0 to 59/);
  assert.equal(validTimeZone("America/New_York"), true);
  assert.equal(validTimeZone("Mars/Olympus"), false);
});

test("catch-up: none skips what was missed, latest fires it once", () => {
  const since = at("2026-12-07T00:00:00Z");
  const now = at("2026-12-07T12:00:20Z");
  assert.equal(dueFiring("0 * * * *", "UTC", "none", since, now), at("2026-12-07T12:00:00Z"));
  assert.equal(dueFiring("0 9 * * *", "UTC", "none", since, now), null);
  assert.equal(dueFiring("0 9 * * *", "UTC", "latest", since, now), at("2026-12-07T09:00:00Z"));
  assert.equal(dueFiring("0 9 * * *", "UTC", "latest", at("2026-12-07T09:00:00Z"), now), null);
});

test("described for people", () => {
  assert.equal(describeWhen("0 16 * * 5", "America/New_York"), "every Friday at 16:00 (America/New_York)");
  assert.equal(describeWhen("0 9 * * 1-5", "UTC"), "every weekday at 09:00 (UTC)");
  assert.equal(describeWhen("R/2026-12-07T09:00:00Z/PT15M", "UTC"), "every 15 minutes from 2026-12-07 09:00 UTC");
});
