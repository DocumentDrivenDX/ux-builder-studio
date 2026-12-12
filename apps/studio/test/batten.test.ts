/* The studio speaks Batten's vocabularies, as Batten publishes them (the
   vendor/batten submodule): its host profiles and its own needs are Batten
   documents UMF validates, and every app's needs become a batten.application
   document whose requirements name capabilities in Batten's service inventory
   and whose settings pass each capability's own settings schema. */

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import { battenApplication, battenRequirements, BATTEN_REQUIREMENTS, exportBytes } from "@ux-builder/app-definition";
import { battenServices, capability } from "../server/batten.ts";
import { validateBattenDocument } from "../server/umf.ts";

const studio = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const repo = join(studio, "..", "..");
const batten = join(repo, "vendor", "batten");
const read = (path: string) => readFileSync(path, "utf8");
const json = (path: string) => JSON.parse(read(path));
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

const studioApplication = join(studio, "deploy", "studio.application.umf.json");
const hosts = ["local", "databricks"].map((name) => ({ name, path: join(studio, "deploy", "hosts", `${name}.host.umf.json`) }));

/* An app with something of everything the studio turns into Batten requirements. */
function everythingApp() {
  const doc = json(join(repo, "examples", "apps", "timesheets.umf.json"));
  doc.extensions["umf.app"].sources = [{ id: "clients_crm", record: { module: "app", element: "client" }, asset: "main.crm.clients", access: "read", columns: { name: "client_name" } }];
  doc.extensions["umf.connect"] = {
    secrets: [{ id: "everhour_key", title: "Everhour API key" }, { id: "slack_hook", title: "Slack webhook", required: false }],
    connections: [
      { id: "everhour", title: "Everhour", baseUrl: "https://api.everhour.com", auth: { kind: "api-key", in: "header", name: "X-Api-Key", secret: "everhour_key" }, timeoutMs: 10000, operations: [{ id: "list", method: "GET", path: "/team/time" }, { id: "add", method: "POST", path: "/time" }] },
      { id: "slack", title: "Slack", baseUrl: { secret: "slack_hook" }, auth: { kind: "none" }, operations: [{ id: "post", method: "POST", path: "" }] },
    ],
  };
  return doc;
}

/* Batten's settings schema for one capability, ready for Ajv (the egress schema refers to the secrets one by file name). */
function settingsValidator(interfaceId: string) {
  const service = capability(interfaceId);
  assert.ok(service?.settings_schema, `${interfaceId} has a settings schema in Batten's inventory`);
  const secrets = json(join(batten, "docs/helix/02-design/schemas/secrets.schema.json"));
  return new Ajv2020({ strict: false }).compile(inlineRefs(json(join(batten, service.settings_schema)), secrets));
}
/* Replace {"$ref": "secrets.schema.json#/..."} with the referenced definition. */
function inlineRefs(node: any, secrets: any, inSecrets = false): any {
  if (Array.isArray(node)) return node.map((n) => inlineRefs(n, secrets, inSecrets));
  if (!node || typeof node !== "object") return node;
  const ref = typeof node.$ref === "string" ? node.$ref : "";
  if (ref.startsWith("secrets.schema.json#/$defs/") || (inSecrets && ref.startsWith("#/$defs/"))) return inlineRefs(secrets.$defs[ref.split("/").pop()!], secrets, true);
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, inlineRefs(v, secrets, inSecrets)]));
}

test("every interface the studio declares is a capability in Batten's inventory", () => {
  const capabilities = new Set(battenServices().filter((s) => s.kind === "capability").map((s) => s.interface?.id));
  for (const [id, r] of Object.entries(BATTEN_REQUIREMENTS as Record<string, { interface: { id: string; version: string } }>)) {
    assert.ok(capabilities.has(r.interface.id), `${id}: ${r.interface.id} is not in Batten's inventory`);
    assert.equal(capability(r.interface.id)?.interface?.version, r.interface.version, `${id}: Batten's major version`);
  }
  for (const r of json(studioApplication).extensions["batten.application"].requires) {
    assert.ok(capabilities.has(r.interface.id), r.interface.id);
    if (!r.settings) continue;
    const valid = settingsValidator(r.interface.id);
    assert.ok(valid(r.settings[r.id]), `the studio's ${r.id} settings fail Batten's schema: ${JSON.stringify(valid.errors)}`);
  }
});

