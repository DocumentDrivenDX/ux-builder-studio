/* The Databricks workspace the studio runs in, when it runs as a Databricks
   App (or is pointed at one from this machine).

   - host(): the workspace's https URL. Databricks Apps sets DATABRICKS_HOST
     to the bare host name; people set it with https://. Both work.
   - serviceToken(): an OAuth access token for the app's own service
     principal (DATABRICKS_CLIENT_ID and DATABRICKS_CLIENT_SECRET, which
     Databricks Apps sets), from the workspace's token endpoint, kept until
     shortly before it expires. On this machine, DATABRICKS_TOKEN (for
     example from `databricks auth token`) stands in for it.

   The service principal is the studio's own identity: it connects to the
   studio's Lakebase database and calls the AI model. Reading the
   organisation's data never uses it; that is always done with the person's
   own token (auth.ts, catalog/). */

export function host(): string | null {
  const raw = process.env.DATABRICKS_HOST?.trim();
  if (!raw) return null;
  return (/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).replace(/\/$/, "");
}

export function needHost(): string {
  const h = host();
  if (!h) throw new Error("DATABRICKS_HOST is not set");
  return h;
}

let cached: { token: string; expiresAt: number } | null = null;
let inFlight: Promise<string> | null = null;

export function hasServiceIdentity() {
  return !!((process.env.DATABRICKS_CLIENT_ID && process.env.DATABRICKS_CLIENT_SECRET) || process.env.DATABRICKS_TOKEN);
}

export async function serviceToken(): Promise<string> {
  const id = process.env.DATABRICKS_CLIENT_ID;
  const secret = process.env.DATABRICKS_CLIENT_SECRET;
  if (!id || !secret) {
    const t = process.env.DATABRICKS_TOKEN;
    if (t) return t;
    throw new Error("No Databricks identity: set DATABRICKS_CLIENT_ID and DATABRICKS_CLIENT_SECRET (Databricks Apps sets them), or DATABRICKS_TOKEN");
  }
  if (cached && cached.expiresAt - 5 * 60_000 > Date.now()) return cached.token;
  return (inFlight ??= (async () => {
    try {
      const res = await fetch(`${needHost()}/oidc/v1/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}` },
        body: new URLSearchParams({ grant_type: "client_credentials", scope: "all-apis" }),
      });
      const body: any = await res.json().catch(() => ({}));
      if (!res.ok || !body.access_token) throw new Error(`The workspace refused the studio's service principal a token (${res.status}): ${body.error_description ?? body.error ?? "no reason given"}`);
      cached = { token: body.access_token, expiresAt: Date.now() + Number(body.expires_in ?? 3600) * 1000 };
      return cached.token;
    } finally {
      inFlight = null;
    }
  })());
}
