import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { ownerThroughWizard } from './wizard-flow';

// Real web app, real panel/KAP gateway, disposable mock game server. No game and no external requests.
// Signs in as the launcher does (a minted launcher secret), as the tour specs do: the devhost is shared by every spec in
// one run (one worker), and panel.spec.ts, which runs first, has used the setup link and made the owner by then. Only
// run alone does this spec see the setup wizard, and then it makes the owner itself.
test('Shaper opens from the normal navigation and safely handles a server without the mod', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const secret = execFileSync(process.env.KWA_PYTHON ?? 'python3', ['-I', resolve('e2e/kap-mock.py'), 'mint', '--dir', process.env.KWA_E2E_DIR!], { encoding: 'utf8' }).trim();
  await page.goto(`/launcher#secret=${secret}`);
  const setup = page.getByRole('heading', { name: 'Set up your panel' });
  const home = page.getByRole('heading', { level: 1, name: 'Kilnwarden', exact: true });
  await expect(setup.or(home)).toBeVisible();
  if (await setup.isVisible()) await ownerThroughWizard(page, 'shaper-test-owner', 'Disposable-Shaper-42!');
  await expect(home).toBeVisible();
  await page.getByRole('navigation', { name: 'Modules' }).getByRole('link', { name: 'Kiln Shaper', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Kiln Shaper', exact: true })).toBeVisible();
  await expect(page.getByText("Kiln Shaper isn't installed on this server.", { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});
