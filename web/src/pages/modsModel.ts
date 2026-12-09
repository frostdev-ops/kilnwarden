// What the Mods page works out from its data, apart from the page for the unit test: the mod folders and the loaded
// mods as one list, and the shapes of the values that are pasted in (an allowed https origin, a package's address, a
// minisign public key, a folder's name).
import type { ModFolder, ModInfo, StagedReplace, UpdateUnit } from "../api/ops";

export interface ModRow {
  key: string;
  /** what to call it: the mod's name, else its id, else its folder */
  name: string;
  id: string | null;
  version: string | null;
  /** its folder in kiln/mods, when it has one there */
  folder: ModFolder | null;
  /** how it is loaded in this session, when it is */
  loaded: ModInfo | null;
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);

/** One row per mod: every folder of kiln/mods (in the server's order) with the loaded mod that is its own, then the
 * mods that are loaded without a folder there. A mod is its folder's when it names that folder; a mod that names no
 * folder of the list is matched by its id (the folder's mod id, else the folder's name). */
export function modRows(folders: readonly ModFolder[] | undefined, mods: readonly ModInfo[]): ModRow[] {
  const list = folders ?? [];
  const names = new Set(list.map((f) => f.folder));
  const left = [...mods];
  const own = new Map<string, ModInfo>();
  const give = (f: ModFolder, i: number) => { if (i >= 0) own.set(f.folder, left.splice(i, 1)[0]); };
  for (const f of list) give(f, left.findIndex((m) => text(m.folder) === f.folder));
  const free = (m: ModInfo) => { const at = text(m.folder); return !at || !names.has(at); };
  for (const f of list) if (!own.has(f.folder) && f.id) give(f, left.findIndex((m) => free(m) && m.id === f.id));
  for (const f of list) if (!own.has(f.folder)) give(f, left.findIndex((m) => free(m) && m.id === f.folder));
  const rows: ModRow[] = list.map((f) => {
    const loaded = own.get(f.folder) ?? null;
    return { key: `folder:${f.folder}`, name: f.name ?? loaded?.name ?? f.id ?? f.folder, id: f.id ?? loaded?.id ?? null, version: f.version ?? text(loaded?.version), folder: f, loaded };
  });
  for (const m of left) rows.push({ key: `loaded:${m.id}`, name: m.name ?? m.id, id: m.id, version: text(m.version), folder: null, loaded: m });
  return rows;
}

/** The tone of a loaded mod's state word: loaded, failed, or something else. */
export function stateTone(state: unknown): "ok" | "err" | "idle" {
  const s = String(state ?? "");
  return /load/i.test(s) && !/un/i.test(s) ? "ok" : /fail|error|fault/i.test(s) ? "err" : "idle";
}

/** A folder's name in kiln/mods, as the server takes it. */
export const FOLDER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Why `item` is not an origin a package may come from (https://host or https://host:port), or null. */
export function originProblem(item: string): string | null {
  let u: URL;
  try { u = new URL(item); } catch { return "an origin looks like https://host or https://host:port"; }
  if (u.protocol !== "https:") return "only https origins";
  if (u.username || u.password) return "no user name or password in an origin";
  if ((u.pathname !== "" && u.pathname !== "/") || u.search || u.hash) return "only the origin: https://host or https://host:port, nothing after it";
  return null;
}

/** Why a package's address cannot be fetched, as far as the page can tell (the server checks again), or null. */
export function urlProblem(url: string, origins: readonly string[]): string | null {
  const t = url.trim();
  if (t === "") return null;
  let u: URL;
  try { u = new URL(t); } catch { return "An address that starts with https://."; }
  if (u.protocol !== "https:") return "An address that starts with https://.";
  if (!origins.some((o) => { try { return new URL(o).origin === u.origin; } catch { return false; } })) {
    return origins.length ? `Not from an allowed source (${origins.join(", ")}).` : "No source is allowed yet: add one under Sources.";
  }
  return null;
}

/** The path from a staged.replaces entry (Kiln emits strings; object form and null entries handled defensively). */
export function replacePath(entry: StagedReplace | null | undefined): string {
  if (typeof entry === "string") return entry;
  return entry && typeof entry.path === "string" ? entry.path : "";
}

/** The path of a mod folder or .kiln package relative to the server folder. */
export function modFolderPath(f: ModFolder): string {
  return `${f.package && f.disabled ? "kiln/disabled/kiln" : "kiln/mods"}/${f.folder}`;
}

/** Other copies of the mod that a unit's staged change will replace at the next start. */
export function stagedReplaces(u: UpdateUnit): string[] {
  return (u.staged?.replaces ?? []).map(replacePath).filter(Boolean);
}

/** Whether a Remove button should be shown for this mod (unlocked folder or .kiln package, installer, and update_remove available). */
export function canShowRemove(f: ModFolder | null | undefined, installer: boolean, canRemove: boolean): boolean {
  return !!f && !f.locked && installer && canRemove;
}

/** Whether a folder or .kiln package already has a pending next-start change (directly on its own unit, or replaced by
 * another unit's staged change). */
export function isModWaiting(f: ModFolder, units: readonly UpdateUnit[]): boolean {
  const direct = `mod.${f.folder}`.toLowerCase();
  const paths = new Set([`kiln/mods/${f.folder}`.toLowerCase(), `kiln/disabled/kiln/${f.folder}`.toLowerCase()]);
  return units.some((u) => {
    if (u.unit.toLowerCase() === direct && (u.staged || u.rollback || u.open)) return true;
    const replaces = u.staged?.replaces;
    if (!replaces?.length) return false;
    return replaces.some((r) => paths.has(replacePath(r).toLowerCase()));
  });
}

/** A minisign public key as its .pub file's second line: 56 base64 characters that start with RW. */
export const MINISIGN_KEY = /^RW[A-Za-z0-9+/]{54}$/;
