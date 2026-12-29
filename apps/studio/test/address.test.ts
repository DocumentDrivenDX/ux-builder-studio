/* Every screen has an address (packages/app-runtime/src/address.ts): what hrefOf writes, locationOf reads. */
import test from "node:test";
import assert from "node:assert/strict";
import { hrefOf } from "../../../packages/app-runtime/src/context.tsx";
import { locationOf } from "../../../packages/app-runtime/src/address.ts";

test("an address names the screen and its row, whatever the key", () => {
  for (const at of [{ screen: "home" }, { screen: "project", param: "p1" }, { screen: "project", param: "a/b c#ü%" }, { screen: "project", param: "" }]) assert.deepEqual(locationOf(hrefOf(at)), at);
});

test("no address, or a broken one, doesn't throw", () => {
  assert.equal(locationOf(""), null);
  assert.equal(locationOf("#"), null);
  assert.deepEqual(locationOf("#%E0%A4%A"), { screen: "%E0%A4%A" });
});
