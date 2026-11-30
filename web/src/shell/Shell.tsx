// The signed-in frame: the header (the server's name and mark, "Jump to" for the command palette, the server's lamp,
// the account), the rail (every page the account may see, from /api/core/modules, in five short sections) and the
// page. On a phone the rail is a drawer behind the menu button.
import { useQuery } from "@tanstack/react-query";
import { reconnectAdmin, useAdminHub, useAdminState } from "@kiln/admin-ui";
import { ChevronDown, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { ep, useSession } from "../app/context";
import { SERVER_ID } from "../api/kapSocket";
import { SECTIONS, buildNav, isActive, sectionOf } from "../state/nav";
import { NavIcon } from "./icons";
import { MoveBanner } from "./MoveBanner";
import { Palette } from "./Palette";
import { useBranding } from "./useBranding";

/** ⌘ on Apple's keyboards, Ctrl elsewhere (what the "Jump to" button shows). */
const MOD_KEY = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform ?? "") ? "⌘" : "Ctrl";

export function Shell() {
  const branding = useSession((s) => s.branding);
  const me = useSession((s) => s.me)!;
  const signIns = useSession((s) => s.signIns);
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const modules = useQuery({ queryKey: ["modules", me.id, signIns], queryFn: ep.modules, staleTime: 60_000 });
  const nav = useMemo(() => buildNav(modules.data ?? []), [modules.data]);
  const current = nav.find((n) => isActive(n, loc.pathname));
  useBranding(branding, current?.title);

  // after a new sign-in, an admin session that ended (4401) connects again
  const firstSignIns = useRef(signIns);
  useEffect(() => {
    if (signIns === firstSignIns.current) return;
    if (useAdminHub.getState().conns[SERVER_ID]?.status === "error") reconnectAdmin(SERVER_ID);
  }, [signIns]);

  useEffect(() => setOpen(false), [loc.pathname]);
  // Escape closes the phone drawer and gives the focus back to its button
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector(".wa-modal")) return;
      setOpen(false);
      document.querySelector<HTMLElement>(".wa-menu-btn")?.focus();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open]);
  // the command palette: Ctrl or ⌘ K anywhere; "/" when nothing is being typed and no dialog is open
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if ((e.key === "k" || e.key === "K") && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        setPalette((p) => !p);
      } else if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && !document.querySelector("[role=dialog]")) {
        e.preventDefault();
        setPalette(true);
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  return (
    <div className={"wa-shell" + (open ? " wa-nav-open" : "")}>
      <a className="wa-skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>Skip to the page</a>
      <header className="wa-topbar">
        <button type="button" className="k-btn k-btn-ghost wa-menu-btn" aria-label="Menu" aria-expanded={open} aria-controls="wa-nav" onClick={() => setOpen((o) => !o)}>
          <span className="wa-burger" aria-hidden />
        </button>
        <Link to="/" className="wa-brand">
          {branding.logo ? <img className="wa-logo" src={branding.logo} alt="" /> : <span className="wa-mark" aria-hidden />}
          <span className="wa-brand-name">{branding.name}</span>
        </Link>
        <button type="button" className="wa-jump" onClick={() => setPalette(true)} aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" aria-label="Jump to a page or an action">
          <Search size={16} aria-hidden />
          <span className="wa-jump-text" aria-hidden>Jump to…</span>
          <kbd className="k-kbd" aria-hidden>{MOD_KEY} K</kbd>
        </button>
        <span className="k-spacer" />
        <ServerLamp />
        <AccountMenu />
      </header>
      <nav id="wa-nav" className="wa-nav" aria-label="Modules">
        <NavLink to="/" end className={({ isActive: a }) => "wa-nav-item" + (a ? " active" : "")} aria-current={loc.pathname === "/" ? "page" : undefined}>
          <NavIcon name="overview" /> <span>Overview</span>
        </NavLink>
        {SECTIONS.map((s) => {
          const items = nav.filter((n) => sectionOf(n) === s.id);
          if (!items.length) return null;
          return (
            <div key={s.id} className="wa-nav-group" role="group" aria-label={s.title}>
              <div className="wa-nav-title" aria-hidden>{s.title}</div>
              {items.map((n) => {
                const on = isActive(n, loc.pathname);
                return (
                  <NavLink key={n.key} to={n.path} className={() => "wa-nav-item" + (on ? " active" : "")} aria-current={on ? "page" : undefined}>
                    <NavIcon name={n.icon} path={n.path} /> <span>{n.title}</span>
                  </NavLink>
                );
              })}
            </div>
          );
        })}
        {modules.isLoading && (
          <div className="wa-nav-note" role="status">
            <span className="k-sr-only">Loading the pages…</span>
            {[0, 1, 2, 3, 4, 5].map((i) => <span key={i} className="kw-skel wa-nav-skel" aria-hidden />)}
          </div>
        )}
        {modules.isError && (
          <div className="wa-nav-note">
            <p className="k-error-text wa-p">The page list did not load.</p>
            <button type="button" className="k-btn k-btn-s" onClick={() => void modules.refetch()}>Try again</button>
          </div>
        )}
      </nav>
      <div className="wa-scrim" onClick={() => setOpen(false)} aria-hidden />
      <main className="wa-main" id="main" tabIndex={-1}>
        <MoveBanner />
        <Outlet />
      </main>
      {palette && <Palette nav={nav} onClose={() => setPalette(false)} />}
    </div>
  );
}

