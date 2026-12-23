/* The way out for the browser that reads websites. Anyone who builds may
   give an address, and the page there decides what else the browser asks
   for, so the browser has no way to the network but this one: a proxy on this
   machine, started for one reading and ended with it.

   For every connection (the page, its redirects, images, scripts, frames,
   requests and sockets, its manifest) the proxy looks the name up itself,
   keeps only addresses on the public internet, and connects to the very
   address it checked. The browser never looks a name up, so a name can't mean
   one address when it is checked and another when it is used. Public means:
   not this machine, not a network it is on, not a private, link-local (cloud
   metadata) or reserved range, in IPv4 or IPv6.

   Every request and every tunnel must bring a secret made for this reading.

   What this does not do. That the browser uses this way out and no other
   rests on its own settings (capture.ts), not on the operating system: a page
   that broke out of the browser could reach what the studio's own programs
   can. On a person's machine the browser's sandbox stands in its way too; in a
   Databricks App there is none (capture.ts). */

import { randomBytes, timingSafeEqual } from "node:crypto";
import { promises as dns } from "node:dns";
import { createServer, request, type IncomingMessage } from "node:http";
import { BlockList, connect, isIP, type AddressInfo, type Socket } from "node:net";
import { networkInterfaces } from "node:os";
import type { Duplex } from "node:stream";

/** What one reading may use, every browser it tries included: time, and bytes to and from websites. */
export const LIMITS = { ms: 90_000, bytes: 100 * 1024 * 1024 };

/* ---------- which addresses are public ---------- */

const list = (type: "ipv4" | "ipv6", nets: string[]) => {
  const l = new BlockList();
  for (const net of nets) { const [address, bits] = net.split("/"); l.addSubnet(address, Number(bits), type); }
  return l;
};
const NOT_PUBLIC_4 = list("ipv4", [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24",
  "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4",
  "168.63.129.16/32", // Azure's platform address: public in form, the host's own in fact
]);
/* Global IPv6 is 2000::/3 alone; that leaves out ::1, private and link-local
   addresses, and IPv4 ones written as IPv6. Within it, the ranges that carry
   an IPv4 address inside (Teredo, 6to4) and those kept for documentation. */
const GLOBAL_6 = list("ipv6", ["2000::/3"]);
const NOT_PUBLIC_6 = list("ipv6", ["2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20"]);

/* The networks this machine is on, whatever their addresses look like: an internal IPv6 network often has global ones. */
function ownNetworks() {
  const l = new BlockList();
  for (const i of Object.values(networkInterfaces()).flat()) {
    const bits = Number(i?.cidr?.split("/")[1]);
    if (i && Number.isInteger(bits)) l.addSubnet(i.address, bits, i.family === "IPv6" ? "ipv6" : "ipv4");
  }
  return l;
}

export function isPublicAddress(address: string): boolean {
  const kind = isIP(address);
  if (!kind || address.includes("%")) return false;
  const type = kind === 4 ? "ipv4" : "ipv6";
  if (kind === 4 ? NOT_PUBLIC_4.check(address, type) : !GLOBAL_6.check(address, type) || NOT_PUBLIC_6.check(address, type)) return false;
  return !ownNetworks().check(address, type);
}

/* ---------- reaching them ---------- */

export type Internet = {
  /** Every address a name has (an address written as a number, in any form, is its own). */
  lookup(host: string): Promise<string[]>;
  /** A connection to an address already checked, never to a name. */
  connect(address: string, port: number): Socket;
};
let internet: Internet = {
  lookup: async (host) => (await dns.lookup(host, { all: true })).map((a) => a.address),
  connect: (address, port) => connect(port, address),
};
/** For tests only: a made-up internet. The rules above stay as they are. */
export const useInternet = (stand: Internet) => { internet = stand; };

const CONNECT_MS = 8000;
const connected = (address: string, port: number, keep: (s: Socket) => Socket) => new Promise<Socket>((resolve, reject) => {
  const s = keep(internet.connect(address, port));
  const late = setTimeout(() => s.destroy(new Error("it did not answer")), CONNECT_MS);
  s.once("connect", () => { clearTimeout(late); s.off("error", reject); resolve(s); });
  s.once("error", (e) => { clearTimeout(late); reject(e); });
  s.once("close", () => { clearTimeout(late); reject(new Error("the connection closed")); });
});

/** Why a host could not be opened: it isn't public, or it can't be reached. */
export type Problem = { notPublic: boolean; message: string };
export type Guard = { url: string; username: string; password: string; problem(host: string): Problem | undefined };

