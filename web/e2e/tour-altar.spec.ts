// Kilnwarden 0.2.6 (AlphaNovaLight; 0.2.7 on Kiln 0.2.0-dev.32.17's own altar ops and AdminHost.mapSpotItems): "Place a
// Flame Altar here…" from the Map page's spot menu, over the mock Kiln.Admin (deckout_mock.py: altars_list with three
// altars and a Flame level that allows four, world_ground with the ground at 60 m, bases_place_altar with its dry run and
// touches, bases_remove_altar). The dialog checks the spot (the ground, the game's checks, the altars and the limit, the
// bases it would join), takes an owner from tiles (a player, a team, the owners of another base, nobody), asks for the
// password when it was not given lately, places the altar, says whose it is, and takes it back with Undo; the next one
// asks to go past the limit; a spot whose build area reaches another base needs the admin's word to join them. Audited.
// At 1280x800, 390x844 and 320x640. Runs after panel.spec.ts (the owner it makes) or alone (it creates the owner).
// Screenshots in KWA_SCREENS (altar-*).
import { ownerThroughWizard } from './wizard-flow';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DESKTOP, PHONE } from './viewport';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const dir = process.env.KWA_E2E_DIR!;
const SHOTS = process.env.KWA_SCREENS ?? resolve('test-results', 'screens');
const PASSWORD = 'OnlyDisposableTests-42!';
const MAP = '/servers/this/admin/map';
const SMALL = { width: 320, height: 640 };
mkdirSync(SHOTS, { recursive: true });
test.describe.configure({ mode: 'serial' });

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
    await ownerThroughWizard(page, 'panel-owner', PASSWORD);
    await expect(home).toBeVisible();
  }
  state = await ctx.storageState();
  await ctx.close();
  return state;
}

/** The owner on a page of its own; `proof`: the password given lately (as an earlier action would have). Without it, a
 *  fresh session (the launcher's one-time login again): the tests before have proved the shared session's password. */
async function owner(browser: Browser, { viewport = DESKTOP, proof = true } = {}) {
  const ctx = await browser.newContext(proof ? { viewport, storageState: await ownerState(browser) } : { viewport });
  const page = await ctx.newPage();
  if (!proof) {
    await ownerState(browser);
    const secret = execFileSync(process.env.KWA_PYTHON ?? 'python3', ['-I', resolve('e2e/kap-mock.py'), 'mint', '--dir', dir], { encoding: 'utf8' }).trim();
    await page.goto(`/launcher#secret=${secret}`);
  } else await page.goto('/');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await expect(page.getByRole('heading', { level: 1, name: 'Kilnwarden', exact: true })).toBeVisible();
  if (proof) expect((await jsonCall(page, '/api/auth/reauth', 'POST', { password: PASSWORD })).status).toBeLessThan(300);
  return { ctx, page, errors };
}

async function jsonCall(page: Page, path: string, method: string, body?: unknown) {
  return page.evaluate(async ({ path, method, body }) => {
    const r = await fetch(path, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, data: r.status === 204 ? null : await r.json().catch(() => null) };
  }, { path, method, body });
}

const shot = (page: Page, file: string) => page.screenshot({ path: resolve(SHOTS, `${file}.png`), animations: 'disabled' });

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
}

/** The map, then the menu of a bare spot near (`fx`, `fy`: parts of the map's box): one where the map itself takes the
 *  click (not a player, a zone, an altar's build area or a label). */
async function spotMenu(page: Page, fx: number, fy: number) {
  if (!page.url().endsWith(MAP)) {
    await page.goto(MAP);
    await expect(page.locator('.ka-map.leaflet-container')).toBeVisible();
    await page.waitForTimeout(600);
  }
  const box = (await page.locator('.ka-map').boundingBox())!;
  const tries = [[0, 0], [0.04, 0], [0, 0.05], [-0.04, 0], [0, -0.05], [0.08, 0.06], [-0.08, -0.06], [0.08, -0.06], [-0.08, 0.06]];
  const at = await page.evaluate(({ b, fx, fy, tries }) => {
    for (const [dx, dy] of tries) {
      const x = b.x + b.width * (fx + dx), y = b.y + b.height * (fy + dy);
      const hit = document.elementFromPoint(x, y);
      if (hit && hit.closest('.ka-map') && !hit.closest('.leaflet-interactive, .leaflet-marker-icon, .leaflet-marker-pane, .ka-map-menu, .leaflet-control')) return { x, y };
    }
    return null;
  }, { b: box, fx, fy, tries });
  expect(at, 'a bare spot of the map near the one asked for').not.toBeNull();
  await page.mouse.click(at!.x, at!.y, { button: 'right' });
  const menu = page.locator('.ka-map-menu');
  await expect(menu.locator('.ka-map-mh b')).toHaveText('This spot');
  return menu;
}

