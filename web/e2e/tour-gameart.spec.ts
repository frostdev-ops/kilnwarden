// 0.2.1's game art in a real browser: the admin pages' item icons come from Kiln's asset API (here a stand-in on this
// PC with the API's layout and headers), the panel's Content-Security-Policy lets exactly that origin in, the game's
// names are fetched only when a page asks for them (AdminHost.gameNames) and then in the UI's language, and creature
// pictures wait for a published pack (type glyphs until then).
// With the setting off, or with the API gone, the pages draw neutral tiles, no picture is asked of the API, and no
// page logs a CSP violation. After panel.spec.ts (it signs in as that file's owner through the launcher's one-time
// login); run alone, it creates the owner first. Nothing leaves this PC.
// 0.3.5: the Map page's seams (main.tsx HOST: mapArtRoot, mapFinderRoot, mapFinderIconsRoot) reach the admin pages: on a
// server without map art the Map draws the API's map art at the server's build (from its .kfc), Find & filter reads the
// API's finder data, and the panel's "no map art" notice stays away while the hosted art is drawn; it comes back when
// the API has no map art for the server's build.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DESKTOP } from './viewport';
import { ownerThroughWizard } from './wizard-flow';

const dir = process.env.KWA_E2E_DIR!;
const password = 'OnlyDisposableTests-42!';
const settingsFile = resolve(dir, 'kiln/data/kilnwarden/settings.json');
// a 2 x 2 PNG: what the stand-in answers for every icon
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGM8YSPyn4GBgYGJAQoAIFwCG49YORoAAAAASUVORK5CYII=', 'base64');
// the build in the server's .kfc (fakeKfc): the map art's, at the API as at Keen's
const BUILD = '1287369';
/** The map art's markers at BUILD (the shape the Map page reads; one chest and one place name). */
const MARKERS = {
  format: 1, source: 'game', build: BUILD, lang: 'en-US', langs: [{ code: 'en-US', name: 'English' }], world: 10240,
  cats: [{ id: 'chests-gold', group: 'Chests', label: 'Gold Chests', icon: 'g-icon_chest-gold.webp', on: true, count: 1 }],
  points: [[0, 5120, 5120, 50, 'A hosted chest', '', 20, '']],
  labels: [['Hosted highlands', 5120, 5270, 1]],
};
/** Find & filter's data (the map-finder kind): two wolves and a ghost, their points in pts.bin (u16 pairs, x*6, z*6). */
const FIND = {
  spawns: { wolf: { n: 'Test wolf', c: 2, img: 'p-creature-wolf.webp', o: [0, 2] }, ghost: { n: 'Test ghost', c: 1, img: 'p-creature-ghost.webp', o: [2, 1] } },
  gather: {}, ore: {}, chests: {}, drops: {},
};
const PTS = (() => {
  const q = [5100, 5120, 5090, 5135, 5150, 5120].map((v) => v * 6);
  const b = Buffer.alloc(q.length * 2);
  q.forEach((v, i) => b.writeUInt16LE(v, i * 2));
  return b;
})();

/** The asset API's stand-in: icons by the admin pages' alias, the names, an unpublished creatures kind; the map art at
 *  BUILD while `has.mapArt` (else 404, as for a build the API has none of), and the finder's data and icons, `latest`
 *  redirecting to BUILD as the API does. `requests`: "METHOD path" of each, `sent`: the requests to the map's kinds that
 *  carried the panel's cookies or a Referer (none should). */
