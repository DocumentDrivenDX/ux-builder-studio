/* The studio cites ux-builder's rules by id, in its validation messages and
   in what the App Expert is told; every id it cites must be one ux-builder's
   catalog has (at the commit the studio is pinned to). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "..", "..");
const catalog = new Set((JSON.parse(readFileSync(join(root, "vendor", "ux-builder", "guidelines", "rules.json"), "utf8")).rules as Array<{ id: string }>).map((r) => r.id));

test("every rule the app definition's checks cite is in ux-builder's catalog", () => {
  const source = readFileSync(join(root, "packages", "app-definition", "src", "semantics.mjs"), "utf8");
  const cited = [...source.matchAll(/"(?:error|warning)", "([a-z]+\.[a-z0-9-]+)"\)/g)].map((m) => m[1]);
  assert.ok(cited.length >= 5, "the checks cite rules");
  assert.deepEqual(cited.filter((id) => !catalog.has(id)), []);
});

test("the App Expert is given only rules in force", async () => {
  const { systemPrompt } = await import("../server/agent/knowledge.ts");
  const digest = systemPrompt().split("# Rules you follow")[1].split("\n# ")[0];
  const ids = [...digest.matchAll(/^- ([a-z]+\.[a-z0-9-]+) \(/gm)].map((m) => m[1]);
  assert.ok(ids.length > 10);
  assert.deepEqual(ids.filter((id) => !catalog.has(id)), []);
});

test("ux-builder chooses the App Expert's rules: every live one for a responsive web app, but those the studio or its runtime settles", async () => {
  const { rulesForApps } = await import("../server/agent/knowledge.ts");
  // @ts-ignore plain JS
  const { rulesFor } = await import("@ux-builder/ui/blueprint");
  const given = new Set(rulesForApps().map((r) => r.id));
  const left = (rulesFor({ context: "app", modalities: ["responsive-web"] }) as Array<{ id: string; status?: string }>).filter((r) => (!r.status || r.status === "live") && !given.has(r.id));
  assert.deepEqual([...new Set(left.map((r) => r.id.split(".")[0]))].sort(), ["blueprint", "journey", "pattern", "simplicity", "task", "theme"]);
  assert.ok(given.has("modal.unsaved-changes") && given.has("layout.panes-by-size") && given.has("consistency.same-kind"));
});
