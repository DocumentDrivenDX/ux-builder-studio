/* Plan first, then build: the App Expert can show a plan from the catalog
   (a new app) and from an app (a bigger change), the plan changes nothing,
   and each apply-operations can name the plan step it builds. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { planShown, PLAN_INPUT } from "../src/rooms/plan.ts";

type Action = { id: string; name?: string; effect: string; input: { properties: Record<string, unknown>; required?: string[] } };
const manifest = JSON.parse(readFileSync(new URL("../src/agent/generated/oui-manifest.json", import.meta.url), "utf8")) as { surfaces: Array<{ id: string; actions: Action[] }> };
const action = (room: string, id: string) => manifest.surfaces.find((s) => s.id === room)?.actions.find((a) => a.id === id);

test("the plan can be shown from the catalog and from an app, and changes nothing", () => {
  for (const [room, id] of [["room:catalog", "catalog/action/propose-plan"], ["room:app", "app/action/propose-plan"]]) {
    const a = action(room, id);
    assert.ok(a, `${id} is in the OUI manifest`);
    assert.equal(a.effect, "view");
    assert.deepEqual(a.input.required, [...PLAN_INPUT.required]);
  }
});

test("each change can name the plan step it builds", () => {
  const apply = action("room:app", "app/action/apply-operations");
  assert.ok(apply);
  assert.ok("step" in apply.input.properties, "apply-operations takes a step");
  assert.ok(!(apply.input.required ?? []).includes("step"), "a small edit needs no step");
});

test("showing the plan tells the App Expert to ask before building, and how many steps there are", () => {
  const r = planShown({ title: "Time tracker", summary: "People log their week; leads approve it.", steps: [{ title: "Data" }, { title: "My week" }, { title: "Approvals" }] });
  assert.equal(r.ok, true);
  const data = (r as unknown as { data: { shown: boolean; steps: number; next: string } }).data;
  assert.equal(data.shown, true);
  assert.equal(data.steps, 3);
  assert.match(data.next, /Build it/);
  assert.match(data.next, /1 to 3/);
});
