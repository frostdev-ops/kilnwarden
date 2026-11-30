// The command palette (Ctrl or ⌘ K, or "/" outside a field): one box that goes to any page, starts the common jobs
// (restart, a new account, a mod, a schedule) and finds a command or a saved command by name. Typing ranks the list
// (paletteRank.ts); the arrows move, Enter goes, Escape closes. It only offers what the account may use: the pages are
// the navigation's own, the actions are checked against the account's permissions, the commands come from the
// server's list for this role.
import { useQuery } from "@tanstack/react-query";
import { useAdminQuery, useAdminState, type CommandInfo } from "@kiln/admin-ui";
import { CornerDownLeft, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { useSession } from "../app/context";
import { ops } from "../app/ops";
import { SERVER_ID } from "../api/kapSocket";
import { SECTIONS, sectionOf, type NavItem } from "../state/nav";
import { NavIcon } from "./icons";
import { grouped, jobEntries, rank, type PaletteEntry } from "./paletteRank";

export function Palette({ nav, onClose }: { nav: NavItem[]; onClose: () => void }) {
  const me = useSession((s) => s.me)!;
  const signOut = useSession((s) => s.signOut);
  const go = useNavigate();
  const hub = useAdminState(SERVER_ID);
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const [before] = useState(() => (typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null)));
  const has = (path: string) => nav.some((n) => n.path === path);
  const commands = useAdminQuery<CommandInfo[]>("commands_describe", {}, { serverId: SERVER_ID, staleTime: 60_000, enabled: hub.ready && hub.ops.has("commands_describe") && has("/commands") });
  const saved = useQuery({ queryKey: ["saved-commands"], queryFn: ops.savedCommands, staleTime: 30_000, enabled: has("/saved-commands") });

  const entries = useMemo<PaletteEntry[]>(() => {
    const out: PaletteEntry[] = [{ id: "page:/", title: "Overview", group: "Pages", icon: "overview", to: "/", keywords: "home dashboard" }];
    for (const n of nav) out.push({ id: `page:${n.path}`, title: n.title, sub: SECTIONS.find((s) => s.id === sectionOf(n))?.title, group: "Pages", icon: n.icon, path: n.path, to: n.path });
    // the common jobs, only those this account may do (a role that may only look at the mods is not offered Add a mod)
    out.push(...jobEntries(me, has, hub.ready && hub.ops.has("server_restart")));
    out.push({ id: "page:/account", title: "My account", sub: "Password, two-factor, sessions", group: "Account", icon: "user", to: "/account" });
    out.push({ id: "do:signout", title: "Sign out", group: "Account", icon: "log-out", run: () => void signOut() });
    for (const c of Array.isArray(commands.data) ? commands.data : [])
      out.push({ id: `cmd:${c.name}`, title: `/${c.name}`, sub: c.description ?? undefined, group: "Commands", icon: "terminal", to: `/commands?command=${encodeURIComponent(c.name)}`, keywords: c.owner ?? undefined });
    for (const s of saved.data ?? [])
      out.push({ id: `saved:${s.id}`, title: s.name, sub: s.line, group: "Saved commands", icon: "bookmark", to: "/saved-commands", keywords: s.description ?? undefined });
    return out;
  }, [nav, me, hub.ready, hub.ops, commands.data, saved.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // without text: the pages and the actions (the commands only once something is typed, there can be hundreds)
  const shown = useMemo(() => rank(text.trim() ? entries : entries.filter((e) => e.group !== "Commands" && e.group !== "Saved commands"), text, 60), [entries, text]);
  const groups = useMemo(() => grouped(shown), [shown]);
  const flat = useMemo(() => groups.flatMap((g) => g.entries), [groups]);
  useEffect(() => setAt(0), [text]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-row="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);
  useEffect(() => () => before?.focus?.(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (e: PaletteEntry | undefined) => {
    if (!e) return;
    onClose();
    if (e.run) e.run();
    else if (e.to) go(e.to);
  };
  const activeId = flat[at] ? `wa-pal-${at}` : undefined;
  return createPortal(
    <div className="wa-pal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="wa-pal" role="dialog" aria-modal="true" aria-label="Jump to a page or an action">
        <div className="wa-pal-box">
          <Search size={18} aria-hidden className="wa-pal-icon" />
          <input className="wa-pal-input" autoFocus value={text} placeholder="Jump to a page, an action or a command" spellCheck={false} autoComplete="off"
            role="combobox" aria-expanded aria-controls="wa-pal-list" aria-activedescendant={activeId} aria-autocomplete="list" aria-label="Jump to"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(flat.length - 1, i + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
              else if (e.key === "Home" && !text) { e.preventDefault(); setAt(0); }
              else if (e.key === "End" && !text) { e.preventDefault(); setAt(flat.length - 1); }
              else if (e.key === "Enter") { e.preventDefault(); pick(flat[at]); }
              else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
              else if (e.key === "Tab") e.preventDefault(); // the box is the only stop: the focus stays in the dialog
            }} />
          <kbd className="k-kbd wa-pal-esc">Esc</kbd>
        </div>
        <div ref={list} id="wa-pal-list" className="wa-pal-list" role="listbox" aria-label="Results">
          {groups.map((g) => (
            <div key={g.group} role="group" aria-label={g.group} className="wa-pal-group">
              <div className="wa-pal-head" aria-hidden>{g.group}</div>
              {g.entries.map((e) => {
                const i = flat.indexOf(e);
                return (
                  <div key={e.id} id={`wa-pal-${i}`} data-row={i} role="option" aria-selected={i === at} className={"wa-pal-row" + (i === at ? " active" : "")}
                    onMouseMove={() => i !== at && setAt(i)} onMouseDown={(ev) => ev.preventDefault()} onClick={() => pick(e)}>
                    <NavIcon name={e.icon ?? "circle"} path={e.path} />
                    <span className="wa-pal-title">{e.title}</span>
                    {e.sub && e.sub !== e.title && <span className="wa-pal-sub">{e.sub}</span>}
                    {i === at && <CornerDownLeft size={14} aria-hidden className="wa-pal-enter" />}
                  </div>
                );
              })}
            </div>
          ))}
          {!flat.length && <p className="wa-pal-none" role="status">Nothing matches “{text.trim()}”. Try a page's name, such as Players or Mods.</p>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
