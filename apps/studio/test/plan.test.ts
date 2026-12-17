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

test("a plan says what was asked for and what can't be built, and the App Expert is told to say so and note the gaps", () => {
  const asked = PLAN_INPUT.properties.asked;
  assert.ok((PLAN_INPUT.required as readonly string[]).includes("asked"), "every plan maps what was asked for");
  assert.deepEqual([...asked.items.properties.fit.enum], ["builds", "partly", "cannot"]);
  const plan = {
    title: "PulseReach", summary: "Sellers find warm introductions to target accounts.",
    asked: [
      { what: "FEAT-001 Weekly dashboard", fit: "builds" as const, how: "stats and lists on a Today screen" },
      { what: "FEAT-002 Screenshot intake", fit: "cannot" as const, how: "apps can't read text out of pictures", instead: "a CSV import of the same rows" },
      { what: "FEAT-010 Company research", fit: "partly" as const, how: "needs a connection to a search service; nobody has chosen one" },
    ],
    steps: [{ title: "Data" }, { title: "Today" }],
  };
  const data = (planShown(plan) as unknown as { data: { fit: Record<string, number>; next: string } }).data;
  assert.deepEqual(data.fit, { asked: 3, builds: 1, partly: 1, cannot: 1 });
  assert.match(data.next, /what can't be built here yet \(1\) and what only partly \(1\)/);
  assert.match(data.next, /note-studio-gap/);
  const none = (planShown({ ...plan, asked: [plan.asked[0]] }) as unknown as { data: { next: string } }).data;
  assert.doesNotMatch(none.next, /can't be built/, "nothing to flag when everything builds");
});