function assetApi() {
  const asked: string[] = [];
  const requests: string[] = [];
  const sent: string[] = [];
  const has = { mapArt: true };
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    asked.push(path);
    requests.push(`${req.method} ${path}`);
    if (/^\/v1\/map-(art|finder|finder-icons)\//.test(path) && (req.headers.cookie || req.headers.referer)) sent.push(`${req.method} ${path}`);
    const h = { 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'cross-origin' };
    let m: RegExpMatchArray | null;
    if ((m = path.match(/^\/v1\/items\/(\d+|latest)\/icons\/([A-Za-z0-9_.-]+)_icon\.webp$/))) {
      res.writeHead(200, { ...h, 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }).end(PNG);
    } else if ((m = path.match(/^\/v1\/(map-finder|map-finder-icons)\/latest\/([A-Za-z0-9_.-]+)$/))) {
      res.writeHead(302, { ...h, Location: `/v1/${m[1]}/${BUILD}/${m[2]}`, 'Cache-Control': 'no-store' }).end();
    } else if (path === `/v1/map-finder/${BUILD}/find.json`) {
      res.writeHead(200, { ...h, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(FIND));
    } else if (path === `/v1/map-finder/${BUILD}/pts.bin`) {
      res.writeHead(200, { ...h, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' }).end(PTS);
    } else if (path.match(new RegExp(`^/v1/map-finder-icons/${BUILD}/p-[a-z0-9-]+\\.webp$`))) {
      res.writeHead(200, { ...h, 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }).end(PNG);
    } else if (has.mapArt && (m = path.match(new RegExp(`^/v1/map-art/${BUILD}/(.+)$`)))) {
      const art = { ...h, 'Kiln-Asset-Build': BUILD, 'Access-Control-Expose-Headers': 'ETag, Kiln-Asset-Build, Kiln-Asset-Fallback', 'Cache-Control': 'no-store' };
      if (/^(gpu\/[df]\/\d_\d|tiles\/\d\/\d+_\d+|i\/g-[A-Za-z0-9_.-]+)\.webp$/.test(m[1])) res.writeHead(200, { ...art, 'Content-Type': 'image/png' }).end(PNG);
      else if (m[1] === 'game/markers.json') res.writeHead(200, { ...art, 'Content-Type': 'application/json' }).end(JSON.stringify(MARKERS));
      else res.writeHead(404, { ...art, 'Content-Type': 'application/json' }).end('{"error":"no_asset"}');
    } else if (path === '/v1/creatures') {
      res.writeHead(200, { ...h, 'Content-Type': 'application/json' }).end(JSON.stringify({ kind: 'creatures', latest: null, builds: [] }));
    } else if ((m = path.match(/^\/v1\/names\/(\d+|latest)\/([a-z]{2}-[a-z]{2})\.json$/))) {
      res.writeHead(200, { ...h, 'Content-Type': 'application/json' }).end(JSON.stringify({ format: 1, kind: 'names', build: m[1], language: m[2], names: { items: { '1': 'Sword' } } }));
    } else {
      res.writeHead(404, { ...h, 'Content-Type': 'application/json' }).end('{"error":"not_found"}');
    }
  });
  return new Promise<{ base: string; asked: string[]; requests: string[]; sent: string[]; has: typeof has; close: () => Promise<void> }>((ok) => server.listen(0, '127.0.0.1', () => {
    const port = (server.address() as { port: number }).port;
    ok({ base: `http://127.0.0.1:${port}/v1/`, asked, requests, sent, has, close: () => new Promise((r) => server.close(() => r())) });
  }));
}

/** settings.json's gameArt (the panel reloads the file by itself). */
function setGameArt(cdn: boolean, cdnBase: string) {
  const s = JSON.parse(readFileSync(settingsFile, 'utf8'));
  s.gameArt = { cdn, cdnBase };
  writeFileSync(settingsFile, JSON.stringify(s, null, 2));
}

/** The server's .kfc header with Keen's data build in it (all the panel reads of the file). */
function fakeKfc(build: string) {
  const v = Buffer.from(`${build}|^/game38/branches/release_1.0|2026-11-04T11:17:54Z`);
  const b = Buffer.alloc(0x40 + v.length);
  b.write('KFC4', 0, 'ascii');
  b.writeUInt32LE(0x30, 0x10);
  b.writeUInt32LE(v.length, 0x14);
  v.copy(b, 0x40);
  writeFileSync(resolve(dir, 'enshrouded_server.kfc'), b);
}

async function owner(browser: Browser): Promise<BrowserContext> {
  const ctx = await browser.newContext({ viewport: DESKTOP });
  const page = await ctx.newPage();
  const secret = execFileSync(process.env.KWA_PYTHON ?? 'python3', ['-I', resolve('e2e/kap-mock.py'), 'mint', '--dir', dir], { encoding: 'utf8' }).trim();
  await page.goto(`/launcher#secret=${secret}`);
  const setup = page.getByRole('heading', { name: 'Set up your panel' });
  const home = page.getByRole('heading', { level: 1, name: 'Kilnwarden', exact: true });
  await expect(setup.or(home)).toBeVisible();
  if (await setup.isVisible()) {
    await ownerThroughWizard(page, 'panel-owner', password);
    await expect(home).toBeVisible();
  }
  await page.close();
  return ctx;
}

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/** Waits until the panel's own answer (the page's CSP and /api/core/gameart) says cdn is `on`. */
async function panelSays(page: Page, on: boolean, origin: string) {
  await expect.poll(async () => {
    const r = await page.request.get('/api/core/gameart');
    const csp = r.headers()['content-security-policy'] ?? '';
    const j = await r.json();
    return j.cdn === on && csp.includes(origin) === on;
  }, { timeout: 10_000 }).toBe(true);
}

/** The Map page (no map art of the panel's own), its relief off: the hosted tiles and markers only, as on a runner
 *  without a GPU, so every run asks the same files. */
async function openMap(page: Page) {
  rmSync(resolve(dir, 'kiln/data/kilnwarden/map-assets'), { recursive: true, force: true });
  rmSync(resolve(dir, 'launcher-admin-assets'), { recursive: true, force: true });
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      return args[0] === 'webgl2' ? null : Reflect.apply(get, this, args);
    } as typeof get;
  });
  await page.goto('/servers/this/admin/map');
}

