// The admin deck-out (Kilnwarden 0.2.0, lane B6) over the mock Kiln.Admin (kap-mock.py, deckout_mock.py): the overview's Server
// stats card, the Combat page's Tally tab (read, sort, reset, audited), the Players page's session view and powers, the
// Spawners, Raids, Teams & PvP and Bases pages (what each reads, a change, and the sensitive ones asking for a recent proof),
// the Items page's Edits and Progression, and what a moderator may do. Screenshots of the new look (Hearth) go to KWA_SCREENS/deckout-*.png at desktop and phone width.
// The tests share one mock server and run in this order: the moderator reads the tally before the owner's test resets it.
// Runs after panel.spec.ts (the owner it makes) or alone (it creates the owner).
import { ownerThroughWizard } from './wizard-flow';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DESKTOP, PHONE } from './viewport';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const dir = process.env.KWA_E2E_DIR!;
const SHOTS = process.env.KWA_SCREENS ?? resolve('test-results', 'screens');
const ownerPassword = 'OnlyDisposableTests-42!';
const modPassword = 'Disposable-Helper-moderator-7!';
mkdirSync(SHOTS, { recursive: true });
test.describe.configure({ mode: 'serial' });

let state: Awaited<ReturnType<BrowserContext['storageState']>> | null = null;

async function jsonCall(page: Page, path: string, method: string, body?: unknown) {
  return page.evaluate(async ({ path, method, body }) => {
    const r = await fetch(path, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, data: r.status === 204 ? null : await r.json().catch(() => null) };
  }, { path, method, body });
}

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
    await ownerThroughWizard(page, 'panel-owner', ownerPassword);
    await expect(home).toBeVisible();
  }
  state = await ctx.storageState();
  await ctx.close();
  return state;
}

async function owner(browser: Browser, viewport = DESKTOP) {
  const ctx = await browser.newContext({ viewport, storageState: await ownerState(browser) });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return { ctx, page, errors };
}

async function shot(page: Page, file: string) {
  await page.screenshot({ path: resolve(SHOTS, `${file}.png`), animations: 'disabled' });
}

