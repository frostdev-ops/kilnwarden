import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ownerThroughWizard } from './wizard-flow';

// Real web app, real panel/KAP gateway, disposable mock game server. No game and no external requests.
test('Shaper opens from the normal navigation and safely handles a server without the mod', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const log = readFileSync(resolve(process.env.KWA_E2E_DIR!, 'devhost.log'), 'utf8');
  const token = log.match(/\/setup#token=([^\s]+)/)?.[1];
  expect(token).toBeTruthy();
  await page.goto(`/setup#token=${token}`);
  await ownerThroughWizard(page, 'shaper-test-owner', 'Disposable-Shaper-42!');
  await page.getByRole('navigation', { name: 'Modules' }).getByRole('link', { name: 'Kiln Shaper', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Kiln Shaper', exact: true })).toBeVisible();
  await expect(page.getByText("Kiln Shaper isn't installed on this server.", { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});
