/* Who signs in, and which data catalog the studio reads, from the
   environment. On this machine the default is the person running the studio:
   signed in to the Databricks CLI (DATABRICKS_CONFIG_PROFILE), they are who
   the workspace says, with its groups and its Unity Catalog read as them;
   otherwise one local owner, with no catalog. The made-up organisation
   (STUDIO_AUTH=local) is for the automated tests only. */

import { join } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Auth, publicUrl, type AuthConfig } from "./auth.js";
import { setCatalog } from "./catalog/service.js";
import { UnityCatalog } from "./catalog/unity.js";
import { CATALOG_AUDIENCE, startCatalogServer } from "./org/catalog-server.js";
import { startLocalIdp } from "./org/idp.js";
import { ORG } from "./org/sample-org.js";
import { host as databricksHost } from "./databricks.js";

const here = dirname(fileURLToPath(import.meta.url));

export async function startOrganisation() {
  const mode = (process.env.STUDIO_AUTH ?? (process.env.DATABRICKS_CONFIG_PROFILE ? "databricks-cli" : "none")) as AuthConfig["mode"];
  const dataDir = join(process.env.STUDIO_DATA_DIR ?? join(here, "..", ".data"), "org");
  const closers: Array<() => Promise<void>> = [];
  // On this machine as yourself, you build; elsewhere only the builder groups do.
  const builderGroups = (process.env.STUDIO_BUILDER_GROUPS ?? (mode === "databricks-cli" ? "*" : "studio-builders")).split(",").map((s) => s.trim()).filter(Boolean);
  let auth: Auth;
  let catalogMode = process.env.STUDIO_CATALOG ?? (mode === "local" ? "local" : "none");

  if (mode === "local") {
    const idpPort = Number(process.env.STUDIO_IDP_PORT ?? 8790);
    const pub = publicUrl();
    const alt = pub.replace("//localhost", "//127.0.0.1");
    const idp = await startLocalIdp({ port: idpPort, dataDir, redirectUris: [...new Set([`${pub}/api/auth/callback`, `${alt}/api/auth/callback`])], postLogoutUris: [...new Set([pub, alt])] });
    closers.push(idp.close);
    auth = new Auth({ mode, issuer: idp.issuer, clientId: idp.clientId, clientSecret: idp.clientSecret, groupsClaim: "groups", builderGroups, publicUrl: pub, resource: CATALOG_AUDIENCE, label: `${ORG.name} (sample organisation, on this computer)` });
    if (catalogMode === "local") {
      const port = Number(process.env.STUDIO_CATALOG_PORT ?? 8791);
      const cat = await startCatalogServer({ port, issuer: idp.issuer, dataDir });
      closers.push(cat.close);
      setCatalog(new UnityCatalog({ host: cat.url, warehouseId: "local", label: `${ORG.name} data catalog (sample, on this computer)`, local: true }));
    }
  } else if (mode === "oidc") {
    const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`STUDIO_AUTH=oidc needs ${k}`); return v; };
    auth = new Auth({ mode, issuer: need("OIDC_ISSUER"), clientId: need("OIDC_CLIENT_ID"), clientSecret: process.env.OIDC_CLIENT_SECRET ?? null, groupsClaim: process.env.OIDC_GROUPS_CLAIM ?? "groups", builderGroups, publicUrl: publicUrl(), resource: process.env.OIDC_RESOURCE ?? null, label: process.env.OIDC_LABEL ?? new URL(need("OIDC_ISSUER")).host });
  } else if (mode === "databricks") {
    // The studio is a Databricks App: the workspace signs people in, and its Unity Catalog is the data catalog.
    const h = databricksHost();
    if (!h) throw new Error("STUDIO_AUTH=databricks needs DATABRICKS_HOST (Databricks Apps sets it)");
    auth = new Auth({ mode, issuer: null, clientId: null, clientSecret: null, groupsClaim: "groups", builderGroups, publicUrl: publicUrl(), resource: null, label: `Databricks workspace ${new URL(h).host}`, organisation: process.env.STUDIO_ORG_LABEL ?? `Databricks workspace ${new URL(h).host}`, adminGroups: ["admins"] });
    catalogMode = process.env.STUDIO_CATALOG ?? "unity";
  } else if (mode === "databricks-cli") {
    // This machine, as the person signed in to the Databricks CLI: the same identity, groups and catalog as the deployed studio.
    // Only they sign in here, so they become its admin (account.ts: the first person to sign in).
    const h = databricksHost();
    if (!h) throw new Error("STUDIO_AUTH=databricks-cli needs DATABRICKS_HOST (the workspace, e.g. https://adb-….azuredatabricks.net)");
    if (!process.env.DATABRICKS_CONFIG_PROFILE) throw new Error("STUDIO_AUTH=databricks-cli needs DATABRICKS_CONFIG_PROFILE (your Databricks CLI profile)");
    auth = new Auth({ mode, issuer: null, clientId: null, clientSecret: null, groupsClaim: "groups", builderGroups, publicUrl: publicUrl(), resource: null, label: `Databricks workspace ${new URL(h).host}, as you (CLI profile ${process.env.DATABRICKS_CONFIG_PROFILE})`, organisation: `Databricks workspace ${new URL(h).host}` });
    catalogMode = process.env.STUDIO_CATALOG ?? (process.env.DATABRICKS_WAREHOUSE_ID ? "unity" : "none");
  } else {
    auth = new Auth({ mode: "none", issuer: null, clientId: null, clientSecret: null, groupsClaim: "groups", builderGroups, publicUrl: publicUrl(), resource: null, label: "No sign-in" });
    if (catalogMode === "local") catalogMode = "none";
  }

  if (catalogMode === "unity") {
    const host = databricksHost();
    const warehouseId = process.env.DATABRICKS_WAREHOUSE_ID;
    if (!host || !warehouseId) throw new Error("STUDIO_CATALOG=unity needs DATABRICKS_HOST and DATABRICKS_WAREHOUSE_ID");
    // STUDIO_CATALOGS limits what the studio offers to these catalogs (comma-separated); otherwise every catalog the person can see, but system ones.
    const only = (process.env.STUDIO_CATALOGS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    setCatalog(new UnityCatalog({ host, warehouseId, label: process.env.STUDIO_CATALOG_LABEL ?? `Unity Catalog at ${new URL(host).host}`, local: false, ...(only.length ? { only } : {}) }));
  } else if (catalogMode === "none") {
    setCatalog(null);
  }
  return { auth, close: async () => { for (const c of closers.reverse()) await c().catch(() => {}); } };
}
