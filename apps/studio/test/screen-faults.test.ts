/* A screen that can't show keeps the fault to itself. A record page whose row
   isn't there once the data arrives says so (it used to stop the whole page:
   React refused a render with fewer hooks than the one before), and a screen
   that throws shows an error in its place while the page around it goes on. */
import "../../../vendor/ux-builder/packages/ui/test/dom.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createElement as h, act } from "react";
import { createRoot } from "react-dom/client";
import { indexDefinition, memoryStore, readSnapshot } from "@ux-builder/app-definition";
// @ts-ignore fixture is plain JS
import { demoDefinition } from "../../../packages/app-definition/test/fixtures/demo.mjs";
import { AppBoundary, AppView } from "../../../packages/app-runtime/src/index.ts";

async function render(node: any) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el as any);
  await act(async () => { root.render(node); });
  // Let the snapshot land and the screen render with it.
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  return { el, root };
}

test("a record page whose row isn't there says so once the data arrives, and the page goes on", async () => {
  const doc: any = demoDefinition();
  const idx = indexDefinition(doc);
  const store = memoryStore(idx);
  const who = { id: "priya", name: "Priya Shah", roles: ["employee"], key: "u1" };
  const now = doc.extensions["umf.app"].samples.clock;
  const client: any = {
    identity: who,
    snapshot: async () => ({ ...(await readSnapshot(idx, store, who as any, { now })), revision: 0 }),
    run: async () => ({ ok: true }),
    subscribe: () => () => {},
  };
  const errors: string[] = [];
  const original = console.error;
  console.error = (...a: unknown[]) => { errors.push(a.map(String).join(" ")); };
  try {
    const { el, root } = await render(h(AppView, { definition: doc, client, location: { screen: "project", param: "no-such-project" }, onLocationChange: () => {} }));
    assert.match(el.textContent ?? "", /is not available/);
    assert.ok(!errors.some((e) => /fewer hooks|more hooks/i.test(e)), errors.join("\n"));
    await act(async () => { root.unmount(); });
  } finally {
    console.error = original;
  }
});

test("a screen that throws shows an error in its place, not a blank page", async () => {
  function Broken(): never { throw new Error("The screen broke"); }
  const original = console.error;
  console.error = () => {};
  try {
    const { el, root } = await render(h("div", null, h("p", null, "The studio"), h(AppBoundary, { what: "The app", children: h(Broken) })));
    assert.match(el.textContent ?? "", /The studio/);
    assert.match(el.textContent ?? "", /The app could not be shown/);
    assert.match(el.textContent ?? "", /The screen broke/);
    await act(async () => { root.unmount(); });
  } finally {
    console.error = original;
  }
});
