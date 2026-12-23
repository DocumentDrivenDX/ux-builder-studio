import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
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

/* Which studio this is, shown at the foot of its menu (components/StudioVersion.tsx): the
   version in package.json, and the commit it was built from ("changed" when files differ from it). */
function studioVersion() {
  const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: import.meta.dirname, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    const [commit, date] = git("log", "-1", "--format=%h %cs").split(" ");
    return { version, commit, date, changed: git("status", "--porcelain", "--untracked-files=no") !== "" };
  } catch {
    return { version, commit: null, date: null, changed: false }; // built from a copy without its history
  }
}

export default defineConfig({
  plugins: [react()],
  define: { __STUDIO_VERSION__: JSON.stringify(studioVersion()) },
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
