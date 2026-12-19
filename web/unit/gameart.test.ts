// The admin pages' game art (src/api/gameArt.ts): the roots and the names' URL from the panel's answer, the
// language, what a names file may hold, the loader (the setting off asks the API nothing; creatures only once a pack is
// published; a later load wins) and the names seam (AdminHost.gameNames: asked by a page, per language, never before;
// it waits for the panel's answer). 0.3.5: the Map page's seams (AdminHost.mapArtRoot at the server's build,
// mapFinderRoot and mapFinderIconsRoot at latest) follow the same setting.   bun test unit/gameart.test.ts
import { beforeEach, expect, test } from "bun:test";
import { clearGameArt, gameArt, gameArtRoots, gameLanguage, gameNamesSeam, hostCreatureIconsRoot, hostItemIconsRoot, hostMapArtRoot, hostMapFinderIconsRoot, hostMapFinderRoot, loadGameArt, namesUrl, shapeNames, usableBase, type GameArtConfig } from "../src/api/gameArt";

const ON: GameArtConfig = { cdn: true, base: "https://assets.kiln.nexus/v1/", build: "1287369" };
beforeEach(() => clearGameArt());

test("the roots follow the panel's answer: the server's build, else latest; nothing while off or odd", () => {
  expect(gameArtRoots(ON)).toEqual({ items: "https://assets.kiln.nexus/v1/items/1287369/" });
  expect(gameArtRoots(ON, true).creatures).toBe("https://assets.kiln.nexus/v1/creatures/1287369/");
  expect(gameArtRoots({ ...ON, build: null }).items).toBe("https://assets.kiln.nexus/v1/items/latest/");
  expect(gameArtRoots({ ...ON, build: "../x" }).items).toBe("https://assets.kiln.nexus/v1/items/latest/");
  expect(gameArtRoots({ ...ON, cdn: false })).toEqual({});
  expect(gameArtRoots(null)).toEqual({});
  for (const base of ["http://assets.kiln.nexus/v1/", "https://assets.kiln.nexus/v1", "https://u:p@assets.kiln.nexus/v1/", "https://a.b/v1/?x", "javascript:alert(1)//", "/v1/"])
    expect(usableBase({ ...ON, base })).toBeNull();
  expect(usableBase({ ...ON, base: "http://127.0.0.1:18080/v1/" })).toBe("http://127.0.0.1:18080/v1/");
  expect(namesUrl(ON, "de-de")).toBe("https://assets.kiln.nexus/v1/names/1287369/de-de.json");
  expect(namesUrl(ON, "xx-yy")).toBeNull();
});

test("the game's language for the UI's", () => {
  expect(gameLanguage("en")).toBe("en-us");
  expect(gameLanguage("de")).toBe("de-de");
  expect(gameLanguage("pt-PT")).toBe("pt-br");
  expect(gameLanguage("zh-cn")).toBe("zh-cn");
  expect(gameLanguage("zh-Hant-TW")).toBe("zh-tw");
  expect(gameLanguage("uk")).toBe("uk-ua");
  expect(gameLanguage("nl")).toBe("en-us");
  expect(gameLanguage(undefined)).toBe("en-us");
});

test("a names file: strings under the known sections only", () => {
  const n = shapeNames({ format: 1, names: { items: { "3087876": "Copper Ore", bad: 7 }, creatures: { Enemy_Boss: "Boss" }, other: { a: "b" }, skills: null } });
  expect(n!.items).toEqual({ "3087876": "Copper Ore" });
  expect(n!.creatures.Enemy_Boss).toBe("Boss");
  expect(n!.knowledge).toEqual({});
  expect(Object.keys(n!)).toEqual(["items", "knowledge", "skills", "creatures"]);
  expect(shapeNames({ format: 2, names: {} })).toBeNull();
  expect(shapeNames(null)).toBeNull();
  expect(shapeNames({ format: 1, names: { items: { __proto__: "x" } } })!.items.toString).toBeUndefined();
});

function fakeApi(routes: Record<string, unknown>) {
  const asked: { url: string; init: RequestInit }[] = [];
  const f = async (url: string, init: RequestInit) => {
    asked.push({ url, init });
    return url in routes ? new Response(JSON.stringify(routes[url]), { status: 200 }) : new Response("{}", { status: 404 });
  };
  return { f, asked };
}

