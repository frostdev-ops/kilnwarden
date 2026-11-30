// What the Users and roles page works out from its data, kept apart from the page for the unit test: a role's notes,
// the command levels a role may have, the server's commands as options, and the permission list's filter.
import type { CommandLevelName, PermissionModule, Role } from "../api/types";

/** A new role's id, as the server takes it. */
export const ROLE_ID = /^[a-z][a-z0-9_-]{0,31}$/;

export const LEVELS: CommandLevelName[] = ["none", "everyone", "admin", "console"];

/** What to know about a role before giving it, in a few words ("" when there is nothing). */
export function roleNotes(r: Pick<Role, "builtin" | "require2fa">): string {
  return [r.builtin ? null : "custom role", r.require2fa ? "needs two-factor sign-in" : null].filter(Boolean).join(" · ");
}

/** The same roles, whatever their order (picking a chip off and on again changes the order, not the roles). */
export function sameRoles(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && [...a].sort().join("\n") === [...b].sort().join("\n");
}

/** The four command levels as a switch's options: the ones above what the role may have are there but switched off. */
export function levelOptions(max: CommandLevelName): { value: CommandLevelName; label: string; disabled?: boolean; title?: string }[] {
  const top = LEVELS.indexOf(max);
  return LEVELS.map((l, i) => (i <= top ? { value: l, label: l } : { value: l, label: l, disabled: true, title: `Above what this role may have (at most ${max}).` }));
}

/** The server's commands as options, by the mod that owns them: the value is the command's name, as a role keeps it. */
export function commandOptions(list: readonly { name: string; description?: string; owner?: string; node?: string }[]): { value: string; label: string; sub?: string; group?: string; keywords?: string }[] {
  const seen = new Set<string>();
  const out: { value: string; label: string; sub?: string; group?: string; keywords?: string }[] = [];
  for (const c of list) {
    if (!c?.name || seen.has(c.name)) continue;
    seen.add(c.name);
    out.push({ value: c.name, label: `/${c.name}`, sub: c.description || undefined, group: c.owner || "other", keywords: c.node || undefined });
  }
  return out.sort((a, b) => (a.group ?? "").localeCompare(b.group ?? "") || a.value.localeCompare(b.value));
}

/** The modules whose title, or some permission's title, name or description, holds every word of `query`; a module
 * that matches by its title keeps all its permissions, another only the permissions that match. */
export function filterModules(modules: readonly PermissionModule[], query: string): PermissionModule[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  // a module that declares no permission has nothing to tick: it is left out
  if (!words.length) return modules.filter((m) => m.permissions.length > 0);
  const holds = (text: string) => words.every((w) => text.includes(w));
  const out: PermissionModule[] = [];
  for (const m of modules) {
    if (!m.permissions.length) continue;
    if (holds(`${m.title} ${m.module}`.toLowerCase())) { out.push(m); continue; }
    const permissions = m.permissions.filter((p) => holds(`${m.title} ${p.title} ${p.name} ${p.description ?? ""}`.toLowerCase()));
    if (permissions.length) out.push({ ...m, permissions });
  }
  return out;
}
