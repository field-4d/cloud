import { test, expect } from '@playwright/test';

test('one Google account choice opens the real Field4D analysis route', async ({context, page}) => {
  const reggie = process.env.REGGIE_TEST_URL;
  const field = process.env.REGGIE_TEST_FIELD4D;
  const host = process.env.REGGIE_AUTH_EMULATOR;
  test.skip(!field || !host || !reggie, 'Requires two local apps and the Firebase Auth emulator.');
  for (const origin of [reggie, field, 'http://' + host]) expect(new URL(origin).hostname).toBe('127.0.0.1');
  await context.addInitScript(value => { window.__FIREBASE_DEFAULTS__ = {emulatorHosts:{auth:value}}; }, host);
  await context.routeWebSocket('**/*', () => {});
  const email = 'sso-' + Date.now() + '@example.test';
  const principals = new Map();
  let providerWindows = 0;
  const unexpectedWrites = [];
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === 'http://' + host) {
      if (url.pathname === '/emulator/auth/handler' && req.isNavigationRequest()) providerWindows++;
      return route.continue();
    }
    if (req.method() === 'GET' && url.pathname === '/api/permissions') {
      const jwt = req.headers().authorization?.split(' ')[1] || '';
      const claims = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url'));
      expect(claims.email).toBe(email);
      expect(claims.aud).toBe('demo-reggie-login');
      principals.set(new URL(req.frame().url()).origin, claims.sub);
      return route.fulfill({json:{success:true, permissions:[]}});
    }
    const googleStatic = url.protocol === 'https:' && ['apis.google.com','ssl.gstatic.com','www.gstatic.com'].includes(url.hostname);
    if (req.method() === 'GET' && ([reggie, field].includes(url.origin) || googleStatic)) return route.continue();
    if (req.method() !== 'GET') unexpectedWrites.push(req.method() + ' ' + url.pathname);
    return route.abort();
  });

  await page.goto(reggie);
  const brokerPromise = page.waitForEvent('popup');
  await page.getByRole('button',{name:'Sign in with Google'}).click();
  const broker = await brokerPromise;
  await expect(broker.getByRole('heading',{name:'Sign in to Reggie and Field4D'})).toBeVisible();
  const providerPromise = broker.waitForEvent('popup');
  await broker.getByRole('button',{name:'Continue with Google'}).click();
  const provider = await providerPromise;
  await provider.waitForLoadState('load');
  await provider.getByText(/No Google.com accounts exist|select an existing account/i).waitFor();
  await provider.locator('#add-account-button button').click();
  await provider.locator('#email-input').fill(email);
  await provider.locator('#sign-in').click();
  await expect(page.getByText('No current Field4D permissions for this account.')).toBeVisible();
  await page.reload();
  const analysisPromise = context.waitForEvent('page');
  await page.getByRole('link',{name:'Analyze'}).click();
  const analysis = await analysisPromise;
  await expect(analysis).toHaveURL(field + '/#/dashboard');
  await expect.poll(() => principals.size).toBe(2);
  expect(principals.get(field)).toBe(principals.get(reggie));
  expect(providerWindows).toBe(1);
  await analysis.goto(field + '/#/analyze?account=different-fixture-account');
  await expect(analysis.getByRole('status')).toContainText('another account');
  expect(unexpectedWrites).toEqual([]);
});