test('the overview has a Server stats card with uptime, versions, players and slots, and the live frame and tick time', async ({ browser }) => {
  const { ctx, page, errors } = await owner(browser);
  await page.goto('/');
  const card = page.locator('[data-card="panel/stats"]');
  await expect(card.getByRole('heading', { name: 'Server stats' })).toBeVisible();
  const stat = (key: string) => card.locator(`[data-stat="${key}"]`);
  await expect(stat('uptime')).toContainText('1 d 2 h');
  await expect(stat('players')).toContainText('/ 16');
  await expect(stat('kiln')).toContainText('mod API 0.2.30');
  await expect(stat('build')).toContainText('26430253');
  await expect(stat('entities')).toContainText('48,211');
  await expect(stat('save')).toContainText('70.0 MB');
  await expect(stat('saved')).toContainText('autosave every 5 min');
  // the metrics topic's first window arrives within a few seconds: p50, p95 and max
  await expect(stat('frame')).toContainText(/median.*p95 .* ms, max .* ms/s, { timeout: 15_000 });
  await expect(stat('tick')).toContainText('median');
  await expect(stat('cpu')).toContainText('%');
  await expect(stat('memory')).toContainText(/MB|GB/);
  await shot(page, 'deckout-overview-desktop');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('the Players page shows the session view: group and rights, team, powers, time on and the log', async ({ browser }) => {
  const { ctx, page, errors } = await owner(browser);
  await page.goto('/servers/this/admin/players');
  const first = page.locator('[role="row"]').filter({ hasText: /Brannoc|Ysolde/ }).first();
  await expect(first).toBeVisible();
  const session = page.getByTestId('player-session');
  await expect(session).toBeVisible();
  await expect(session).toContainText('User group');
  await expect(session).toContainText('Rights');
  await expect(page.getByRole('columnheader', { name: 'Team' })).toBeVisible();
  // the second mock player is in a team and has two powers on
  await page.locator('[role="row"]').filter({ hasText: 'Ember Guard' }).click();
  await expect(session).toContainText('Ember Guard');
  await expect(session).toContainText('Leader');
  await expect(session).toContainText('God mode');
  await expect(session).toContainText('Heal aura');
  await shot(page, 'deckout-players-desktop');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('a moderator reads the tally and the stats but may not reset the tally', async ({ browser }) => {
  const { ctx, page } = await owner(browser);
  await page.goto('/');
  expect((await jsonCall(page, '/api/auth/reauth', 'POST', { password: ownerPassword })).status).toBeLessThan(300);
  const made = await jsonCall(page, '/api/users', 'POST', { name: 'tobin', password: modPassword, roles: ['moderator'] });
  expect([201, 200, 409]).toContain(made.status);
  await ctx.close();

  const mod = await browser.newContext({ viewport: DESKTOP });
  const mp = await mod.newPage();
  await mp.goto('/signin');
  await mp.getByLabel('Name', { exact: true }).fill('tobin');
  await mp.getByLabel('Password', { exact: true }).fill(modPassword);
  await mp.getByRole('button', { name: 'Sign in', exact: true }).click();
  // an account an admin made must change its password first (the panel says so): done through the account's own route
  await expect(mp.getByText('Choose your own password', { exact: false }).first()).toBeVisible();
  const changed = await jsonCall(mp, '/api/auth/password', 'POST', { current: modPassword, password: modPassword + 'x' });
  expect(changed.status).toBeLessThan(300);
  await mp.goto('/');
  await expect(mp.getByRole('heading', { name: 'Kilnwarden', exact: true })).toBeVisible();
  // the stats card is there for a moderator (stats.server_stats)
  await expect(mp.locator('[data-card="panel/stats"]')).toBeVisible();
  await mp.goto('/servers/this/admin/combat');
  await mp.getByRole('tab', { name: 'Tally' }).click();
  await expect(mp.getByRole('table', { name: 'Combat tally' }).getByText('Brannoc')).toBeVisible();
  // the reset is refused with the permission's name and nothing changes
  await mp.getByRole('button', { name: 'Reset', exact: true }).click();
  await mp.getByRole('dialog').getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(mp.getByText(/combat\.combat_tally_reset/)).toBeVisible();
  await expect(mp.getByRole('table', { name: 'Combat tally' }).getByText('Brannoc')).toBeVisible();
  await mod.close();
});

test('the Combat page has a Tally tab: the table, a sort, a reset that asks and is audited', async ({ browser }) => {
  const { ctx, page, errors } = await owner(browser);
  await page.goto('/servers/this/admin/combat');
  await page.getByRole('tab', { name: 'Tally' }).click();
  const table = page.getByRole('table', { name: 'Combat tally' });
  await expect(table.getByText('Brannoc')).toBeVisible();
  await expect(table.getByRole('row')).toHaveCount(4);
  await expect(table.getByRole('row').nth(1)).toContainText('Brannoc');
  await expect(page.getByText(/Counted since/)).toBeVisible();
  await shot(page, 'deckout-tally-desktop');
  await table.getByRole('button', { name: 'Deaths' }).click();
  await expect(table.getByRole('row').nth(1)).toContainText('Corvin');
  // reset: asks first, then the table is empty (the live topic pushes the empty table too)
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('clears the counts of 3 players');
  await dialog.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(page.getByText('Nothing counted yet')).toBeVisible();
  await page.reload();
  await page.getByRole('tab', { name: 'Tally' }).click();
  await expect(page.getByText('Nothing counted yet')).toBeVisible();
  // audited: who reset it, through which op
  const audit = (await jsonCall(page, '/api/audit?limit=50', 'GET')).data as { op: string; userName: string; ok: boolean }[];
  expect(audit.some((e) => e.op === 'kap.combat_tally' && e.userName === 'panel-owner' && e.ok)).toBe(true);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('the new look at phone width: the overview, the menu drawer, the tally', async ({ browser }) => {
  const { ctx, page, errors } = await owner(browser, PHONE);
  await page.goto('/');
  await expect(page.locator('[data-card="panel/stats"]')).toBeVisible();
  await shot(page, 'deckout-overview-phone');
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(page.getByRole('navigation', { name: 'Modules' })).toBeVisible();
  await shot(page, 'deckout-menu-phone');
  await page.getByRole('navigation', { name: 'Modules' }).getByRole('link', { name: 'Combat' }).click();
  await page.getByRole('tab', { name: 'Tally' }).click();
  const tally = page.getByRole('table', { name: 'Combat tally' });
  await expect(tally).toBeVisible();
  // the columns that fit are all on the screen (a phone shows Player, Dealt, Kills and Deaths)
  await expect(tally.getByRole('columnheader', { name: 'Deaths' })).toBeInViewport({ ratio: 1 });
  const width = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, view: innerWidth }));
  expect(width.doc).toBeLessThanOrEqual(width.view);
  await shot(page, 'deckout-tally-phone');
  expect(errors).toEqual([]);
  await ctx.close();
});

// ------------------------------------------------------------------------------------------------ the other lanes' pages

/** The owner proves it is them in the UI's prompt (the panel's recent authentication). */
async function confirmPassword(page: Page) {
  const prompt = page.getByRole('dialog', { name: 'Confirm your identity', exact: true });
  await expect(prompt).toBeVisible();
  await prompt.getByLabel('Your password', { exact: true }).fill(ownerPassword);
  await prompt.getByRole('button', { name: 'Confirm identity', exact: true }).click();
  await expect(prompt.getByText('Identity confirmed', { exact: true })).toBeVisible();
}

async function auditOps(page: Page): Promise<{ op: string; userName: string; ok: boolean }[]> {
  return (await jsonCall(page, '/api/audit?limit=100', 'GET')).data;
}

test('the navigation has Spawners, Raids, Teams & PvP and Bases, and each page opens with its heading and what the server keeps', async ({ browser }) => {
  const { ctx, page, errors } = await owner(browser);
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Modules' });
  for (const name of ['Spawners', 'Raids', 'Teams & PvP', 'Bases']) await expect(nav.getByRole('link', { name, exact: true })).toBeVisible();
  await nav.getByRole('link', { name: 'Spawners', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Spawners' })).toBeVisible();
  await expect(page.getByText('Wolf den').first()).toBeVisible();
  await expect(page.getByText('Ember Gate').first()).toBeVisible();
  await shot(page, 'deckout-spawners-desktop');
  await page.goto('/servers/this/admin/raids');
  await expect(page.getByRole('heading', { level: 1, name: 'Raids' })).toBeVisible();
  await expect(page.getByText('Dusk raid').first()).toBeVisible();
  await expect(page.getByText('Wolf pack').first()).toBeVisible();
  await shot(page, 'deckout-raids-desktop');
  await page.goto('/servers/this/admin/teams');
  await expect(page.getByRole('heading', { level: 1, name: 'Teams & PvP' })).toBeVisible();
  await expect(page.getByText('Ember Guard').first()).toBeVisible();
  await shot(page, 'deckout-teams-desktop');
  await page.goto('/servers/this/admin/bases');
  await expect(page.getByRole('heading', { level: 1, name: 'Bases' })).toBeVisible();
  await expect(page.getByText("Brannoc's hall").first()).toBeVisible();
  await shot(page, 'deckout-bases-desktop');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('turning PvP on is sensitive: it asks for the password, nothing is sent until then, and the change is audited', async ({ browser }) => {
  // a fresh session (the launcher's one-time login again): the tests before this one proved the shared session's password recently
  const ctx = await browser.newContext({ viewport: DESKTOP });
  const page = await ctx.newPage();
  const sent: Record<string, unknown>[] = [];
  const got: Record<string, unknown>[] = [];
  page.on('websocket', (ws) => {  // before the first page: the panel's one KAP socket opens with it
    ws.on('framesent', (f) => { try { sent.push(JSON.parse(String(f.payload))); } catch { /* not JSON */ } });
    ws.on('framereceived', (f) => { try { got.push(JSON.parse(String(f.payload))); } catch { /* not JSON */ } });
  });
  const secret = execFileSync(process.env.KWA_PYTHON ?? 'python3', ['-I', resolve('e2e/kap-mock.py'), 'mint', '--dir', dir], { encoding: 'utf8' }).trim();
  await page.goto(`/launcher#secret=${secret}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Kilnwarden', exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Modules' }).getByRole('link', { name: 'Teams & PvP', exact: true }).click();  // in the app: the socket stays
  // the admin pages since Kiln 0.2.0-dev.31.34: the mode is a segmented choice (radios), not a select
  const mode = page.getByRole('radiogroup', { name: 'PvP', exact: true });
  const pick = (name: string) => mode.getByRole('radio', { name, exact: true });
  await expect(pick('Off')).toBeChecked();
  await pick('Everywhere').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Turn on', exact: true }).click();
  // refused at the gate with reauth_required, so the prompt is up and Kiln.Admin has seen nothing
  await expect(page.getByRole('dialog', { name: 'Confirm your identity', exact: true })).toBeVisible();
  expect(got.some((f) => f.t === 'res' && f.ok === false && f.code === 'reauth_required')).toBe(true);
  await confirmPassword(page);
  // the proof does not send it; an explicit second try does (the radios take a click: the prompt goes first)
  await page.getByRole('dialog', { name: 'Confirm your identity', exact: true }).getByRole('button', { name: 'Return to the action', exact: true }).click();
  await expect(pick('Off')).toBeChecked();
  await pick('Everywhere').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Turn on', exact: true }).click();
  await expect(page.getByText('PvP: Everywhere')).toBeVisible();
  expect(sent.filter((f) => f.t === 'req' && f.op === 'pvp_set').length).toBeGreaterThanOrEqual(2);
  expect((await auditOps(page)).some((e) => e.op === 'kap.pvp_set' && e.userName === 'panel-owner' && e.ok)).toBe(true);
  await pick('Off').click();
  await expect(page.getByText('PvP: Off')).toBeVisible();
  await ctx.close();
});

test('a team is made, a base is protected for it (sensitive: proof first) and the map-facing data follows', async ({ browser }) => {
  const { ctx, page } = await owner(browser);
  await page.goto('/servers/this/admin/teams');
  await page.getByRole('button', { name: 'New team' }).click();
  await page.getByRole('textbox').first().fill('Night Watch');  // the form's Name (its label is not tied to the field)
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved Night Watch')).toBeVisible();
  expect((await auditOps(page)).some((e) => e.op === 'kap.teams_set' && e.ok)).toBe(true);
  // protection: bases_set is sensitive; the owner proves it first through the API, as an earlier action would have
  expect((await jsonCall(page, '/api/auth/reauth', 'POST', { password: ownerPassword })).status).toBeLessThan(300);
  await page.goto('/servers/this/admin/bases');
  const row = page.getByRole('row', { name: /Brannoc's hall/ });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Edit' }).click();
  // the admin pages since Kiln 0.2.0-dev.31.35: the owner team is a picker (a box that owns a list), not a select
  await page.getByLabel('Owner team', { exact: true }).click();
  await page.locator('.ka-pick-list .ka-pick-row', { hasText: 'Night Watch' }).first().click();
  await expect(page.getByLabel('Owner team', { exact: true })).toHaveValue('Night Watch');
  await page.getByRole('checkbox', { name: /Protected/ }).or(page.getByRole('switch', { name: /Protected/ })).first().check({ force: true });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText("Saved Brannoc's hall")).toBeVisible();
  const audit = await auditOps(page);
  expect(audit.some((e) => e.op === 'kap.bases_set' && e.ok)).toBe(true);
  await ctx.close();
});

test("a PvP-only zone: the Zones page's PvP zone preset refuses nothing else; a base of two Flame Altars lists both", async ({ browser }) => {
  // the "PvP zone" preset (AlphaNovaLight 11-29; Kiln 0.2.0-dev.32.1's admin pages): zones_add with no denies and pvp
  // "arena", so no other permission changes inside, and no question about owners
  const { ctx, page, errors } = await owner(browser);
  const sent: Record<string, unknown>[] = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => { try { sent.push(JSON.parse(String(f.payload))); } catch { /* not JSON */ } }));
  await page.goto('/servers/this/admin/bases');
  // (zones_add is an admin's and asks for no recent password; the proof is given anyway, as an earlier action would have)
  expect((await jsonCall(page, '/api/auth/reauth', 'POST', { password: ownerPassword })).status).toBeLessThan(300);
  const key = '6f1c2a90-0000-4000-8000-000000000001';
  await expect(page.getByTestId(`base-expand-${key}`)).toContainText('2 altars');
  await page.getByTestId(`base-expand-${key}`).click();
  const altars = page.getByTestId(`base-altars-${key}`);
  await expect(altars).toContainText("Brannoc's hall");
  await expect(altars).toContainText('Flame Altar 2/2');
  await expect(altars).toContainText('3');
  await expect(page.getByTestId('base-altar-5102-show')).toBeVisible();
  await shot(page, 'deckout-bases-altars-desktop');
  await page.getByRole('navigation', { name: 'Modules' }).getByRole('link', { name: 'Zones', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Protection zones' })).toBeVisible();
  const form = page.locator('form', { has: page.getByText('Add a zone', { exact: true }) });
  await form.getByTestId('zone-kind-pvp').click();
  await form.locator('#zone-name').fill('Duel ring');
  for (const [k, v] of [['x', '3900'], ['y', '60'], ['z', '2100']]) await form.getByRole('textbox', { name: k, exact: true }).fill(v);
  await form.getByRole('button', { name: 'Add zone', exact: true }).click();
  await expect(page.getByText('Added Duel ring')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('row', { name: /Duel ring/ })).toContainText('PvP zone');
  const req = sent.find((f) => f.t === 'req' && f.op === 'zones_add') as { args?: Record<string, unknown> } | undefined;
  expect(req?.args).toMatchObject({ name: 'Duel ring', deny: [], pvp: 'arena', owners: [], allowAdmins: true, kinds: null, base: null, heal: null, calm: false });
  expect((await auditOps(page)).some((e) => e.op === 'kap.zones_add' && e.ok)).toBe(true);
  expect(errors).toEqual([]);
  await ctx.close();
});

test("a player's Powers: switched on from the session view, audited, and listed on the players op", async ({ browser }) => {
  const { ctx, page, errors } = await owner(browser);
  await page.goto('/servers/this/admin/players');
  const powers = page.getByRole('group', { name: 'Powers' });
  await expect(powers).toBeVisible();
  await powers.locator('label.k-toggle', { has: page.getByRole('switch', { name: /No fall damage/ }) }).click(); // the label: the track covers the input
  await expect.poll(async () => (await auditOps(page)).some((e) => e.op === 'kap.powers_set' && e.userName === 'panel-owner' && e.ok)).toBe(true);
  await expect(page.getByTestId('player-session')).toContainText('No fall damage', { timeout: 10_000 });
  await shot(page, 'deckout-powers-desktop');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('the Items page has Edits and Progression: an edit is kept and reverted, a rule is sensitive and audited', async ({ browser }) => {
  const { ctx, page, errors } = await owner(browser);
  await page.goto('/servers/this/admin/items');
  await page.getByRole('radio', { name: 'Edits' }).click();
  await expect(page.getByText('Item edits', { exact: true })).toBeVisible();
  expect((await jsonCall(page, '/api/auth/reauth', 'POST', { password: ownerPassword })).status).toBeLessThan(300);
  // the admin pages since Kiln 0.2.0-dev.31.34: the item is a picker (its # button opens the plain id box), the field a
  // segmented choice, the value a stepper
  await page.getByRole('button', { name: 'Advanced: paste a raw id', exact: true }).first().click();
  await page.getByPlaceholder('Debug name, or a Kiln id (mod:name)').fill('game:iron_sword');
  await page.getByRole('radiogroup', { name: 'Field', exact: true }).getByRole('radio', { name: 'damage', exact: true }).click();
  await page.locator('input.k-num').fill('150');
  await page.locator('input.k-num').blur();  // the number is taken when the field is left
  await page.getByRole('button', { name: 'Save edit', exact: true }).click();
  // (0.2.3) the admin pages of Kiln 0.2.0-dev.32.1 name the item by its display name once the game's names are read
  // ("Iron Sword"), before that by its id
  const edited = page.getByRole('table', { name: 'Saved edits' }).getByRole('row', { name: /Iron Sword|game:iron_sword/ });
  await expect(edited).toBeVisible();
  expect((await auditOps(page)).some((e) => e.op === 'kap.item_edits_set' && e.ok)).toBe(true);
  await edited.getByRole('button', { name: 'Revert', exact: true }).click();
  await expect(edited).toHaveCount(0);
  await page.getByRole('radio', { name: 'Progression' }).click();
  await expect(page.getByText('Progression settings')).toBeVisible();
  await page.getByRole('radio', { name: 'Half' }).click();
  await expect.poll(async () => (await auditOps(page)).some((e) => e.op === 'kap.progression_rules_set' && e.ok)).toBe(true);
  await shot(page, 'deckout-progression-desktop');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('a moderator reads the deck-out but changes none of it', async ({ browser }) => {
  const mod = await browser.newContext({ viewport: DESKTOP });
  const mp = await mod.newPage();
  await mp.goto('/signin');
  await mp.getByLabel('Name', { exact: true }).fill('tobin');
  await mp.getByLabel('Password', { exact: true }).fill(modPassword + 'x');
  await mp.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(mp.getByRole('heading', { name: 'Kilnwarden', exact: true })).toBeVisible();
  const nav = mp.getByRole('navigation', { name: 'Modules' });
  for (const name of ['Spawners', 'Raids', 'Teams & PvP', 'Bases']) await expect(nav.getByRole('link', { name, exact: true })).toBeVisible();
  // the session lists the lists and not the changes
  const ops: string[] = await mp.evaluate(async () => {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/server/kap`);
    return await new Promise<string[]>((res) => { ws.onmessage = (e) => { const f = JSON.parse(String(e.data)); if (f.t === 'ready') { ws.close(); res(f.ops); } }; });
  });
  for (const op of ['places_list', 'spawners_list', 'raids_list', 'teams_list', 'pvp_get', 'bases_list', 'objects_list', 'powers_get', 'item_edits_list', 'progression_rules_get']) expect(ops).toContain(op);
  for (const op of ['places_set', 'spawners_set', 'raid_launch', 'teams_set', 'teams_member', 'pvp_set', 'bases_set', 'objects_protect', 'objects_remove', 'chest_label', 'powers_set', 'item_edits_set', 'item_edits_remove', 'progression_rules_set'])
    expect(ops).not.toContain(op);
  // each page shows what it lists, read-only: no "needs a newer Kiln.Admin", no control that would change something
  const errors: string[] = [];
  mp.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  const readOnly = async (path: string, heading: string, shown: string[], absent: string[]) => {
    await mp.goto(path);
    await expect(mp.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    for (const text of shown) await expect(mp.getByText(text).first()).toBeVisible();
    await expect(mp.getByText('Your role may look at these but not change them.')).toBeVisible();
    await expect(mp.getByText(/needs a newer Kiln\.Admin/)).toHaveCount(0);
    for (const name of ['Edit', 'Remove', ...absent]) await expect(mp.getByRole('button', { name, exact: true })).toHaveCount(0);
  };
  await readOnly('/servers/this/admin/spawners', 'Spawners', ['Wolf den', 'Ember Gate'], ['Add spawner', 'Save place', 'Summon', 'Reset']);
  await expect(mp.getByRole('switch', { name: 'On' })).toHaveCount(0);
  await readOnly('/servers/this/admin/raids', 'Raids', ['Dusk raid', 'Wolf pack'], ['Add raid', 'Add group', 'Launch', 'Launch now', 'Stop all']);
  await readOnly('/servers/this/admin/teams', 'Teams & PvP', ['Ember Guard'], ['New team']);
  await expect(mp.getByRole('radiogroup', { name: 'PvP', exact: true }).getByRole('radio', { name: 'Off', exact: true })).toBeDisabled();
  await readOnly('/servers/this/admin/bases', 'Bases', ["Brannoc's hall"], ['Lock an object', 'Unlock', 'Rename']);
  // the Items page's Edits list the kept edits without the editor; Progression shows the settings without changing them
  await mp.goto('/servers/this/admin/items');
  await mp.getByRole('radio', { name: 'Edits' }).click();
  await expect(mp.getByText('Item edits', { exact: true })).toBeVisible();
  await expect(mp.getByRole('button', { name: 'Save edit', exact: true })).toHaveCount(0);
  await expect(mp.getByRole('button', { name: 'Revert', exact: true })).toHaveCount(0);
  await mp.getByRole('radio', { name: 'Progression' }).click();
  await expect(mp.getByText('Progression settings')).toBeVisible();
  // since Kiln 0.2.0-dev.31.34 the skill cost is shown to a moderator as it is, its choices switched off
  await expect(mp.getByRole('radio', { name: 'Half' })).toBeDisabled();
  // a player's Powers: shown, the switches still
  await mp.goto('/servers/this/admin/players');
  const powers = mp.getByRole('group', { name: 'Powers' });
  await expect(powers).toBeVisible();
  for (const sw of await powers.getByRole('switch').all()) await expect(sw).toBeDisabled();
  expect(errors).toEqual([]);
  await mod.close();
});
