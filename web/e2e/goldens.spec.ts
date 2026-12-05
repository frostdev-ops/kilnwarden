// Goldens (0.2.1): pictures of the panel's key screens, compared pixel for pixel with the ones committed in e2e/goldens/,
// at 1440x900 and 390x844: the sign-in, the overview, Players with the Give an item picker open, a raid group's creature
// picker open, Schedules, Panel settings, the map's "Pick a spot" dialog and the Jump to palette. A change to the look
// shows up here as a failed comparison with its diff in the test results; a change meant to be seen is taken again with
// --update-snapshots and committed with it.
//
// Only with KWA_GOLDENS=1, as `bun run goldens` runs it: the e2e servers then start with KWA_MOCK_FROZEN=1 (kap-mock.py:
// the players stand still, the metrics and the server's stats are the same numbers each time) and the game's pictures
// off (the e2e servers' --game-art off: nothing is fetched, every item and creature is a fallback tile or glyph, so no
// game art is in these pictures). What still differs from run to run is masked: the panel's own times (a schedule's
// next run), charts that fill as they run, and the e2e server's port.
// The KAP mock answers from the Kiln checkout's tools/launcher/mock-admin.py (KILN_UI_WORKTREE): these were taken with
// Kiln 0.2.0-dev.31.35 (9303ae10) and its committed synthetic fixture (a checkout with a local lab capture,
// launcher/assets-local/fixtures/kiln-admin.capture.json, answers from that instead and the lists differ).
//   bun run goldens                      (compare)
//   bun run goldens --update-snapshots   (take them again)
import { ownerThroughWizard } from './wizard-flow';
import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const dir = process.env.KWA_E2E_DIR!;
const password = 'OnlyDisposableTests-42!';
const SIZES = [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const;

test.skip(!process.env.KWA_GOLDENS, 'goldens only (bun run goldens: KWA_GOLDENS=1 with the frozen mock)');

let state: Awaited<ReturnType<BrowserContext['storageState']>> | null = null;

// Keep these existing screen baselines on 0.2.8's presentation: 0.2.9's release refresh changes only the version.
// The new Shaper page has its own spec, and the runtime updater has its own card/flow tests.
async function legacyPresentation(ctx: BrowserContext) {
  await ctx.route('**/api/core/modules', async route => {
    const response = await route.fetch();
    const modules = await response.json() as { pages: { entry: string }[] }[];
    await route.fulfill({ response, json: modules.map(m => ({ ...m, pages: m.pages.filter(p => p.entry !== 'shaper') })) });
  });
  await ctx.route('**/api/core/dashboard', route => route.fulfill({ json: { order: [], hidden: ['panel/kiln'] } }));
}

async function call(page: Page, path: string, method: string, body?: unknown) {
  return page.evaluate(async ({ path, method, body }) => {
    const r = await fetch(path, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, data: r.status === 204 ? null : await r.json().catch(() => null) };
  }, { path, method, body });
}

async function ownerState(browser: Browser) {
  if (state) return state;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await legacyPresentation(ctx);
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
  // one schedule for the Schedules page (made once; a second run finds it)
  await call(page, '/api/auth/reauth', 'POST', { password });
  const list = await call(page, '/api/schedules', 'GET');
  if (!JSON.stringify(list.data ?? '').includes('Backup every 3 hours'))
    await call(page, '/api/schedules', 'POST', { enabled: true, timeZone: 'UTC', skipWhenEmpty: true, missed: 'skip', catchUpMinutes: 30, name: 'Backup every 3 hours', kind: 'backup',
      when: { type: 'interval', everyMinutes: 180 }, params: { name: 'auto' } });
  state = await ctx.storageState();
  await ctx.close();
  return state;
}

async function open(browser: Browser, viewport: { width: number; height: number }, signedIn = true) {
  // one time zone and locale on every computer: the pages write dates and numbers in the browser's
  const ctx = await browser.newContext({ viewport, storageState: signedIn ? await ownerState(browser) : undefined, reducedMotion: 'reduce', timezoneId: 'UTC', locale: 'en-US' });
  await legacyPresentation(ctx);
  const page = await ctx.newPage();
  return { ctx, page };
}

/** The page has settled: nothing loading, the fonts in, the live lamp lit. */
async function settled(page: Page) {
  await expect(page.locator('.wa-loading')).toHaveCount(0, { timeout: 15_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(600);
}

/** What changes from run to run whatever the mock does: the panel's own clock and the browser's. */
const volatile = (page: Page): Locator[] => [
  page.locator('time'), page.locator('.k-chart, .wa-stats-card svg, .wa-stats-card canvas'),
  // the e2e server's own address (its port is the runner's KWA_E2E_PORT)
  page.locator('dd', { hasText: /127\.0\.0\.1:\d+/ }), page.getByLabel('Port', { exact: true }),
];

async function golden(page: Page, name: string, mask: Locator[] = []) {
  await expect.soft(page).toHaveScreenshot(`${name}.png`, { mask: [...volatile(page), ...mask], maskColor: '#3a2f28', animations: 'disabled', caret: 'hide', timeout: 15_000 });
}

/** An open picker list is drawn inside the open modal dialog, if there is one (screen readers keep to it). */
async function listInsideModal(page: Page) {
  const where = await page.evaluate(() => {
    const modal = document.querySelector('[aria-modal="true"]');
    return [...document.querySelectorAll('.ka-pick-list, .kw-pop')].map((l) => (modal ? modal.contains(l) : true));
  });
  expect(where.length).toBeGreaterThan(0);
  expect(where.every(Boolean)).toBe(true);
}

for (const [label, viewport] of SIZES) {
  test(`${label}: sign-in, overview, schedules, settings, the palette`, async ({ browser }) => {
    test.setTimeout(120_000);
    await ownerState(browser); // the owner first: before one exists, /signin is the setup's
    const out = await open(browser, viewport, false);
    await out.page.goto('/signin');
    await expect(out.page.getByLabel('Password', { exact: true })).toBeVisible();
    await settled(out.page);
    await golden(out.page, `${label}-signin`);
    await out.ctx.close();

    const { ctx, page } = await open(browser, viewport);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Kilnwarden', exact: true })).toBeVisible();
    await settled(page);
    // The stats reply and the metrics stream arrive independently. Both must be visible in the snapshot.
    const stats = page.locator('.wa-stats-card');
    await expect(stats.locator('[data-stat="uptime"]')).toBeVisible({ timeout: 15_000 });
    await expect(stats.locator('[data-stat="frame"] .ka-stat-v')).toHaveText(/\d/, { timeout: 15_000 });
    await golden(page, `${label}-overview`);

    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog', { name: 'Jump to a page or an action' })).toBeVisible();
    await page.waitForTimeout(400);
    await golden(page, `${label}-palette`);
    await page.keyboard.press('Escape');

    await page.goto('/schedules');
    await expect(page.getByText('Backup every 3 hours').first()).toBeVisible();
    await settled(page);
    await golden(page, `${label}-schedules`, [page.locator('.wa-sched-runs dd')]);
    // a Kilnwarden dialog's picker stays inside the dialog (aria-modal): the new schedule's time zone
    await page.getByRole('button', { name: 'New schedule' }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const zone = dialog.getByRole('combobox', { name: 'Time zone' });
    await zone.scrollIntoViewIfNeeded();
    await zone.click();
    await expect(page.locator('.kw-pop')).toBeVisible();
    await listInsideModal(page);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    await page.goto('/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Panel settings' })).toBeVisible();
    await settled(page);
    await golden(page, `${label}-settings`);
    await ctx.close();
  });

  test(`${label}: the game's admin pages with their pickers open`, async ({ browser }) => {
    test.setTimeout(120_000);
    const { ctx, page } = await open(browser, viewport);

    // Players: a player picked, then Give an item with a search typed (fallback tiles: the game's pictures are off)
    await page.goto('/servers/this/admin/players');
    await page.getByText('Brannoc', { exact: true }).first().click();
    const give = page.getByPlaceholder("Search the server's items").first();
    await give.scrollIntoViewIfNeeded();
    await give.click();
    await give.fill('sword');
    await expect(page.locator('.ka-pick-list .ka-pick-row').first()).toBeVisible();
    await expect(page.locator('.ka-pick-list img')).toHaveCount(0);
    // the owner's rule for 0.2.1: no internal id line under a name (the admin pages of Kiln 0.2.0-dev.31.35 drew it and the
    // panel's theme hid it; since Kiln 0.2.0-dev.32 they draw none, the id is the row's hover title). None shows either way
    const ids = page.locator('.ka-pick-list .ka-pick-row .ka-pick-meta > small');
    expect(await ids.evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent !== null).length)).toBe(0);
    await listInsideModal(page);
    await settled(page);
    await golden(page, `${label}-players-give-picker`);

    // Raids: a group's line, its creature picker open
    await page.goto('/servers/this/admin/raids');
    await page.getByRole('row', { name: /Wolf pack/ }).last().getByRole('button', { name: 'Edit' }).click();
    const creature = page.locator('.ka-picker input').first();
    await creature.scrollIntoViewIfNeeded();
    await creature.click();
    await expect(page.locator('.ka-pick-list .ka-pick-row').first()).toBeVisible();
    await expect(page.locator('.ka-pick-list img')).toHaveCount(0);
    await listInsideModal(page);
    await settled(page);
    await golden(page, `${label}-raids-creature-picker`);

    // the map's "Pick a spot" dialog (Zones: the new zone's centre; no map art on this server)
    await page.keyboard.press('Escape');
    await page.goto('/servers/this/admin/zones');
    await expect(page.getByRole('heading', { level: 1, name: 'Zones' })).toBeVisible();
    await settled(page);
    // (0.2.3) a new zone's form opens on the kind tiles (Kiln 0.2.0-dev.32.1): the full form has the centre's map button
    await page.getByTestId('zone-kind-advanced').click();
    await page.getByRole('button', { name: /Pick on the map/ }).first().click();
    await expect(page.getByRole('dialog', { name: /Pick a spot on the map/ })).toBeVisible();
    await settled(page);
    await golden(page, `${label}-map-pick-dialog`);
    await ctx.close();
  });
}
