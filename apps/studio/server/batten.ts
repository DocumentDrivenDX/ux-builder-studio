/* Batten, as the studio consumes it: its service inventory and its UMF
   vocabularies, read from the Batten repository (the vendor/batten submodule)
   and never copied or redefined here.

   - The inventory (Batten's docs/services.json) says which capabilities Batten
     provides, by interface, with their status (shipped, designed, requested),
     providers per host, settings schema and known gaps.
   - The vocabularies (batten.application, batten.host, batten.environment;
     Batten CONTRACT-014) are UMF extension packages; the studio registers them
     with UMF so its Batten documents are validated by UMF itself.

   Both are bundled into the deployed studio at build time (JSON imports). */

import inventory from "../../../vendor/batten/docs/services.json" with { type: "json" };
import applicationPackage from "../../../vendor/batten/docs/helix/02-design/schemas/batten.application.package.json" with { type: "json" };
import hostPackage from "../../../vendor/batten/docs/helix/02-design/schemas/batten.host.package.json" with { type: "json" };
import environmentPackage from "../../../vendor/batten/docs/helix/02-design/schemas/batten.environment.package.json" with { type: "json" };

export type BattenService = {
  id: string;
  status: "shipped" | "designed" | "requested";
  kind: "capability" | "module";
  summary: string;
  interface?: { id: string; version: string };
  providers?: Array<{ host: string; name: string; majors: number[] }>;
  settings_schema?: string;
  contract?: string;
  guide?: string;
  design?: string;
  gaps?: string[];
};

/** Where the inventory comes from: the branch the vendor/batten submodule follows (.gitmodules), for links to Batten's contracts and guides. */
export const BATTEN_SOURCE = { repository: "https://github.com/DocumentDrivenDX/batten", branch: "claude/platform-catalog-proposal-3d503a" };

export const battenServices = () => (inventory as { services: BattenService[] }).services;

/** A capability in Batten's inventory, by interface id (e.g. batten.data.catalog). */
export const capability = (interfaceId: string) => battenServices().find((s) => s.kind === "capability" && s.interface?.id === interfaceId) ?? null;

/** Batten's UMF extension packages, to register with a UMF Registry. */
export const battenPackages = () => [applicationPackage, hostPackage, environmentPackage];
