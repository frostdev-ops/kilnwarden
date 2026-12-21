// Active marker filter UX in Kilnwarden's vendored Admin Map (@kiln/admin-ui), under the panel's CSP at desktop
// (1280×800) and phone (390×844, 320×844): sliding the dual-thumb Chest level range updates category counts
// (shown/total), shows inline Reset on Markers, and surfaces the on-map filter pill with one-click Reset across tabs,
// collapsed side panel, and reload.
import { test, expect, type Browser, type BrowserContext } from '@playwright/test';
import { DESKTOP, PHONE } from './viewport';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { ownerThroughWizard } from './wizard-flow';

const dir = process.env.KWA_E2E_DIR!;
const MAP = '/servers/this/admin/map';
test.describe.configure({ mode: 'serial' });

const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><rect x="4" y="4" width="32" height="32" fill="#f2c14e" stroke="#27190d" stroke-width="3"/></svg>';
const TILE = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#302d26"/></svg>';

const MARKERS = {
  cats: [
    { id: 'chest-gold', group: 'Loot', label: 'Gold Chests', icon: 'chest.svg', on: true, count: 5 },
    { id: 'flame-shrine', group: 'Points of interest', label: 'Flame Shrines', icon: 'shrine.svg', on: true, count: 2 },
  ],
  points: [
    [0, 5080, 5120, 50, 'Veilwater chest', '', 0, ''],
    [0, 5100, 5120, 50, 'Springlands chest', '', 3, ''],
    [0, 5120, 5120, 50, 'Revelwood chest', '', 15, ''],
    [0, 5140, 5120, 50, 'Nomad chest', '', 27, ''],
    [0, 5160, 5120, 50, 'Kindlewastes chest', '', 45, ''],
    [1, 5120, 5150, 50, 'Springlands Shrine', '', 0, ''],
    [1, 5150, 5150, 50, 'Nomad Shrine', '', 0, ''],
  ],
  labels: [],
};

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

async function signedInWithMarkers(browser: Browser, viewport: { width: number; height: number }) {
  const ctx = await browser.newContext({ viewport, storageState: await ownerState(browser) });
  await ctx.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      return args[0] === 'webgl2' ? null : Reflect.apply(get, this, args);
    } as typeof get;
  });
  await ctx.route('**/api/core/map-assets/map/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('markers.json')) return route.fulfill({ json: MARKERS });
    if (path.endsWith('find.json')) return route.fulfill({ json: { spawns: {}, gather: {}, ore: {}, chests: {}, drops: {} } });
    if (path.endsWith('.json') || path.endsWith('.bin')) return route.fulfill({ status: 404 });
    return route.fulfill({ contentType: 'image/svg+xml', body: path.includes('/tiles/') ? TILE : ICON });
  });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && /Content Security Policy|Refused to/i.test(m.text())) errors.push(m.text()); });
  return { ctx, page, errors };
}

function sliderX(box: { x: number; width: number }, lv: number): number {
  return box.x + 8 + ((lv - 5) / 45) * (box.width - 16);
}

test('desktop: sliding Chest level shows accurate 3/5 count, inline Reset, and an on-map Reset pill across tabs and reload', async ({ browser }) => {
  const { ctx, page, errors } = await signedInWithMarkers(browser, DESKTOP);
  await page.goto(MAP);
  await expect(page.locator('.ka-map.leaflet-container')).toBeVisible();
  await page.locator('.ka-map-tabs').getByText('Markers', { exact: true }).click();

  const goldCat = page.locator('.ka-map-cat', { hasText: 'Gold Chests' });
  const lvGroup = page.getByRole('group', { name: 'Chest level' });
  const slider = lvGroup.locator('.ka-map-lv-slider');
  const readout = lvGroup.locator('[data-chest-lv-readout]');
  const maxSlider = page.getByLabel('Maximum chest level');
  const pill = page.locator('[data-map-filter="chest-level"]');

  await expect(readout).toHaveText('5–50');
  await expect(goldCat.locator('small')).toHaveText('5');
  await expect(pill).toHaveCount(0);

  const box = (await slider.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(sliderX(box, 50), y);
  await page.mouse.down();
  await page.mouse.move(sliderX(box, 30), y, { steps: 4 });
  await page.mouse.move(sliderX(box, 15), y, { steps: 4 });
  await page.mouse.up();

  await expect(maxSlider).toHaveValue('15');
  await expect(readout).toHaveText('5–15');
  await expect(goldCat.locator('small')).toHaveText('3/5');
  await expect(lvGroup.getByRole('button', { name: 'Reset' })).toBeVisible();
  await expect(pill).toContainText('Chest level 5–15');
  await expect(pill).toContainText('2 hidden');

  // Switch to Live, hide side panel, reload: pill remains visible and resets in one click.
  await page.locator('.ka-map-tabs').getByText('Live', { exact: true }).click();
  await page.locator('.ka-map-sidetoggle').click();
  await expect(page.locator('.ka-map-side')).toBeHidden();
  await page.reload();
  await expect(page.locator('.ka-map-side')).toBeHidden();
  await expect(pill).toContainText('Chest level 5–15');
  await pill.getByRole('button', { name: 'Reset' }).click();
  await expect(pill).toHaveCount(0);

  expect(errors).toEqual([]);
  await ctx.close();
});

for (const width of [PHONE.width, 320]) {
  test(`phone ${width}px: slider and active filter pill fit without overflow or colliding with corner controls`, async ({ browser }) => {
    const { ctx, page, errors } = await signedInWithMarkers(browser, { ...PHONE, width });
    await page.addInitScript(() => {
      if (!localStorage.getItem('kiln.admin.map.v1')) {
        localStorage.setItem('kiln.admin.map.v1', JSON.stringify({ tab: 'layers', side: true, chestLv: [5, 15] }));
      }
    });
    await page.goto(MAP);
    const pill = page.locator('[data-map-filter="chest-level"]');
    await expect(pill).toContainText('Chest level 5–15');
    await expect(pill).toContainText('2 hidden');
    await expect(page.locator('[data-chest-lv-readout]')).toHaveText('5–15');

    const boxOf = (sel: string) =>
      page.locator(sel).evaluate((e) => {
        const r = e.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      });
    const apart = (a: { left: number; right: number; top: number; bottom: number }, b: { left: number; right: number; top: number; bottom: number }) =>
      a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;

    const [pillBox, toggleBox, zoomBox] = await Promise.all([
      boxOf('.ka-map-filters'),
      boxOf('.ka-map-sidetoggle'),
      boxOf('.ka-map-zoom'),
    ]);
    expect(apart(pillBox, toggleBox)).toBe(true);
    expect(apart(pillBox, zoomBox)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    await pill.getByRole('button', { name: 'Reset' }).click();
    await expect(pill).toHaveCount(0);
    await expect(page.locator('[data-chest-lv-readout]')).toHaveText('5–50');
    expect(errors).toEqual([]);
    await ctx.close();
  });
}
