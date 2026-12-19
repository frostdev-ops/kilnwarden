// The game's pictures and names for the admin pages (0.2.1, DESIGN.md "Game art"): the panel says whether its owner
// allows Kiln's asset API (settings.json gameArt.cdn), where it is and which data build this server runs
// (GET /api/core/gameart); the browser then asks the API itself, never the panel:
//   item icons        <base>items/<build>/icons/<debug>_icon.webp   (AdminHost.itemIconsRoot, @kiln/admin-ui 31.34)
//   creature pictures <base>creatures/<build>/<template>@64.webp    (AdminHost.creatureIconsRoot), once a pack exists
//   the game's names  <base>names/<build>/<lang>.json              (AdminHost.gameNames, only when a page asks)
//   the map's art     <base>map-art/<build>/...                    (AdminHost.mapArtRoot, 0.3.5; only without the panel's own)
//   Find & filter     <base>map-finder/latest/, map-finder-icons/latest/ (AdminHost.mapFinderRoot, mapFinderIconsRoot)
// A build the API has no pack for is sent to its latest one; without a build the panel asks for "latest". With the
// setting off (or no answer) every root is undefined: the pages draw neutral tiles and glyphs, the CSP has no API in
// it, and nothing is fetched. The panel sends no Referer anywhere (Referrer-Policy: no-referrer), so the API never
// learns the panel's address from a picture; its JSON fetches (the creatures' builds, a names file) carry the panel's
// Origin, as every cross-origin fetch does.
import { createStore } from "zustand";

export interface GameArtConfig {
  cdn: boolean;
  base: string | null;
  build: string | null;
}

/** The game's names in one language (the asset API's names kind): items by item number, knowledge, skills, and
 *  creatures by template name. */
export interface GameNames {
  items: Record<string, string>;
  knowledge: Record<string, string>;
  skills: Record<string, string>;
  creatures: Record<string, string>;
}

/** The game's languages (the names kind's ids). */
export const GAME_LANGUAGES = ["de-de", "en-us", "es-es", "fr-fr", "it-it", "ja-jp", "ko-kr", "pl-pl", "pt-br", "ru-ru", "th-th", "tr-tr", "uk-ua", "zh-cn", "zh-tw"] as const;

/** The game's language for a UI language tag ("de", "pt-PT", "zh-Hant-TW"): the same language, else English. */
export function gameLanguage(tag: string | null | undefined): string {
  const t = (tag ?? "").toLowerCase().replace(/_/g, "-");
  if (t.startsWith("zh")) return /-(tw|hk|mo|hant)\b/.test(t) ? "zh-tw" : "zh-cn";
  const exact = GAME_LANGUAGES.find((l) => l === t);
  if (exact) return exact;
  const lang = t.split("-")[0];
  return GAME_LANGUAGES.find((l) => l.startsWith(`${lang}-`)) ?? "en-us";
}

/** The base, checked once more in the browser: https (http only on this machine), ending in "/". */
export function usableBase(cfg: GameArtConfig | null | undefined): string | null {
  if (!cfg?.cdn || !cfg.base || !cfg.base.endsWith("/")) return null;
  try {
    const u = new URL(cfg.base);
    const local = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
    if (u.username || u.password || u.search || u.hash) return null;
    if (u.protocol === "https:" || (u.protocol === "http:" && local)) return cfg.base;
  } catch {
    // not a URL
  }
  return null;
}

const buildOf = (cfg: GameArtConfig) => (cfg.build && /^[0-9]{1,12}$/.test(cfg.build) ? cfg.build : "latest");

/** The admin pages' roots for this configuration; creatures only once the API has a published creatures pack. */
export function gameArtRoots(cfg: GameArtConfig | null | undefined, creaturesPublished = false): { items?: string; creatures?: string } {
  const base = usableBase(cfg);
  if (!base) return {};
  const b = buildOf(cfg!);
  return { items: `${base}items/${b}/`, ...(creaturesPublished ? { creatures: `${base}creatures/${b}/` } : {}) };
}

export function namesUrl(cfg: GameArtConfig, lang: string): string | null {
  const base = usableBase(cfg);
  return base && (GAME_LANGUAGES as readonly string[]).includes(lang) ? `${base}names/${buildOf(cfg)}/${lang}.json` : null;
}

const SECTIONS = ["items", "knowledge", "skills", "creatures"] as const;

/** A names file as GameNames: only string names under known sections (anything else is left out). */
export function shapeNames(doc: unknown): GameNames | null {
  const names = (doc as { format?: unknown; names?: unknown } | null)?.names;
  if ((doc as { format?: unknown } | null)?.format !== 1 || typeof names !== "object" || names === null) return null;
  const out = { items: {}, knowledge: {}, skills: {}, creatures: {} } as GameNames;
  for (const s of SECTIONS) {
    const src = (names as Record<string, unknown>)[s];
    if (typeof src !== "object" || src === null) continue;
    const dst: Record<string, string> = Object.create(null);
    for (const [k, v] of Object.entries(src as Record<string, unknown>)) if (typeof v === "string" && v.length <= 200) dst[k] = v;
    out[s] = dst;
  }
  return out;
}

interface GameArtState {
  cfg: GameArtConfig | null;
  creatures: boolean;
}

export const gameArt = createStore<GameArtState>(() => ({ cfg: null, creatures: false }));

