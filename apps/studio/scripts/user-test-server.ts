/* The studio server as the walkthrough (user-test.mjs) runs it: the same
   server, where the name firm.example is a public website served by the
   walkthrough itself. Never part of a deployed studio. */
import { firmSite } from "../test/public-site.ts";

firmSite(Number(process.env.USER_TEST_SITE_PORT));
await import("../server/main.ts");
