/* The studio is reached at one address: its API, its web UI (when it serves
   the built UI itself) and OUI's realtime server, which runs on its own port
   inside the process. Requests under /socket.io/ (socket.io's polling and its
   WebSocket upgrade) are passed to the realtime server as they are; nothing
   else of the realtime server (its /internal and /api/emit routes) is
   reachable from outside.

   On Databricks, with the studio's records host beside the server
   (STUDIO_RECORDS_HOST=batten-databricks, deploy/databricks/start.mjs), the paths
   the browser calls it on (src/batten.ts: /api/session and /api/operations/<op>)
   are passed to it the same way, every header kept: Batten's Databricks host knows
   the person from the identity the workspace forwards (x-forwarded-email,
   x-forwarded-user, x-forwarded-access-token) and checks x-forwarded-host and the
   origin itself. When the records host isn't running, those paths answer 503 with
   the reason, in Batten's reply shape, so the page shows it. */

import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";

export const REALTIME_PREFIX = "/socket.io/";

/* The studio's records host, when it runs beside the server: its port, or why it isn't running. */
export type RecordsUpstream = { port: number } | { down: string };

/* The paths the browser reaches the records host on (src/batten.ts). */
export const isRecordsPath = (url: string | undefined) => {
  const path = (url ?? "").split("?")[0];
  return path === "/api/session" || path.startsWith("/api/operations/");
};

export function createStudioServer(app: http.RequestListener, realtimePort: number | null, records: RecordsUpstream | null = null) {
  const server = http.createServer((req, res) => {
    if (realtimePort && req.url?.startsWith(REALTIME_PREFIX)) return passHttp(req, res, realtimePort);
    if (records && isRecordsPath(req.url)) return "port" in records ? passHttp(req, res, records.port, RECORDS_UNAVAILABLE) : recordsDown(res, records.down);
    app(req, res);
  });
  server.on("upgrade", (req, socket, head) => {
    if (realtimePort && req.url?.startsWith(REALTIME_PREFIX)) return passUpgrade(req, socket, head, realtimePort);
    socket.destroy();
  });
  return server;
}

type Unanswered = (res: http.ServerResponse, e: Error) => void;

const REALTIME_UNAVAILABLE: Unanswered = (res, e) => {
  if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: false, code: "REALTIME_UNAVAILABLE", message: `The assistant's realtime server did not answer (${e.message})` }));
};

const RECORDS_UNAVAILABLE: Unanswered = (res, e) => recordsDown(res, `The studio's records host did not answer (${e.message})`);

/* Batten's reply shape, so src/batten.ts shows the message. */
function recordsDown(res: http.ServerResponse, message: string) {
  if (!res.headersSent) res.writeHead(503, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify({ status: "unavailable", code: "records_host_unavailable", invocation: null, result: { message } }));
}

function passHttp(req: http.IncomingMessage, res: http.ServerResponse, port: number, unanswered: Unanswered = REALTIME_UNAVAILABLE) {
  const upstream = http.request({ host: "127.0.0.1", port, method: req.method, path: req.url, headers: req.headers }, (up) => {
    res.writeHead(up.statusCode ?? 502, up.headers);
    up.pipe(res);
  });
  upstream.on("error", (e) => unanswered(res, e));
  req.pipe(upstream);
}

function passUpgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer, port: number) {
  const upstream = net.connect(port, "127.0.0.1", () => {
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (head?.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  const close = () => { upstream.destroy(); socket.destroy(); };
  upstream.on("error", close);
  socket.on("error", close);
  upstream.on("close", () => socket.destroy());
  socket.on("close", () => upstream.destroy());
}
