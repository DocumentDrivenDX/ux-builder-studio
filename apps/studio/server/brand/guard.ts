/* The way out for the browser that reads websites. Anyone who builds may give
   the studio an address, and the page at that address decides what else the
   browser asks for, so the browser has no way to the network but this one: a
   proxy on this machine, started for one reading and closed with it.

   For every connection (the page, its redirects, images, scripts, frames,
   requests and sockets, its manifest) the proxy looks the name up itself,
   keeps only addresses on the public internet, and connects to the very
   address it checked. The browser never looks a name up, so a name can't mean
   one address when it is checked and another when it is used.

   Public means: not this machine, not a network it is on, not a private,
   link-local (cloud metadata) or reserved range, in IPv4 or IPv6, nor an IPv6
   address that carries such an IPv4 one.

   Only the browser it was started for may use it: every request and every
   tunnel must bring a secret made for this one reading.

   What this does not do. The browser is made to use this way out, and no
   other, by its own settings (capture.ts): the proxy, no names looked up, no
   calls or QUIC outside the proxy. The operating system doesn't enforce that:
   the browser runs as the studio's own user, on the studio's own network. A
   page that only does what pages can do stays inside these settings. One that
   takes over the part of the browser that runs pages is still held by the
   browser's sandbox, which is why a deployed studio needs one. One that gets
   out of the sandbox too could reach whatever the studio can. Closing that
   needs the host: a container or a network rule for the browser alone. */

import { randomBytes, timingSafeEqual } from "node:crypto";
import { promises as dns } from "node:dns";
import { createServer, request, type IncomingMessage } from "node:http";
import { BlockList, connect, isIP, type AddressInfo, type Socket } from "node:net";
import { networkInterfaces } from "node:os";
import type { Duplex } from "node:stream";

/** What one reading may use, and how many may wait for theirs. */
export const LIMITS = {
  /** A reading from start to end, in every browser it tries. */
  captureMs: 90_000,
  /** Readings waiting while one runs. */
  waiting: 5,
  /** What passes through one browser's way out, both directions together. */
  bytes: 100 * 1024 * 1024,
  /** The browser's connections to it at once (Chromium itself keeps to 32 for a proxy). */
  connections: 64,
};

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
   addresses. Within it, the ranges kept for protocols and documentation. */
const GLOBAL_6 = list("ipv6", ["2000::/3"]);
const NOT_PUBLIC_6 = list("ipv6", ["2001::/23", "2001:db8::/32", "3fff::/20"]);

/* The IPv4 addresses an IPv6 one carries: where it really leads, in part or whole. */
function carried(address: string): { v4: string[]; only: boolean } {
  // As the URL standard writes it: hexadecimal groups, the longest run of zeros as "::".
  const [head, tail] = new URL(`http://[${address}]`).hostname.slice(1, -1).split("::");
  const groups = (s?: string) => (s ? s.split(":").map((x) => parseInt(x, 16)) : []);
  const h = groups(head), t = groups(tail);
  const g = tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill(0), ...t];
  const v4 = (hi: number, lo: number) => [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
  const zeros = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  const last = v4(g[6], g[7]);
  if (zeros(0, 5) && (g[5] === 0xffff || g[5] === 0)) return { v4: [last], only: true }; // IPv4 written as IPv6
  if (g[0] === 0x64 && g[1] === 0xff9b && zeros(2, 6)) return { v4: [last], only: true }; // NAT64
  if (g[0] === 0x2002) return { v4: [v4(g[1], g[2])], only: true }; // 6to4
  if (g[0] === 0x2001 && g[1] === 0) return { v4: [v4(g[2], g[3]), v4(g[6] ^ 0xffff, g[7] ^ 0xffff)], only: true }; // Teredo: its server, and its client's address inverted
  if ((g[4] === 0 || g[4] === 0x200) && g[5] === 0x5efe) return { v4: [last], only: false }; // ISATAP, within any network
  return { v4: [], only: false };
}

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
  if (kind === 6) {
    const { v4, only } = carried(address);
    if (!v4.every(isPublicAddress)) return false;
    if (only) return true;
  }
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
export type Guard = { url: string; username: string; password: string; /** It carried all it may: it carries nothing more. */ overLimit(): boolean; problem(host: string): Problem | undefined; close(): Promise<void> };

const bare = (host: string) => host.replace(/^\[|\]$/g, "").toLowerCase();

export async function startGuard(): Promise<Guard> {
  const problems = new Map<string, Problem>();
  const open = new Set<Duplex>();
  let closed = false, bytes = 0;
  const over = () => bytes > LIMITS.bytes;
  const closeAll = () => { for (const s of open) s.destroy(); };
  const keep = <S extends Duplex>(s: S) => {
    open.add(s);
    s.once("close", () => open.delete(s));
    if (closed) s.destroy();
    return s;
  };
  /* What goes to and comes from websites counts; over the limit, every connection ends. */
  const count = (s: Socket) => {
    s.on("data", (d) => { bytes += d.length; if (over()) closeAll(); });
    const write = s.write.bind(s);
    s.write = ((d: any, ...rest: any[]) => { bytes += d.length; if (over()) { closeAll(); return false; } return (write as any)(d, ...rest); }) as typeof s.write;
    return s;
  };

  const username = "studio", password = randomBytes(24).toString("base64url");
  const secret = Buffer.from(`Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`);
  const known = (req: IncomingMessage) => {
    const given = Buffer.from(String(req.headers["proxy-authorization"] ?? ""));
    return given.length === secret.length && timingSafeEqual(given, secret);
  };
  const ASK = `Basic realm="studio"`;

  const reach = async (name: string, port: number): Promise<Socket> => {
    const host = bare(name);
    if (over()) throw new Error("the site sent more than the studio reads");
    const fail = (notPublic: boolean, message: string) => { problems.set(host, { notPublic, message }); return new Error(message); };
    const addresses = await internet.lookup(host).catch(() => []);
    if (!addresses.length) throw fail(false, "there is no website of that name");
    const allowed = addresses.filter(isPublicAddress);
    if (!allowed.length) throw fail(true, "it is not on the public internet");
    let last = "";
    for (const address of allowed) {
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
    count(socket);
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
  server.maxConnections = LIMITS.connections;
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
    count(socket);
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) socket.write(head);
    socket.pipe(client).pipe(socket);
    socket.on("close", () => client.destroy());
    client.on("close", () => socket.destroy());
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    username, password,
    overLimit: over,
    problem: (host) => problems.get(bare(host)),
    close: () => new Promise((resolve) => { closed = true; server.close(() => resolve()); closeAll(); }),
  };
}
