import { test, expect } from '@playwright/test';

test.use({ headless: true, launchOptions: { slowMo: 0 } });

const dashboardKey = 'field4d_dashboard_tutorial_seen_v1';
const experimentKey = 'field4d_experiment_tutorial_seen_v1';
const owner = 'tutorial-fixture';
const mac = 'aabbccddeeff';
const experiment = 'Existing experiment';
const localOrigin = process.env.REGGIE_TEST_URL || 'http://localhost:5173';

async function openFixture(page, context, { seenDashboard, role = 'admin', empty = false, blockedStorage = false } = {}) {
  const writes = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.addInitScript(({ owner, mac, role, seenDashboard, dashboardKey, blockedStorage }) => {
    const email = 'tutorial@example.invalid';
    window.__REGGIE_PICKER_FIXTURE__ = { email, grants: [
      { email, role, owner, mac_address: mac, experiment: '*', device_name: 'Tutorial system' },
    ] };
    if (seenDashboard !== undefined) localStorage.setItem(dashboardKey, seenDashboard ? '1' : '0');
    if (blockedStorage) {
      const read = Storage.prototype.getItem;
      const write = Storage.prototype.setItem;
      Storage.prototype.getItem = function(key) {
        if (key.includes('_tutorial_seen_')) throw new DOMException('Blocked', 'SecurityError');
        return read.call(this, key);
      };
      Storage.prototype.setItem = function(key, value) {
        if (key.includes('_tutorial_seen_')) throw new DOMException('Blocked', 'SecurityError');
        return write.call(this, key, value);
      };
    }
  }, { owner, mac, role, seenDashboard, dashboardKey, blockedStorage });

  const sensors = empty ? [] : [
    { owner, mac_address: mac, exp_name: experiment, lla: 'assigned-sensor', location: 'ROW-1', label: ['NORTH'], active_exp: true,
      last_seen: new Date().toISOString(), last_package: { hdc_temp: 23, hdc_humidity: 60, light: 500, battery: 3900 } },
    { owner, mac_address: mac, exp_name: '', lla: 'available-sensor', location: 'Available sensor', label: [], active_exp: false,
      last_seen: new Date().toISOString(), last_package: { hdc_temp: 22, hdc_humidity: 59, light: 450, battery: 3800 } },
  ];
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === localOrigin && request.method() === 'GET') return route.continue();
    if (request.method() !== 'GET') {
      writes.push(request.method() + ' ' + url.pathname);
      return route.abort();
    }
    if (url.pathname.endsWith('/metadata/experiments')) {
      return route.fulfill({ json: { success: true, experiments: [
        { owner, mac_address: mac, id: 'existing', exp_name: experiment, status: 'LIVE', active_count: empty ? 0 : 1 },
      ] } });
    }
    if (url.pathname === '/GCP-FS/device') {
      return route.fulfill({ json: { success: true, owner, mac_address: mac, stream: { active: false, open_until: null } } });
    }
    if (url.pathname.endsWith('/metadata/sensors') || url.pathname.endsWith('/last-package')) {
      const requested = url.searchParams.get('exp_name');
      return route.fulfill({ json: { success: true, data: requested ? sensors.filter(sensor => sensor.exp_name === requested) : sensors } });
    }
    return route.fulfill({ json: { success: true, data: [] } });
  });
  await context.routeWebSocket('**/*', socket => socket.close());
  await page.goto('/review/picker.html');
  await page.getByRole('button', { name: 'Open dashboard', exact: true }).click();
  return { writes, errors };
}

async function fitsScreen(page) {
  await expect.poll(() => page.locator('.tourCard').evaluate(card => {
    const box = card.getBoundingClientRect();
    return box.left >= 15 && box.top >= 15 && box.right <= innerWidth - 15 && box.bottom <= innerHeight - 15;
  })).toBe(true);
}

async function finishGuide(page, onStep = async () => {}) {
  const titles = [];
  for (let count = 0; count < 30; count++) {
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await fitsScreen(page);
    const title = await dialog.locator('h3').innerText();
    titles.push(title);
    await onStep(title);
    const finish = dialog.getByRole('button', { name: 'Finish', exact: true });
    if (await finish.isVisible()) {
      await finish.click();
      await expect(dialog).toHaveCount(0);
      return titles;
    }
    await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  }
  throw new Error('The tutorial did not reach Finish');
}

