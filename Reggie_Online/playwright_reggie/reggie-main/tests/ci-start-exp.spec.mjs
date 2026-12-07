import { test, expect, enterPending, completeWithSkips, settings, dismissNotice } from '../acceptance/fixtures.mjs';

test('Faculta START EXP: incomplete setup blocks both entry buttons', async ({ page, context, world }) => {
  await enterPending(page, context, world);
  await expect(page.locator('.appHeader')).toContainText('Development-Testing (Faculta)');
  await expect(page.locator('.start-exp-btn')).toBeVisible();
  await expect(page.locator('.start-exp-btn')).toBeDisabled();
  const menu = await settings(page);
  await expect(menu.getByRole('button', { name: 'START EXP', exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'START EXP', exact: true })).toBeDisabled();
  expect(world.writes()).toEqual([]);
  expect(world.errors).toEqual([]);
});

test('Faculta START EXP: completed setup requires explicit summary confirmation', async ({ page, context, world }) => {
  await enterPending(page, context, world);
  await expect(page.locator('.start-exp-btn')).toBeDisabled();
  await completeWithSkips(page);
  expect(world.writes().filter(call => call.body?.updates?.active_exp === true)).toEqual([]);
  const before = world.writes().length;
  await page.locator('.start-exp-btn').click();
  await dismissNotice(page);
  const summary = page.locator('.start-summary-modal');
  await expect(summary).toBeVisible();
  expect(world.writes()).toHaveLength(before);
  await summary.getByRole('button', { name: 'Start EXP', exact: true }).click();
  await expect(page.locator('.header-exp-tab.active')).toContainText('LIVE');
  await expect(page.locator('.setup-checklist')).toHaveCount(0);
  expect(world.writes().filter(call => call.body?.updates?.active_exp === true)).toHaveLength(1);
  expect(world.errors).toEqual([]);
});
