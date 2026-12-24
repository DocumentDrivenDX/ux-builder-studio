/* JSON Schemas for the operations' arguments, with descriptions written for
   whoever calls them (the studio's agent, through the studio's "app" room).
   The same schemas validate input on the server before an operation runs.
   References to the definition use short names: a record by its id ("invoice"),
   a field by its name within a record ("status"); the operations expand them to
   UMF references. */

const str = (description, extra = {}) => ({ type: "string", description, ...extra });
const id = (description) => str(description, { pattern: "^[a-z][a-z0-9_-]{0,63}$" });
const name = (description) => str(description, { pattern: "^[a-z][a-z0-9_]{0,40}$" });
const ref = { type: "object", required: ["module", "element"], properties: { module: { type: "string" }, element: { type: "string" } }, additionalProperties: false };
const expr = { description: "An umf.app.expr expression tree (JSON Logic style), e.g. {\"==\":[{\"var\":\"row.status\"},\"draft\"]}. Operators: var, ==, !=, <, <=, >, >=, and, or, not, if, in, +, -, *, /, round, cat, coalesce, present, related, rows, filter, map, sum, count, min, max, some, all, today, now, date, add-days, start-of-week, start-of-month, month, hours." };
const field = {
  type: "object",
  required: ["name"],
  properties: {
    name: name("Column name, lower_snake_case, unique in the record."),
    type: { enum: ["text", "longtext", "email", "integer", "number", "money", "hours", "boolean", "date", "time", "datetime", "choice", "id"], description: "Presentation type; it decides the UMF scalar type (money/hours/number are exact decimals)." },
    title: str("Label people see."),
    description: str("What the field means."),
    required: { type: "boolean", description: "Default true." },
    values: { type: "array", items: {}, description: "For choice fields: the allowed values, in order." },
  },
  additionalProperties: false,
};

const stepItem = {
  type: "object", required: ["do", "record"], additionalProperties: false,
  properties: {
    id: id("Step id (default step-<n>); a later step's row or created.<id> refers to it."),
    do: { enum: ["create", "update", "delete", "notify"], description: "notify: send a message (channel, template, to, values) for each row the step keeps, once the action's changes are saved." },
    record: name("The record whose rows it creates, updates, deletes or notifies about."),
    row: str("update/delete/notify one row: a row parameter (e.g. target) or the id of an earlier create step. Leave out to work on every row `where` keeps."),
    from: name("create: make one new row for each row of this record that `where` keeps (row is that row), e.g. copy last week's entries."),
    where: { ...expr, description: "update/delete: the rows of record to change (each seen as row); create with from: the rows of from to copy. E.g. {\"and\":[{\"==\":[{\"var\":\"row.timesheet_id\"},{\"var\":\"params.target.id\"}]},{\"==\":[{\"var\":\"row.approval\"},\"pending\"]}]}." },
    values: { type: "object", additionalProperties: expr, description: "{field: expression} for the created or updated row: a literal (\"approved\", 0, true), {\"var\":\"row.hours\"}, {\"add-days\":[{\"var\":\"row.date\"},7]}, {\"var\":\"user.key\"}, {\"now\":[]}, {\"var\":\"created.<step id>.id\"}. A create gives every required field (its key is made for it). notify: {placeholder: expression} filling the template's $placeholders (at most 32; each one value: text, a number or true/false)." },
    channel: id("notify: the channel (putChannel) the message goes out on."),
    template: id("notify: the channel's template the message is filled from."),
    to: { ...expr, description: "notify: who gets it, worked out for each row: an email ({\"var\":\"row.email\"}), the key of a row of the app's people record ({\"var\":\"row.approver_id\"}), or a list of them." },
  },
};