test("loading: the setting off asks the API nothing and leaves every seam empty", async () => {
  const { f, asked } = fakeApi({});
  await loadGameArt(async () => ({ cdn: false, base: null, build: "1287369" }), f);
  expect(hostItemIconsRoot()).toBeUndefined();
  expect(hostCreatureIconsRoot()).toBeUndefined();
  expect(await gameNamesSeam()("en")).toBeNull();
  expect(asked).toEqual([]);
});

const NAMES = {
  "https://assets.kiln.nexus/v1/creatures": { latest: null, builds: [] },
  "https://assets.kiln.nexus/v1/names/1287369/en-us.json": { format: 1, names: { items: { "1": "Sword" } } },
  "https://assets.kiln.nexus/v1/names/1287369/de-de.json": { format: 1, names: { items: { "1": "Schwert" } } },
};

test("loading: icons at once, creatures once published, no names until a page asks; no cookies, no Referer", async () => {
  const { f, asked } = fakeApi(NAMES);
  await loadGameArt(async () => ON, f);
  expect(hostItemIconsRoot()).toBe("https://assets.kiln.nexus/v1/items/1287369/");
  expect(hostCreatureIconsRoot()).toBeUndefined();
  // a names file is 0.3 to 0.7 MB: the panel asks for none at sign-in
  expect(asked.map((a) => a.url)).toEqual(["https://assets.kiln.nexus/v1/creatures"]);
  const published = fakeApi({ "https://assets.kiln.nexus/v1/creatures": { latest: "1287369" } });
  await loadGameArt(async () => ON, published.f);
  expect(hostCreatureIconsRoot()).toBe("https://assets.kiln.nexus/v1/creatures/1287369/");
  for (const a of [...asked, ...published.asked]) expect(a.init).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
});

test("the names seam: the page's language as the game's, fetched once, no cookies, no Referer", async () => {
  const { f, asked } = fakeApi(NAMES);
  await loadGameArt(async () => ON, f);
  const seam = gameNamesSeam();
  expect((await seam("de"))!.items["1"]).toBe("Schwert");
  expect((await seam("de-DE"))!.items["1"]).toBe("Schwert");
  expect((await seam("en"))!.items["1"]).toBe("Sword");
  const names = asked.filter((a) => a.url.includes("/names/"));
  expect(names.map((a) => a.url)).toEqual(["https://assets.kiln.nexus/v1/names/1287369/de-de.json", "https://assets.kiln.nexus/v1/names/1287369/en-us.json"]);
  for (const a of names) expect(a.init).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
  // no file for the language: null (the pages show the server's names)
  expect(await seam("fr")).toBeNull();
});

test("the names seam asked before the panel answered waits for that answer (a page asks it once per language)", async () => {
  let release!: () => void;
  const { f } = fakeApi(NAMES);
  const loading = loadGameArt(() => new Promise((r) => { release = () => r(ON); }), f);
  const early = gameNamesSeam()("en");
  release();
  expect((await early)!.items["1"]).toBe("Sword");
  await loading;
});

test("the API offline leaves the icons' root (the pages fall back per picture) and no names; the panel's error leaves nothing", async () => {
  const offline = async () => { throw new TypeError("offline"); };
  await loadGameArt(async () => ON, offline);
  expect(hostItemIconsRoot()).toBe("https://assets.kiln.nexus/v1/items/1287369/");
  expect(await gameNamesSeam()("en")).toBeNull();
  await loadGameArt(async () => { throw new Error("401"); }, fakeApi({}).f);
  expect(gameArt.getState().cfg).toBeNull();
  expect(hostItemIconsRoot()).toBeUndefined();
  expect(await gameNamesSeam()("en")).toBeNull();
});

test("a names file that did not come is asked again at the next ask; one that came is not", async () => {
  let up = false;
  const urls: string[] = [];
  const f = async (url: string) => {
    urls.push(url);
    if (!up) throw new TypeError("offline");
    return new Response(JSON.stringify((NAMES as Record<string, unknown>)[url] ?? null), { status: url in NAMES ? 200 : 404 });
  };
  await loadGameArt(async () => ON, f);
  const seam = gameNamesSeam();
  expect(await seam("en")).toBeNull();
  up = true;
  expect((await seam("en"))!.items["1"]).toBe("Sword");
  expect((await seam("en"))!.items["1"]).toBe("Sword");
  expect(urls.filter((u) => u.includes("/names/"))).toEqual(Array(2).fill("https://assets.kiln.nexus/v1/names/1287369/en-us.json"));
});

