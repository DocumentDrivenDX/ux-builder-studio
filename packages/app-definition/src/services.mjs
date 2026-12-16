/* Ready-made connections to well-known services, for umf.connect: each one's
   address, how people (or the app, installed in an organisation) sign in, and
   operations with their paging and sample answers, so an app gets them right
   the first time. They are definitions, not code: useService (ops.mjs) puts
   one into an app as an ordinary connection and its secrets, filling in the
   values only the app knows (which repositories, whose login, which dates)
   where an operation says {"$value": name}. Nothing here is app-specific. */

const v = (name) => ({ $value: name });
const thisWeek = { "start-of-week": [{ today: [] }] };
const nextWeek = { "add-days": [{ "start-of-week": [{ today: [] }] }, 7] };
const ex = (tree) => ({ expr: tree });
const at = (date, time = "T00:00:00Z") => ex({ cat: [v(date), time] });

const RANGE = {
  from: { description: "The first day to bring in (YYYY-MM-DD), e.g. params.week", default: thisWeek },
  to: { description: "The day after the last day (YYYY-MM-DD), e.g. add-days(params.week, 7)", default: nextWeek },
};

const githubOps = (scope) => [
  { id: "me", title: "Who the person is on GitHub (their login)", method: "GET", path: "/user",
    sample: { body: { login: "sample-dev", id: 1001, name: "Sample Developer", email: "dev@example.com" } } },
  ...(scope === "person" ? [{ id: "repositories", title: "The repositories the person works on, most recently pushed first", method: "GET", path: "/user/repos",
    query: { per_page: "100", sort: "pushed", affiliation: "owner,collaborator,organization_member" }, paging: { kind: "link", maxPages: 3 },
    sample: { body: [{ id: 11, full_name: "acme/web", name: "web", private: true, html_url: "https://github.com/acme/web", pushed_at: "2026-12-08T16:00:00Z" }, { id: 12, full_name: "acme/api", name: "api", private: true, html_url: "https://github.com/acme/api", pushed_at: "2026-12-07T11:00:00Z" }] } }]
    : [{ id: "repositories", title: "The repositories the app is installed on", method: "GET", path: "/installation/repositories", query: { per_page: "100" }, items: "/repositories", paging: { kind: "link", maxPages: 3 },
      sample: { body: { total_count: 2, repositories: [{ id: 11, full_name: "acme/web", name: "web", private: true, html_url: "https://github.com/acme/web" }, { id: 12, full_name: "acme/api", name: "api", private: true, html_url: "https://github.com/acme/api" }] } } }]),
  { id: "commits", title: "A person's commits in each chosen repository, in the date range", method: "GET", path: "/repos/{owner}/{repo}/commits",
    each: v("repos"),
    pathParams: { owner: ex({ first: [{ split: [{ var: "each" }, "/"] }] }), repo: ex({ last: [{ split: [{ var: "each" }, "/"] }] }) },
    query: { author: ex(v("login")), since: at("from"), until: at("to"), per_page: "100" }, paging: { kind: "link", maxPages: 3 },
    sample: { body: [
      { sha: "a1b2c3d", html_url: "https://github.com/acme/web/commit/a1b2c3d", commit: { message: "Add the export button to the report page", author: { name: "Sample Developer", date: "2026-12-08T15:12:00Z" } } },
      { sha: "d4e5f6a", html_url: "https://github.com/acme/web/commit/d4e5f6a", commit: { message: "Fix the totals when a week spans two months", author: { name: "Sample Developer", date: "2026-12-09T10:40:00Z" } } },
    ] } },
  { id: "pull-requests", title: "Pull requests the person opened, reviewed or commented on, updated in the date range", method: "GET", path: "/search/issues",
    query: { q: ex({ cat: ["is:pr involves:", v("login"), " updated:", v("from"), "..", { "add-days": [v("to"), -1] }] }), per_page: "100" }, items: "/items", paging: { kind: "link", maxPages: 3 },
    sample: { body: { total_count: 1, items: [{ id: 501, number: 42, title: "Export the weekly report", html_url: "https://github.com/acme/web/pull/42", repository_url: "https://api.github.com/repos/acme/web", state: "open", user: { login: "sample-dev" }, created_at: "2026-12-08T09:00:00Z", updated_at: "2026-12-09T12:00:00Z" }] } } },
];

