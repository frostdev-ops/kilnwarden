// Pictures for a look's before and after (0.2.1's overhaul): the screens the tours do not shoot. The account menu, the
// command palette, the dialogs of Users and roles, the restart dialog, the Commands page's console, an open audit entry,
// a toast, the game's admin pages with their pickers open, and a moderator's read-only view, at the desktop size (KWA_DESKTOP, see viewport.ts) and at phone width.
// Skipped unless KWA_UI_SHOTS names the output folder. It asserts nothing about the look and must run on an older
// build of the web app too (KWA_E2E_WEB), so every step that an older build cannot do is tried and left out.
//   KWA_UI_SHOTS=<dir> KWA_DESKTOP=1440x900 bunx playwright test e2e/ui-shots.spec.ts
import { ownerThroughWizard } from './wizard-flow';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DESKTOP, PHONE } from './viewport';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT = process.env.KWA_UI_SHOTS;
const dir = process.env.KWA_E2E_DIR!;
const password = 'OnlyDisposableTests-42!';
const modPassword = 'Disposable-Helper-moderator-7!';

test.skip(!OUT, 'pictures only (KWA_UI_SHOTS)');
test.describe.configure({ mode: 'serial' });

let state: Awaited<ReturnType<BrowserContext['storageState']>> | null = null;

async function call(page: Page, path: string, method: string, body?: unknown) {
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
    await ownerThroughWizard(page, 'panel-owner', password);
    await expect(home).toBeVisible();
  }
  // what the pictures need: two helpers, a saved command, a schedule (made once; a second run finds them)
  await call(page, '/api/auth/reauth', 'POST', { password });
  for (const [name, role] of [['mara', 'admin'], ['tobin', 'moderator']] as const)
    await call(page, '/api/users', 'POST', { name, password: name === 'tobin' ? modPassword : `Disposable-Helper-${role}-7!`, roles: [role] });
  const saved = await call(page, '/api/saved-commands', 'POST', { name: 'Morning', description: 'Sets the time to half past seven', line: '/time set 07:30', confirm: false, shared: true });
  if (saved.data?.id) await call(page, `/api/saved-commands/${saved.data.id}/pin`, 'PUT', { pinned: true });
  await call(page, '/api/schedules', 'POST', { enabled: true, timeZone: 'UTC', skipWhenEmpty: true, missed: 'skip', catchUpMinutes: 30, name: 'Backup every 3 hours', kind: 'backup',
    when: { type: 'interval', everyMinutes: 180 }, params: { name: 'auto' } });
  state = await ctx.storageState();
  await ctx.close();
  return state;
}

/** One step of the tour: what it does, then its picture. A step an older build cannot do leaves no picture. */
async function step(page: Page, file: string, f: () => Promise<unknown>, opts: { full?: boolean } = {}) {
  try {
    await f();
    await page.waitForTimeout(450);
    await page.screenshot({ path: resolve(OUT!, `${file}.png`), animations: 'disabled', fullPage: false, ...opts });
  } catch (e) {
    console.log(`ui-shots: no ${file} (${(e as Error).message.split('\n')[0]})`);
  }
}

