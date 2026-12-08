/* The account as the browser sees it: the organisation, the person's studio
   roles and teams (server/account.ts). Read once and shared; anything that
   changes it says so, and every reader reads it again. */
import { useEffect, useState } from "react";
import { api, type Account, type ScopeInput } from "./api";

const EVENT = "studio:account";
let cached: Promise<Account> | null = null;

export function refreshAccount() {
  cached = null;
  window.dispatchEvent(new Event(EVENT));
}

export function useAccount() {
  const [account, setAccount] = useState<Account | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => {
      cached ??= api.account().catch((e) => { cached = null; throw e; });
      cached.then((a) => { if (live) setAccount(a); }, () => {});
    };
    load();
    window.addEventListener(EVENT, load);
    return () => { live = false; window.removeEventListener(EVENT, load); };
  }, []);
  return account;
}

/* Where the person may keep something (make it there, or move it there): their own space, the teams they build in, the organisation if they run it. */
export function placesFor(account: Account | null): Array<{ value: string; label: string; scope: ScopeInput }> {
  if (!account) return [];
  const { roles } = account.me;
  return [
    ...(roles.builder ? [{ value: "personal", label: account.organisation.solo ? "My library" : "Just me (personal)", scope: { kind: "personal" } as ScopeInput }] : []),
    ...account.teams.filter((t) => roles.admin || (roles.builder && (t.myRole === "builder" || t.myRole === "admin"))).map((t) => ({ value: `team:${t.id}`, label: `Team: ${t.name}`, scope: { kind: "team", team: t.id } as ScopeInput })),
    ...(roles.admin && !account.organisation.solo ? [{ value: "organisation", label: `Everyone in ${account.organisation.name}`, scope: { kind: "organisation" } as ScopeInput }] : []),
  ];
}

/* The teams a person may make apps in. */
export const buildTeams = (account: Account | null) => (account?.teams ?? []).filter((t) => account!.me.roles.admin || (account!.me.roles.builder && (t.myRole === "builder" || t.myRole === "admin")));