type Fetch = (url: string, init: RequestInit) => Promise<Response>;
// no cookies and no Referer to the API; the browser's HTTP cache keeps what the API marks immutable (a year)
const API_INIT: RequestInit = { credentials: "omit", referrerPolicy: "no-referrer", mode: "cors", cache: "default" };
const json = (f: Fetch, url: string) => f(url, API_INIT).then((r) => (r.ok ? r.json() : null)).catch(() => null);
let generation = 0;
// the panel's answer of the latest load (settled once its configuration is in the store), the fetch it uses, and the
// names files it was asked for (a names file is 0.3 to 0.7 MB: fetched once per load, and only when a page asks)
let configured: Promise<unknown> = Promise.resolve();
let fetcher: Fetch = (u, i) => fetch(u, i);
const namesAsked = new Map<string, Promise<GameNames | null>>();

/** Asks the panel for the configuration, then the API whether creature portraits are published. A later call wins
 *  over an earlier one still on its way (a sign-in, a changed setting). The names wait for a page (gameNamesSeam). */
export function loadGameArt(get: () => Promise<GameArtConfig>, fetchImpl: Fetch = (u, i) => fetch(u, i)): Promise<void> {
  const mine = ++generation;
  fetcher = fetchImpl;
  namesAsked.clear();
  gameArt.setState({ cfg: null, creatures: false });
  const cfgIn = (async () => {
    const cfg = await get().catch(() => null);
    if (mine === generation) gameArt.setState({ cfg, creatures: false });
    return cfg;
  })();
  configured = cfgIn;
  return (async () => {
    const base = usableBase(await cfgIn);
    if (!base || mine !== generation) return;
    const creatures = await json(fetchImpl, `${base}creatures`);
    if (mine !== generation) return;
    gameArt.setState({ creatures: typeof (creatures as { latest?: unknown } | null)?.latest === "string" });
  })();
}

/** Signed out: nothing kept, nothing shown. */
export function clearGameArt(): void {
  generation++;
  configured = Promise.resolve();
  namesAsked.clear();
  gameArt.setState({ cfg: null, creatures: false });
}

/** AdminHost.gameNames for Kiln's admin pages (`(language) => Promise<names | null>`; a page asks it once per UI
 *  language while it is the same function): that language's names file, fetched when a page first asks, after the
 *  panel's answer of this sign-in (a page that asks first waits for it), once per load. Null while the setting is off,
 *  signed out, offline, or for a language the game has no file for; a file that did not come is fetched again at the
 *  next ask. main.tsx hands the pages a new one at every sign-in, so an answer a page kept from before is asked again. */
export function gameNamesSeam(): (language: string) => Promise<GameNames | null> {
  return async (language) => {
    for (let seen = configured; ; seen = configured) {
      await seen;
      if (seen === configured) break;
    }
    const cfg = gameArt.getState().cfg;
    const url = cfg ? namesUrl(cfg, gameLanguage(language)) : null;
    if (!url) return null;
    let p = namesAsked.get(url);
    if (!p) {
      const mine = json(fetcher, url).then(shapeNames);
      p = mine;
      namesAsked.set(url, mine);
      // a file that did not come (offline, the API down, not a names file) is asked again when a page next wants it, as
      // @kiln/admin-ui 0.2.0-dev.31.35 asks a seam again for a language it had none for; a file that came is kept
      void mine.then((n) => { if (!n && namesAsked.get(url) === mine) namesAsked.delete(url); });
    }
    const requestGeneration = generation;
    const names = await p;
    return requestGeneration === generation ? names : null;
  };
}

// the pickers' host seams (main.tsx HOST)
export const hostItemIconsRoot = () => gameArtRoots(gameArt.getState().cfg).items;
export const hostCreatureIconsRoot = () => gameArtRoots(gameArt.getState().cfg, gameArt.getState().creatures).creatures;

// 0.3.5: the Map page's seams (@kiln/admin-ui 0.2.0-dev.33.18, AdminHost.mapFinderRoot, mapFinderIconsRoot and
// mapArtRoot), behind the same setting. The page reads them at each render, so the answer of a sign-in that comes after
// the page opened is picked up; it reads the panel's own copy (/api/core/map-assets/map/) first and these only where that
// has none.
/** Find & filter's data (creature spawns, plants, ore, chest loot) and its icons: the asset API's map-finder and
 *  map-finder-icons kinds at `latest`. The finder data has its own build (the Interactive Map's, not the game's), so
 *  never the server's build here: the page follows `latest` once and keeps the build it lands on. */
export const hostMapFinderRoot = () => { const b = usableBase(gameArt.getState().cfg); return b ? `${b}map-finder/latest/` : undefined; };
export const hostMapFinderIconsRoot = () => { const b = usableBase(gameArt.getState().cfg); return b ? `${b}map-finder-icons/latest/` : undefined; };
/** The admin map's own art (relief, tiles, marker icons, markers) at the game data build this server runs: the asset
 *  API's map-art kind (AdminHost.mapArtRoot, @kiln/admin-ui 0.2.0-dev.33.18). The Map reads it only while the server
 *  has no map art of its own; never fonts. Undefined with the setting off. */
export const hostMapArtRoot = () => {
  const cfg = gameArt.getState().cfg;
  const base = usableBase(cfg);
  return base ? `${base}map-art/${buildOf(cfg!)}/` : undefined;
};