test("the studio's own application and host documents are valid Batten documents", async () => {
  for (const path of [studioApplication, ...hosts.map((h) => h.path)]) {
    const v = await validateBattenDocument(json(path));
    assert.equal(v.valid, true, `${path}: ${JSON.stringify(v.diagnostics)}`);
  }
});

test("each host binds what the studio requires, and nothing it doesn't ask for, and pins the studio's exact application bytes", () => {
  const pin = { id: "ux-builder-studio", sha256: sha256(read(studioApplication)) };
  const asks = json(studioApplication).extensions["batten.application"].requires;
  for (const h of hosts) {
    const host = json(h.path).extensions["batten.host"];
    const bound = host.bindings.map((b: any) => b.requirement);
    assert.deepEqual(asks.filter((r: any) => bound.includes(r.id) || r.required !== false).map((r: any) => r.id).sort(), bound.sort(), h.name);
    for (const b of host.bindings) assert.deepEqual(b.consumer, pin, `${h.name}/${b.requirement}: consumer is the studio's application document (update the pin after changing it)`);
  }
});

test("an app's needs become a batten.application document Batten's Databricks host can read", async () => {
  const doc = everythingApp();
  const { document, gaps } = battenApplication(doc, { version: "3", release: { id: doc.id, sha256: sha256(exportBytes(doc)) } });
  const app = document.extensions["batten.application"];
  assert.equal(app.kind, "application");
  assert.equal(app.id, document.id);
  assert.equal(app.sdk, "batten/0.1");
  assert.deepEqual(app.artifacts, [{ id: doc.id, sha256: sha256(exportBytes(doc)) }]);
  // The layout Batten's Databricks Apps host admits: relational app-data first, exactly; then one requirement per setting key.
  assert.deepEqual(app.requires[0], { id: "app-data", interface: { id: "batten.data.relational", version: "1" }, required: true });
  assert.deepEqual(app.requires.map((r: any) => r.id), ["app-data", "governed_data", "secrets", "connections"]);
  for (const r of app.requires.slice(1)) {
    assert.deepEqual(Object.keys(r).sort(), ["id", "interface", "required", "settings"]);
    assert.deepEqual(Object.keys(r.settings), [r.id], `${r.id}: its value is under settings.${r.id}`);
    const valid = settingsValidator(r.interface.id);
    assert.ok(valid(r.settings[r.id]), `${r.id} settings fail Batten's schema: ${JSON.stringify(valid.errors)}`);
  }
  const settings = Object.fromEntries(app.requires.slice(1).map((r: any) => [r.id, r.settings[r.id]]));
  assert.deepEqual(settings.governed_data.sources[0], { id: "clients-crm", table: "main.crm.clients", access: "read", columns: settings.governed_data.sources[0].columns });
  assert.ok(settings.governed_data.sources[0].columns.includes("client_name"), "catalog column names, not field names");
  assert.deepEqual(settings.secrets, [{ purpose: "everhour-key", description: "Everhour API key" }, { purpose: "slack-hook", description: "Slack webhook", required: false }]);
  assert.deepEqual(settings.connections, [{ id: "everhour", host: "api.everhour.com", methods: ["GET", "POST"], auth: { secret: { purpose: "everhour-key" } }, limits: { timeout_ms: 10000 } }]);
  // What Batten can't take yet is said, not dropped.
  const said = gaps.map((g: any) => g.what).join(" | ");
  assert.match(said, /connection Slack/, "a connection whose address is a secret");
  assert.match(said, /Imports, calls and catalog reads/);
  assert.match(said, /Roles given to groups/);
  const v = await validateBattenDocument(document);
  assert.equal(v.valid, true, JSON.stringify(v.diagnostics));
});

