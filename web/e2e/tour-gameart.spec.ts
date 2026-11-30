// 0.2.1's game art in a real browser: the admin pages' item icons come from Kiln's asset API (here a stand-in on this
// PC with the API's layout and headers), the panel's Content-Security-Policy lets exactly that origin in, the game's
// names are fetched only when a page asks for them (AdminHost.gameNames) and then in the UI's language, and creature
// pictures wait for a published pack (type glyphs until then).
// With the setting off, or with the API gone, the pages draw neutral tiles, no picture is asked of the API, and no
// page logs a CSP violation. After panel.spec.ts (it signs in as that file's owner through the launcher's one-time
// login); run alone, it creates the owner first. Nothing leaves this PC.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DESKTOP } from './viewport';
import { ownerThroughWizard } from './wizard-flow';

const dir = process.env.KWA_E2E_DIR!;
const password = 'OnlyDisposableTests-42!';
const settingsFile = resolve(dir, 'kiln/data/kilnwarden/settings.json');
// a 2 x 2 PNG: what the stand-in answers for every icon
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGM8YSPyn4GBgYGJAQoAIFwCG49YORoAAAAASUVORK5CYII=', 'base64');

/** The asset API's stand-in: icons by the admin pages' alias, the names, an unpublished creatures kind. */
function assetApi() {
  const asked: string[] = [];
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    asked.push(path);
    const h = { 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'cross-origin' };
    let m: RegExpMatchArray | null;
    if ((m = path.match(/^\/v1\/items\/(\d+|latest)\/icons\/([A-Za-z0-9_.-]+)_icon\.webp$/))) {
      res.writeHead(200, { ...h, 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }).end(PNG);
    } else if (path === '/v1/creatures') {
      res.writeHead(200, { ...h, 'Content-Type': 'application/json' }).end(JSON.stringify({ kind: 'creatures', latest: null, builds: [] }));
    } else if ((m = path.match(/^\/v1\/names\/(\d+|latest)\/([a-z]{2}-[a-z]{2})\.json$/))) {
      res.writeHead(200, { ...h, 'Content-Type': 'application/json' }).end(JSON.stringify({ format: 1, kind: 'names', build: m[1], language: m[2], names: { items: { '1': 'Sword' } } }));
    } else {
      res.writeHead(404, { ...h, 'Content-Type': 'application/json' }).end('{"error":"not_found"}');
    }
  });
  return new Promise<{ base: string; asked: string[]; close: () => Promise<void> }>((ok) => server.listen(0, '127.0.0.1', () => {
    const port = (server.address() as { port: number }).port;
    ok({ base: `http://127.0.0.1:${port}/v1/`, asked, close: () => new Promise((r) => server.close(() => r())) });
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
