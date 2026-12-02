/* The studio is reached at one address: its API, its web UI (when it serves
   the built UI itself) and OUI's realtime server, which runs on its own port
   inside the process. Requests under /socket.io/ (socket.io's polling and its
   WebSocket upgrade) are passed to the realtime server as they are; nothing
   else of the realtime server (its /internal and /api/emit routes) is
   reachable from outside. */

import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";

export const REALTIME_PREFIX = "/socket.io/";

export function createStudioServer(app: http.RequestListener, realtimePort: number | null) {
  const server = http.createServer((req, res) => {
    if (realtimePort && req.url?.startsWith(REALTIME_PREFIX)) return passHttp(req, res, realtimePort);
    app(req, res);
  });
  server.on("upgrade", (req, socket, head) => {
    if (realtimePort && req.url?.startsWith(REALTIME_PREFIX)) return passUpgrade(req, socket, head, realtimePort);
    socket.destroy();
  });
  return server;
}

function passHttp(req: http.IncomingMessage, res: http.ServerResponse, port: number) {
  const upstream = http.request({ host: "127.0.0.1", port, method: req.method, path: req.url, headers: req.headers }, (up) => {
    res.writeHead(up.statusCode ?? 502, up.headers);
    up.pipe(res);
  });
  upstream.on("error", (e) => {
    if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: false, code: "REALTIME_UNAVAILABLE", message: `The assistant's realtime server did not answer (${e.message})` }));
  });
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
