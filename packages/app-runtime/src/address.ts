/* A screen's address: the part of the page's URL after "#", as hrefOf writes it
   (#<screen> or #<screen>/<key>). A host that spreads useAddress() onto <AppView>
   gives every screen a link people can send, bookmark, reload and go Back from. */
import { useCallback, useEffect, useState } from "react";
import type { Location } from "./contract";
import { hrefOf } from "./context";

const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/** The location an address names, or null for none: the person's home. */
export function locationOf(hash: string): Location | null {
  const [screen, ...key] = hash.replace(/^#/, "").split("/");
  if (!screen) return null;
  return { screen: decode(screen), ...(key.length ? { param: decode(key.join("/")) } : {}) };
}

const here = () => locationOf(window.location.hash);
const page = () => window.location.pathname + window.location.search;

/** The app's location, kept in the page's address. `home()` forgets it: another person, another home. */
export function useAddress() {
  const [location, setLocation] = useState<Location | null>(here);
  useEffect(() => {
    // Back, Forward, and an address typed or followed.
    const read = () => setLocation(here());
    window.addEventListener("popstate", read);
    window.addEventListener("hashchange", read);
    return () => { window.removeEventListener("popstate", read); window.removeEventListener("hashchange", read); };
  }, []);
  const onLocationChange = useCallback((to: Location) => {
    if (hrefOf(to) !== window.location.hash) window.history.pushState(null, "", page() + hrefOf(to));
    setLocation(to);
  }, []);
  const home = useCallback(() => {
    if (window.location.hash) window.history.replaceState(null, "", page());
    setLocation(null);
  }, []);
  return { location, onLocationChange, home };
}
