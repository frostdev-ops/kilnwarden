// Kilnwarden 0.2.5: the map's readability settings of Kiln 0.2.0-dev.32.16's admin pages (@kiln/admin-ui): in Markers,
// Label text size and Icon size (Small, Medium, Large, Extra large, as samples of lettering and of an icon) and Label
// font (Original, Sans, System). They are the browser's, as in the Kiln Launcher: the admin pages keep them in this
// browser's storage (kiln.admin.map.readability.v1, beside the map's other choices in kiln.admin.map.v1), so they stay
// after a reload and a new sign-in, and another browser starts at the original map. Over the mock Kiln.Admin with no map
// art (the live players and their names), at 1280x800 and 390x844; then with a stand-in map art served to the page
// (synthetic pictures and two place names, never the game's), and the map's "Pick a spot" dialog. Screenshots in
// KWA_SCREENS (readability-*).
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DESKTOP, PHONE } from './viewport';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { ownerThroughWizard } from './wizard-flow';

const dir = process.env.KWA_E2E_DIR!;
const SHOTS = process.env.KWA_SCREENS ?? resolve('test-results', 'screens');
const MAP = '/servers/this/admin/map';
const KEY = 'kiln.admin.map.readability.v1';
mkdirSync(SHOTS, { recursive: true });
test.describe.configure({ mode: 'serial' });

// stand-in map art: a plain tile, a diamond icon, one landmark and two place names (the launcher's own readability spec's)
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><path d="M20 2L36 17 20 38 4 17Z" fill="#ffc75f" stroke="#27190d" stroke-width="3"/><circle cx="20" cy="17" r="5" fill="#392415"/></svg>';
const TILE = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#302d26"/><path d="M0 70Q80 15 170 95T256 180" fill="none" stroke="#4b483a" stroke-width="15"/></svg>';

let state: Awaited<ReturnType<BrowserContext['storageState']>> | null = null;

async function ownerState(browser: Browser) {
  if (state) return state;
  const ctx = await browser.newContext({ viewport: DESKTOP });
  const page = await ctx.newPage();
  const secret = execFileSync(process.env.KWA_PYTHON ?? 'python3', ['-I', resolve('e2e/kap-mock.py'), 'mint', '--dir', dir], { encoding: 'utf8' }).trim();
  await page.goto(`/launcher#secret=${secret}`);
  const setup = page.getByRole('heading', { name: 'Set up your panel' });
  const home = page.getByRole('heading', { level: 1, name: 'Kilnwarden', exact: true });
  await expect(setup.or(home)).toBeVisible();
  if (await setup.isVisible()) {
    await ownerThroughWizard(page, 'panel-owner', 'OnlyDisposableTests-42!');
    await expect(home).toBeVisible();
  }
  state = await ctx.storageState();
  await ctx.close();
  return state;
}

/** A browser of its own with the owner signed in (its storage: only what the sign-in left, no map choices). */
async function signedIn(browser: Browser, viewport: { width: number; height: number }) {
  const ctx = await browser.newContext({ viewport, storageState: await ownerState(browser) });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && /Content Security Policy|Refused to/i.test(m.text())) errors.push(m.text()); });
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.protocol.startsWith('http') && url.hostname !== '127.0.0.1') errors.push(`external request: ${url.origin}`);
  });
  return { ctx, page, errors };
}

const group = (page: Page, name: string) => page.getByRole('radiogroup', { name, exact: true });
const choose = (page: Page, name: string, step: string) => group(page, name).getByRole('radio', { name: step, exact: true }).click();
const saved = (page: Page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), KEY);

async function openMarkers(page: Page) {
  await page.goto(MAP);
  await expect(page.locator('.ka-map.leaflet-container')).toBeVisible();
  await page.locator('.ka-map-tabs').getByText('Markers', { exact: true }).click();
  await expect(group(page, 'Label text size')).toBeVisible();
}

/** Every step of the three controls shows its whole word (nothing clipped or spilling out of its button). */
const clipped = (page: Page) => page.locator('.ka-map-readability [role=radio]').evaluateAll((els) =>
  els.filter((b) => b.scrollWidth > b.clientWidth + 1 || [...b.querySelectorAll('small, span')].some((s) => s.getBoundingClientRect().right > b.getBoundingClientRect().right + 1 || s.getBoundingClientRect().left < b.getBoundingClientRect().left - 1))
    .map((b) => b.textContent));

