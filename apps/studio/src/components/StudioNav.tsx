/* The studio's navigation, on the left. Three ways to have it, remembered in
   this browser: open (names and icons), a rail (icons only, names as
   tooltips), or tucked away into a button at the bottom left that opens it as
   a floating menu, so a busy page (the builder) gets the whole width. Whoever
   is signed in, the appearance switch and the way to change how it sits are
   at its foot, with the version of the studio last. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, registerIcons } from "@ux-builder/ui";
import { iconBuilding2, iconDatabase, iconHome, iconLayoutGrid, iconLibrary, iconPanelLeftClose, iconPanelLeftOpen, iconPlug, iconSlidersHorizontal } from "@ux-builder/ui/icons";
import { navigate } from "../router";
import { useSession } from "../session";
import { StudioVersion } from "./StudioVersion";

registerIcons(iconHome, iconLayoutGrid, iconDatabase, iconLibrary, iconPlug, iconBuilding2, iconPanelLeftClose, iconPanelLeftOpen, iconSlidersHorizontal);

export type NavMode = "open" | "rail" | "tucked";
const KEY = "ux-builder-studio.nav";

export function useNavMode(): [NavMode, (m: NavMode) => void] {
  const [mode, setMode] = useState<NavMode>(() => {
    const v = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
    return v === "rail" || v === "tucked" ? v : "open";
  });
  const set = (m: NavMode) => { setMode(m); try { localStorage.setItem(KEY, m); } catch { /* private mode */ } };
  return [mode, set];
}

type Item = { to: string; label: string; icon: string; current: (path: string) => boolean };

function items(catalog: boolean, solo: boolean): Item[] {
  return [
    { to: "/", label: "Home", icon: "home", current: (p) => p === "/" },
    { to: "/apps", label: "Apps", icon: "layout-grid", current: (p) => p === "/apps" || p.startsWith("/apps/") },
    ...(catalog ? [{ to: "/catalog", label: "Data catalog", icon: "database", current: (p: string) => p.startsWith("/catalog") }] : []),
    { to: "/library", label: "Library", icon: "library", current: (p) => p.startsWith("/library") },
    { to: "/services", label: "Services", icon: "plug", current: (p) => p.startsWith("/services") },
    { to: "/account", label: solo ? "Your studio" : "Organisation", icon: "building-2", current: (p) => p.startsWith("/account") },
  ];
}

function Links({ path, compact, onGo }: { path: string; compact: boolean; onGo?: () => void }) {
  const { catalog, me } = useSession();
  return (
    <nav className="studio-nav__links" aria-label="Studio">
      {items(!!catalog, !!me?.solo).map((i) => {
        const current = i.current(path);
        return (
          <a key={i.to} className="studio-nav__link" href={i.to} aria-current={current ? "page" : undefined}
            title={compact ? i.label : undefined}
            onClick={(e) => { e.preventDefault(); navigate(i.to); onGo?.(); }}>
            <Icon name={i.icon} />
            <span className="studio-nav__label">{i.label}</span>
          </a>
        );
      })}
    </nav>
  );
}

/* The sidebar (open or a rail), or, tucked away, its button and floating menu. */
export function StudioNav({ path, mode, setMode, foot }: { path: string; mode: NavMode; setMode: (m: NavMode) => void; foot: (compact: boolean) => ReactNode }) {
  if (mode === "tucked") return <TuckedNav path={path} setMode={setMode} foot={foot} />;
  const rail = mode === "rail";
  return (
    <aside className="studio-nav" data-mode={mode} aria-label="Studio menu">
      <a className="studio-nav__brand" href="/" title={rail ? "UX Builder Studio" : undefined} onClick={(e) => { e.preventDefault(); navigate("/"); }}>
        <span className="studio-nav__mark" aria-hidden="true">UX</span>
        <span className="studio-nav__label">UX Builder Studio</span>
      </a>
      <Links path={path} compact={rail} />
      <div className="studio-nav__foot">
        {foot(rail)}
        <div className="studio-nav__modes">
          <button type="button" className="studio-nav__mode" onClick={() => setMode(rail ? "open" : "rail")} aria-label={rail ? "Open the menu" : "Make the menu a rail of icons"} title={rail ? "Open the menu" : "Make the menu a rail of icons"}>
            <Icon name={rail ? "panel-left-open" : "panel-left-close"} />
            <span className="studio-nav__label">Collapse</span>
          </button>
          <button type="button" className="studio-nav__mode" onClick={() => setMode("tucked")} aria-label="Tuck the menu away" title="Tuck the menu away (it opens from the button at the bottom left)">
            <Icon name="chevron-left" />
            {rail ? null : <span className="studio-nav__label">Tuck away</span>}
          </button>
        </div>
        <StudioVersion compact={rail} />
      </div>
    </aside>
  );
}

function TuckedNav({ path, setMode, foot }: { path: string; setMode: (m: NavMode) => void; foot: (compact: boolean) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    const away = (e: PointerEvent) => { if (!panel.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", away);
    requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>("a, button")?.focus());
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("pointerdown", away); };
  }, [open]);
  return (
    <>
      <button ref={button} type="button" className="studio-nav-launcher" aria-expanded={open} aria-controls="studio-nav-float"
        aria-label={open ? "Close the studio menu" : "Open the studio menu"} title="Studio menu" onClick={() => setOpen((o) => !o)}>
        <Icon name={open ? "close" : "menu"} />
      </button>
      <div ref={panel} id="studio-nav-float" className="studio-nav studio-nav--float" data-open={open ? "" : undefined} hidden={!open} aria-label="Studio menu" role="dialog">
        <a className="studio-nav__brand" href="/" onClick={(e) => { e.preventDefault(); navigate("/"); setOpen(false); }}>
          <span className="studio-nav__mark" aria-hidden="true">UX</span>
          <span className="studio-nav__label">UX Builder Studio</span>
        </a>
        <Links path={path} compact={false} onGo={() => setOpen(false)} />
        <div className="studio-nav__foot">
          {foot(false)}
          <div className="studio-nav__modes">
            <button type="button" className="studio-nav__mode" onClick={() => { setOpen(false); setMode("open"); }}>
              <Icon name="panel-left-open" />
              <span className="studio-nav__label">Keep the menu open</span>
            </button>
          </div>
          <StudioVersion compact={false} />
        </div>
      </div>
    </>
  );
}
