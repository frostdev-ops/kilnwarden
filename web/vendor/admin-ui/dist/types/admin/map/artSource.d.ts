/** The file the page probes for the map art (it is in every complete copy, local or hosted). */
export declare const ART_PROBE = "gpu/d/0_0.webp";
/** How long the asset API may take to answer the probe before the page goes on without it. */
export declare const ART_PROBE_TIMEOUT_MS = 10000;
/** How long one hosted JSON file (markers.json 330 KB, a language 130 KB) may take: a connection that hangs after the
 *  probe must not leave the Markers tab empty for ever. */
export declare const ART_JSON_TIMEOUT_MS = 30000;
/** How long one hosted relief file (base.bin 2 MB, a detail tile 190 KB) may take before the relief gives up and the
 *  tiles stay: a guard against a connection that hangs, not a speed limit. */
export declare const ART_FILE_TIMEOUT_MS = 120000;
/** Where the map's art is read from. */
export interface MapArtSource {
    /** base URL of gpu/, tiles/, i/ and game/ (ends in "/") */
    root: string;
    /** hosted (the host's mapArtRoot, Kiln's asset API), not the host's own copy */
    remote: boolean;
    /** the game build of the hosted art (the API's Kiln-Asset-Build, else the build in its URL); null for a local copy */
    build: string | null;
    /** the game build the host asked for, where the API had none and gave another (its latest); else null */
    wanted: string | null;
}
/** What the page found: its art, `false` (none: a plain background), or `"unreachable"` (the host's asset API did not
 *  answer: offline, a timeout, a server error; a plain background with "Retry"). */
export type MapArtFound = MapArtSource | false | "unreachable";
/** The build a hosted root names as its last segment (`…/map-art/1326332/`), or null (`latest`, a root of another
 *  shape). */
export declare function buildOfRoot(root: string | null | undefined): string | null;
/** Two sources are the same where they read the same files: the page keeps its map (and the view) for an equal one. */
export declare const sameArt: (a: MapArtSource | false | null, b: MapArtSource | false | null) => boolean;
/** A fetch's options for a hosted file: no cookies, no referrer, and given up after `ms` (where the browser can). */
export declare function hostedInit(ms: number): RequestInit;
/** The map art the page reads: the host's own copy at `localRoot`, else (where the host makes none itself) the hosted
 *  art at `hostedRoot`, else false (a plain background: players, zones, altars and Find & filter still work), or
 *  "unreachable" where the hosted art did not answer at all (no response, `timeoutMs`, a 5xx or 429; a 404 or an
 *  answer that is not a picture is "none here": false). `canMake`: the host makes the art itself (the launcher with the
 *  game), so the page waits for it instead. */
export declare function findMapArt(localRoot: string, hostedRoot: string | null | undefined, canMake: boolean, get?: typeof fetch, timeoutMs?: number): Promise<MapArtFound>;
/** The art the open Map page draws: null while no Map page is open or its art is not known yet, false for none (a
 *  plain background, also while the asset API does not answer), else its source (`remote`: Kiln's asset API). */
export declare const mapArtShown: import("zustand").UseBoundStore<import("zustand").StoreApi<{
    src: MapArtSource | false | null;
}>>;
/** The Map page says what it draws (MapView). */
export declare const setMapArtShown: (src: MapArtSource | false | null) => void;
/** A hook for a host's own notices: the art the open Map page draws (see `mapArtShown`). Kilnwarden hides its "This
 *  server has no map art yet" notice once this is the hosted art (`remote: true`). Since 0.2.0-dev.33.18. */
export declare const useMapArtShown: () => MapArtSource | false | null;
