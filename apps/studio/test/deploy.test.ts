/* What the deploy script (scripts/deploy-databricks.mjs) refuses, with a
   stand-in for the Databricks command line: an app that lacks a resource or a
   user authorization scope is refused by name, before anything in the
   workspace is changed. And databricks.yml declares what the script asks for. */

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/deploy-databricks.mjs", import.meta.url));
const RESOURCES = ["sql-warehouse", "postgres", "model", "files"];
/* What databricks.yml asks for of each: the least the studio works with (deploy/databricks/app.yaml says what for). */
const ASKS: Record<string, string[]> = {
  "sql-warehouse": ["sql_warehouse:", 'id: "${var.warehouse_id}"', "permission: CAN_USE"],
  postgres: ["postgres:", 'branch: "${var.lakebase_branch}"', 'database: "${var.lakebase_database}"', "permission: CAN_CONNECT_AND_CREATE"],
  model: ["serving_endpoint:", 'name: "${var.serving_endpoint}"', "permission: CAN_QUERY"],
  files: ["uc_securable:", "securable_type: VOLUME", 'securable_full_name: "${var.files_volume}"', "permission: WRITE_VOLUME"],
};
const SCOPES = ["sql", "catalog.catalogs:read", "catalog.schemas:read", "catalog.tables:read", "serving.serving-endpoints"];

/* Run the deploy against an app with these resources and scopes. The stand-in
   answers `apps get` and fails every other command, so a deploy that is not
   refused ends there too, with its calls kept. */
function deploy(resources: string[], scopes: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "studio-deploy-"));
  try {
    const app = { name: "studio-test", url: "https://studio.example", resources: resources.map((name) => ({ name })), effective_user_api_scopes: scopes };
    writeFileSync(join(dir, "app.json"), JSON.stringify(app));
    const cli = join(dir, "databricks");
    writeFileSync(cli, `#!/bin/sh\necho "$*" >> "${dir}/calls"\n[ "$1 $2" = "apps get" ] || exit 9\ncat "${dir}/app.json"\n`);
    chmodSync(cli, 0o755);
    const r = spawnSync(process.execPath, [SCRIPT], {
      encoding: "utf8", timeout: 60_000,
      env: { PATH: `${dir}${delimiter}${process.env.PATH}`, HOME: dir, STUDIO_DATABRICKS_APP: "studio-test" },
    });
    return { status: r.status, said: r.stderr, calls: existsSync(join(dir, "calls")) ? readFileSync(join(dir, "calls"), "utf8").trim().split("\n") : [] };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a deploy to an app that lacks a resource or a scope names it and changes nothing", () => {
  const refusals: Array<[string, string[], string[]]> = [
    ...RESOURCES.map((r): [string, string[], string[]] => [r, RESOURCES.filter((x) => x !== r), SCOPES]),
    ...SCOPES.map((s): [string, string[], string[]] => [s, RESOURCES, SCOPES.filter((x) => x !== s)]),
  ];
  for (const [lacking, resources, scopes] of refusals) {
    const r = deploy(resources, scopes);
    assert.notEqual(r.status, 0, lacking);
    assert.match(r.said, new RegExp(`lacks (resource|user authorization scope)\\(s\\) ${lacking.replace(/\./g, "\\.")}(:|\\n)`));
    assert.deepEqual(r.calls, ["apps get studio-test -o json"], `${lacking}: nothing else was asked of the workspace`);
  }
});

test("databricks.yml declares every resource and scope the deploy asks for, with the permission each needs, and no more", () => {
  const yml = readFileSync(new URL("../../../databricks.yml", import.meta.url), "utf8");
  const part = (from: RegExp) => yml.split(from)[1].split(/\n {0,6}\S/)[0];
  assert.deepEqual([...part(/\n {6}user_api_scopes:/).matchAll(/^ {8}- (\S+)$/gm)].map((m) => m[1]), SCOPES);
  const declared = part(/\n {6}resources:/).split(/^ {8}- name: /m).slice(1).map((r) => r.split("\n").map((l) => l.trim()).filter(Boolean));
  assert.deepEqual(Object.fromEntries(declared.map(([name, ...asks]) => [name, asks])), ASKS);
});