test('Place a Flame Altar here: the spot is checked, a player is chosen, the altar placed for them and audited, then Undo', async ({ browser }) => {
  const { ctx, page, errors } = await owner(browser);
  const menu = await spotMenu(page, 0.62, 0.38);
  const item = menu.getByRole('menuitem', { name: 'Place a Flame Altar here…' });
  await expect(item).toBeVisible();
  // after the map's own entries for the spot, before its first line across
  expect(await item.evaluate((el) => el.nextElementSibling?.tagName)).toBe('HR');
  await shot(page, 'altar-menu-desktop');
  const sub = (await menu.locator('.ka-map-mh small').textContent())!;
  await item.click();
  await expect(menu).toBeHidden();
  const dlg = page.getByRole('dialog', { name: 'Place a Flame Altar' });
  await expect(dlg).toBeVisible();
  const [, x, z] = /X ([\d,]+) · Z ([\d,]+)/.exec(sub)!;
  await expect(dlg.getByText(`X ${x} · Z ${z}`)).toBeVisible();
  await expect(dlg.getByText('on the ground, 60 m')).toBeVisible();
  // what Kiln does not check, as the game would for a player
  await expect(dlg.getByText(/^Not checked here, as the game would for a player: how steep the ground is/)).toBeVisible();
  const owners = dlg.getByRole('radiogroup', { name: 'Whose is it?' });
  await expect(owners.getByRole('radio', { name: /Nobody yet/ })).toHaveAttribute('aria-checked', 'true');
  await expect(owners.getByRole('radio', { name: /Ember Guard/ })).toBeVisible();
  const player = owners.getByRole('radio', { name: /Online/ }).first();
  const playerName = (await player.locator('.kw-owner-name').textContent())!;
  await player.click();
  await expect(player).toHaveAttribute('aria-checked', 'true');
  await shot(page, 'altar-dialog-desktop');
  await dlg.getByRole('button', { name: 'Place altar' }).click();
  const done = page.getByRole('dialog', { name: 'Flame Altar placed' });
  await expect(done).toBeVisible();
  await expect(done.getByText(`for ${playerName}`)).toBeVisible();
  await expect(done.getByText('This world now has 4 altars (its Flame level allows 4)')).toBeVisible();
  await shot(page, 'altar-placed-desktop');
  // the base is the player's, in the server's list
  const bases = (await page.evaluate(async () => {
    const r = await fetch('/api/audit?limit=30');
    return r.json();
  })) as { op: string; ok: boolean; args?: Record<string, unknown> }[];
  const entry = bases.find((e) => e.op === 'bases.place_altar' && e.ok)!;
  expect(entry).toBeTruthy();
  expect((entry.args!.owner as { player: string }).player).toMatch(/^\d{17}$/);
  expect(entry.args!.ownerSet).toBe(true);
  expect(entry.args!.y).toBe(60);
  // Undo: gone again, and the audit says so
  await done.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('dialog', { name: 'Altar taken back' })).toBeVisible();
  const audit = (await jsonCall(page, '/api/audit?limit=30', 'GET')).data as { op: string; ok: boolean }[];
  expect(audit.some((e) => e.op === 'bases.remove_altar' && e.ok)).toBe(true);
  await page.getByRole('dialog', { name: 'Altar taken back' }).getByRole('button', { name: 'Done' }).click();
  expect(errors).toEqual([]);
  await ctx.close();
});

test('without a recent password: asked first, nothing placed; then placed for a team; the next one asks to go past the limit', async ({ browser }) => {
  const { ctx, page, errors } = await owner(browser, { proof: false });
  await spotMenu(page, 0.3, 0.7);
  await page.locator('.ka-map-menu').getByRole('menuitem', { name: 'Place a Flame Altar here…' }).click();
  const dlg = page.getByRole('dialog', { name: 'Place a Flame Altar' });
  await dlg.getByRole('radiogroup', { name: 'Whose is it?' }).getByRole('radio', { name: /Ember Guard/ }).click();
  await dlg.getByRole('button', { name: 'Place altar' }).click();
  const prompt = page.getByRole('dialog', { name: 'Confirm your identity', exact: true });
  await expect(prompt).toBeVisible();
  await expect(dlg.getByText('Confirm your identity in the dialog, then press Place again. Nothing was placed.')).toBeVisible();
  expect(((await jsonCall(page, '/api/audit?limit=30', 'GET')).data as { op: string; ok: boolean }[]).filter((e) => e.op === 'bases.place_altar' && e.ok)).toHaveLength(1);
  await prompt.getByLabel('Your password', { exact: true }).fill(PASSWORD);
  await prompt.getByRole('button', { name: 'Confirm identity', exact: true }).click();
  // the panel never runs the action itself after the proof: the admin presses Place again
  await expect(prompt.getByText('The original action was not run.', { exact: false })).toBeVisible();
  await prompt.getByRole('button', { name: 'Close' }).last().click();
  await expect(prompt).toBeHidden();
  await dlg.getByRole('button', { name: 'Place altar' }).click();
  const done = page.getByRole('dialog', { name: 'Flame Altar placed' });
  await expect(done.getByText('for Ember Guard')).toBeVisible();
  await done.getByRole('button', { name: 'Done' }).click();
  // 4 of 4 now: the next asks to go past the world's limit
  await spotMenu(page, 0.7, 0.75);
  await page.locator('.ka-map-menu').getByRole('menuitem', { name: 'Place a Flame Altar here…' }).click();
  const next = page.getByRole('dialog', { name: 'Place a Flame Altar' });
  await expect(next.getByText('4 of 4 altars')).toBeVisible();
  const placeBtn = next.getByRole('button', { name: 'Place altar' });
  await expect(placeBtn).toBeDisabled();
  await next.getByLabel('Place one more anyway').check();
  await expect(placeBtn).toBeEnabled();
  await shot(page, 'altar-limit-desktop');
  await next.getByRole('button', { name: 'Cancel' }).click();
  expect(errors).toEqual([]);
  await ctx.close();
});