async function settle(page: Page) {
  await expect(page.locator('.wa-loading')).toHaveCount(0, { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(400);
}

const closeDialog = async (page: Page) => {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
};

for (const [label, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
  test(`${label}: the menus, the dialogs and the states the tours do not shoot`, async ({ browser }) => {
    test.setTimeout(360_000);
    mkdirSync(OUT!, { recursive: true });
    const ctx = await browser.newContext({ viewport, storageState: await ownerState(browser) });
    const page = await ctx.newPage();
    page.setDefaultTimeout(6_000);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Kilnwarden', exact: true })).toBeVisible({ timeout: 15_000 });
    await settle(page);

    // the shell: the account menu, the command palette
    await step(page, `${label}-x-account-menu`, async () => {
      await page.locator('.wa-account-btn').click();
      await expect(page.getByRole('menuitem', { name: 'My account' })).toBeVisible();
    });
    await closeDialog(page);
    await step(page, `${label}-x-palette`, async () => {
      await page.getByRole('button', { name: 'Jump to a page or an action' }).click();
      await expect(page.getByRole('dialog', { name: 'Jump to a page or an action' })).toBeVisible();
    });
    await step(page, `${label}-x-palette-typed`, async () => {
      await page.getByRole('combobox', { name: 'Jump to' }).fill('re');
    });
    await closeDialog(page);

    // the overview: the restart (here: stop) dialog
    await step(page, `${label}-x-dialog-restart`, async () => {
      await page.getByRole('button', { name: /^(Stop|Restart) the server$/ }).first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
    });
    await closeDialog(page);

    // (0.2.1) the pickers at work: a schedule's times and zone, a restart's countdown
    await page.goto('/schedules');
    await settle(page);
    await step(page, `${label}-x-dialog-new-schedule-restart`, async () => {
      await page.getByRole('button', { name: 'New schedule' }).first().click();
      await page.getByRole('radiogroup', { name: 'What' }).getByRole('radio', { name: 'Restart' }).click();
    });
    await step(page, `${label}-x-picker-time`, async () => {
      await page.getByRole('button', { name: 'Add a time' }).click();
      await expect(page.getByRole('dialog').last()).toBeVisible();
    });
    await closeDialog(page);
    await step(page, `${label}-x-picker-zone`, async () => {
      await page.getByRole('combobox', { name: 'Time zone' }).click();
      await page.getByRole('combobox', { name: 'Time zone' }).fill('berl');
    });
    await closeDialog(page);
    await closeDialog(page);
    await closeDialog(page);

    // Users and roles: the list with helpers, a new account, an account, the roles, a role
    await page.goto('/users');
    await settle(page);
    await step(page, `${label}-x-users-accounts`, async () => { await expect(page.getByText('tobin').first()).toBeVisible(); }, { full: true });
    await step(page, `${label}-x-dialog-new-account`, async () => {
      await page.getByRole('button', { name: 'New account' }).first().click();
      await expect(page.getByRole('dialog', { name: 'New account' })).toBeVisible();
    });
    await closeDialog(page);
    await step(page, `${label}-x-dialog-manage-account`, async () => {
      await page.getByRole('button', { name: 'Manage tobin' }).click();
      await expect(page.getByRole('dialog', { name: 'Account: tobin' })).toBeVisible();
    });
    await closeDialog(page);
    await step(page, `${label}-x-users-roles`, async () => {
      await page.getByRole('tab', { name: 'Roles', exact: true }).click();
      await expect(page.getByText('moderator').first()).toBeVisible();
    });
    await step(page, `${label}-x-dialog-role`, async () => {
      await page.getByRole('row', { name: /moderator/i }).getByRole('button').click();
      await expect(page.getByRole('dialog')).toBeVisible();
    });
    await closeDialog(page);
    await step(page, `${label}-x-dialog-new-role`, async () => {
      await page.getByRole('button', { name: 'New role' }).first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
    });
    await closeDialog(page);

    // Schedules with a schedule, and editing it
    await page.goto('/schedules');
    await settle(page);
    await step(page, `${label}-x-schedules-list`, async () => { await expect(page.getByText('Backup every 3 hours').first()).toBeVisible(); });
    await step(page, `${label}-x-dialog-edit-schedule`, async () => {
      await page.getByRole('button', { name: /^Edit/ }).first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
    });
    await closeDialog(page);

    // Saved commands with one, and the overview's pinned button
    await page.goto('/saved-commands');
    await settle(page);
    await step(page, `${label}-x-saved-commands-list`, async () => { await expect(page.getByText('Morning').first()).toBeVisible(); });
    await step(page, `${label}-x-dialog-save-command`, async () => {
      await page.getByRole('button', { name: /^(New|Add|Save)/ }).first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
    });
    await closeDialog(page);

    // Commands: a form with every kind of argument the mock has, and the console
    await page.goto('/commands');
    await settle(page);
    await step(page, `${label}-x-commands-give`, async () => {
      await page.getByRole('button', { name: '/give' }).click();
      await expect(page.getByTestId('command-line')).toBeVisible();
    }, { full: true });
    await step(page, `${label}-x-commands-time`, async () => {
      await page.getByRole('button', { name: '/time' }).click();
      await expect(page.getByTestId('command-line')).toBeVisible();
    });
    await step(page, `${label}-x-commands-console`, async () => {
      await page.getByRole('tab', { name: 'Console', exact: true }).click();
      await expect(page.locator('#wa-console')).toBeVisible();
    });

    // the audit log with an entry open
    await page.goto('/audit');
    await settle(page);
    await step(page, `${label}-x-audit-details`, async () => {
      await page.getByRole('button', { name: 'Details' }).first().click();
    });

    // My account: the two-factor setup's first step
    await page.goto('/account');
    await settle(page);
    await step(page, `${label}-x-account`, async () => { await expect(page.getByRole('heading', { level: 1, name: 'My account' })).toBeVisible(); }, { full: false });

    // a toast (the Map's "Measure from here" needs art; the World page's broadcast answers with one)
    await page.goto('/servers/this/admin/world');
    await settle(page);
    await step(page, `${label}-x-toast`, async () => {
      await page.getByPlaceholder(/Server restarts/).fill('Server restarts at dawn');
      await page.getByRole('button', { name: 'Send to everyone' }).click();
      await expect(page.locator('.k-toast').first()).toBeVisible();
    });
    // the game's admin pages with their pickers open (0.2.1, Kiln 31.35's pickers): Give an item, a raid group's
    // creature, a new spawner's creature, an item on the Items page, the map's Pick a spot dialog
    await page.goto('/servers/this/admin/players');
    await step(page, `${label}-x-picker-give-item`, async () => {
      await page.getByText('Brannoc', { exact: true }).first().click();
      const give = page.getByPlaceholder("Search the server's items").first();
      await give.scrollIntoViewIfNeeded();
      await give.click();
      await give.fill('wood');
      await expect(page.locator('.ka-pick-list .ka-pick-row').first()).toBeVisible();
      await page.waitForTimeout(900); // the icons, where the game's pictures are on
    });
    await step(page, `${label}-x-picker-give-item-chosen`, async () => {
      await page.locator('.ka-pick-list .ka-pick-row').first().click();
      await page.waitForTimeout(600);
    });
    await closeDialog(page);
    await page.goto('/servers/this/admin/raids');
    await step(page, `${label}-x-picker-raid-creature`, async () => {
      await page.getByRole('row', { name: /Wolf pack/ }).last().getByRole('button', { name: 'Edit' }).click();
      const box = page.locator('.ka-picker input').first();
      await box.scrollIntoViewIfNeeded();
      await box.click();
      await expect(page.locator('.ka-pick-list .ka-pick-row').first()).toBeVisible();
      await page.waitForTimeout(900);
    });
    await closeDialog(page);
    await page.goto('/servers/this/admin/spawners');
    await step(page, `${label}-x-picker-new-spawner`, async () => {
      await page.getByRole('button', { name: 'Add spawner' }).click();
      const box = page.locator('.ka-picker input').first();
      await box.scrollIntoViewIfNeeded();
      await box.click();
      await box.fill('scav');
      await expect(page.locator('.ka-pick-list .ka-pick-row').first()).toBeVisible();
      await page.waitForTimeout(900);
    });
    await closeDialog(page);
    await page.goto('/servers/this/admin/items');
    await step(page, `${label}-x-picker-items-page`, async () => {
      const box = page.getByLabel('Search items').first();
      await box.scrollIntoViewIfNeeded();
      await box.click();
      await box.fill('ore');
      await expect(page.locator('.ka-tile').first()).toBeVisible();
      await page.waitForTimeout(900);
    });
    await closeDialog(page);
    await page.goto('/servers/this/admin/zones');
    await settle(page);
    await step(page, `${label}-x-picker-map-spot`, async () => {
      // (0.2.3) the kind tiles first (Kiln 0.2.0-dev.32.1): the full form has the centre's map button
      await page.getByTestId('zone-kind-advanced').click();
      await page.getByRole('button', { name: /Pick on the map/ }).first().click();
      await expect(page.getByRole('dialog', { name: /Pick a spot on the map/ })).toBeVisible();
    });
    await closeDialog(page);

    await ctx.close();
  });

  test(`${label}: a moderator's read-only view`, async ({ browser }) => {
    test.setTimeout(120_000);
    mkdirSync(OUT!, { recursive: true });
    await ownerState(browser);
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8_000);
    await page.goto('/signin');
    await page.getByLabel('Name', { exact: true }).fill('tobin');
    await page.getByLabel('Password', { exact: true }).fill(modPassword);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    // a new account chooses its own password first
    await step(page, `${label}-x-restricted-password`, async () => { await expect(page.getByText('Choose your own password', { exact: true })).toBeVisible(); });
    try {
      await page.getByLabel('Current password', { exact: true }).fill(modPassword);
      await page.getByLabel('New password', { exact: true }).fill(modPassword + 'x');
      await page.getByLabel('New password again', { exact: true }).fill(modPassword + 'x');
      await page.getByRole('button', { name: /Change|Save/ }).first().click();
    } catch {
      // a second run: the password is already the moderator's own
      await page.goto('/signin');
      await page.getByLabel('Name', { exact: true }).fill('tobin');
      await page.getByLabel('Password', { exact: true }).fill(modPassword + 'x');
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    }
    await expect(page.getByRole('heading', { level: 1, name: 'Kilnwarden', exact: true })).toBeVisible({ timeout: 15_000 });
    await settle(page);
    await step(page, `${label}-x-moderator-overview`, async () => undefined, { full: false });
    if (label === 'phone') {
      await step(page, `${label}-x-moderator-menu`, async () => { await page.getByRole('button', { name: 'Menu', exact: true }).click(); });
      await page.getByRole('button', { name: 'Menu', exact: true }).click().catch(() => undefined);
    }
    for (const [path, file] of [['/servers/this/admin/spawners', 'spawners'], ['/servers/this/admin/teams', 'teams'], ['/servers/this/admin/players', 'players'], ['/mods', 'mods'], ['/users', 'users'], ['/schedules', 'schedules']] as const) {
      await page.goto(path);
      await page.waitForTimeout(1600); // a refused read is tried once more before the page says so
      await settle(page);
      await step(page, `${label}-x-moderator-${file}`, async () => undefined);
    }
    await ctx.close();
  });
}
