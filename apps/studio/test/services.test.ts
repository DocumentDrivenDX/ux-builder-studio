/* Ready-made connections to well-known services (useService): each one is
   valid UMF as it comes, its operations run on sample data, the app's own
   values (which repositories, whose login, which dates) go where they belong,
   and a value an operation can't do without must be given. */
process.env.STUDIO_PG_MEMORY = "1";
import test from "node:test";
import assert from "node:assert/strict";
import { apply, connectorHandlers, describeServices, indexDefinition, memoryStore, readSnapshot, runAction, SERVICES } from "@ux-builder/app-definition";
import { starterDefinition } from "../server/apps.ts";
import { validateDefinition } from "../server/umf.ts";

const v = (n: string) => ({ var: n });
const ada = { id: "ada", name: "Ada", email: "ada@example.com", roles: ["member"], key: "p-ada" };

function base() {
  let doc: any = starterDefinition({ id: "app.services-test", name: "Activity" });
  const ops: Array<[string, any]> = [
    ["addRecord", { id: "person", title: "Person", fields: [{ name: "name" }, { name: "email", type: "email" }, { name: "github_login", required: false }] }],
    ["addRecord", { id: "repository", title: "Repository", fields: [{ name: "full_name" }, { name: "tracked", type: "boolean", required: false }] }],
    ["addRecord", { id: "activity", title: "Activity", fields: [{ name: "source" }, { name: "repo", required: false }, { name: "title" }, { name: "url", required: false }, { name: "day", type: "date" }] }],
    ["setSamples", { record: "person", rows: [{ id: "p-ada", name: "Ada", email: "ada@example.com", github_login: "sample-dev" }] }],
    ["setSamples", { record: "repository", rows: [{ id: "r11", full_name: "acme/web", tracked: true }, { id: "r12", full_name: "acme/api", tracked: false }] }],
    ["setIdentities", { identities: [ada], clock: "2026-12-09T12:00:00Z" }],
  ];
  for (const [op, args] of ops) doc = apply(doc, op, args);
  return doc;
}

test("every ready-made service is valid UMF as it comes, with each of its sign-ins", async () => {
  for (const [id, s] of Object.entries(SERVICES) as Array<[string, any]>) {
    for (const signIn of ["person", "app"].filter((k) => s[k])) {
      const values: Record<string, unknown> = {};
      if (s.values.login) values.login = v("user.row.github_login");
      if (s.values.repos) values.repos = { map: [{ rows: ["repository", v("row.tracked")] }, v("row.full_name")] };
      if (s.values.site) values.site = "site-1";
      const doc = apply(base(), "useService", { service: id, signIn, values });
      const verdict = await validateDefinition(doc);
      assert.deepEqual(verdict.errors.map((e: any) => `${id}/${signIn}: ${e.code} ${e.path} ${e.message}`), []);
    }
  }
  assert.equal(describeServices().length, Object.keys(SERVICES).length);
});

test("a person's GitHub commits in the repositories they chose come in on sample data, knowing their repository", async () => {
  let doc = apply(base(), "useService", { service: "github", values: { login: v("user.row.github_login"), repos: { map: [{ rows: ["repository", v("row.tracked")] }, v("row.full_name")] } } });
  const c = doc.extensions["umf.connect"].connections.find((x: any) => x.id === "github");
  assert.equal(c.auth.kind, "oauth2-user");
  assert.deepEqual(doc.extensions["umf.connect"].secrets.map((s: any) => s.id).sort(), ["github-client-id", "github-client-secret"]);
  doc = apply(doc, "putImport", { id: "commits", connection: "github", operation: "commits", record: "activity", key: "id", map: {
    id: { cat: ["gh-", v("item.sha")] }, source: "GitHub commit", repo: v("each"), title: { first: [{ split: [v("item.commit.message"), "\n"] }] }, url: v("item.html_url"), day: { date: v("item.commit.author.date") },
  } });
  doc = apply(doc, "addConnectorAction", { id: "bring-commits", name: "Bring in my commits", record: "activity", run: "import:commits", roles: ["member"] });
  const verdict = await validateDefinition(doc);
  assert.deepEqual(verdict.errors.map((e: any) => `${e.code} ${e.path} ${e.message}`), []);
  const idx = indexDefinition(doc);
  const store = memoryStore(idx);
  const r: any = await runAction(idx, store, ada, "bring-commits", {}, { handlers: connectorHandlers({ mode: "sample" }) });
  assert.equal(r.ok, true, JSON.stringify(r));
  const rows = (await readSnapshot(idx, store, ada)).records.activity;
  assert.deepEqual(rows.map((x: any) => [x.repo, x.title, x.day]), [["acme/web", "Add the export button to the report page", "2026-12-08"], ["acme/web", "Fix the totals when a week spans two months", "2026-12-09"]], "called once, for the one tracked repository");
});

test("a value an operation can't do without must be given, and only operations the service has", () => {
  assert.throws(() => apply(base(), "useService", { service: "github", values: { repos: [] } }), /needs values\.login/);
  const doc = apply(base(), "useService", { service: "github", operations: ["me", "repositories"] });
  assert.deepEqual(doc.extensions["umf.connect"].connections[0].operations.map((o: any) => o.id), ["me", "repositories"]);
  assert.throws(() => apply(base(), "useService", { service: "github", operations: ["deploy"] }), /no operation deploy/);
  assert.throws(() => apply(base(), "useService", { service: "myspace" }), /no ready-made service/);
  assert.throws(() => apply(base(), "useService", { service: "linear", signIn: "app" }), /no app sign-in/);
});

test("the GitHub App installed in the organisation signs in as itself, and a self-managed GitLab signs in on its own host", () => {
  const gh = apply(base(), "useService", { service: "github", signIn: "app", id: "github-org", operations: ["repositories"] });
  const c = gh.extensions["umf.connect"].connections[0];
  assert.equal(c.auth.kind, "jwt-exchange");
  assert.equal(c.operations[0].path, "/installation/repositories");
  const gl = apply(base(), "useService", { service: "gitlab", baseUrl: "https://gitlab.example.com/api/v4" });
  const g = gl.extensions["umf.connect"].connections[0];
  assert.equal(g.baseUrl, "https://gitlab.example.com/api/v4");
  assert.equal(g.auth.tokenUrl, "https://gitlab.example.com/oauth/token");
});