test("a spot whose build area reaches another base: the check names it, and the route places it only when told to join", async ({ browser }) => {
  const { ctx, page, errors } = await owner(browser);
  // inside Brannoc's hall: the game would make the new altar part of it
  const spot = await jsonCall(page, '/api/bases/altars/spot?x=4200&z=1800', 'GET');
  expect(spot.status).toBe(200);
  expect(spot.data.touches.map((t: { name: string }) => t.name)).toEqual(["Brannoc's hall"]);
  expect(spot.data.problems).toContain('joins');
  const refused = await jsonCall(page, '/api/bases/altars', 'POST', { x: 4210, z: 1790, pastLimit: true });
  expect(refused.status).toBe(409);
  expect(refused.data.error.code).toBe('joins_base');
  // 20 m east of its build area, a new base's own 20 m reach it; 50 m east, they stay apart
  expect((await jsonCall(page, '/api/bases/altars/spot?x=4760&z=1800', 'GET')).data.touches).toHaveLength(1);
  expect((await jsonCall(page, '/api/bases/altars/spot?x=4790&z=1800', 'GET')).data.touches).toHaveLength(0);
  // told to join: placed, part of that base, and taken back again
  const joined = await jsonCall(page, '/api/bases/altars', 'POST', { x: 4210, z: 1790, pastLimit: true, join: true });
  expect(joined.status).toBe(201);
  expect(joined.data.joined).toBe("Brannoc's hall");
  expect((await jsonCall(page, `/api/bases/altars/${joined.data.entity}`, 'DELETE')).status).toBe(200);
  expect(errors).toEqual([]);
  await ctx.close();
});

for (const [name, vp] of [['phone', PHONE], ['small', SMALL]] as const) {
  test(`on a ${vp.width} px phone: the menu entry and the dialog fit`, async ({ browser }) => {
    const { ctx, page, errors } = await owner(browser, { viewport: vp });
    const menu = await spotMenu(page, 0.5, 0.45);
    await menu.getByRole('menuitem', { name: 'Place a Flame Altar here…' }).click();
    const dlg = page.getByRole('dialog', { name: 'Place a Flame Altar' });
    await expect(dlg.getByRole('radiogroup', { name: 'Whose is it?' })).toBeVisible();
    await dlg.getByText('Advanced', { exact: true }).click();
    await expect(dlg.getByRole('radiogroup', { name: 'Facing' }).or(dlg.locator('[aria-labelledby="kw-altar-facing"]')).first()).toBeVisible();
    await noSideScroll(page);
    await shot(page, `altar-dialog-${name}`);
    await dlg.getByRole('button', { name: 'Cancel' }).click();
    expect(errors).toEqual([]);
    await ctx.close();
  });
}


test('an unfinished placement blocks Place until its durable notice is acknowledged', async ({ browser }) => {
  const { ctx, page, errors } = await owner(browser);
  let pending = true;
  await page.route('**/api/bases/altars/spot?**', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({ response, json: { ...data, pending: pending ? 'Check the altar at X 3000 · Z 2000 on Bases before placing again.' : null } });
  });
  await page.route('**/api/bases/altars/pending', async (route) => {
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    pending = false;
    await route.fulfill({ response });
  });
  await spotMenu(page, 0.62, 0.38);
  await page.locator('.ka-map-menu').getByRole('menuitem', { name: 'Place a Flame Altar here…' }).click();
  const dlg = page.getByRole('dialog', { name: 'Place a Flame Altar' });
  await expect(dlg.getByText('An altar change needs checking', { exact: true })).toBeVisible();
  await expect(dlg.getByRole('button', { name: 'Place altar', exact: true })).toBeDisabled();
  await dlg.getByRole('button', { name: "I've checked Bases — dismiss notice" }).click();
  await expect(dlg.getByText('An altar change needs checking', { exact: true })).toHaveCount(0);
  expect(pending).toBe(false);
  expect(errors).toEqual([]);
  await ctx.close();
});