/** The server's lamp: live with the players online, connecting, or offline with a way to try again. Hidden for an
 * account the server gives no live connection (the admin pages say why). */
function ServerLamp() {
  const hub = useAdminState(SERVER_ID);
  const notAllowed = useSession((s) => s.notAllowed);
  if (notAllowed) return null;
  const players = hub.state?.players?.length ?? 0;
  if (hub.ready) {
    return (
      <Link to={`/servers/${SERVER_ID}/admin/players`} className="wa-lamp wa-lamp-ok" title="Connected to the server. Open Players.">
        <span className="wa-lamp-dot" aria-hidden />
        <span className="wa-lamp-text">Live</span>
        <span className="wa-lamp-count"><span key={players} className="kw-tick">{players}</span> online</span>
      </Link>
    );
  }
  if (hub.status === "error") {
    return (
      <button type="button" className="wa-lamp wa-lamp-err" onClick={() => reconnectAdmin(SERVER_ID)} title={hub.error?.message ?? "Not connected to the server"}>
        <span className="wa-lamp-dot" aria-hidden />
        <span className="wa-lamp-text">Offline</span>
        <span className="wa-lamp-count">Try again</span>
      </button>
    );
  }
  return (
    <span className="wa-lamp wa-lamp-wait" role="status">
      <span className="wa-lamp-dot" aria-hidden />
      <span className="wa-lamp-text">Connecting…</span>
    </span>
  );
}

function AccountMenu() {
  const me = useSession((s) => s.me)!;
  const signOut = useSession((s) => s.signOut);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        box.current?.querySelector<HTMLElement>(".wa-account-btn")?.focus();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        // the arrows walk the menu
        const items = [...(box.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
        if (!items.length) return;
        e.preventDefault();
        const i = items.indexOf(document.activeElement as HTMLElement);
        items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div className="wa-account" ref={box}>
      <button type="button" className="k-btn k-btn-ghost wa-account-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="wa-avatar" aria-hidden>{me.name.slice(0, 1).toUpperCase()}</span>
        <span className="wa-account-name">{me.name}</span>
        <ChevronDown size={15} aria-hidden className="wa-account-caret" />
      </button>
      {open && (
        <div className="k-popover wa-menu" role="menu">
          <div className="wa-menu-head">
            <strong>{me.name}</strong>
            <span className="k-muted">{me.roles.join(", ")}{me.twoFactor ? " · 2FA on" : ""}</span>
          </div>
          <Link role="menuitem" className="k-menu-item" to="/account" onClick={() => setOpen(false)}>My account</Link>
          <Link role="menuitem" className="k-menu-item" to="/account#sessions" onClick={() => setOpen(false)}>Sessions</Link>
          <Link role="menuitem" className="k-menu-item" to="/account#two-factor" onClick={() => setOpen(false)}>Two-factor sign-in</Link>
          <div className="k-menu-sep" />
          <button role="menuitem" type="button" className="k-menu-item" onClick={() => void signOut()}>Sign out</button>
        </div>
      )}
    </div>
  );
}
