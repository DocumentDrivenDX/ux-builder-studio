/* A stand-in for the public internet, for tests and the walkthrough: the name
   firm.example is a public website, really served on a port of this machine.
   Every other name and address is what it is: the rules about which addresses
   may be read are the studio's own, with no exception made for a test. */
import { lookup } from "node:dns/promises";
import { connect } from "node:net";
import { useInternet } from "../server/brand/guard.ts";

const FIRM = "93.184.215.14";

export function firmSite(port: number, names: Record<string, string[]> = {}) {
  useInternet({
    lookup: async (host) => names[host] ?? (host === "firm.example" ? [FIRM] : (await lookup(host, { all: true })).map((a) => a.address)),
    connect: (address, to) => address === FIRM ? connect(port, "127.0.0.1") : connect(to, address),
  });
  return "http://firm.example";
}