async function replay(page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'View tutorial', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

async function createExperiment(page, name) {
  await page.getByRole('button', { name: 'New EXP', exact: true }).click();
  await page.getByPlaceholder('e.g. MELON').fill(name);
  await page.getByPlaceholder('e.g. GREENHOUSE').fill('Fixture greenhouse');
  await page.getByRole('button', { name: 'OK — Continue to Dashboard to edit sensors →', exact: true }).click();
}

test('first dashboard guide covers controls, remembers Finish, and replays', async ({ page, context }, info) => {
  const { writes, errors } = await openFixture(page, context);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName('Welcome to Reggie');
  await expect(dialog.getByRole('button', { name: 'Back', exact: true })).toBeDisabled();
  const titles = await finishGuide(page, async title => {
    await expect(dialog.locator('input')).toHaveCount(0);
    if (title === 'Welcome to Reggie') await page.screenshot({ path: info.outputPath('dashboard-welcome.png') });
    if (title === 'Sort the sensor cards') await expect(page.locator('[data-tour="main-sort-menu"]')).toBeVisible();
    if (title === 'Filter by activity') {
      await expect(page.locator('.filter-panel.active .filter-status-dot')).toHaveCount(5);
      await page.screenshot({ path: info.outputPath('dashboard-activity.png') });
    }
    if (title === 'Filter by labels') await expect(page.locator('.filter-tab.active')).toHaveText('Label');
    if (title === 'Experiment settings') await expect(page.locator('[data-tour="main-settings-menu"]')).toBeVisible();
  });
  for (const title of ['ALL — the system overview', 'Inside an EXP tab', 'INDEFINITE — unassigned sensors',
    'Sort the sensor cards', 'Filter by activity', 'Filter by labels', 'Upload data', 'Download data', 'Analyze in F4D',
    'Create a new experiment', 'Experiment settings', 'More Settings actions', 'Pi LIVE updates']) expect(titles).toContain(title);
  expect(await page.evaluate(key => localStorage.getItem(key), dashboardKey)).toBe('1');
  expect(await page.evaluate(key => localStorage.getItem(key), experimentKey)).toBeNull();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Home', exact: true })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await page.getByRole('button', { name: 'Open dashboard', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await replay(page);
  await expect(dialog).toHaveAccessibleName('Welcome to Reggie');
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await dialog.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(dialog).toHaveAccessibleName('Welcome to Reggie');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test('Skip persists, keyboard stays in the guide, and empty/mobile views remain navigable', async ({ page, context }) => {
  const { writes, errors } = await openFixture(page, context, { empty: true });
  await page.getByRole('dialog').getByRole('button', { name: 'Skip', exact: true }).click();
  expect(await page.evaluate(key => localStorage.getItem(key), dashboardKey)).toBe('1');
  for (const viewport of [{ width: 390, height: 700 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport);
    await replay(page);
    for (let index = 0; index < 5; index++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => document.querySelector('dialog').contains(document.activeElement))).toBe(true);
    }
    await finishGuide(page);
  }
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test('new EXP guide is independent, needs no setup values, and remembers completion', async ({ page, context }, info) => {
  const { writes, errors } = await openFixture(page, context, { seenDashboard: true });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await createExperiment(page, 'First tutorial experiment');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName('Prepare your new experiment');
  const titles = await finishGuide(page, async title => {
    if (title === '1. Assign Locations') await page.screenshot({ path: info.outputPath('experiment-locations.png') });
    if (title === 'Review before Start EXP') {
      await expect(page.locator('.start-exp-btn')).toBeDisabled();
      await expect(page.locator('.setup-checklist .done')).toHaveCount(0);
    }
  });
  for (const title of ['Choose and assign sensors', '1. Assign Locations', '2. Coordinates', '3. Alerts', '4. Labels', 'Review before Start EXP']) expect(titles).toContain(title);
  expect(await page.evaluate(key => localStorage.getItem(key), experimentKey)).toBe('1');
  expect(await page.evaluate(key => localStorage.getItem(key), dashboardKey)).toBe('1');
  await expect(page.locator('.header-exp-tab.active')).toContainText('PENDING');
  await createExperiment(page, 'Second tutorial experiment');
  await expect(dialog).toHaveCount(0);
  await replay(page);
  await expect(dialog).toHaveAccessibleName('Prepare your new experiment');
  await dialog.getByRole('button', { name: 'Skip', exact: true }).click();
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test('read-only dashboard shows a guide matching its available controls', async ({ page, context }) => {
  const { writes, errors } = await openFixture(page, context, { role: 'read' });
  const titles = await finishGuide(page);
  expect(titles).toContain('Home');
  expect(titles).not.toContain('Sort the sensor cards');
  await expect(page.getByRole('button', { name: 'New EXP', exact: true })).toBeDisabled();
  await replay(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Skip', exact: true }).click();
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test('unavailable browser storage still allows Skip and manual replay', async ({ page, context }) => {
  const { writes, errors } = await openFixture(page, context, { blockedStorage: true });
  await page.getByRole('dialog').getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await replay(page);
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Welcome to Reggie');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});
