/* What an app needs from its host, in Batten's terms: a batten.application
   document (Batten CONTRACT-014) whose requirements name capabilities in
   Batten's service inventory (docs/services.json) and whose settings follow
   each capability's settings schema. Batten owns all of these shapes; this
   module only fills them in from an app definition.

   The requirement layout is the one Batten's Databricks Apps host admits: the
   relational `app-data` requirement first, then one requirement per
   capability, named by its setting key, with its value under
   `settings.<key>` (batten.hosting.databricks._deployment).

   Whatever the app declares that Batten's interfaces can't express yet is
   returned as a gap, in plain words, rather than dropped or bent to fit.

   Pure: no I/O, no hashing (the caller pins the release bytes), so it runs in
   the browser and on the server alike. */

import { indexDefinition } from "./model.mjs";
import { isStepsAction, singleChange } from "./steps.mjs";

export const BATTEN_APPLICATION = "batten.application";
export const BATTEN_HOST = "batten.host";
export const BATTEN_ENVIRONMENT = "batten.environment";
export const BATTEN_VOCABULARY_VERSION = "0.1.0";
export const BATTEN_SDK = "batten/0.1";
export const UMF_CORE = "0.10.0";

/* Each requirement the studio can declare: its id (the setting key Batten's
   hosts use) and the capability interface in Batten's inventory. */
export const BATTEN_REQUIREMENTS = {
  "app-data": { interface: { id: "batten.data.relational", version: "1" }, title: "Relational data" },
  governed_data: { interface: { id: "batten.data.catalog", version: "1" }, title: "Governed data" },
  secrets: { interface: { id: "batten.secrets", version: "1" }, title: "Secrets" },
  connections: { interface: { id: "batten.network.egress", version: "1" }, title: "Network egress" },
  model: { interface: { id: "batten.model", version: "1" }, title: "AI model" },
  browser: { interface: { id: "batten.browser", version: "1" }, title: "Headless browser" },
  schedules: { interface: { id: "batten.jobs.schedules", version: "1" }, title: "Scheduled jobs" },
  channels: { interface: { id: "batten.notify", version: "1" }, title: "Notifications" },
};

/* The Batten capabilities an app built in the studio can use, and what in its
   definition makes it use each: `uses` says how a definition declares it, `add`
   how a person asks for it, `build` the operations that declare it.
   `requirement` is the requirement it becomes (null: the host provides it to
   every app, as Batten's identity is). Everything else in Batten's inventory,
   the studio does not build with yet. */
export const BATTEN_BUILDS_WITH = [
  { interface: "batten.data.relational", requirement: "app-data", uses: "The records the app keeps itself: the studio makes their tables", add: "Describe what the app keeps track of", build: ["addRecord", "addField", "addRelationship"] },
  { interface: "batten.data.catalog", requirement: "governed_data", uses: "Tables from the organisation's data catalog, read (or changed) as each person, never more than they may", add: "Make an app from a data catalog table, or ask the App Expert to use one", build: ["addSource", "setSourceAccess"] },
  { interface: "batten.identity", requirement: null, uses: "Who is signed in, and roles given to the organisation's groups", add: "Give a role to a group", build: ["addRole", "setRoleGroups"] },
  { interface: "batten.secrets", requirement: "secrets", uses: "Keys and tokens a connection signs in with, by purpose; values are set on the host, never in the app", add: "Connect to a service that needs a key", build: ["putSecret"] },
  { interface: "batten.network.egress", requirement: "connections", uses: "Calls to another service's API over https, only to that service's own host", add: "Ask the App Expert to connect to a service's API", build: ["putConnection", "putImport", "addConnectorAction"] },
  { interface: "batten.model", requirement: "model", uses: "AI steps inside the app: the host's AI model fills in fields (suggestions, summaries, labels) as an action asks, with typed answers checked before anything is written; one alias per step, within the host's budget", add: "Ask the App Expert for suggestions, summaries or sorting done by AI", build: ["putAsk", "addConnectorAction"] },
  { interface: "batten.jobs.schedules", requirement: "schedules", uses: "Actions the app runs on a clock (reminders, digests, nightly imports), as the app itself with one declared role, on its live data", add: "Ask the App Expert for a reminder or anything that should happen every day, week or hour", build: ["putSchedule"] },
  { interface: "batten.notify", requirement: "channels", uses: "Messages to people (email or chat) from the app's templates, sent by an action's notify step once its changes are saved", add: "Ask the App Expert to tell people when something happens, or to remind them", build: ["putChannel", "addAction"] },
];

