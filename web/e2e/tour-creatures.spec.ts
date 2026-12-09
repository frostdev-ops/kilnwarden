// Kilnwarden 0.2.6 (AlphaNovaLight; 0.2.7 through Kiln 0.2.0-dev.32.17's AdminHost.creatureBrowse): the creature browser
// behind the admin pages' creature pickers, over the mock Kiln.Admin (kap-mock.py, deckout_mock.py: creature_catalog,
// template_fields, creature_stats, creature_spawn). Each picker's "Browse" button opens every creature as a grid of
// pictures (glyphs here: the panel's pictures are off in this run), with kinds and a search; the chosen one shows its
// level, its health and a hit's damage in numbers (each tier's on its button) and, under Details, the game's numbers; a
// tier and a level fill the form's own Level, Health and Damage (Summon now, a spawner, a raid group's line, and since
// 0.3.1 the Spawn page when the user has creatures.creature_spawn).
// The tiers are changed under Advanced. At 1280x800, 390x844 and 320x640: on a phone the grid, then the creature.
// Runs after panel.spec.ts (the owner it makes) or alone (it creates the owner). Screenshots in KWA_SCREENS (creatures-*).
import { ownerThroughWizard } from './wizard-flow';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DESKTOP, PHONE } from './viewport';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const dir = process.env.KWA_E2E_DIR!;
const SHOTS = process.env.KWA_SCREENS ?? resolve('test-results', 'screens');
const PASSWORD = 'OnlyDisposableTests-42!';
const SMALL = { width: 320, height: 640 };
mkdirSync(SHOTS, { recursive: true });
test.describe.configure({ mode: 'serial' });

type Frame = { t?: string; id?: number; op?: string; args?: Record<string, unknown> };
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

async function owner(browser: Browser, viewport = DESKTOP) {
  const ctx = await browser.newContext({ viewport, storageState: await ownerState(browser) });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  const sent: Frame[] = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => { try { sent.push(JSON.parse(String(f.payload))); } catch { /* not JSON */ } }));
  return { ctx, page, errors, sent };
}

async function jsonCall(page: Page, path: string, method: string, body?: unknown) {
  return page.evaluate(async ({ path, method, body }) => {
    const r = await fetch(path, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, data: r.status === 204 ? null : await r.json().catch(() => null) };
  }, { path, method, body });
}

const shot = (page: Page, file: string) => page.screenshot({ path: resolve(SHOTS, `${file}.png`), animations: 'disabled' });

/** The page's width holds: nothing sticks out sideways. */
async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
}

/** A stepper's number box in a scope, by its label (the admin pages' Level, Health and Damage). */
const stepper = (scope: ReturnType<Page['locator']>, label: string) => scope.locator(`.ka-stepper[aria-label="${label}"] input`);

