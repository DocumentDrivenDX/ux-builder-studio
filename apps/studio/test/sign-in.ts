/* Signing in as one of the sample organisation's people, the way a browser
   does: follow the redirects through the sample sign-in page, keeping each
   host's cookies. Returns a caller for the studio's API as that person
   (JSON in and out), and raw for a file it answers with. */
import assert from "node:assert/strict";

export type Caller = ((method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>) & { raw: (path: string) => Promise<Response>; /** The session's cookie. */ cookie: string };

export async function signInAs(api: string, idpPort: number, person: string): Promise<Caller> {
  const jars = new Map<string, Map<string, string>>();
  const jar = (u: URL) => jars.get(u.host) ?? (jars.set(u.host, new Map()), jars.get(u.host)!);
  const send = async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const cookie = [...jar(u)].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(url, { ...init, redirect: "manual", headers: { ...(init.headers ?? {}), ...(cookie ? { cookie } : {}) } });
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(";"); const i = kv.indexOf("="); jar(u).set(kv.slice(0, i).trim(), kv.slice(i + 1)); }
    return res;
  };
  let res = await send(`${api}/api/auth/login?return=/`);
  for (let hops = 0; hops < 12; hops++) {
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      const next = new URL(loc, res.url || api).href;
      if (new URL(next).host === new URL(api).host && new URL(next).pathname === "/") break;
      res = await send(next);
      continue;
    }
    const html = await res.text();
    const action = /<form method="post" action="([^"]+)"/.exec(html)?.[1];
    assert.ok(action, `expected the sign-in page, got ${res.status}: ${html.slice(0, 200)}`);
    res = await send(new URL(action, `http://127.0.0.1:${idpPort}`).href, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `person=${person}` });
  }
  const session = jar(new URL(api)).get("studio_session");
  assert.ok(session, `${person} has a studio session`);
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(api + path, { method, headers: { cookie: `studio_session=${session}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  return Object.assign(call, { raw: (path: string) => fetch(api + path, { headers: { cookie: `studio_session=${session}` } }), cookie: `studio_session=${session}` });
}