export const SERVICES = {
  github: {
    title: "GitHub",
    description: "Repositories, commits and pull requests. A person connects their own account (a GitHub App's user sign-in, read-only), or the app is installed in the organisation and signs in as itself (for schedules).",
    setup: {
      person: "Register a GitHub App (Settings > Developer settings > GitHub Apps) with read-only Contents, Metadata and Pull requests permissions, and the studio's sign-in return address as its callback URL; keep 'Expire user authorization tokens' on. Set its client id and a client secret as the app's secrets.",
      app: "Use the same GitHub App, installed on the organisation's repositories. Set its App ID, a private key (generated on the App's page, PEM) and the installation's id (in the address of the installation's settings page) as the app's secrets.",
    },
    values: {
      ...RANGE,
      login: { description: "The person's GitHub login, e.g. from the me operation kept on their row (user.row.github_login)", default: null },
      repos: { description: "The repositories to read, as owner/name, e.g. map(rows(repository, row.tracked), row.full_name)", default: [] },
    },
    person: {
      secrets: [{ id: "github-client-id", title: "GitHub App client id" }, { id: "github-client-secret", title: "GitHub App client secret" }],
      connection: {
        title: "GitHub", baseUrl: "https://api.github.com", headers: { "x-github-api-version": "2022-11-28" },
        auth: { kind: "oauth2-user", authorizeUrl: "https://github.com/login/oauth/authorize", tokenUrl: "https://github.com/login/oauth/access_token", clientId: { secret: "github-client-id" }, secret: "github-client-secret", scopes: [] },
        operations: githubOps("person"),
      },
    },
    app: {
      secrets: [{ id: "github-app-id", title: "GitHub App id" }, { id: "github-app-private-key", title: "GitHub App private key (PEM)" }, { id: "github-installation-id", title: "GitHub App installation id" }],
      connection: {
        title: "GitHub (installed in the organisation)", baseUrl: "https://api.github.com", headers: { "x-github-api-version": "2022-11-28" },
        auth: { kind: "jwt-exchange", issuer: { secret: "github-app-id" }, privateKey: { secret: "github-app-private-key" }, values: { installation: { secret: "github-installation-id" } }, exchange: { url: "https://api.github.com/app/installations/{installation}/access_tokens", method: "POST", tokenAt: "/token", expiresAt: "/expires_at" } },
        operations: githubOps("app"),
      },
    },
  },

  gitlab: {
    title: "GitLab",
    description: "Projects and the person's own activity (pushes with their commit titles, merge requests, comments). The person connects their own account.",
    setup: { person: "Add an application (User or Group settings > Applications) with the read_api scope and the studio's sign-in return address as its redirect URI. Set its application id and secret as the app's secrets. For a self-managed GitLab, give useService its baseUrl." },
    values: { ...RANGE },
    person: {
      secrets: [{ id: "gitlab-client-id", title: "GitLab application id" }, { id: "gitlab-client-secret", title: "GitLab application secret" }],
      connection: {
        title: "GitLab", baseUrl: "https://gitlab.com/api/v4",
        auth: { kind: "oauth2-user", authorizeUrl: "https://gitlab.com/oauth/authorize", tokenUrl: "https://gitlab.com/oauth/token", clientId: { secret: "gitlab-client-id" }, secret: "gitlab-client-secret", scopes: ["read_api"] },
        operations: [
          { id: "me", title: "Who the person is on GitLab", method: "GET", path: "/user", sample: { body: { id: 7, username: "sample-dev", name: "Sample Developer" } } },
          { id: "projects", title: "The projects the person is a member of, most recently active first", method: "GET", path: "/projects", query: { membership: "true", order_by: "last_activity_at", per_page: "100" }, paging: { kind: "link", maxPages: 3 },
            sample: { body: [{ id: 21, path_with_namespace: "acme/web", name: "web", web_url: "https://gitlab.com/acme/web", last_activity_at: "2026-12-08T16:00:00Z" }] } },
          { id: "activity", title: "The person's own activity in the date range (pushes, merge requests, comments)", method: "GET", path: "/events",
            query: { after: ex({ "add-days": [v("from"), -1] }), before: ex(v("to")), per_page: "100" }, paging: { kind: "link", maxPages: 3 },
            sample: { body: [{ id: 9001, action_name: "pushed to", project_id: 21, created_at: "2026-12-08T15:12:00Z", target_type: null, target_title: null, push_data: { commit_count: 2, ref: "main", commit_title: "Add the export button to the report page" } }, { id: 9002, action_name: "opened", project_id: 21, created_at: "2026-12-09T09:00:00Z", target_type: "MergeRequest", target_title: "Export the weekly report" }] } },
        ],
      },
    },
  },

  jira: {
    title: "Jira (Atlassian Cloud)",
    description: "Issues the person is assigned to or reported, updated in the date range. The person connects their own Atlassian account; the sites operation lists the Jira sites they can reach (the site id goes in the issues address).",
    setup: { person: "Create an OAuth 2.0 (3LO) app in the Atlassian developer console with the read:jira-work and read:jira-user scopes, and the studio's sign-in return address as its callback URL. Set its client id and secret as the app's secrets." },
    values: { ...RANGE, site: { description: "The Jira site's id (from the sites operation), e.g. first(rows(jira_site)).id", default: null } },
    person: {
      secrets: [{ id: "atlassian-client-id", title: "Atlassian app client id" }, { id: "atlassian-client-secret", title: "Atlassian app client secret" }],
      connection: {
        title: "Jira", baseUrl: "https://api.atlassian.com",
        auth: { kind: "oauth2-user", authorizeUrl: "https://auth.atlassian.com/authorize", tokenUrl: "https://auth.atlassian.com/oauth/token", clientId: { secret: "atlassian-client-id" }, secret: "atlassian-client-secret", scopes: ["read:jira-work", "read:jira-user", "offline_access"], params: { audience: "api.atlassian.com", prompt: "consent" } },
        operations: [
          { id: "sites", title: "The Jira sites the person can reach", method: "GET", path: "/oauth/token/accessible-resources", sample: { body: [{ id: "site-1", name: "acme", url: "https://acme.atlassian.net" }] } },
          { id: "issues", title: "Issues assigned to or reported by the person, updated in the date range", method: "GET", path: "/ex/jira/{site}/rest/api/3/search/jql",
            pathParams: { site: ex(v("site")) },
            query: { jql: ex({ cat: ["(assignee = currentUser() OR reporter = currentUser()) AND updated >= \"", v("from"), "\" AND updated < \"", v("to"), "\" ORDER BY updated DESC"] }), fields: "summary,status,updated,project", maxResults: "100" },
            items: "/issues", paging: { kind: "cursor", next: "/nextPageToken", param: "nextPageToken", maxPages: 3 },
            sample: { body: { issues: [{ id: "10001", key: "WEB-42", fields: { summary: "Export the weekly report", status: { name: "In Progress" }, updated: "2026-12-09T12:00:00.000+0000", project: { key: "WEB", name: "Web" } } }] } } },
        ],
      },
    },
  },

  linear: {
    title: "Linear",
    description: "Issues assigned to the person, updated since a date. The person connects their own Linear account.",
    setup: { person: "Create an OAuth application in Linear (Settings > API > OAuth applications) with the read scope and the studio's sign-in return address as its callback URL. Set its client id and secret as the app's secrets." },
    values: { ...RANGE },
    person: {
      secrets: [{ id: "linear-client-id", title: "Linear client id" }, { id: "linear-client-secret", title: "Linear client secret" }],
      connection: {
        title: "Linear", baseUrl: "https://api.linear.app",
        auth: { kind: "oauth2-user", authorizeUrl: "https://linear.app/oauth/authorize", tokenUrl: "https://api.linear.app/oauth/token", clientId: { secret: "linear-client-id" }, secret: "linear-client-secret", scopes: ["read"] },
        operations: [
          { id: "issues", title: "Issues assigned to the person, updated since the first day", method: "POST", path: "/graphql",
            body: { query: "query($after: String, $from: DateTimeOrDuration) { viewer { assignedIssues(first: 100, after: $after, filter: { updatedAt: { gte: $from } }) { nodes { id identifier title url updatedAt state { name } team { key } } pageInfo { hasNextPage endCursor } } } }", variables: { after: null, from: at("from") } },
            items: "/data/viewer/assignedIssues/nodes", paging: { kind: "cursor", next: "/data/viewer/assignedIssues/pageInfo/endCursor", more: "/data/viewer/assignedIssues/pageInfo/hasNextPage", in: "body", param: "/variables/after", maxPages: 3 },
            sample: { body: { data: { viewer: { assignedIssues: { nodes: [{ id: "lin-1", identifier: "WEB-42", title: "Export the weekly report", url: "https://linear.app/acme/issue/WEB-42", updatedAt: "2026-12-09T12:00:00.000Z", state: { name: "In Progress" }, team: { key: "WEB" } }], pageInfo: { hasNextPage: false, endCursor: null } } } } } } },
        ],
      },
    },
  },

  "google-calendar": {
    title: "Google Calendar",
    description: "The person's meetings in the date range, each repeat as its own event. The person connects their own Google account.",
    setup: { person: "Create an OAuth client (Google Cloud console > APIs & Services > Credentials, type Web application) with the studio's sign-in return address as an authorised redirect URI, and enable the Google Calendar API. Set its client id and secret as the app's secrets." },
    values: { ...RANGE },
    person: {
      secrets: [{ id: "google-client-id", title: "Google OAuth client id" }, { id: "google-client-secret", title: "Google OAuth client secret" }],
      connection: {
        title: "Google Calendar", baseUrl: "https://www.googleapis.com/calendar/v3",
        auth: { kind: "oauth2-user", authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth", tokenUrl: "https://oauth2.googleapis.com/token", clientId: { secret: "google-client-id" }, secret: "google-client-secret", scopes: ["https://www.googleapis.com/auth/calendar.readonly"], params: { access_type: "offline", prompt: "consent" } },
        operations: [
          { id: "events", title: "The person's meetings in the date range", method: "GET", path: "/calendars/primary/events",
            query: { timeMin: at("from"), timeMax: at("to"), singleEvents: "true", orderBy: "startTime", maxResults: "250" },
            items: "/items", paging: { kind: "cursor", next: "/nextPageToken", param: "pageToken", maxPages: 3 },
            sample: { body: { items: [{ id: "evt-1", summary: "WEB-42 design review", start: { dateTime: "2026-12-08T15:00:00Z" }, end: { dateTime: "2026-12-08T16:00:00Z" }, attendees: [{ email: "dev@example.com", self: true, responseStatus: "accepted" }] }] } } },
        ],
      },
    },
  },
};

/** The ready-made services, as the App Expert reads them: id, title, what it gives, sign-ins, values and operations. */
export function describeServices() {
  return Object.entries(SERVICES).map(([id, s]) => ({
    id, title: s.title, description: s.description,
    signIn: ["person", "app"].filter((k) => s[k]),
    values: Object.fromEntries(Object.entries(s.values ?? {}).map(([k, x]) => [k, x.description])),
    operations: Object.fromEntries(["person", "app"].filter((k) => s[k]).map((k) => [k, s[k].connection.operations.map((o) => `${o.id}: ${o.title}`)])),
    setup: s.setup,
  }));
}

/* Put an app's own values where a service's operations say {"$value": name}. */
export function fillValues(node, values) {
  if (Array.isArray(node)) return node.map((x) => fillValues(x, values));
  if (node && typeof node === "object") {
    if (Object.keys(node).length === 1 && "$value" in node) return values[node.$value];
    return Object.fromEntries(Object.entries(node).map(([k, x]) => [k, fillValues(x, values)]));
  }
  return node;
}