test("a later load wins over an earlier one still on its way; signing out clears, names included", async () => {
  let release!: () => void;
  const slow = loadGameArt(() => new Promise((r) => { release = () => r(ON); }), fakeApi({}).f);
  await loadGameArt(async () => ({ ...ON, cdn: false }), fakeApi({}).f);
  release();
  await slow;
  expect(hostItemIconsRoot()).toBeUndefined();
  const { f, asked } = fakeApi(NAMES);
  await loadGameArt(async () => ON, f);
  clearGameArt();
  expect(hostItemIconsRoot()).toBeUndefined();
  expect(await gameNamesSeam()("en")).toBeNull();
  expect(asked.some((a) => a.url.includes("/names/"))).toBe(false);
});

test("a new session hides the previous roots before its panel settings arrive", async () => {
  const { f } = fakeApi(NAMES);
  await loadGameArt(async () => ON, f);
  let off!: (cfg: GameArtConfig) => void;
  const pending = loadGameArt(() => new Promise((resolve) => { off = resolve; }), f);
  expect(hostItemIconsRoot()).toBeUndefined();
  expect(hostCreatureIconsRoot()).toBeUndefined();
  off({ ...ON, cdn: false });
  await pending;
});

test("a names request still in flight when game art clears cannot restore the old names", async () => {
  let reply!: (r: Response) => void;
  let requested!: () => void;
  const sent = new Promise<void>((resolve) => { requested = resolve; });
  const { f } = fakeApi(NAMES);
  await loadGameArt(async () => ON, (url, init) => {
    if (!url.includes("/names/")) return f(url, init);
    requested();
    return new Promise((resolve) => { reply = resolve; });
  });
  const result = gameNamesSeam()("en");
  await sent;
  clearGameArt();
  reply(Response.json({ format: 1, names: { items: { "1": "Sword" } } }));
  expect(await result).toBeNull();
});

const MAP_SEAMS = () => [hostMapArtRoot(), hostMapFinderRoot(), hostMapFinderIconsRoot()];

test("0.3.5 the Map's seams: the map art at the server's build (latest without a usable one), Find & filter at latest", async () => {
  const { f, asked } = fakeApi({});
  await loadGameArt(async () => ON, f);
  expect(MAP_SEAMS()).toEqual([
    "https://assets.kiln.nexus/v1/map-art/1287369/",
    // the finder data has its own build (the Interactive Map's): the page follows latest once and keeps where it lands
    "https://assets.kiln.nexus/v1/map-finder/latest/",
    "https://assets.kiln.nexus/v1/map-finder-icons/latest/",
  ]);
  for (const build of [null, "", "../1287369", "1287369/x", "latest", "1234567890123"]) {
    await loadGameArt(async () => ({ ...ON, build }), f);
    expect(hostMapArtRoot()).toBe("https://assets.kiln.nexus/v1/map-art/latest/");
  }
  await loadGameArt(async () => ({ ...ON, base: "http://127.0.0.1:18080/v1/", build: "1326332" }), f);
  expect(MAP_SEAMS()).toEqual(["http://127.0.0.1:18080/v1/map-art/1326332/", "http://127.0.0.1:18080/v1/map-finder/latest/", "http://127.0.0.1:18080/v1/map-finder-icons/latest/"]);
  // the seams only name roots: the Map page asks the API itself, the panel's loader asks it for no map file
  expect(asked.some((a) => a.url.includes("/map-"))).toBe(false);
});

test("0.3.5 the Map's seams: nothing while the setting is off, the base is not usable, before the panel's answer or signed out", async () => {
  const { f } = fakeApi({});
  await loadGameArt(async () => ({ ...ON, cdn: false }), f);
  expect(MAP_SEAMS()).toEqual([undefined, undefined, undefined]);
  for (const base of ["http://assets.kiln.nexus/v1/", "https://assets.kiln.nexus/v1", "https://u:p@assets.kiln.nexus/v1/", "/v1/"]) {
    await loadGameArt(async () => ({ ...ON, base }), f);
    expect(MAP_SEAMS()).toEqual([undefined, undefined, undefined]);
  }
  // the Map page reads them at each render: undefined until the panel answers after the sign-in, then the roots
  let release!: () => void;
  const loading = loadGameArt(() => new Promise((r) => { release = () => r(ON); }), f);
  expect(MAP_SEAMS()).toEqual([undefined, undefined, undefined]);
  release();
  await loading;
  expect(hostMapArtRoot()).toBe("https://assets.kiln.nexus/v1/map-art/1287369/");
  clearGameArt();
  expect(MAP_SEAMS()).toEqual([undefined, undefined, undefined]);
});