async function searchItems(page: Page) {
  await page.goto('/servers/this/admin/items');
  await page.getByLabel('Search items').fill('sword');
  await expect(page.getByRole('row').filter({ hasText: 'Test Sword T1' }).first()).toBeVisible();
}

test.describe.serial('game art from the asset API', () => {
  let api: Awaited<ReturnType<typeof assetApi>>;
  let ctx: BrowserContext;
  test.beforeAll(async ({ browser }) => {
    api = await assetApi();
    fakeKfc('1287369');
    ctx = await owner(browser);
  });
  test.afterAll(async () => {
    await ctx?.close();
    await api?.close();
    // as the other specs expect it (playwright.config.ts: --game-art off)
    try { setGameArt(false, 'https://assets.kiln.nexus/v1/'); } catch { /* the folder is disposable */ }
  });

  test('on: icons from the API at the server\'s build, names only as a page asks, no creature pictures before a pack, no CSP violation', async () => {
    const origin = new URL(api.base).origin;
    setGameArt(true, api.base);
    const page = await ctx.newPage();
    const errors = watch(page);
    await panelSays(page, true, origin);
    const res = await page.goto('/');
    expect(res!.headers()['content-security-policy']).toContain(`img-src 'self' data: blob: ${origin};`);
    expect(res!.headers()['content-security-policy']).toContain(`connect-src 'self' ${origin};`);
    await searchItems(page);
    const img = page.locator('img.ka-icon').first();
    await expect(img).toBeVisible();
    expect(await img.getAttribute('src')).toMatch(new RegExp(`^${api.base}items/1287369/icons/Test_[A-Za-z0-9_]+_icon\\.webp$`));
    await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth)).toBe(2);
    await expect.poll(() => api.asked.includes('/v1/creatures')).toBe(true);
    // a names file (0.3 to 0.7 MB) is never fetched at sign-in, only when a page asks the gameNames seam (admin pages
    // with that seam): then the server's build, in the UI's language
    expect(api.asked.filter((p) => p.startsWith('/v1/names/')).every((p) => p === '/v1/names/1287369/en-us.json')).toBe(true);
    // the stand-in has no creatures pack (latest null): no portrait is asked for (the pickers draw type glyphs)
    expect(api.asked.some((p) => p.startsWith('/v1/creatures/'))).toBe(false);
    // the API carries the game's art only: no mod overlay is asked of it
    expect(api.asked.some((p) => p.includes('modded'))).toBe(false);
    expect(errors.filter((e) => /Content Security Policy|Refused to/i.test(e))).toEqual([]);
    await page.close();
  });

  test('the Map: map art at the server\'s build and Find & filter from the API (the host\'s seams), no "no map art" notice while it is drawn', async () => {
    const origin = new URL(api.base).origin;
    setGameArt(true, api.base);
    const page = await ctx.newPage();
    const errors = watch(page);
    await panelSays(page, true, origin);
    await openMap(page);
    await page.getByRole('tab', { name: 'Markers' }).click();
    // mapArtRoot: the probe at the server's build (the .kfc's), then the markers and the tiles in view from it
    const line = page.locator('[data-art-source]');
    await expect(line).toHaveAttribute('data-art-source', 'api', { timeout: 20_000 });
    await expect(line).toHaveText(`Map art and markers from Kiln's asset API (game build ${BUILD}).`);
    expect(api.requests).toContain(`HEAD /v1/map-art/${BUILD}/gpu/d/0_0.webp`);
    expect(api.requests).toContain(`GET /v1/map-art/${BUILD}/game/markers.json`);
    await expect(page.locator('.ka-map-panel')).toContainText('Gold Chests');
    await expect(page.locator(`.ka-map-panel img[src="${api.base}map-art/${BUILD}/i/g-icon_chest-gold.webp"]`).first()).toBeVisible();
    await expect.poll(() => api.requests.some((r) => r.startsWith(`GET /v1/map-art/${BUILD}/tiles/`))).toBe(true);
    expect(api.requests.filter((r) => r.includes('/v1/map-art/')).every((r) => r.includes(`/v1/map-art/${BUILD}/`))).toBe(true);
    // the panel's notice and its class stay away while the page draws the hosted art
    await expect(page.getByTestId('map-art-note')).toHaveCount(0);
    await expect(page.locator('.wa-admin.wa-map-noart')).toHaveCount(0);
    // mapFinderRoot and mapFinderIconsRoot: Find & filter reads the API at `latest`, pinned to the build it lands on
    await page.getByRole('tab', { name: 'Find & filter' }).click();
    await expect(page.locator('[data-find-source]')).toHaveAttribute('data-find-source', 'api', { timeout: 20_000 });
    expect(api.requests).toContain('GET /v1/map-finder/latest/find.json');
    expect(api.requests).toContain(`GET /v1/map-finder/${BUILD}/find.json`);
    expect(api.requests.some((r) => r.includes('/v1/map-finder-icons/'))).toBe(true);
    // never the panel's cookies or its address to the API; no font; no CSP violation
    expect(api.sent).toEqual([]);
    expect(api.asked.some((p) => /\/fonts\/|\.(otf|ttf|woff2?)$/.test(p))).toBe(false);
    expect(errors.filter((e) => /Content Security Policy|Refused to/i.test(e))).toEqual([]);
    await page.close();
  });

  test('the Map: no map art at the API for the server\'s build brings the panel\'s notice back', async () => {
    api.has.mapArt = false;
    const page = await ctx.newPage();
    await panelSays(page, true, new URL(api.base).origin);
    const probes = api.requests.length;
    await openMap(page);
    await expect(page.getByTestId('map-art-note')).toContainText('This server has no map art yet', { timeout: 20_000 });
    expect(api.requests.slice(probes)).toContain(`HEAD /v1/map-art/${BUILD}/gpu/d/0_0.webp`);
    await expect(page.locator('[data-art-source="api"]')).toHaveCount(0);
    await page.close();
    api.has.mapArt = true;
  });

  test('the API gone: the icons fall back to the neutral tile', async () => {
    await api.close();
    const page = await ctx.newPage();
    await searchItems(page);
    await expect(page.locator('.ka-tile.ka-icon-none').first()).toBeVisible();
    await expect(page.locator('img.ka-icon')).toHaveCount(0, { timeout: 10_000 });
    await page.close();
    api = await assetApi();
  });

  test('off: neutral tiles, nothing asked of the API, the policy back to the panel alone', async () => {
    const origin = new URL(api.base).origin;
    setGameArt(false, api.base);
    const page = await ctx.newPage();
    const errors = watch(page);
    await panelSays(page, false, origin);
    const res = await page.goto('/');
    expect(res!.headers()['content-security-policy']).not.toContain(origin);
    const before = api.asked.length;
    await searchItems(page);
    await expect(page.locator('.ka-tile.ka-icon-none').first()).toBeVisible();
    await expect(page.locator('img.ka-icon')).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(api.asked.length).toBe(before);
    expect(errors.filter((e) => /Content Security Policy|Refused to/i.test(e))).toEqual([]);
    // the switch on Panel settings > Map art says it is off
    await page.goto('/settings#map');
    await expect(page.getByRole('switch', { name: "Load item and creature pictures from the configured server" })).not.toBeChecked();
    await page.close();
  });
});
