// The command palette's list: what it can open or do, and how typed text ranks it. Pure, for the unit test.
export interface PaletteEntry {
  id: string;
  /** what the row says */
  title: string;
  /** a second, quieter line: where it is, or what it does */
  sub?: string;
  /** the group's heading */
  group: string;
  /** more words to find it by */
  keywords?: string;
  /** a lucide icon name the shell knows, or a path for NavIcon */
  icon?: string;
  path?: string;
  /** where it goes (an app path), or what it does */
  to?: string;
  run?: () => void;
}

/** The common jobs the palette offers, only those the account may do (the server checks again): a restart where the
 * server allows this account one, a new account, a mod where the account may install one, a schedule. */
export function jobEntries(me: { owner: boolean; permissions: string[] }, has: (path: string) => boolean, restart: boolean): PaletteEntry[] {
  const may = (p: string) => me.owner || me.permissions.includes(p);
  const out: PaletteEntry[] = [];
  if (restart) out.push({ id: "do:restart", title: "Restart the server…", sub: "A countdown for the players, then a clean save", group: "Actions", icon: "power", to: "/#restart", keywords: "stop reboot" });
  if (may("users.manage")) out.push({ id: "do:account", title: "New account…", sub: "Users and roles", group: "Actions", icon: "user-plus", to: "/users#new", keywords: "add user helper moderator admin invite" });
  if (may("updates.install") && has("/mods")) out.push({ id: "do:mod", title: "Add a mod…", sub: "Mods", group: "Actions", icon: "package-plus", to: "/mods#add", keywords: "install upload zip" });
  if (may("schedules.manage") && has("/schedules")) out.push({ id: "do:schedule", title: "New schedule…", sub: "Schedules", group: "Actions", icon: "calendar-plus", to: "/schedules#new", keywords: "restart backup announcement timer" });
  return out;
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

/** How well `entry` answers `query`: 0 = not at all; higher is better (the title's start, a word's start, anywhere,
 * then the other words). Every word of the query must be found. */
export function score(entry: PaletteEntry, query: string): number {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  const title = norm(entry.title);
  const rest = norm(`${entry.sub ?? ""} ${entry.keywords ?? ""} ${entry.group}`);
  let total = 0;
  for (const w of words) {
    const at = title.indexOf(w);
    if (at === 0) total += 100;
    else if (at > 0 && /[\s/:._-]/.test(title[at - 1])) total += 60;
    else if (at > 0) total += 30;
    else if (rest.includes(w)) total += 10;
    else return 0;
  }
  // a shorter title that matches as well is the likelier one
  return total + Math.max(0, 20 - title.length) / 100;
}

/** The entries that answer `query`, best first (their own order when the query is empty), at most `limit`. */
export function rank(entries: readonly PaletteEntry[], query: string, limit = 40): PaletteEntry[] {
  if (!query.trim()) return entries.slice(0, limit);
  return entries
    .map((e, i) => ({ e, i, s: score(e, query) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.e);
}

/** The ranked entries in groups, in the order their first entry appears. */
export function grouped(entries: readonly PaletteEntry[]): { group: string; entries: PaletteEntry[] }[] {
  const out: { group: string; entries: PaletteEntry[] }[] = [];
  for (const e of entries) {
    const g = out.find((x) => x.group === e.group);
    if (g) g.entries.push(e);
    else out.push({ group: e.group, entries: [e] });
  }
  return out;
}
