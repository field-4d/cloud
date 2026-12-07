import { test, expect } from '@playwright/test';

const emulator = process.env.REGGIE_AUTH_EMULATOR;
const localOrigin = process.env.REGGIE_TEST_URL || 'http://localhost:5173';
const owner = 'test-owner', mac = 'test-pi', experiment = 'Greenhouse A';

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test('Google entry and branding at ' + viewport.width + 'px', async ({ page }, info) => {
    await page.setViewportSize(viewport);
    await page.goto(localOrigin);
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeEnabled();
    await expect(page.getByRole('link', { name: 'Analyze' })).toHaveCount(0);
    await expect.poll(() => page.getByAltText('Field4D').evaluate(img => img.naturalWidth)).toBe(498);
    // The original/current Reggie entry uses the Field4D logo without a photo panel.
    await expect(page.locator('.reg-login-photo')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const path = info.outputPath('layout.png');
    await page.screenshot({path});
    await info.attach('login-' + viewport.width + '.png', {path, contentType:'image/png'});
  });
}

for (const role of ['read', 'admin', 'no grant']) {
  test('Firebase Google popup, permissions and sign-out • ' + role, async ({ page, context }) => {
    test.skip(!emulator, 'Requires the local Firebase Auth emulator and an isolated dev server.');
    const emulatorURL = new URL('http://' + emulator);
    expect(emulatorURL.hostname).toBe('127.0.0.1');
    expect(new URL(localOrigin).hostname).toBe('127.0.0.1');
    await context.addInitScript(host => {
      window.__FIREBASE_DEFAULTS__ = { emulatorHosts: { auth: host } };
      localStorage.setItem('field4d_dashboard_tutorial_seen_v1', '1');
      localStorage.setItem('field4d_experiment_tutorial_seen_v1', '1');
    }, emulator);
    const email = 'reggie-' + Date.now() + '@example.test';
    const row = { email, role, owner, mac_address: mac, device_name: 'Fixture Pi', experiment: role === 'admin' ? '*' : experiment };
    const violations = [];
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    // All Field4D data and analysis pages used in this suite are local responses.
    await context.routeWebSocket('**/*', () => {});
    await context.route('**/*', async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() === 'GET' && url.protocol === 'https:' &&
          ['apis.google.com', 'www.gstatic.com', 'ssl.gstatic.com'].includes(url.hostname))
        return route.continue();
      if (url.origin === emulatorURL.origin) return route.continue();
      if (url.origin === localOrigin && req.method() === 'GET' && !url.pathname.startsWith('/api/')) return route.continue();
      if (url.pathname === '/api/permissions' && req.method() === 'GET') {
        expect(url.searchParams.get('email')).toBe(email);
        const token = req.headers().authorization?.split(' ')[1] || '';
        const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
        expect(claims.email).toBe(email);
        expect(claims.aud).toBe('demo-reggie-login');
        return route.fulfill({ json: { success: true, permissions: role === 'no grant' ? [] : [
          row, {...row, owner: 'Expired owner', valid_until: '2020-01-01T00:00:00Z'}
        ] } });
      }
      if (req.method() === 'GET' && url.pathname === '/GCP-FS/v2/metadata/experiments')
        return route.fulfill({ json: { experiments: [experiment, 'Other experiment'].map(name => ({name, active_count: 1})) } });
      if (req.method() === 'GET' && url.pathname.startsWith('/GCP-FS/')) return route.fulfill({ json: { success: true, data: [] } });
      if (url.href === 'https://field4d.com/' && req.method() === 'GET')
        return route.fulfill({contentType:'text/html',body:'<title>Analyze destination fixture</title>'});
      if (req.method() !== 'GET') violations.push(req.method() + ' ' + url.pathname);
      return route.abort();
    });
    await page.goto(localOrigin);
    await expect(page.getByRole('button', {name:'Sign in with Google'})).toBeEnabled();
    const popupPromise = page.waitForEvent('popup');
    await page.getByRole('button', {name:'Sign in with Google'}).click();
    const popup = await popupPromise;
    await popup.waitForLoadState('load');
    await popup.getByText(/No Google.com accounts exist|select an existing account/i).waitFor();
    await popup.locator('#add-account-button button').click();
    await popup.locator('#email-input').fill(email);
    await popup.locator('#sign-in').click();
    await expect(page.getByRole('link', {name:'Analyze'})).toBeVisible();
    await page.reload();
    if (role === 'no grant') {
      await expect(page.getByText('No current Field4D permissions for this account.')).toBeVisible();
      await expect(page.getByRole('combobox')).toHaveCount(0);
    } else {
      await expect(page.getByRole('combobox', {name:'Owner',exact:true})).toHaveValue(owner);
      await expect(page.getByRole('option', {name:'Expired owner'})).toHaveCount(0);
      await page.getByRole('combobox', {name:'System',exact:true}).selectOption(mac);
      await page.getByRole('combobox', {name:'Experiment',exact:true}).selectOption(experiment);
      await expect(page.getByRole('option', {name:'Other experiment'})).toHaveCount(role === 'read' ? 0 : 1);
      await page.getByRole('button', {name:'Open dashboard'}).click();
      if (role === 'read') await expect(page.getByRole('heading', {name:experiment})).toBeVisible();
      else await expect(page.getByRole('button', {name:'New EXP'})).toBeVisible();
    }
    const newTab = context.waitForEvent('page');
    await page.getByRole('link', {name:'Analyze'}).click();
    const analysis = await newTab;
    await expect(analysis).toHaveURL('https://field4d.com/');
    expect(await analysis.evaluate(() => window.opener === null)).toBe(true);
    await analysis.close();
    const signOut = page.getByRole('button', {name:'Sign out'});
    await expect(signOut).toBeHidden();
    await page.getByRole('button', {name:'Settings',exact:true}).click();
    await signOut.click();
    await expect(page.getByRole('button', {name:'Sign in with Google'})).toBeEnabled();
    await expect(page.getByRole('link', {name:'Analyze'})).toHaveCount(0);
    expect(violations).toEqual([]);
    expect(errors).toEqual([]);
  });
}