export const OPERATION_SCHEMAS = {
  setIdentity: {
    description: "Name and describe the app (catalog entry).",
    args: { type: "object", properties: { name: str("App name."), description: str("One sentence on what it does."), useCase: str("The requester's use case, in their words."), version: str("Semantic version."), template: { enum: ["tracker", "directory", "assistant", "request", "planner", "custom"] }, tags: { type: "array", items: { type: "string" } }, visibility: { enum: ["private", "shared", "catalog"] }, kind: { enum: ["reporting", "data-management", "own-data"], description: "What the app is for: reporting on catalog data, managing catalog data, or its own data model." } }, additionalProperties: false },
  },
  setLook: {
    description: "Choose the app's look: a @ux-builder/tokens theme (plain, synaptiq, databricks, praxis, praxis-material, praxis-fluentui, praxis-carbon), or a studio brand kit (which then dresses the app; the theme stays as its fallback), and the default appearance.",
    args: { type: "object", properties: { theme: str("Theme name."), appearance: { enum: ["system", "light", "dark"] }, designSystem: { enum: ["databricks", "material", "fluent", "carbon", "own"] }, brandKit: str("A studio brand kit's id (the app's own, or one from the library): the app wears it. An empty string stops using one (the theme shows again)."), brandKitVersion: { type: "integer", minimum: 1, description: "The kit's version the app wears; without it, its latest." } }, additionalProperties: false },
  },
  setShell: { description: "App shell title and frame.", args: { type: "object", properties: { title: str("Shown in the top bar."), frame: { enum: ["side-nav", "top-nav", "top-bar"] } }, additionalProperties: false } },
  addRole: { description: "Add a role people can have (used by actions, screens, navigation and access). In an app on catalog data, give the organisation groups whose members have it.", args: { type: "object", required: ["id", "name"], properties: { id: id("Role id, e.g. employee."), name: str("Role name."), description: str("Who has it."), groups: { type: "array", items: { type: "string" }, description: "Organisation groups (from sign-in) whose members have this role, e.g. [\"finance\"]; \"*\" is everyone the app is shared with." } }, additionalProperties: false } },
  setRoleGroups: { description: "Set which organisation groups have a role. A signed-in person has every role whose groups they belong to.", args: { type: "object", required: ["id", "groups"], properties: { id: id("Role id."), groups: { type: "array", items: { type: "string" } } }, additionalProperties: false } },
  addSource: {
    description: "Use a table from the organisation's data catalog as a record: the studio reads its columns from the catalog (as the person) and creates the record; its rows stay in the catalog and are read and changed as whoever signs in, under the catalog's grants, row filters and column masks. Ask for change only when the app changes the table and the person may (the catalog's MODIFY). Field names are the column names, lower-case.",
    args: { type: "object", required: ["asset", "access"], properties: { asset: str("The table's full name: catalog.schema.table.", { pattern: "^[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$" }), access: { enum: ["read", "change"] }, record: name("Record id (default: the table's name)."), title: str("Singular label."), description: str("What one row is."), limit: { type: "integer", minimum: 1, maximum: 50000, description: "The most rows read (default 5000)." }, key: { type: "string" }, columns: { type: "array", items: { type: "object" }, description: "Filled by the studio from the catalog; leave out." } }, additionalProperties: false },
  },
  removeSource: { description: "Stop using a catalog table: removes its record and what refers to it.", args: { type: "object", required: ["record"], properties: { record: name("Record id.") }, additionalProperties: false } },
  setSourceAccess: { description: "Change what the app asks of a catalog table: read, or change (read and change).", args: { type: "object", required: ["record"], properties: { record: name("Record id."), access: { enum: ["read", "change"] }, limit: { type: "integer", minimum: 1, maximum: 50000 } }, additionalProperties: false } },
  removeRole: { description: "Remove a role.", args: { type: "object", required: ["id"], properties: { id: id("Role id.") }, additionalProperties: false } },
  addRecord: {
    description: "Add a record (a table) with its fields. An `id` key field (type id) is added unless you name another key.",
    args: { type: "object", required: ["id", "fields"], properties: { id: name("Record id, singular lower_snake_case, e.g. invoice."), title: str("Singular label, e.g. Invoice."), description: str("What one row is."), fields: { type: "array", items: field }, key: name("Key field name (default id).") }, additionalProperties: false },
  },
  addField: { description: "Add a field to a record.", args: { type: "object", required: ["record", "field"], properties: { record: name("Record id."), field }, additionalProperties: false } },
  updateField: { description: "Change a field's type, title, description, required or allowed values.", args: { type: "object", required: ["record", "name", "changes"], properties: { record: name("Record id."), name: name("Field name."), changes: { type: "object", properties: { type: field.properties.type, title: { type: "string" }, description: { type: "string" }, required: { type: "boolean" }, values: { type: "array" } }, additionalProperties: false } }, additionalProperties: false } },
  removeField: { description: "Remove a field (not the key).", args: { type: "object", required: ["record", "name"], properties: { record: name("Record id."), name: name("Field name.") }, additionalProperties: false } },
  removeRecord: { description: "Remove a record with its fields, relationships, derived values, access rules and samples.", args: { type: "object", required: ["id"], properties: { id: name("Record id.") }, additionalProperties: false } },
  addRelationship: {
    description: "Link records many-to-one: each `from` row points at one `to` row through a key field on `from` (created if missing). Relationship id defaults to <from>_<field>; use it (or its name) in related() and in related/document regions, from either side.",
    args: { type: "object", required: ["from", "to"], properties: { id: id("Relationship id."), from: name("The many side, e.g. invoice_line."), to: name("The one side, e.g. invoice."), field: name("Key field on `from`, default <to>_id."), name: str("Unique relationship name, default its id."), required: { type: "boolean", description: "Must every `from` row have one? Default true." }, description: str("What the link means (for the conversation; not stored).") }, additionalProperties: false },
  },
  addDerived: {
    description: "A value computed per row and never stored (totals, amounts, counts, flags). The expression sees `row` (the record's row, including its fields and other derived values), related(), rows(), user, today/now.",
    args: { type: "object", required: ["record", "name", "expression"], properties: { id: id("Default <record>_<name>; columns refer to it as derived: <id>."), record: name("Record id."), name: name("Value name, not a field name."), title: str("Label."), type: { enum: ["number", "money", "hours", "integer", "text", "boolean", "date", "datetime"] }, format: { enum: ["text", "number", "currency", "hours", "date", "datetime", "time", "percent", "status"] }, description: str("What it means."), expression: expr }, additionalProperties: false },
  },
  removeDerived: { description: "Remove a derived value.", args: { type: "object", required: ["id"], properties: { id: id("Derived id.") }, additionalProperties: false } },
  addAccess: {
    description: "Who may see a record's rows. A record with no access rules is visible to every role; once it has rules, a row is visible only through one (role match and, if given, `when` true for the row). Replaces a rule with the same id.",
    args: { type: "object", required: ["record", "roles"], properties: { id: id("Rule id."), record: name("Record id."), roles: { type: "array", items: { type: "string" }, minItems: 1 }, when: expr, description: str("Why.") }, additionalProperties: false },
  },
  addAction: {
    description: "Something a person can do with the app's data, run as one all-or-nothing change. kind create, update or delete: one row (set fields from inputs and/or fixed values; `target`, default \"target\", is the row parameter for update/delete). Add compute for values the host works out (who approved and when, a total, a date from another). kind steps: several changes in order, each on one row or on every row a condition keeps (at most 256 a step): copy last week's entries into this week, approve every pending entry of a week, stamp a status on a timesheet and all its entries, duplicate a row with its lines, delete every draft older than a date. Preconditions see params.<id> (a row parameter is the row, with derived values), user, rows(), today/now. Only listed roles may run it. To change an action, remove it and add it again.",
    args: {
      type: "object",
      required: ["id", "record", "kind", "roles"],
      properties: {
        id: id("Action id, verb-first, e.g. submit-invoice."),
        name: str("Unique action name, e.g. Submit to accounts payable (placements may label the button differently)."),
        description: str("What happens."),
        record: name("The record it is about: inputs name its fields, and target is one of its rows."),
        kind: { enum: ["create", "update", "delete", "steps"] },
        target: id("Row parameter id: for update/delete (default target); for steps, give it when the action works on one row of record (e.g. the timesheet a button sits on)."),
        inputs: { type: "array", items: { type: "string" }, description: "Values supplied by the person or bound by the screen, by field name (for create: the new row's values; for update: the fields it changes). For steps, an input is a field of record, or record.field of another record (e.g. timesheet.week_start); its value is params.<field name>." },
        optional: { type: "array", items: { type: "string" }, description: "Inputs that may be left empty (their fields must be optional). Left out of an update, the field keeps its value." },
        set: { type: "object", description: "Fixed values: {field: value}, e.g. {\"status\":\"submitted\"}. null clears a field." },
        compute: { type: "object", additionalProperties: expr, description: "create/update: values the host works out when it runs, {field: expression}, with params.<id> (inputs; the target row as params.target), row (the row being updated), user (user.key is the person's row key), today, now and rows() in scope. E.g. {\"approved_by\": {\"var\":\"user.key\"}, \"approved_at\": {\"now\":[]}}. People can't forge these: the host computes them." },
        steps: {
          type: "array", minItems: 1, maxItems: 16,
          description: "kind steps: what it does, in order, as one transaction (a refusal undoes all of it). Expressions see params.<id>, user, today/now, rows(), row (the row this step is working on: the one it updates or deletes, or the `from` row a create copies, with derived values) and created.<step id> (the first row an earlier create step made). Rows are only ever those the person may see.",
          items: stepItem,
        },
        preconditions: { type: "array", items: { type: "object", required: ["id", "when", "message"], properties: { id: id("Condition id; its failure code is the upper-cased id."), when: expr, message: str("Shown when it does not hold, e.g. \"Add the receipt for every expense before submitting\".") }, additionalProperties: false } },
        roles: { type: "array", items: { type: "string" }, minItems: 1 },
      },
      additionalProperties: false,
    },
  },
  removeAction: { description: "Remove an action (and stop offering it).", args: { type: "object", required: ["id"], properties: { id: id("Action id.") }, additionalProperties: false } },
  putDataStep: {
    description: "Change the rows already in the app's live data once, when the next release is published: fill a new field from other values, move values to a new shape, fix rows a rule change leaves wrong. It runs in the same transaction as the release's data model change, on every row (not only those one person may see), so the release is published with it or not at all; it runs once (the live data records that it did) and never again. Use it whenever a change to the data model leaves the rows already there needing new values; the release plan shows how many rows each data step changes before anyone publishes. Same steps as an action (no inputs): rows are chosen by where; user is the person publishing. Replaces a data step with the same id.",
    args: {
      type: "object", required: ["id", "steps"], additionalProperties: false,
      properties: {
        id: str("Data step id, lowercase with dashes, e.g. fill-entry-approval.", { pattern: "^[a-z][a-z0-9-]{0,63}$" }),
        name: str("What it does, e.g. Mark every entry already there as approved."),
        why: str("Why the release needs it, for the release notes."),
        steps: { type: "array", minItems: 1, maxItems: 16, items: stepItem, description: "What it changes, in order. E.g. [{\"do\":\"update\",\"record\":\"entry\",\"where\":{\"not\":[{\"present\":[{\"var\":\"row.approval\"}]}]},\"values\":{\"approval\":\"approved\"}}]." },
      },
    },
  },
  removeDataStep: { description: "Remove a data step (one already made on the live data stays made).", args: { type: "object", required: ["id"], properties: { id: str("Data step id.") }, additionalProperties: false } },
  putScreen: {
    description: "Add or replace a screen (umf.ux). See the umf.ux knowledge for screen, region and placement shapes. Field references are {module, element} where element is <record>__<field>; records are {module, element:<record>}.",
    args: { type: "object", required: ["id", "title", "pattern", "regions"], properties: { id: id("Screen id."), title: {}, description: {}, pattern: { enum: ["collection", "record", "form", "schedule", "dashboard", "queue", "home"] }, roles: { type: "array", items: { type: "string" } }, param: { type: "object" }, back: { type: "object" }, actions: { type: "array" }, onOpen: { type: "array", maxItems: 4, description: "Bring fresh data in from a service as the screen opens: [{run: <placement of an import-from-a-connection action, every required parameter bound>, minutes?: how often at most (default 30)}]. Runs quietly; someone who must connect an account is offered to." }, tabs: { type: "array", minItems: 2, maxItems: 8, items: { type: "object", required: ["id", "title"], properties: { id: id("Tab id."), title: {} }, additionalProperties: false }, description: "A tab strip across the screen's main content, instead of sections to scroll through: [{id, title}]. Each region shown in a tab names it (region tab: <tab id>); regions with no tab stay above the strip; every tab needs a region." }, filters: { type: "array", minItems: 1, maxItems: 8, items: { type: "object", required: ["id", "label", "fields"], properties: { id: id("Filter id."), label: { type: "string" }, fields: { type: "array", minItems: 1, items: { type: "object" } }, dates: { type: "boolean" }, default: { type: "string" }, options: { type: "object" } }, additionalProperties: false }, description: "Filters under the screen's heading that narrow everything on it at once (a dashboard's client and dates): [{id, label, fields: [the field it filters by in each record it applies to, one per record], dates?: true (a period or from and to), default? (dates: all|today|this-week|last-week|this-month|last-month|this-quarter|last-quarter|this-year|last-year|last-30-days|last-90-days; a choice: a value), options? ({record, label} or {values})}]. Expressions read the values as filters.<id>." }, regions: { type: "array", minItems: 1, description: "Regions in reading order. A schedule region can let people drag events to another time or day and drag their end: move is a placement (e.g. an update with target bound from row) whose value bindings read the new times as rules {\"var\":\"move.start\"} and {\"var\":\"move.end\"} (also move.hours, move.day); step is the minutes it snaps to (default 15). A region with tab: <tab id> is shown in that tab of the screen's tabs. A collection may have filterBy: [{field (of its record: a choice, yes/no, text, email, a key to another record, or a date), label?, options?: {record, label}}], filters people choose in a panel beside the list; and openBeside: true, which shows the row its rowLink opens beside the list instead of on its own page. A collection may have export: {label?, formats?: [\"csv\", \"json\"], fields?: [value refs besides the columns], roles?}: an Export button that downloads the rows the list shows. A history region {id, kind: \"history\", title?, record?, limit?} shows who changed what and when, with the values before and after: on a screen of one row, that row's changes; with record, the changes to the rows of that record the person may see." } }, additionalProperties: false },
  },
  removeScreen: { description: "Remove a screen and its navigation entries.", args: { type: "object", required: ["id"], properties: { id: id("Screen id.") }, additionalProperties: false } },
  setNavigation: {
    description: "Set the shell's navigation (destinations, per role) and the home screen per role.",
    args: { type: "object", properties: { navigation: { type: "array", items: { type: "object", required: ["id", "label", "screen"], properties: { id: id("Nav id."), label: { description: "Text, or a umf.app.expr rule (e.g. a count in the label)" }, icon: { type: "string", description: "One of: add arrow-left arrow-right calendar check check-circle chevron-down edit error external-link filter help home info lock menu more refresh search settings upload user view warning" }, screen: id("Screen id (a screen without a param)."), roles: { type: "array", items: { type: "string" } } }, additionalProperties: false } }, home: { type: "array", items: { type: "object", required: ["roles", "screen"], properties: { roles: { type: "array", items: { type: "string" } }, screen: { type: "string" } }, additionalProperties: false } } }, additionalProperties: false },
  },
  setSamples: { description: "Replace a record's sample rows (fabricated preview data; rows use field names; keys must be unique; relationship fields hold the target's key).", args: { type: "object", required: ["record", "rows"], properties: { record: name("Record id."), rows: { type: "array", items: { type: "object" } } }, additionalProperties: false } },
  setIdentities: { description: "Set the sample people the preview can sign in as, the record a person's row lives in, and the preview clock.", args: { type: "object", properties: { identities: { type: "array", items: { type: "object", required: ["id", "name", "roles"], properties: { id: { type: "string" }, name: { type: "string" }, email: { type: "string" }, roles: { type: "array", items: { type: "string" } }, key: { description: "Key of this person's row in the identity record." }, attributes: { type: "object", description: "More about the person that rules read as user.<name>, e.g. {groups: [\"finance\"]}." }, note: { type: "string" } }, additionalProperties: false } }, record: name("Identity record id, e.g. person."), clock: str("ISO timestamp the preview runs at.") }, additionalProperties: false } },
  putSecret: {
    description: "Declare a secret the app's connections sign in with (an API key, a client secret, a webhook address), by purpose. Never put a secret's value anywhere in the app: someone who may change the app sets it in the studio (the app's Services panel), and the host keeps it in its own secret store.",
    args: { type: "object", required: ["id", "title"], properties: { id: id("Secret id, e.g. everhour-api-key."), title: str("What it is, e.g. Everhour API key."), description: str("Where an administrator gets it."), required: { type: "boolean", description: "Must it be set before the app is released? Default true." } }, additionalProperties: false },
  },
  removeSecret: { description: "Remove a secret declaration.", args: { type: "object", required: ["id"], properties: { id: id("Secret id.") }, additionalProperties: false } },
  useService: {
    description: "Add a ready-made connection to a well-known service (github, gitlab, jira, linear, google-calendar; the knowledge lists each one's operations and values) with its secrets, rather than writing it with putConnection: its address, sign-in, paging and sample answers are already right. signIn person (default): each person connects their own account; app: installed in the organisation, signing in as itself (GitHub; schedules can use it). values are expressions the operations need, e.g. {repos: <list of owner/name from the person's rows>, login: <their login>, from: params.week, to: add-days(params.week, 7)}; from and to default to this week. operations: only these. Then putImport from its operations as usual.",
    args: { type: "object", required: ["service"], properties: {
      service: { enum: ["github", "gitlab", "jira", "linear", "google-calendar"] }, signIn: { enum: ["person", "app"] },
      id: id("Connection id (default: the service's id)."), title: str("Its name in the app."), baseUrl: str("A self-managed install's API address, e.g. https://gitlab.example.com/api/v4."),
      values: { type: "object", description: "Expression per value the operations read." }, operations: { type: "array", items: { type: "string" }, description: "Only these operations." },
    }, additionalProperties: false },
  },
  putConnection: {
    description: "Add or replace a connection to another service's HTTP API: its base URL (https), how requests sign in (auth, naming declared secrets), and the operations the app may call. Values in pathParams, query, headers and body are literals or {\"expr\": <expression>} computed per request from params.<input> (the running action's inputs), user, now and the person's rows (rows(repository, row.tracked)). each (an expression giving a list, at most 25) calls the operation once per value, read as each in request values and in the import's map. paging fetches more pages on live data. items is a JSON pointer to the list in the answer. Give every operation a sample answer (sample: {status?, body}): on sample data (drafts, previews, checks) operations never call out and answer with their sample.",
    args: { type: "object", required: ["id", "baseUrl", "operations"], properties: {
      id: id("Connection id, e.g. everhour."), title: str("The service's name."), description: str("What the app uses it for."),
      baseUrl: { description: "https://host[/base path], or {secret: <secret id>} when the address itself is secret (an incoming webhook)." },
      auth: { type: "object", description: "One of {kind:none}; {kind:api-key, in:header|query, name, secret}; {kind:bearer, secret}; {kind:basic, username, secret}; {kind:oauth2-client-credentials, tokenUrl, clientId, secret, scopes?}; {kind:oauth2-user, authorizeUrl, tokenUrl, clientId (text, or {secret}), secret, scopes, params?}: each person connects their own account (their calendar, their repositories) and calls go out as them; {kind:jwt-exchange, issuer (text or {secret}), privateKey: {secret}, values?: {name: text or {secret}}, exchange: {url (with {name} placeholders), method?, tokenAt? (default /token), expiresAt? (default /expires_at)}, audience?}: the app signs in as itself, installed in the organisation (a GitHub App installation), so schedules can use it. secret is a declared secret id." },
      headers: { type: "object", description: "Fixed, non-secret headers." }, timeoutMs: { type: "integer", minimum: 1000, maximum: 60000 },
      operations: { type: "array", minItems: 1, items: { type: "object", required: ["id", "path"], properties: {
        id: id("Operation id, e.g. list-time."), title: str("What it does."), method: { enum: ["GET", "POST", "PUT", "PATCH", "DELETE"] }, path: str("Path after the base URL; {name} placeholders come from pathParams."),
        pathParams: { type: "object" }, query: { type: "object" }, headers: { type: "object" }, body: { description: "JSON body; any value may be {expr: …}." },
        items: str("JSON pointer to the list of items in the answer, e.g. /data; default the whole answer."),
        each: { description: "An expression giving a list (at most 25 values): the operation is called once per value, read as each, e.g. {map: [{rows: [\"repository\", {var: \"row.tracked\"}]}, {var: \"row.full_name\"}]}." },
        paging: { type: "object", description: "Live data only. {kind: link} follows the Link header (GitHub, GitLab); {kind: cursor, next: <pointer to the next cursor>, param, in?: query|body (a body pointer like /variables/after), more?: <pointer to has-next>}; {kind: page|offset, param, size, start?}. maxPages (default 5, at most 20); one run stops at 256 items and says there is more.", properties: { kind: { enum: ["link", "cursor", "page", "offset"] }, next: str(""), more: str(""), param: str(""), in: { enum: ["query", "body"] }, size: { type: "integer" }, start: { type: "integer" }, maxPages: { type: "integer", minimum: 1, maximum: 20 } }, additionalProperties: false },
        sample: { type: "object", required: ["body"], properties: { status: { type: "integer" }, body: {} } },
      }, additionalProperties: false } },
    }, additionalProperties: false },
  },
  removeConnection: { description: "Remove a connection (not while an import or action uses it).", args: { type: "object", required: ["id"], properties: { id: id("Connection id.") }, additionalProperties: false } },
  putImport: {
    description: "Add or replace an import: write each item as a row of a record. The items come from a connection's operation (connection + operation), or from a file a person brings (file: a CSV spreadsheet, a calendar's .ics export, or a JSON list; no connection, no secret, works the same on sample data). map gives each field an expression over item and params; key is the field matching rows already there (upsert updates them, insert leaves them). Map every required field and the record's key. where keeps only matching items. CSV items are the rows by heading (item.Date, item.Task name) and by lower-case name with underscores (item.task_name); use trim, number, duration-hours and parse-date to read written values, and rows with outer.<column> to find a row by name, e.g. a project's key: {\"first\": [{\"map\": [{\"rows\": [\"project\", {\"==\": [{\"lower\": {\"var\": \"row.name\"}}, {\"lower\": {\"var\": \"outer.project\"}}]}]}, {\"var\": \"row.id\"}]}]} (inside rows, row is the project and outer the item). Calendar items: id (one per occurrence, a good key), uid, summary, description, location, start, end, date, all_day, hours, busy, status, organizer, attendees [{email, name, response}], attendee_emails, attendee_count, recurring, calendar.",
    args: { type: "object", required: ["id", "record", "map"], properties: {
      id: id("Import id."), title: str("e.g. Meetings from your calendar."), description: str("What it brings in."), connection: id("Connection id (not with file)."), operation: id("Operation id (not with file)."),
      file: { type: "object", required: ["formats"], properties: {
        formats: { type: "array", minItems: 1, items: { enum: ["csv", "ics", "json"] } }, title: str("What file to choose, e.g. Your calendar exported as .ics, or the old tool's time export (CSV)."),
        timezone: str("IANA zone calendar times are written in (default: the person's, else the calendar's own)."),
        range: { type: "object", description: "For calendars: {from, to} expressions over params, user and now giving the dates (inclusive) to bring in; repeating meetings are expanded within them.", properties: { from: expr, to: expr }, additionalProperties: false },
        items: str("For JSON: pointer to the list in the file."),
      }, additionalProperties: false },
      record: name("Record id."),
      key: name("Field that identifies an item (default the record's key)."), map: { type: "object", description: "{field: expression}", additionalProperties: expr }, where: expr, mode: { enum: ["upsert", "insert"] },
    }, additionalProperties: false },
  },
  removeImport: { description: "Remove an import (not while an action runs it).", args: { type: "object", required: ["id"], properties: { id: id("Import id.") }, additionalProperties: false } },
  putAsk: {
    description: "Add or replace an AI step: ask the host's AI model about rows of a record and write its answers into their fields (suggest a narrative from a meeting's title and notes, suggest a project, sum up a week's work for the person approving it, sort or label rows). Every value is an expression. where picks the person's visible rows (over row, params, user; at most limit, default 20, up to 50); input says what the model is told about each row; context what it is told once (e.g. the active projects); answer what it answers for each row: {name: {type: text|number|boolean|date|choice, description, choices}} where choices is an expression listing values or {value, label} (e.g. the projects' keys and names), and only a listed value is ever written; write fills fields from answer.<name> and row (e.g. {suggested_project: answer.project}); examples are past rows to learn from, with the answer people gave ({where, limit, answer: {name: expression over row}}), so suggestions follow how people corrected them; sample says what it answers on sample data ({answer: {name: expression over row and input}}), where no model is called, so previews and checks work. Run it with addConnectorAction run ask:<id>. Write suggestions into their own fields and let people accept them with an ordinary action, rather than overwriting what people wrote.",
    args: { type: "object", required: ["id", "record", "instructions", "input", "answer", "write"], properties: {
      id: id("Ask id, e.g. suggest-narrative."), title: str("e.g. Suggest a narrative."), description: str("What it is for."), record: name("Record whose rows it asks about and writes."),
      where: expr, limit: { type: "integer", minimum: 1, maximum: 50 }, instructions: str("What the model is asked to do, in plain words."),
      context: { type: "object", additionalProperties: expr }, input: { type: "object", additionalProperties: expr },
      answer: { type: "object", additionalProperties: { type: "object", required: ["type"], properties: { type: { enum: ["text", "number", "boolean", "date", "choice"] }, description: str("What this answer is."), choices: expr }, additionalProperties: false } },
      write: { type: "object", description: "{field: expression over answer.<name> and row}", additionalProperties: expr },
      examples: { type: "object", properties: { where: expr, limit: { type: "integer", minimum: 0, maximum: 40 }, answer: { type: "object", additionalProperties: expr } }, additionalProperties: false },
      sample: { type: "object", required: ["answer"], properties: { answer: { type: "object", additionalProperties: expr } }, additionalProperties: false },
    }, additionalProperties: false },
  },
  removeAsk: { description: "Remove an AI step (not while an action runs it).", args: { type: "object", required: ["id"], properties: { id: id("Ask id.") }, additionalProperties: false } },
  addConnectorAction: {
    description: "An action that runs a connection or a file import: run is import:<import id> (bring rows in; for a file import the app asks the person for the file, reads it and sends it in parts) or call:<connection id>.<operation id> (send something, e.g. a notification). Its inputs are fields of record (typing the parameters, read by the request as params.<field>); roles and preconditions work as for any action. On sample data it uses the operation's sample answer; on a release it calls the service with the host's secrets.",
    args: { type: "object", required: ["id", "record", "run", "roles"], properties: {
      id: id("Action id, e.g. import-everhour-time."), name: str("Unique action name."), description: str("What happens."), record: name("Record whose fields type the inputs (for an import, usually its record)."),
      run: str("import:<id>, ask:<id> or call:<connection>.<operation>"), inputs: { type: "array", items: { type: "string" } }, optional: { type: "array", items: { type: "string" } },
      preconditions: { type: "array", items: { type: "object", required: ["id", "when", "message"], properties: { id: id("Condition id."), when: expr, message: str("Shown when it does not hold.") }, additionalProperties: false } },
      roles: { type: "array", items: { type: "string" }, minItems: 1 },
    }, additionalProperties: false },
  },
  putCheck: {
    description: "Add or replace a check: how the app must behave, as steps on its sample data, run by the studio when asked and before every release. Each step runs as a sample person (as: their id) and either runs an action with params (literal values; a row parameter takes the row's key) and bind (parameters computed by an expression as that person), expecting outcome ok (default), refused, or a failure code (e.g. NOT_OWN); or asserts an expression that must hold for that person (rows() lists only the rows they may see, with derived values). Steps run in order on one copy of the samples, so later steps see earlier changes. Write a check for each rule that matters: who sees what, each precondition, each workflow from start to end.",
    args: { type: "object", required: ["id", "title", "steps"], properties: {
      id: id("Check id, e.g. own-invoice-not-approvable."), title: str("What it shows, e.g. Nobody approves their own invoice."), description: str("Why it matters."), clock: str("ISO timestamp the check runs at (default: the samples' clock)."),
      steps: { type: "array", minItems: 1, maxItems: 64, items: { type: "object", required: ["as"], properties: {
        as: str("Sample person id."), note: str("What this step shows (reported when it fails)."),
        action: str("Action id to run."), params: { type: "object", description: "Literal parameter values by parameter id." },
        bind: { type: "object", description: "Parameter values computed as this person: {param: expression}.", additionalProperties: expr },
        outcome: str("ok (default), refused, or a failure code.", { pattern: "^(ok|refused|[A-Z][A-Z0-9_]*)$" }),
        notified: { type: "integer", minimum: 0, description: "How many messages the action must send (one per person per message), e.g. 2 when two people's weeks are short." },
        assert: expr,
      }, additionalProperties: false } },
    }, additionalProperties: false },
  },
  removeCheck: { description: "Remove a check.", args: { type: "object", required: ["id"], properties: { id: id("Check id.") }, additionalProperties: false } },
  putBacklogItem: {
    description: "Add or update one item of the app's backlog: what the app is for and where it stands, kept with the app so every later conversation (and the person, in the Backlog panel) starts from it. A requirement (status proposed, planned, building, built, blocked or dropped; priority now, next or later; checks: the checks that prove it is met, once built; blocked.why and blocked.service when it waits for something the studio can't build yet); a question (open, with assumed: the answer the app is built on meanwhile; or answered, with answer); a decision (decided, with answer: what was decided and why); an assumption (assumed, confirmed or rejected). Replacing an item keeps the fields you don't give, so changing a status needs only id and status. It changes nothing the app does.",
    args: { type: "object", required: ["id"], additionalProperties: false, properties: {
      id: id("Item id, e.g. fr-13-per-project-approval or q-weekly-deadline."),
      kind: { enum: ["requirement", "question", "decision", "assumption"] },
      title: str("The item in one line, in the words of the people who use the app."),
      detail: str("In full: the need and its acceptance criteria, or the question's context."),
      source: str("Where it came from, e.g. PRD FR-13, or Conversation."),
      priority: { enum: ["now", "next", "later"] },
      status: { enum: ["proposed", "planned", "building", "built", "blocked", "dropped", "open", "answered", "decided", "assumed", "confirmed", "rejected"] },
      answer: str("A question's answer, a decision and its reason, or what confirmed or rejected an assumption."),
      assumed: str("For an open question: the answer the app is built on meanwhile."),
      checks: { type: "array", items: { type: "string" }, description: "Ids of the checks that prove a requirement is met." },
      blocked: { type: "object", required: ["why"], additionalProperties: false, properties: { why: str("Why it can't be built yet, plainly."), service: str("The platform service it waits for, e.g. scheduled-jobs.") } },
      relates: { type: "array", items: { type: "string" }, description: "Ids of backlog items it depends on or answers." },
      ref: str("A requirement's stable reference in the app's requirements document, e.g. FR-13 (keep the source document's numbering when there is one; never reuse one)."),
      area: str("The part of the app a requirement belongs to, e.g. Weekly review: a subsystem of the requirements document."),
    } },
  },
  setProduct: {
    description: "Set what the app is for, as its requirements document (a HELIX PRD) says it: the summary, the problem, goals, success metrics, non-goals, personas (each may name the app role they have), user segments and needs, constraints, dependencies, risks and success criteria. With the backlog and the checks, this is what the studio's Requirements document is made from. Fields given replace those kept; an empty string or list removes one. It changes nothing the app does.",
    args: { type: "object", additionalProperties: false, properties: {
      summary: str("The one-page summary: what the app is, who uses it, the problem it solves and how."),
      problem: str("What is broken or missing today, for whom, and what it costs them."),
      goals: { type: "array", items: { type: "string" } },
      metrics: { type: "array", items: { type: "object", required: ["metric"], additionalProperties: false, properties: { metric: { type: "string" }, target: { type: "string" }, method: str("How it is measured."), basis: { enum: ["hypothesis", "supported"] } } } },
      nonGoals: { type: "array", items: { type: "string" } },
      personas: { type: "array", items: { type: "object", required: ["name"], additionalProperties: false, properties: { name: { type: "string" }, role: str("The app role they have, if any."), primary: { type: "boolean" }, who: str("Their job or function."), goals: { type: "string" }, painPoints: { type: "string" } } } },
      segments: { type: "array", items: { type: "object", required: ["user"], additionalProperties: false, properties: { user: { type: "string" }, context: { type: "string" }, needs: { type: "array", items: { type: "string" } }, evidence: { type: "string" }, confidence: { enum: ["high", "medium", "low"] }, status: { enum: ["assumed", "validated", "invalidated"] } } } },
      needs: { type: "array", items: { type: "object", required: ["need"], additionalProperties: false, properties: { need: { type: "string" }, importance: { enum: ["high", "medium", "low"] }, evidence: { type: "string" }, confidence: { enum: ["high", "medium", "low"] }, status: { enum: ["assumed", "validated", "invalidated"] } } } },
      constraints: { type: "array", items: { type: "object", required: ["text"], additionalProperties: false, properties: { kind: { enum: ["technical", "business", "legal"] }, text: { type: "string" } } } },
      dependencies: { type: "array", items: { type: "string" }, description: "Beyond the app's connections and data sources, which the document lists itself." },
      risks: { type: "array", items: { type: "object", required: ["risk"], additionalProperties: false, properties: { risk: { type: "string" }, probability: { enum: ["high", "medium", "low"] }, impact: { enum: ["high", "medium", "low"] }, mitigation: { type: "string" } } } },
      successCriteria: { type: "array", items: { type: "string" }, description: "Beyond the checks, which the document lists itself." },
    } },
  },
  removeBacklogItem: { description: "Remove a backlog item (prefer status dropped for a requirement someone asked for, so the reason stays).", args: { type: "object", required: ["id"], properties: { id: id("Item id.") }, additionalProperties: false } },
  putChannel: {
    description: "Add or replace a channel the app sends messages to people on (email or chat), with its message templates. A template's text (and one-line subject) fills $name placeholders from a notify step's values, e.g. \"Hi $name, your timesheet for the week of $week has $hours hours.\" Messages reach each person's Inbox where they use the app.",
    args: { type: "object", required: ["id", "kind", "templates"], additionalProperties: false, properties: {
      id: str("Channel id, lower-case with dashes, e.g. reminders.", { pattern: "^[a-z][a-z0-9-]{0,62}$" }),
      kind: { enum: ["email", "chat"] },
      title: str("What it is for, e.g. Timesheet reminders."),
      templates: { type: "array", minItems: 1, items: { type: "object", required: ["id", "text"], additionalProperties: false, properties: { id: str("Template id, e.g. short-week.", { pattern: "^[a-z][a-z0-9-]{0,62}$" }), subject: str("One line, may use $placeholders."), text: str("The message, with $placeholders.") } } },
    } },
  },
  removeChannel: { description: "Remove a channel (not while an action's notify step uses it).", args: { type: "object", required: ["id"], properties: { id: str("Channel id.") }, additionalProperties: false } },
  putSchedule: {
    description: "Add or replace a schedule: an action the app runs on a clock, on the live data of its newest release, as the app itself with one role (never as a person: user.key is empty, so its steps choose rows with where). The action asks for nothing and the role must be one that may run it. Runs start when the app is published; its owner can pause them.",
    args: { type: "object", required: ["id", "action", "when", "timezone", "role"], additionalProperties: false, properties: {
      id: str("Schedule id, lower-case with dashes, e.g. friday-reminder.", { pattern: "^[a-z][a-z0-9-]{0,62}$" }),
      title: str("What it does, for people, e.g. Friday timesheet reminder."),
      description: str("Why, in a sentence."),
      action: id("The action it runs (asks for nothing; usually kind steps)."),
      when: str("A cron with five fields, numbers only: minute hour day-of-month month day-of-week (0 or 7 is Sunday), e.g. \"0 16 * * 5\" Fridays 16:00, \"0 9 * * 1-5\" weekdays 09:00, \"*/30 * * * *\" every half hour; or an interval R/<start with offset>/<duration>, e.g. R/2026-01-05T09:00:00-05:00/P1W."),
      timezone: str("IANA time zone the times are in, e.g. America/New_York."),
      catch_up: { enum: ["none", "latest"], description: "none (default): a run missed while the host was down is skipped; latest: the latest missed run runs once." },
      role: str("The one app role a run has (it must be allowed to run the action, and its access decides which rows the run sees)."),
    } },
  },
  removeSchedule: { description: "Remove a schedule.", args: { type: "object", required: ["id"], properties: { id: str("Schedule id.") }, additionalProperties: false } },
  makeVariant: { description: "Not available as an operation; use the catalog's Create variant.", args: { type: "object", properties: {} } },
  applyPatch: { description: "Escape hatch: RFC 6902 add/replace/remove operations on the UMF document. Prefer the typed operations.", args: { type: "array", items: { type: "object", required: ["op", "path"], properties: { op: { enum: ["add", "replace", "remove"] }, path: { type: "string" }, value: {} } } } },
};

/* One room input: a batch of operations, applied in order and saved once. */
export const OPERATIONS_INPUT = {
  type: "object",
  required: ["summary", "operations"],
  properties: {
    summary: { type: "string", description: "One sentence for the version history, e.g. \"Add invoices with lines and expenses\"." },
    operations: {
      type: "array",
      minItems: 1,
      maxItems: 40,
      items: {
        type: "object",
        required: ["op", "args"],
        properties: {
          op: { enum: Object.keys(OPERATION_SCHEMAS).filter((k) => k !== "makeVariant") },
          args: { description: "The operation's arguments (see its schema in the knowledge)." },
        },
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
};
