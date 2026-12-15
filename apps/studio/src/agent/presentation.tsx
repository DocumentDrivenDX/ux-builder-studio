/* Where the App Expert is shown: in the middle of the home page, as the page's
   main thing ("hero"), or beside the studio ("side": docked, floating or
   minimized, as ChatDock keeps it).

   On the home page a builder starts with the App Expert in the middle. Once the
   conversation is about one app (the App Expert opens or makes it, or the
   person opens it), the studio goes to that app and the same conversation moves
   beside it. Back home, it is in the middle again, to carry on or start anew.
   A builder who would rather keep it beside the home page can say so; this
   browser remembers.

   There is one conversation panel. It is rendered once, into one element, and
   that element is moved between the places (AgentSlot), so nothing in the
   conversation is lost or restarted when it moves. */
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocationPath } from "../router";
import { useSession } from "../session";

export type AgentPlace = "hero" | "side";

const KEY = "ux-builder-studio.app-expert.home";

/** Where the App Expert goes on the home page: the middle (the default), or beside it. */
export type HomePlace = "middle" | "side";

function loadHome(): HomePlace {
  try {
    return localStorage.getItem(KEY) === "side" ? "side" : "middle";
  } catch {
    // Storage may be off; the default works without it.
    return "middle";
  }
}

type Presentation = {
  /** The element the conversation panel is rendered into. */
  node: HTMLElement;
  place: AgentPlace;
  home: HomePlace;
  setHome: (p: HomePlace) => void;
};

const PresentationContext = createContext<Presentation | null>(null);

/** The place the App Expert is shown now ("side" outside a provider). */
export const useAgentPlace = (): AgentPlace => useContext(PresentationContext)?.place ?? "side";
export const usePresentation = () => useContext(PresentationContext);

/** The App Expert's place, from the page and the person: the middle of the home page for a builder, unless they chose the side. */
export function placeFor(path: string, builder: boolean, home: HomePlace): AgentPlace {
  return path === "/" && builder && home === "middle" ? "hero" : "side";
}

export function AgentPresentation({ children }: { children: ReactNode }) {
  const path = useLocationPath();
  const { me } = useSession();
  const [home, setHomeState] = useState<HomePlace>(loadHome);
  const node = useMemo(() => {
    const el = document.createElement("div");
    el.className = "studio-agent-host";
    return el;
  }, []);
  const setHome = useCallback((p: HomePlace) => {
    setHomeState(p);
    try {
      localStorage.setItem(KEY, p);
    } catch {
      // As above: it works, it just isn't remembered.
    }
  }, []);
  const place = placeFor(path, !!me?.builder, home);
  const value = useMemo(() => ({ node, place, home, setHome }), [node, place, home, setHome]);
  return <PresentationContext.Provider value={value}>{children}</PresentationContext.Provider>;
}

/** A place the conversation can be shown: while active, the panel's element sits in it. */
export function AgentSlot({ active, className }: { active: boolean; className?: string }) {
  const p = useContext(PresentationContext);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const slot = ref.current;
    if (!p || !active || !slot) return;
    slot.appendChild(p.node);
    return () => {
      // Leave it detached only if no other place took it meanwhile.
      if (p.node.parentElement === slot) slot.removeChild(p.node);
    };
  }, [p, active]);
  return <div ref={ref} className={className ?? "studio-agent-slot"} data-active={active ? "true" : undefined} />;
}