test("an app with only its own records needs only relational data", () => {
  const doc = json(join(repo, "examples", "apps", "timesheets.umf.json"));
  const { requires } = battenRequirements(doc);
  assert.deepEqual(requires, [{ id: "app-data", interface: { id: "batten.data.relational", version: "1" }, required: true }]);
});

test("the services the studio offers are Batten's capabilities, and what apps built here use is in Batten's inventory", async () => {
  const { BATTEN_BUILDS_WITH } = await import("@ux-builder/app-definition");
  const { serviceCatalog } = await import("../server/services.ts");
  const { BATTEN_SOURCE } = await import("../server/batten.ts");
  // Links point at the branch the submodule follows.
  const branch = /\[submodule "vendor\/batten"\][^[]*?branch = (\S+)/.exec(read(join(repo, ".gitmodules")))?.[1];
  assert.equal(BATTEN_SOURCE.branch, branch, "BATTEN_SOURCE.branch is the branch .gitmodules gives vendor/batten");
  const builds = BATTEN_BUILDS_WITH as Array<{ interface: string; requirement: string | null }>;
  for (const b of builds) {
    const c = capability(b.interface);
    assert.ok(c, `${b.interface} is a capability in Batten's inventory`);
    if (b.requirement) assert.equal((BATTEN_REQUIREMENTS as any)[b.requirement]?.interface.id, b.interface, `${b.requirement} is the requirement for ${b.interface}`);
  }
  const catalog = serviceCatalog();
  const capabilities = battenServices().filter((s) => s.kind === "capability");
  assert.deepEqual(catalog.services.map((s) => s.id).sort(), capabilities.map((s) => s.id).sort(), "every capability in the inventory, and only those");
  const order = catalog.services.map((s) => s.use);
  assert.deepEqual(order, [...order].sort((a, b) => ["apps", "studio", "not-yet"].indexOf(a) - ["apps", "studio", "not-yet"].indexOf(b)), "apps' services first, then the studio's own, then the rest");
  assert.deepEqual(catalog.services.filter((s) => s.use === "apps").map((s) => s.interface?.id).sort(), builds.map((b) => b.interface).sort());
  // On this (local) host, every service an app can use has a provider, and the studio's own needs are bound.
  for (const s of catalog.services.filter((x) => x.use !== "not-yet")) assert.ok(s.provider, `${s.id} has a provider on ${catalog.host.id}`);
  const relational = catalog.services.find((s) => s.interface?.id === "batten.data.relational")!;
  assert.equal(relational.title, "Relational data");
  assert.match(relational.links.contract ?? "", new RegExp(`^${BATTEN_SOURCE.repository}/blob/${branch}/docs/`));
  assert.equal(catalog.services.find((s) => s.id === "ai-model")?.title, "AI model");
});

test("the App Expert knows every Batten service: those it builds with, through which operations, and those the studio can't build with yet", async () => {
  const { BATTEN_BUILDS_WITH, OPERATION_SCHEMAS } = await import("@ux-builder/app-definition");
  const { systemPrompt } = await import("../server/agent/knowledge.ts");
  const { serviceTitle } = await import("../server/services.ts");
  const prompt = systemPrompt();
  const section = prompt.split("# Platform services")[1].split("\n# ")[0];
  const [usable, rest] = section.split("Services Batten has that apps built here can't use yet:");
  const builds = BATTEN_BUILDS_WITH as Array<{ interface: string; build: string[] }>;
  for (const c of battenServices().filter((s) => s.kind === "capability")) {
    const line = `- ${serviceTitle(c.id)}`;
    const b = builds.find((x) => x.interface === c.interface?.id);
    assert.ok((b ? usable : rest).includes(line), `${c.id} is listed as ${b ? "usable" : "not yet"}`);
    assert.ok(!(b ? rest : usable).includes(`${line}:`) && !(b ? rest : usable).includes(`${line} (`), `${c.id} is listed once`);
    for (const op of b?.build ?? []) assert.ok(op in (OPERATION_SCHEMAS as object), `${c.id}: ${op} is an operation`);
  }
  assert.ok(!prompt.includes("Releases → Needs"), "secrets are set in the Services panel");
  assert.equal(systemPrompt(), prompt, "byte-stable");
});