test('desktop, no map art: the three settings change the live names and markers, stay in this browser, and go back', async ({ browser }) => {
  const { ctx, page, errors } = await signedIn(browser, DESKTOP);
  await openMarkers(page);
  // under the panel's no-art line, at the original map
  await expect(page.getByText('No markers without the map art: see the notice above the map.')).toBeVisible();
  for (const [name, steps, on] of [['Label text size', 4, 'Medium'], ['Icon size', 4, 'Medium'], ['Label font', 3, 'Original']] as const) {
    await expect(group(page, name).getByRole('radio')).toHaveCount(steps);
    await expect(group(page, name).getByRole('radio', { name: on, exact: true })).toBeChecked();
  }
  // visual samples, not number boxes: lettering for text size, an icon for icon size, each font in itself
  await expect(group(page, 'Icon size').locator('svg')).toHaveCount(4);
  await expect(page.locator('.ka-map-readability input')).toHaveCount(0);
  expect(await clipped(page), 'steps cut off in the side panel').toEqual([]);
  const map = page.locator('.ka-map');
  for (const a of ['data-label-size', 'data-icon-size', 'data-label-font']) await expect(map).not.toHaveAttribute(a);
  const player = page.locator('.ka-player').first();
  await expect(player).toBeVisible();
  const label = player.locator(':scope > span');
  const before = { size: await label.evaluate((e) => getComputedStyle(e).fontSize), width: (await player.boundingBox())!.width };
  expect(before.width).toBeCloseTo(16, 0);
  await page.screenshot({ path: resolve(SHOTS, 'readability-desktop-default.png') });

  await choose(page, 'Label text size', 'Large');
  await choose(page, 'Icon size', 'Extra large');
  await choose(page, 'Label font', 'System');
  await expect(map).toHaveAttribute('data-label-size', 'l');
  await expect(map).toHaveAttribute('data-icon-size', 'xl');
  await expect(map).toHaveAttribute('data-label-font', 'system');
  await expect(label).toHaveCSS('font-size', '19.5px'); // 15 px x 130%
  await expect(label).toHaveCSS('font-family', /system-ui/);
  await expect.poll(async () => (await player.boundingBox())?.width ?? 0).toBeCloseTo(25.6, 1); // 16 px x 160%
  expect(await saved(page)).toEqual({ labelSize: 'l', iconSize: 'xl', font: 'system' });
  await page.locator('.ka-map-readability').screenshot({ path: resolve(SHOTS, 'readability-desktop-controls.png') });
  await page.screenshot({ path: resolve(SHOTS, 'readability-desktop-large.png') });

  // a reload, and the next sign-in in this browser, keep them
  await page.reload();
  await expect(map).toHaveAttribute('data-label-size', 'l');
  await page.locator('.ka-map-tabs').getByText('Markers', { exact: true }).click();
  await expect(group(page, 'Icon size').getByRole('radio', { name: 'Extra large', exact: true })).toBeChecked();
  await expect(group(page, 'Label font').getByRole('radio', { name: 'System', exact: true })).toBeChecked();
  await expect(page.locator('.ka-player > span').first()).toHaveCSS('font-family', /system-ui/);

  // Sign out and back in on this browser too, rather than only checking a reload.
  await page.locator('.wa-account-btn').click();
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  await expect(page.locator('.wa-account-btn')).toHaveCount(0);
  state = null; // the shared sign-in cookie was revoked; other browsers mint their own session below
  const secret = execFileSync(process.env.KWA_PYTHON ?? 'python3', ['-I', resolve('e2e/kap-mock.py'), 'mint', '--dir', dir], { encoding: 'utf8' }).trim();
  await page.goto(`/launcher#secret=${secret}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Kilnwarden', exact: true })).toBeVisible();
  await openMarkers(page);
  await expect(map).toHaveAttribute('data-label-size', 'l');
  expect(await saved(page)).toEqual({ labelSize: 'l', iconSize: 'xl', font: 'system' });

  // another browser (its own storage) starts at the original map
  const other = await signedIn(browser, DESKTOP);
  await openMarkers(other.page);
  await expect(group(other.page, 'Label text size').getByRole('radio', { name: 'Medium', exact: true })).toBeChecked();
  await expect(other.page.locator('.ka-map')).not.toHaveAttribute('data-label-size');
  expect(await saved(other.page)).toBeNull();
  await other.ctx.close();

  // the arrow keys step through a control; Medium and Original are the original map again, nothing left over
  await group(page, 'Label text size').getByRole('radio', { name: 'Large', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(group(page, 'Label text size').getByRole('radio', { name: 'Extra large', exact: true })).toBeChecked();
  await expect(page.locator('.ka-player > span').first()).toHaveCSS('font-size', '24px'); // 15 px x 160%
  await choose(page, 'Label text size', 'Medium');
  await choose(page, 'Icon size', 'Medium');
  await choose(page, 'Label font', 'Original');
  for (const a of ['data-label-size', 'data-icon-size', 'data-label-font']) await expect(map).not.toHaveAttribute(a);
  await expect(page.locator('.ka-player > span').first()).toHaveCSS('font-size', before.size);
  await expect.poll(async () => (await page.locator('.ka-player').first().boundingBox())?.width ?? 0).toBeCloseTo(before.width, 1);
  expect(await saved(page)).toEqual({ labelSize: 'm', iconSize: 'm', font: 'original' });
  expect(errors, 'page errors or refused styles').toEqual([]);
  await ctx.close();
});

for (const width of [320, PHONE.width]) test(`phone ${width}px: the settings fit the side panel and the page does not scroll sideways`, async ({ browser }) => {
  const { ctx, page, errors } = await signedIn(browser, { ...PHONE, width });
  await openMarkers(page);
  await page.locator('.ka-map-readability').scrollIntoViewIfNeeded();
  expect(await clipped(page), 'steps cut off on a phone').toEqual([]);
  await choose(page, 'Label text size', 'Extra large');
  await choose(page, 'Icon size', 'Large');
  await expect(page.locator('.ka-map')).toHaveAttribute('data-icon-size', 'l');
  expect(await clipped(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await page.screenshot({ path: resolve(SHOTS, `readability-phone-${width}.png`) });
  expect(errors).toEqual([]);
  await ctx.close();
});

test('with map art: the settings are under Map look and change the place names too', async ({ browser }) => {
  const { ctx, page, errors } = await signedIn(browser, DESKTOP);
  // the relief is not under test: the tiled stand-in, not a WebGL height field
  await ctx.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      return args[0] === 'webgl2' ? null : Reflect.apply(get, this, args);
    } as typeof get;
    if (!localStorage.getItem('kiln.admin.map.v1')) localStorage.setItem('kiln.admin.map.v1', JSON.stringify({ view: { x: 5120, z: 5120, zoom: 4.5 }, tab: 'layers', side: true }));
  });
  await ctx.route('**/api/core/map-assets/map/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('markers.json')) return route.fulfill({ json: {
      cats: [{ id: 'test', group: 'Test places', label: 'Landmarks', icon: 'test.svg', on: true, count: 1 }],
      points: [[0, 5120, 5120, 50, 'Test landmark', '', 0, '']],
      labels: [['Test highlands', 5120, 5270, 1], ['Willow valley', 5350, 4920, 2]],
    } });
    if (path.endsWith('find.json')) return route.fulfill({ json: { spawns: {}, gather: {}, ore: {}, chests: {}, drops: {} } });
    if (path.endsWith('.json') || path.endsWith('.bin')) return route.fulfill({ status: 404 });
    return route.fulfill({ contentType: 'image/svg+xml', body: path.includes('/tiles/') ? TILE : ICON });
  });
  await page.goto(MAP);
  const place = page.locator('.ka-place.t1 span');
  await expect(place).toBeVisible();
  await expect(place).toHaveCSS('font-size', '16px');
  // Original keeps the launcher's bundled display face for place names, not the panel's UI sans.
  await expect(place).toHaveCSS('font-family', /Grenze Gotisch/);
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('600 16px "Grenze Gotisch"'))).toBe(true);
  const originalWidth = (await place.boundingBox())!.width;
  await page.locator('.ka-map-tabs').getByText('Markers', { exact: true }).click();
  const look = page.locator('.ka-map-group.ka-map-look');
  await expect(look.getByRole('radiogroup', { name: 'Label text size', exact: true })).toBeVisible();
  await expect(look.locator('.ka-map-font-original')).toHaveCSS('font-family', /Grenze Gotisch/);
  await choose(page, 'Label font', 'Sans');
  await page.evaluate(() => document.fonts.ready);
  expect(Math.abs((await place.boundingBox())!.width - originalWidth)).toBeGreaterThan(1);
  await choose(page, 'Label text size', 'Large');
  await choose(page, 'Icon size', 'Large');
  await choose(page, 'Label font', 'Sans');
  await expect(place).toHaveCSS('font-size', '20.8px'); // 16 px x 130%
  await expect(page.locator('.ka-map')).toHaveAttribute('data-label-font', 'sans');
  // Sans is the panel's own UI font (the admin pages' --k-font-ui, which the panel points at its font)
  const uiFont = await page.locator('.ka-map').evaluate((e) => getComputedStyle(e).getPropertyValue('--k-font-ui').trim());
  expect(uiFont.length).toBeGreaterThan(0);
  expect(await place.evaluate((e) => getComputedStyle(e).fontFamily)).toContain('Instrument Sans');
  await look.scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(SHOTS, 'readability-desktop-art-large.png') });
  await page.reload();
  await expect(page.locator('.ka-place.t1 span')).toHaveCSS('font-size', '20.8px');
  await expect(page.locator('.ka-map')).toHaveAttribute('data-icon-size', 'l');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('a saved setting the map does not know falls back on its own; the Pick a spot dialog uses the saved sizes', async ({ browser }) => {
  const { ctx, page, errors } = await signedIn(browser, DESKTOP);
  await ctx.addInitScript((k) => localStorage.setItem(k, '{"labelSize":"huge","iconSize":"xl","font":"system"}'), KEY);
  await openMarkers(page);
  await expect(group(page, 'Label text size').getByRole('radio', { name: 'Medium', exact: true })).toBeChecked();
  await expect(group(page, 'Icon size').getByRole('radio', { name: 'Extra large', exact: true })).toBeChecked();
  await expect(page.locator('.ka-map')).not.toHaveAttribute('data-label-size');
  await expect(page.locator('.ka-map')).toHaveAttribute('data-icon-size', 'xl');
  // Zones: the new zone's centre, picked on the map in a dialog: the same map, the same sizes
  await page.goto('/servers/this/admin/zones');
  await expect(page.getByRole('heading', { level: 1, name: 'Zones' })).toBeVisible();
  await page.getByTestId('zone-kind-advanced').click();
  await page.getByRole('button', { name: /Pick on the map/ }).first().click();
  const dialog = page.getByRole('dialog', { name: /Pick a spot on the map/ });
  await expect(dialog.locator('.ka-map')).toHaveAttribute('data-icon-size', 'xl');
  await expect(dialog.locator('.ka-map')).toHaveAttribute('data-label-font', 'system');
  await expect.poll(async () => (await dialog.locator('.ka-player').first().boundingBox())?.width ?? 0).toBeCloseTo(25.6, 1);
  await page.screenshot({ path: resolve(SHOTS, 'readability-pick-dialog.png') });
  expect(errors).toEqual([]);
  await ctx.close();
});

test('untrusted stored settings never become selectors, styles or URLs', async ({ browser }) => {
  const { ctx, page, errors } = await signedIn(browser, DESKTOP);
  await page.goto(MAP);
  for (const raw of [
    '{broken',
    '[]',
    '{"labelSize":"__proto__","iconSize":"constructor","font":"url(https://invalid.example/font)"}',
    JSON.stringify({ labelSize: 'xl][data-injected=yes]', iconSize: 'url(https://invalid.example/icon)', font: 'system; color: red' }),
  ]) {
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [KEY, raw]);
    await openMarkers(page);
    const map = page.locator('.ka-map');
    for (const a of ['data-label-size', 'data-icon-size', 'data-label-font']) await expect(map).not.toHaveAttribute(a);
    await expect(map).toHaveCSS('--map-text-scale', '1');
    await expect(map).toHaveCSS('--map-icon-scale', '1');
    await expect(page.locator('.ka-player > span').first()).toHaveCSS('font-size', '15px');
  }
  expect(errors).toEqual([]);
  await ctx.close();
});
