import { defineConfig, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";

const webPort = Number(process.env.STUDIO_WEB_PORT ?? 5173);
const batten = `http://127.0.0.1:${process.env.STUDIO_BATTEN_PORT ?? 8820}`;
/* The Batten host with the studio's own records (scripts/dev.mjs). Batten accepts
   a change only from its own origin, so a request from this page has its Origin
   rewritten to Batten's; one from anywhere else keeps its own and is refused. */
const toBatten: ProxyOptions = {
  target: batten,
  changeOrigin: true,
  configure: (proxy) => {
    proxy.on("proxyReq", (req) => {
      const origin = req.getHeader("origin");
      if (origin === `http://localhost:${webPort}` || origin === `http://127.0.0.1:${webPort}`) req.setHeader("origin", batten);
    });
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: webPort,
    strictPort: true,
    proxy: {
      // Moved to Batten (docs/helix/02-design/studio-on-batten-plan.md); listed before /api so they win.
      "/api/operations": toBatten,
      "/api/session": toBatten,
      "/api/local-session": toBatten,
      "/api/logout": toBatten,
      "/api": { target: `http://127.0.0.1:${process.env.STUDIO_API_PORT ?? 8787}`, changeOrigin: false },
      // The assistant's realtime connection, through the studio server (server/proxy.ts), as when it is deployed.
      "/socket.io": { target: `http://127.0.0.1:${process.env.STUDIO_API_PORT ?? 8787}`, changeOrigin: false, ws: true },
    },
  },
  preview: { port: webPort },
});
