/* Where the studio has no system browser (a Databricks App): a self-contained
   Chromium build, unpacked at deploy time (deploy/databricks/install.mjs) into
   STUDIO_CHROMIUM_DIR with its own libraries and fonts. The app's container allows no
   browser sandbox. Playwright's launch options for it, or null where Playwright's own
   browsers are used. Brand capture (brand/capture.ts) and the design check
   (design-check.ts) start it. */
import { delimiter, resolve } from "node:path";

export function bundledChromium() {
  if (!process.env.STUDIO_CHROMIUM_DIR) return null;
  const dir = resolve(process.env.STUDIO_CHROMIUM_DIR);
  return {
    executablePath: `${dir}/chromium`, headless: true, chromiumSandbox: false,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    env: { LD_LIBRARY_PATH: [`${dir}/lib`, `${dir}/swiftshader`, process.env.LD_LIBRARY_PATH].filter(Boolean).join(delimiter), FONTCONFIG_PATH: `${dir}/fonts` },
  };
}
