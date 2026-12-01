// Kilnwarden 0.2.3: the zone presets of Kiln 0.2.0-dev.32.1's admin pages (AlphaNovaLight asked for them) over the mock
// Kiln.Admin (kap-mock.py, deckout_mock.py: zones_add, zones_list and gameplay_status as Kiln.Admin 0.2.0-dev.32.3 has
// them). The map's "New zone here…" offers the PvP zone and Safe zone tiles; a new Safe zone starts with its heal switch
// OFF and "keep enemies off" ON (Kiln's own admin pages since 0.2.0-dev.32.2), and sends what the switches say; a change to
// one field of a zone keeps the rest; a server whose Kiln.Admin lists no zone effects (older than 0.2.0-dev.32.1: its
// gameplay_status is rewritten here on the page's KAP socket) gets the tiles without the switches, and no heal or calm
// key. The tests share the run's mock server and run in this order. Screenshots in KWA_SCREENS (zones-*).
import { ownerThroughWizard } from './wizard-flow';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DESKTOP } from './viewport';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const dir = process.env.KWA_E2E_DIR!;
const SHOTS = process.env.KWA_SCREENS ?? resolve('test-results', 'screens');
const PASSWORD = 'OnlyDisposableTests-42!';
const MAP = '/servers/this/admin/map';
const ZONES = '/servers/this/admin/zones';
mkdirSync(SHOTS, { recursive: true });
test.describe.configure({ mode: 'serial' });

type Frame = { t?: string; id?: number; op?: string; args?: Record<string, unknown>; ok?: boolean; data?: unknown };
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

/** The owner, with every KAP request the page sends. zones_add is an admin's and asks for no recent password
 *  (KapPolicy); the PvP tile's "Allow PvP in PvP zones" (pvp_set) does: the proof is given first through the API, as an
 *  earlier action would have. `older`: the page's KAP socket goes through a stand-in that drops gameplay_status's zone
 *  effects, as a Kiln.Admin older than 0.2.0-dev.32.1 answers. */