test('Summon now: Browse opens every creature with kinds and a search; the Wolf as Champion fills the form and is what is summoned', async ({ browser }) => {
  const { ctx, page, errors, sent } = await owner(browser);
  await page.goto('/servers/this/admin/spawners');
  await expect(page.getByRole('heading', { level: 1, name: 'Spawners' })).toBeVisible();
  const browse = page.getByRole('button', { name: 'Browse', exact: true });
  await expect(browse).toHaveCount(1);
  await browse.click();
  const dlg = page.getByRole('dialog', { name: 'Choose a creature' });
  await expect(dlg).toBeVisible();
  const grid = dlg.getByRole('listbox', { name: 'Creatures' });
  // the whole catalog, not the picker's first 60
  const total = await grid.getByRole('option').count();
  expect(total).toBeGreaterThan(Number(process.env.KWA_MOCK_CREATURES ?? 2) - 1);
  await expect(dlg.getByText(`${total} creatures`)).toBeVisible();
  const kinds = dlg.getByRole('radiogroup', { name: 'Kind' });
  await expect(kinds.getByRole('radio', { name: /^All/ })).toHaveAttribute('aria-checked', 'true');
  await kinds.getByRole('radio', { name: /^Wildlife/ }).click();
  await expect(grid.getByRole('option', { name: /Wolf/ })).toBeVisible();
  expect(await grid.getByRole('option').count()).toBeLessThan(total);
  await kinds.getByRole('radio', { name: /^All/ }).click();
  await dlg.getByRole('searchbox', { name: 'Search creatures' }).fill('wolf');
  await expect(grid.getByRole('option')).toHaveCount(1);
  await grid.getByRole('option', { name: /Wolf/ }).click();
  await expect(dlg.getByRole('heading', { name: 'Wolf' })).toBeVisible();
  await expect(dlg.getByText('Level 12').first()).toBeVisible();
  // the game's numbers under Details
  await dlg.getByText('Details', { exact: true }).click();
  await expect(dlg.getByText('+35% for each level')).toBeVisible();
  await expect(dlg.getByText('health +48%, damage +5%')).toBeVisible();
  // the game's own numbers at its level, for one player (creature_stats; the mock's wolf at 12: 963 health, 41 a hit)
  await expect(dlg.getByText('963 health · 41 damage a hit, for one player, before any tier')).toBeVisible();
  // the tiers: as the game has it and the three defaults, each with its numbers
  const tiers = dlg.getByRole('radiogroup', { name: 'Strength' });
  await expect(tiers.getByRole('radio')).toHaveCount(4);
  await expect(tiers.getByRole('radio', { name: /Elite/ })).toContainText('9,630 health · 103 damage a hit');
  await tiers.getByRole('radio', { name: /Champion/ }).click();
  await expect(tiers.getByRole('radio', { name: /Champion/ })).toContainText('38,520 health · 205 damage a hit');
  await expect(dlg.locator('.kw-cb-strength-now')).toContainText('38,520 health · 205 damage a hit at level 12, Champion, for one player');
  await shot(page, 'creatures-browser-desktop');
  await dlg.getByRole('button', { name: 'Use Wolf' }).click();
  await expect(dlg).toBeHidden();
  const summon = page.locator('.k-card', { hasText: 'Summon now' });
  await expect(summon.getByRole('combobox', { name: 'Creature' })).toHaveValue('Wolf');
  await expect(stepper(summon, 'Health')).toHaveValue('40');
  await expect(stepper(summon, 'Damage')).toHaveValue('5');
  await expect(stepper(summon, 'Level')).toHaveValue('');
  await shot(page, 'creatures-summon-filled-desktop');
  await summon.getByRole('button', { name: 'Summon', exact: true }).click();
  await expect.poll(() => sent.filter((f) => f.t === 'req' && f.op === 'creature_spawn').length).toBe(1);
  const args = sent.find((f) => f.op === 'creature_spawn')!.args!;
  expect(args.what).toBe('Enemy_Wildlife_Wolf_T2');
  expect(args.health).toBe(40);
  expect(args.damage).toBe(5);
  expect(args.level).toBeUndefined();
  expect(errors).toEqual([]);
  await ctx.close();
});