const bare = (host: string) => host.replace(/^\[|\]$/g, "").toLowerCase();

/** Runs until `stop`, which ends every connection; `full` is told when the reading has had all the bytes it may. */
export async function startGuard(stop: AbortSignal, full: () => void): Promise<Guard> {
  const problems = new Map<string, Problem>();
  const open = new Set<Duplex>();
  let bytes = 0;
  const keep = <S extends Duplex>(s: S) => {
    open.add(s);
    s.once("close", () => open.delete(s));
    if (stop.aborted) s.destroy();
    return s;
  };
  /* What goes to and comes from websites. */
  const count = (...streams: NodeJS.ReadableStream[]) => { for (const s of streams) s.on("data", (d) => { bytes += d.length; if (bytes > LIMITS.bytes) full(); }); };

  const username = "studio", password = randomBytes(24).toString("base64url");
  const secret = Buffer.from(`Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`);
  const known = (req: IncomingMessage) => {
    const given = Buffer.from(String(req.headers["proxy-authorization"] ?? ""));
    return given.length === secret.length && timingSafeEqual(given, secret);
  };
  const ASK = `Basic realm="studio"`;

  const reach = async (name: string, port: number): Promise<Socket> => {
    const host = bare(name);
    const fail = (notPublic: boolean, message: string) => { problems.set(host, { notPublic, message }); return new Error(message); };
    const addresses = await internet.lookup(host).catch(() => []);
    if (!addresses.length) throw fail(false, "there is no website of that name");
    const allowed = addresses.filter(isPublicAddress);
    if (!allowed.length) throw fail(true, "it is not on the public internet");
    let last = "";
    for (const address of allowed) {
      stop.throwIfAborted(); // no connection starts once the reading has stopped
      const s = await connected(address, port, keep).catch((e: Error) => { last = e.message; return null; });
      if (s) { problems.delete(host); s.on("error", () => {}); return s; }
    }
    throw fail(false, last);
  };
  const status = (host: string) => (problems.get(bare(host))?.notPublic ? 403 : 502);

  const server = createServer(async (req, res) => {
    if (!known(req)) { res.writeHead(407, { "proxy-authenticate": ASK }).end(); return; }
    let url: URL;
    try { url = new URL(req.url ?? ""); } catch { res.writeHead(400).end(); return; }
    if (url.protocol !== "http:") { res.writeHead(400).end(); return; }
    let socket: Socket;
    try { socket = await reach(url.hostname, Number(url.port || 80)); } catch { res.writeHead(status(url.hostname)).end(); return; }
    if (res.destroyed) { socket.destroy(); return; }
    count(socket, req);
    const { "proxy-connection": _p, "proxy-authorization": _a, ...asked } = req.headers;
    const headers = { ...asked, host: url.host, connection: "close" };
    const out = request({ method: req.method, path: url.pathname + url.search, headers, createConnection: () => socket }, (from: IncomingMessage) => {
      const { connection: _c, "keep-alive": _k, "transfer-encoding": _t, ...rest } = from.headers;
      try { res.writeHead(from.statusCode ?? 502, rest); } catch { socket.destroy(); res.destroy(); return; }
      from.on("error", () => res.destroy());
      from.pipe(res);
    });
    out.on("error", () => { if (res.headersSent) res.destroy(); else res.writeHead(502).end(); });
    res.on("close", () => socket.destroy());
    req.pipe(out);
  });
  server.on("connection", (s) => { keep(s); });
  // https and web sockets: the browser's own encrypted connection, through to the address checked here.
  server.on("connect", async (req: IncomingMessage, client: Duplex, head: Buffer) => {
    client.on("error", () => {});
    if (!known(req)) return client.end(`HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: ${ASK}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
    const to = /^(.+):(\d+)$/.exec(req.url ?? "");
    if (!to) return client.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    let socket: Socket;
    try { socket = await reach(to[1], Number(to[2])); } catch { return client.end(`HTTP/1.1 ${status(to[1])} Refused\r\n\r\n`); }
    if (client.destroyed) return void socket.destroy();
    count(socket, client);
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) socket.write(head);
    socket.pipe(client).pipe(socket);
    socket.on("close", () => client.destroy());
    client.on("close", () => socket.destroy());
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const end = () => { server.close(); for (const s of open) s.destroy(); };
  stop.addEventListener("abort", end);
  if (stop.aborted) end();
  stop.throwIfAborted();

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    username, password,
    problem: (host) => problems.get(bare(host)),
  };
}