async function owner(browser: Browser, { older = false } = {}) {
  const ctx = await browser.newContext({ viewport: DESKTOP, storageState: await ownerState(browser) });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  const sent: Frame[] = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => { try { sent.push(JSON.parse(String(f.payload))); } catch { /* not JSON */ } }));
  if (older) {
    await page.routeWebSocket('**/api/server/kap', (ws) => {
      const server = ws.connectToServer();
      const status = new Set<number>();
      ws.onMessage((m) => {
        try { const f = JSON.parse(String(m)) as Frame; if (f.t === 'req' && f.op === 'gameplay_status' && typeof f.id === 'number') status.add(f.id); } catch { /* not JSON */ }
        server.send(m);
      });
      server.onMessage((m) => {
        try {
          const f = JSON.parse(String(m)) as Frame;
          if (f.t === 'res' && typeof f.id === 'number' && status.delete(f.id) && f.data && typeof f.data === 'object') {
            const data = { ...(f.data as Record<string, unknown>) };
            delete data.zoneEffects; delete data.calmActive; delete data.calmReason;
            ws.send(JSON.stringify({ ...f, data }));
            return;
          }
        } catch { /* not JSON */ }
        ws.send(m);
      });
    });
  }
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Kilnwarden', exact: true })).toBeVisible();
  const proof = await page.evaluate(async (password) => (await fetch('/api/auth/reauth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) })).status, PASSWORD);
  expect(proof).toBeLessThan(300);
  return { ctx, page, errors, sent };
}

const adds = (sent: Frame[]) => sent.filter((f) => f.t === 'req' && f.op === 'zones_add').map((f) => f.args ?? {});

/** The map, then "New zone here…" on a spot with nothing on it: the first of a few places near (`fx`, `fy`: parts of
 *  the map's box) where the map itself takes the click, not a player, a zone, an altar's build zone or a label. */
async function newZoneHere(page: Page, fx: number, fy: number) {
  if (!page.url().endsWith(MAP)) {
    await page.goto(MAP);
    await expect(page.locator('.ka-map.leaflet-container')).toBeVisible();
    await page.waitForTimeout(600);
  }
  const box = (await page.locator('.ka-map').boundingBox())!;
  const tries = [[0, 0], [0.04, 0], [0, 0.05], [-0.04, 0], [0, -0.05], [0.08, 0.06], [-0.08, -0.06], [0.08, -0.06], [-0.08, 0.06]];
  const spot = await page.evaluate(({ b, fx, fy, tries }) => {
    for (const [dx, dy] of tries) {
      const x = b.x + b.width * (fx + dx), y = b.y + b.height * (fy + dy);
      const hit = document.elementFromPoint(x, y);
      if (hit && hit.closest('.ka-map') && !hit.closest('.leaflet-interactive, .leaflet-marker-icon, .leaflet-marker-pane, .ka-map-menu, .leaflet-control')) return { x, y };
    }
    return null;
  }, { b: box, fx, fy, tries });
  expect(spot, 'a bare spot of the map near the one asked for').not.toBeNull();
  await page.mouse.click(spot!.x, spot!.y, { button: 'right' });
  const menu = page.locator('.ka-map-menu');
  await menu.getByRole('menuitem', { name: 'New zone here…' }).click();
  await expect(menu.getByPlaceholder('Zone name')).toBeVisible();
  return menu;
}

test('the map: right-click, New zone here… shows the PvP zone and Safe zone tiles; a new Safe zone keeps enemies off and heals only when switched on', async ({ browser }) => {
  rmSync(resolve(dir, 'kiln/data/kilnwarden/map-assets'), { recursive: true, force: true });
  const { ctx, page, errors, sent } = await owner(browser);
  const menu = await newZoneHere(page, 0.62, 0.38);
  const kinds = menu.getByRole('radiogroup', { name: 'Kind of zone' });
  await expect(kinds.getByRole('radio')).toHaveCount(3);
  const pvp = page.getByTestId('zone-kind-pvp'), safe = page.getByTestId('zone-kind-safe');
  await expect(pvp).toContainText('PvP zone');
  await expect(pvp).toContainText('Players may fight each other here. Nothing else changes.');
  await expect(safe).toContainText('Safe zone');
  // the switches as a new zone starts them: enemies kept off, no healing, and the tile claims no healing
  await expect(safe).toContainText('No PvP. Enemies leave players inside alone.');
  await expect(safe).not.toContainText('Heals');
  await expect(page.getByTestId('zone-kind-advanced')).toHaveText('Advanced…');
  await safe.click();
  const heal = page.getByTestId('zone-safe-heal'), calm = page.getByTestId('zone-safe-calm');
  await expect(heal).toContainText('Heal players inside');
  await expect(heal).toContainText('4 % of their health every 2 s');
  await expect(heal.getByRole('switch')).not.toBeChecked();
  await expect(calm.getByRole('switch')).toBeChecked();
  await page.screenshot({ path: resolve(SHOTS, 'zones-map-safe-tile.png'), animations: 'disabled' });
  await menu.getByPlaceholder('Zone name').fill('Quiet glade');
  await menu.getByRole('button', { name: 'Add zone', exact: true }).click();
  await expect.poll(() => adds(sent)[0]).toMatchObject({ name: 'Quiet glade', deny: [], owners: [], allowAdmins: true, kinds: null, base: null, pvp: 'safe', heal: null, calm: true });
  await expect(page.getByRole('dialog')).toHaveCount(0);  // no "A zone without owners?": the zone refuses nothing
  await expect(page.locator('.ka-zone.ka-zone-safe span', { hasText: 'Quiet glade' })).toBeVisible();
  await expect(page.locator('.ka-map-menu')).toHaveCount(0);

  // the next one with the heal switch turned on: heal 4 % and calm; the tile says so once the switch is on
  const again = await newZoneHere(page, 0.72, 0.3);
  await page.getByTestId('zone-kind-safe').click();
  await page.getByTestId('zone-safe-heal').click();
  await expect(page.getByTestId('zone-safe-heal').getByRole('switch')).toBeChecked();
  await expect(page.getByTestId('zone-kind-safe')).toContainText('No PvP. Heals players inside; enemies leave them alone.');
  await again.getByPlaceholder('Zone name').fill('Healing spring');
  await again.getByRole('button', { name: 'Add zone', exact: true }).click();
  await expect.poll(() => adds(sent)[1]).toMatchObject({ name: 'Healing spring', deny: [], pvp: 'safe', heal: 4, calm: true });
  // the menu closes when the server has the zone (a menu opened before that would close with it)
  await expect(page.locator('.ka-map-menu')).toHaveCount(0);
  await expect(page.locator('.ka-zone.ka-zone-safe span', { hasText: 'Healing spring' })).toBeVisible();

  // and a PvP zone: players may fight there, nothing else changes
  const third = await newZoneHere(page, 0.52, 0.28);
  await page.getByTestId('zone-kind-pvp').click();
  await third.getByPlaceholder('Zone name').fill('Duel circle');
  await third.getByRole('button', { name: 'Add zone', exact: true }).click();
  await expect.poll(() => adds(sent)[2]).toMatchObject({ name: 'Duel circle', deny: [], owners: [], pvp: 'arena', heal: null, calm: false });
  await expect(page.locator('.ka-zone.ka-zone-pvp span', { hasText: 'Duel circle' })).toBeVisible();
  expect(errors).toEqual([]);
  await ctx.close();
});

test('changing a zone keeps what it has: its own heal through a change of kind, every field the Zones page did not touch, and the rest of it after the map changes only its radius', async ({ browser }) => {
  const { ctx, page, errors, sent } = await owner(browser);
  await page.goto(ZONES);
  await expect(page.getByRole('heading', { level: 1, name: 'Protection zones' })).toBeVisible();
  // the table says what each zone is
  await expect(page.getByRole('row', { name: /Healing spring/ })).toContainText('Heals 4 %');
  await expect(page.getByRole('row', { name: /Quiet glade/ })).toContainText('Safe zone');
  await expect(page.getByRole('row', { name: /Quiet glade/ })).not.toContainText('Heals');
  await expect(page.getByRole('row', { name: /Duel circle/ })).toContainText('PvP zone');

  // a safe zone that heals opens on its tile with its switches as saved; PvP zone and back keeps its heal
  await page.getByRole('row', { name: /Healing spring/ }).click();
  const form = page.locator('form', { has: page.getByText('Change Healing spring', { exact: true }) });
  await expect(form.getByTestId('zone-kind-safe')).toHaveAttribute('aria-checked', 'true');
  await expect(form.getByTestId('zone-safe-heal').getByRole('switch')).toBeChecked();
  await expect(form.getByTestId('zone-safe-calm').getByRole('switch')).toBeChecked();
  await form.getByTestId('zone-kind-pvp').click();
  await form.getByTestId('zone-kind-safe').click();
  await expect(form.getByTestId('zone-safe-heal').getByRole('switch')).toBeChecked();
  // one field changed (the radius): the rest goes back as it was
  const radius = form.getByRole('textbox', { name: 'Radius in metres, 1 to 2000' });
  await radius.fill('45');
  await radius.blur();
  await form.getByRole('button', { name: 'Save zone', exact: true }).click();
  await expect(page.getByText('Saved Healing spring')).toBeVisible();
  const saved = adds(sent).at(-1)!;
  expect(saved).toMatchObject({ name: 'Healing spring', radius: 45, deny: [], owners: [], allowAdmins: true, kinds: null, base: null, pvp: 'safe', heal: 4, calm: true });
  await expect(page.getByRole('row', { name: /Healing spring/ })).toContainText('Heals 4 %');

  // a safe zone without healing: PvP zone and back keeps healing off (a new zone's start is not the changed zone's)
  await page.getByRole('row', { name: /Quiet glade/ }).click();
  const glade = page.locator('form', { has: page.getByText('Change Quiet glade', { exact: true }) });
  await expect(glade.getByTestId('zone-safe-heal').getByRole('switch')).not.toBeChecked();
  await glade.getByTestId('zone-kind-pvp').click();
  await glade.getByTestId('zone-kind-safe').click();
  await expect(glade.getByTestId('zone-safe-heal').getByRole('switch')).not.toBeChecked();
  await expect(glade.getByTestId('zone-safe-calm').getByRole('switch')).toBeChecked();
  // its calm switched off and saved: the zone keeps that through PvP zone and back too (its own switches, not a new zone's)
  await glade.getByTestId('zone-safe-calm').click();
  await expect(glade.getByTestId('zone-safe-calm').getByRole('switch')).not.toBeChecked();
  await glade.getByRole('button', { name: 'Save zone', exact: true }).click();
  await expect(page.getByText('Saved Quiet glade')).toBeVisible();
  expect(adds(sent).at(-1)).toMatchObject({ name: 'Quiet glade', deny: [], pvp: 'safe', heal: null, calm: false });
  await expect(page.getByRole('row', { name: /Quiet glade/ })).not.toContainText('Calm');
  await page.getByRole('row', { name: /Quiet glade/ }).click();
  await expect(glade.getByTestId('zone-safe-calm').getByRole('switch')).not.toBeChecked();
  await glade.getByTestId('zone-kind-pvp').click();
  await glade.getByTestId('zone-kind-safe').click();
  await expect(glade.getByTestId('zone-safe-calm').getByRole('switch')).not.toBeChecked();
  await expect(glade.getByTestId('zone-safe-heal').getByRole('switch')).not.toBeChecked();
  const before = adds(sent).length;
  await page.goto(MAP);
  expect(adds(sent).length).toBe(before);  // nothing was saved

  // the map's "Change the radius…" sends the older fields only (no pvp, heal or calm): the server keeps the rest
  await expect(page.locator('.ka-map.leaflet-container')).toBeVisible();
  await page.getByRole('tab', { name: /Live/ }).click().catch(() => undefined);
  await page.locator('.ka-map-lrow', { hasText: 'Healing spring' }).getByRole('button', { name: 'Show' }).click();
  await page.locator('.ka-zone span', { hasText: 'Healing spring' }).click();
  const menu = page.locator('.ka-map-menu');
  await expect(menu.locator('.ka-map-mh small')).toHaveText('Safe zone · heals · calm · 45 m');
  await menu.getByRole('menuitem', { name: 'Change the radius…' }).click();
  await menu.getByRole('textbox').fill('50');
  await menu.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => adds(sent).at(-1)).toMatchObject({ name: 'Healing spring', radius: 50 });
  const partial = adds(sent).at(-1)!;
  // exactly the older fields: the centre, the denies, the owners and the admins switch go back as they are (a Kiln.Admin
  // older than 0.2.0-dev.32.1 reset the denies, owners and admins switch a request left out, and needs the centre); kinds,
  // pvp and base are kept by every Kiln.Admin since 0.2.0-dev.31.33, heal and calm by 0.2.0-dev.32.1
  expect(Object.keys(partial).sort()).toEqual(['allowAdmins', 'deny', 'name', 'owners', 'radius', 'x', 'y', 'z']);
  expect(partial).toMatchObject({ deny: [], owners: [], allowAdmins: true });
  await page.goto(ZONES);
  const row = page.getByRole('row', { name: /Healing spring/ });
  await expect(row).toContainText('50 m');
  await expect(row).toContainText('Safe zone');
  await expect(row).toContainText('Heals 4 %');
  await expect(row).toContainText('Calm');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('a server without the zone effects (Kiln older than 0.2.0-dev.32.1): the tiles without the switches, a Safe zone that says only what it does, and no heal or calm sent', async ({ browser }) => {
  const { ctx, page, errors, sent } = await owner(browser, { older: true });
  const menu = await newZoneHere(page, 0.42, 0.62);
  const safe = page.getByTestId('zone-kind-safe');
  await expect(page.getByTestId('zone-kind-pvp')).toBeVisible();
  await expect(safe).toContainText('No PvP: players cannot hurt each other here.');
  await safe.click();
  await expect(page.getByTestId('zone-safe-heal')).toHaveCount(0);
  await expect(page.getByTestId('zone-safe-calm')).toHaveCount(0);
  await menu.getByPlaceholder('Zone name').fill('Old truce');
  await menu.getByRole('button', { name: 'Add zone', exact: true }).click();
  await expect.poll(() => adds(sent)[0]).toMatchObject({ name: 'Old truce', deny: [], owners: [], allowAdmins: true, pvp: 'safe', kinds: null, base: null });
  const args = adds(sent)[0];
  expect('heal' in args || 'calm' in args).toBe(false);
  // the Zones page's full form has no heal or calm fields either
  await page.goto(ZONES);
  const form = page.locator('form', { has: page.getByText('Add a zone', { exact: true }) });
  await form.getByTestId('zone-kind-advanced').click();
  await expect(form.getByRole('checkbox', { name: 'Build', exact: true })).toBeChecked();
  await expect(form.getByText('For players inside')).toHaveCount(0);
  expect(errors).toEqual([]);
  await ctx.close();
});

// Kilnwarden 0.2.4: box zones (Kiln 0.2.0-dev.32.3's admin pages and Kiln.Admin's zone shapes; AlphaNovaLight asked for
// them): the map's "New zone here…" as a box with a handle on each side and corner, sent as shape and size with no
// radius; the Zones page's row with its sides; a size change there; "Change the size…" in the map's menu.
test('box zones: a box from the map with its handles, sent as shape and size; its sides on the Zones page, changed there and on the map', async ({ browser }) => {
  const { ctx, page, errors, sent } = await owner(browser);
  const menu = await newZoneHere(page, 0.42, 0.62);
  await menu.getByTestId('zone-shape-box').click();
  await expect(page.locator('.ka-box-grip')).toHaveCount(9);
  await expect(menu.getByTestId('zone-size-readout')).toContainText('60 × 60 m, 60 m high');
  await menu.getByRole('spinbutton', { name: 'East–west' }).focus();
  await page.keyboard.press('PageUp');
  await menu.getByTestId('zone-height-house').click();
  await expect(menu.getByTestId('zone-size-readout')).toContainText('70 × 60 m, 30 m high');
  await page.getByTestId('zone-kind-pvp').click();
  await page.screenshot({ path: resolve(SHOTS, 'zones-map-box.png'), animations: 'disabled' });
  await menu.getByPlaceholder('Zone name').fill('Gatehouse');
  await menu.getByRole('button', { name: 'Add zone', exact: true }).click();
  await expect.poll(() => adds(sent).at(-1)).toMatchObject({ name: 'Gatehouse', shape: 'box', size: { x: 70, y: 30, z: 60 }, pvp: 'arena', deny: [] });
  expect('radius' in adds(sent).at(-1)!).toBe(false);
  await expect(page.locator('.ka-zone.ka-zone-pvp span', { hasText: 'Gatehouse' })).toBeVisible();

  await page.goto(ZONES);
  const row = page.getByRole('row', { name: /Gatehouse/ });
  await expect(row.locator('.ka-zone-size[data-shape="box"]')).toContainText('70 × 60 × 30 m');
  await row.click();
  const form = page.locator('form', { has: page.getByText('Change Gatehouse', { exact: true }) });
  await expect(form.getByTestId('zone-plan')).toBeVisible();
  await form.getByRole('spinbutton', { name: 'North–south' }).focus();
  await page.keyboard.press('Shift+ArrowUp');
  await page.screenshot({ path: resolve(SHOTS, 'zones-page-box.png'), animations: 'disabled' });
  await form.getByRole('button', { name: 'Save zone' }).click();
  await expect.poll(() => adds(sent).at(-1)).toMatchObject({ name: 'Gatehouse', shape: 'box', size: { x: 70, y: 30, z: 70 } });
  await expect(row.locator('.ka-zone-size')).toContainText('70 × 70 × 30 m');

  await row.click();
  await form.getByTestId('zone-shape-on-map').click();
  const sizeMenu = page.locator('.ka-map-menu');
  await expect(sizeMenu).toContainText('Size of Gatehouse');
  await sizeMenu.getByTestId('zone-height-tower').click();
  await sizeMenu.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => adds(sent).at(-1)).toMatchObject({ name: 'Gatehouse', shape: 'box', size: { x: 70, y: 100, z: 70 } });
  expect(errors).toEqual([]);
  await ctx.close();
});