test("a new spawner and a raid group's line take a creature with a tier and a level", async ({ browser }) => {
  const { ctx, page, errors } = await owner(browser);
  await page.goto('/servers/this/admin/spawners');
  await page.getByRole('button', { name: 'Add spawner' }).click();
  // the spawner's form is a card on the page
  const editor = page.locator('.k-card', { has: page.getByRole('heading', { name: 'New spawner' }) });
  await expect(editor).toBeVisible();
  await editor.getByRole('button', { name: 'Browse', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: 'Choose a creature' });
  await dlg.getByRole('searchbox', { name: 'Search creatures' }).fill('wolf');
  await dlg.getByRole('option', { name: /Wolf/ }).click();
  await dlg.getByRole('radiogroup', { name: 'Strength' }).getByRole('radio', { name: /Tough/ }).click();
  // a level of its own: it starts at the creature's (12), then 20 is typed
  await dlg.getByRole('button', { name: /The creature's own · change/ }).click();
  const levelBox = dlg.locator('.kw-cb-level input');
  await expect(levelBox).toHaveValue('12');
  await levelBox.fill('20');
  await levelBox.press('Tab');
  const level = 20;
  // the wolf goes up to level 12: the numbers stay at 12, and the browser says so
  await expect(dlg.getByText('This creature goes up to level 12: the game keeps it there, so a higher level makes it no stronger.')).toBeVisible();
  await dlg.getByRole('button', { name: 'Use Wolf' }).click();
  await expect(dlg).toBeHidden();
  await expect(editor.getByRole('combobox', { name: 'Creature' })).toHaveValue('Wolf');
  await expect(stepper(editor, 'Level')).toHaveValue(String(level));
  await expect(stepper(editor, 'Health')).toHaveValue('3');
  await expect(stepper(editor, 'Damage')).toHaveValue('1.5');
  await shot(page, 'creatures-spawner-filled-desktop');
  await editor.getByRole('button', { name: 'Cancel' }).click();

  await page.goto('/servers/this/admin/raids');
  await page.getByRole('button', { name: 'Add group' }).click();
  const line = page.getByRole('group', { name: 'Line 1' });
  await line.getByRole('button', { name: 'Browse', exact: true }).click();
  const dlg2 = page.getByRole('dialog', { name: 'Choose a creature' });
  await dlg2.getByRole('searchbox', { name: 'Search creatures' }).fill('wolf');
  await dlg2.getByRole('option', { name: /Wolf/ }).dblclick();
  await expect(dlg2).toBeHidden();
  await expect(line.getByRole('combobox', { name: 'Creature' })).toHaveValue('Wolf');
  // a double click takes the creature as the game has it: no tier, nothing in the numbers
  await expect(stepper(line, 'Health')).toHaveValue('');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('the Spawn page takes a creature and tier from the browser (by its GUID) for users with creatures.creature_spawn', async ({ browser }) => {
  const { ctx, page, errors } = await owner(browser);
  await page.goto('/servers/this/admin/spawn');
  await page.getByRole('button', { name: 'Browse', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: 'Choose a creature' });
  await dlg.getByRole('searchbox', { name: 'Search creatures' }).fill('wolf');
  await dlg.getByRole('option', { name: /Wolf/ }).click();
  await dlg.getByRole('radiogroup', { name: 'Strength' }).getByRole('radio', { name: /Tough/ }).click();
  await dlg.getByRole('button', { name: 'Use Wolf' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.locator('#spawn-what')).toHaveValue('Wolf');
  const form = page.locator('form');
  await expect(stepper(form, 'Health')).toHaveValue('3');
  await expect(stepper(form, 'Damage')).toHaveValue('1.5');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('an admin changes the tiers under Advanced; everyone sees them; back to the defaults', async ({ browser }) => {
  const { ctx, page, errors } = await owner(browser);
  await page.goto('/servers/this/admin/spawners');
  await page.getByRole('button', { name: 'Browse', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: 'Choose a creature' });
  await dlg.getByRole('option').first().click();
  await dlg.getByText('Advanced', { exact: true }).click();
  await dlg.getByRole('button', { name: 'Edit tiers…' }).click();
  const ed = page.getByRole('dialog', { name: 'Creature tiers' });
  await expect(ed.getByRole('listitem')).toHaveCount(3);
  await ed.getByRole('textbox', { name: 'Tier 1 name' }).fill('Brawler');
  await ed.getByRole('button', { name: 'Add a tier' }).click();
  await ed.getByRole('textbox', { name: 'Tier 4 name' }).fill('Warlord');
  await shot(page, 'creatures-tiers-desktop');
  await ed.getByRole('button', { name: 'Save tiers' }).click();
  await expect(ed).toBeHidden();
  const tiers = dlg.getByRole('radiogroup', { name: 'Strength' });
  await expect(tiers.getByRole('radio', { name: /Brawler/ })).toBeVisible();
  await expect(tiers.getByRole('radio', { name: /Warlord/ })).toBeVisible();
  const got = await jsonCall(page, '/api/spawners/tiers', 'GET');
  expect(got.data.custom).toBe(true);
  expect(got.data.tiers.map((t: { name: string }) => t.name)).toEqual(['Brawler', 'Elite', 'Champion', 'Warlord']);
  const audit = (await jsonCall(page, '/api/audit?limit=50', 'GET')).data as { op: string; ok: boolean }[];
  expect(audit.some((e) => e.op === 'spawners.tiers' && e.ok)).toBe(true);
  // a name twice is refused before anything is sent
  await dlg.getByRole('button', { name: 'Edit tiers…' }).click();
  await ed.getByRole('textbox', { name: 'Tier 2 name' }).fill('brawler');
  await expect(ed.getByText('Two tiers are called brawler.')).toBeVisible();
  await expect(ed.getByRole('button', { name: 'Save tiers' })).toBeDisabled();
  await ed.getByRole('button', { name: 'Back to the defaults' }).click();
  await expect(ed).toBeHidden();
  await expect(tiers.getByRole('radio', { name: /Tough/ })).toBeVisible();
  expect((await jsonCall(page, '/api/spawners/tiers', 'GET')).data.custom).toBe(false);
  expect(errors).toEqual([]);
  await ctx.close();
});

for (const [name, vp] of [['phone', PHONE], ['small', SMALL]] as const) {
  test(`on a ${vp.width} px phone: the grid, then the chosen creature, then back`, async ({ browser }) => {
    const { ctx, page, errors } = await owner(browser, vp);
    await page.goto('/servers/this/admin/spawners');
    await page.getByRole('button', { name: 'Browse', exact: true }).click();
    const dlg = page.getByRole('dialog', { name: 'Choose a creature' });
    const grid = dlg.getByRole('listbox', { name: 'Creatures' });
    await expect(grid).toBeVisible();
    await noSideScroll(page);
    await shot(page, `creatures-browser-${name}`);
    await grid.getByRole('option').first().click();
    await expect(grid).toBeHidden();
    await expect(dlg.getByRole('radiogroup', { name: 'Strength' })).toBeVisible();
    await noSideScroll(page);
    await shot(page, `creatures-one-${name}`);
    await dlg.getByRole('button', { name: 'All creatures' }).click();
    await expect(grid).toBeVisible();
    await dlg.getByRole('button', { name: 'Cancel' }).click();
    expect(errors).toEqual([]);
    await ctx.close();
  });
}