/* Batten's identifiers for purposes, connections and sources. */
const BATTEN_ID = /^[a-z][a-z0-9-]{0,62}$/;
const BATTEN_TABLE = /^[A-Za-z0-9_]+\.[A-Za-z0-9_]+\.[A-Za-z0-9_]+$/;
const BATTEN_HOSTNAME = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

/** A studio id as a Batten id: the studio allows underscores, Batten doesn't. */
export const battenId = (id) => String(id).toLowerCase().replace(/_/g, "-");

const requirement = (id, settings) => ({
  id,
  interface: { ...BATTEN_REQUIREMENTS[id].interface },
  required: true,
  ...(settings === undefined ? {} : { settings: { [id]: settings } }),
});

/**
 * The app's requirements in Batten's terms, and what it can't express.
 * @param {object} doc the app's UMF document
 */
export function battenRequirements(doc) {
  const idx = indexDefinition(doc);
  const requires = [];
  const gaps = [];
  const gap = (what, why) => gaps.push({ what, why });
  const checkId = (kind, id) => {
    const b = battenId(id);
    if (!BATTEN_ID.test(b)) gap(`${kind} ${id}`, `Batten ids are lowercase letters, digits and hyphens, at most 63 characters; ${b} is not`);
    return b;
  };

  const own = [...idx.records.values()].filter((r) => !idx.sources.has(r.id));
  if (own.length) requires.push(requirement("app-data"));

  // Records whose rows live in the data catalog, read (or changed) as each person.
  const sources = [...idx.sources.values()];
  if (sources.length) {
    const list = sources.map((s) => {
      const record = [...idx.records.values()].find((r) => r.id === s.record?.element);
      const columns = (record?.fields ?? []).map((f) => s.columns?.[f.name] ?? f.name);
      if (!BATTEN_TABLE.test(s.asset)) gap(`catalog table ${s.asset}`, "Batten names a table catalog.schema.table with letters, digits and underscores only");
      return { id: checkId("catalog source", s.id), table: s.asset, access: s.access === "change" ? "write" : "read", ...(columns.length ? { columns } : {}) };
    });
    requires.push(requirement("governed_data", { sources: list }));
  }

  const connect = idx.connect ?? {};
  const secrets = connect.secrets ?? [];
  if (secrets.length) {
    requires.push(requirement("secrets", secrets.map((s) => ({
      purpose: checkId("secret", s.id),
      description: s.title,
      ...(s.required === false ? { required: false } : {}),
    }))));
  }

  const connections = connect.connections ?? [];
  const reachable = [];
  for (const c of connections) {
    if (typeof c.baseUrl !== "string") {
      gap(`connection ${c.title}`, "its address is kept as a secret (for example a webhook URL); Batten's egress declares the host it may reach, so the operator can approve it");
      continue;
    }
    const url = new URL(c.baseUrl);
    if (url.protocol !== "https:") gap(`connection ${c.title}`, "Batten's egress is https only");
    if (!BATTEN_HOSTNAME.test(url.hostname)) gap(`connection ${c.title}`, `Batten's egress needs a public host name, not ${url.hostname}`);
    if (c.auth?.kind === "oauth2-user") {
      gap(`connection ${c.title}`, "each person signs in with their own account (OAuth 2 authorization code); Batten keeps secrets per app, not each person's tokens, and has no sign-in flow to another service yet");
    }
    if (c.auth?.kind === "jwt-exchange") {
      gap(`connection ${c.title}`, "the app signs in as itself with a token it signs with its private key and trades at the service (an app installed in an organisation); Batten's egress has no such sign-in yet");
    }
    if ((c.operations ?? []).some((o) => o.paging || o.each)) {
      gap(`connection ${c.title}`, "an operation is called once per value (each) or reads its answer page by page (paging); Batten's egress makes one request per call");
    }
    if ((c.auth?.kind === "oauth2-client-credentials" || c.auth?.kind === "oauth2-user") && c.auth.tokenUrl && new URL(c.auth.tokenUrl).hostname !== url.hostname) {
      gap(`connection ${c.title}`, `it gets its token from another host (${new URL(c.auth.tokenUrl).hostname}); a Batten connection reaches one host`);
    }
    const methods = [...new Set((c.operations ?? []).map((o) => o.method))];
    reachable.push({
      id: checkId("connection", c.id),
      host: url.hostname,
      methods: methods.length ? methods : ["GET"],
      ...(c.auth?.secret ? { auth: { secret: { purpose: battenId(c.auth.secret) } } } : {}),
      ...(c.timeoutMs ? { limits: { timeout_ms: c.timeoutMs } } : {}),
    });
  }
  if (reachable.length) requires.push(requirement("connections", reachable));

  const asks = connect.asks ?? [];
  if (asks.length) {
    requires.push(requirement("model", { aliases: asks.map((a) => ({ id: checkId("AI step", a.id), purpose: a.title, structured: true, max_output_tokens: 4096 })) }));
  }

  const schedules = Array.isArray(idx.app.schedules) ? idx.app.schedules : [];
  if (schedules.length) {
    requires.push(requirement("schedules", schedules.map((x) => ({ id: checkId("schedule", x.id), function: checkId("action", x.action), when: x.when, timezone: x.timezone, catch_up: x.catch_up ?? "none" }))));
    gap(`Schedules (${schedules.map((x) => x.title ?? x.id).join(", ")})`, "they run as the app with the role each declares; a Batten host runs a schedule's function as its job subject (on Databricks a service principal), which must be given that role, and Batten doesn't build owner confirmation of a schedule yet (the studio's publishing is that confirmation)");
  }
  const channels = Array.isArray(idx.app.channels) ? idx.app.channels : [];
  if (channels.length) {
    requires.push(requirement("channels", channels.map((c) => ({ id: checkId("channel", c.id), kind: c.kind, templates: (c.templates ?? []).map((t) => checkId("template", t.id)) }))));
    gap(`Messages (${channels.map((c) => c.title ?? c.id).join(", ")})`, "in Batten the operator binds each template's text and a mail or chat backend; the app carries the text it proposes. Batten's Databricks host refuses notification channels until it has a durable send ledger, so there the messages would not be sent");
  }

  if (sources.length || connections.length || asks.length) {
    gap(`Imports, calls${asks.length ? ", AI steps" : ""} and catalog reads`, "the studio runs them declaratively; Batten's hosts reach these capabilities only from operator-supplied hooks until its declarative effects (CONTRACT-030, proposed) are built");
  }
  const stepped = [...idx.actions.values()].filter((a) => isStepsAction(a) && !singleChange(idx, a));
  if (stepped.length) {
    gap(`Actions carried out in steps (${stepped.map((a) => a.name).join(", ")})`, "they change several rows, or every row a condition keeps (umf.app action steps); Batten's local host runs them in one transaction (profile umf.app.local-postgres/2); the studio doesn't prepare its apps for Batten's Databricks host yet");
  }
  const dataSteps = Array.isArray(idx.app.dataSteps) ? idx.app.dataSteps : [];
  if (dataSteps.length) {
    gap(`Release data steps (${dataSteps.map((d) => d.name ?? d.id).join(", ")})`, "they change rows already in the live data once, in the release's migration transaction; this studio makes them, but Batten has no migration phases yet (its platform-assets gaps), so a Batten host would publish the release without them");
  }
  const grouped = [...idx.roles.values()].filter((r) => (r.groups ?? []).length);
  if (grouped.length) {
    gap(`Roles given to groups (${grouped.map((r) => r.title ?? r.id).join(", ")})`, "a Batten environment can name groups, but Batten's Databricks host admits only users it lists one by one; group claims are not built");
  }
  return { requires, gaps };
}

/**
 * The app's needs as a batten.application UMF document.
 * @param {object} doc the app's UMF document
 * @param {{ version: string, release: { id: string, sha256: string } }} pin
 */
export function battenApplication(doc, { version, release }) {
  const { requires, gaps } = battenRequirements(doc);
  const id = `${doc.id}.composition`;
  return {
    document: {
      umf: UMF_CORE,
      id,
      vocabularies: { [BATTEN_APPLICATION]: { version: BATTEN_VOCABULARY_VERSION } },
      modules: [],
      extensions: {
        [BATTEN_APPLICATION]: {
          kind: "application",
          id,
          version: String(version),
          sdk: BATTEN_SDK,
          requires,
          artifacts: [{ id: release.id, sha256: release.sha256 }],
          hooks: [],
        },
      },
    },
    gaps,
  };
}

/** The payload of a Batten UMF document (application, host or environment). */
export const battenPayload = (doc, vocabulary) => doc?.extensions?.[vocabulary] ?? null;

/** The exact bytes the studio exports for an app, which Batten pins by SHA-256. */
export const exportBytes = (doc) => JSON.stringify(doc, null, 2) + "\n";
