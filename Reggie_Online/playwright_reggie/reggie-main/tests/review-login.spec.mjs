import { test, expect } from '@playwright/test';

test('visible two-site Google sign-in', async ({page, context}, info) => {
  test.skip(!info.config.metadata.interactiveSharedLogin, 'Run npm run review:login to choose a real Google account.');
  const reggie = 'http://localhost:5197', field = 'http://localhost:5198';
  const backend = 'https://f4d-fastapi-backend-1000435921680.us-central1.run.app';
  await context.routeWebSocket('**/*', () => {});
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === backend && request.method() === 'GET' && url.pathname === '/api/permissions') return route.continue();
    if ([reggie, field].includes(url.origin) && request.method() === 'GET' && !url.pathname.startsWith('/api/')) return route.continue();
    if (url.protocol === 'https:') {
      const identityHosts = ['accounts.google.com', 'accounts.youtube.com', 'identitytoolkit.googleapis.com',
        'securetoken.googleapis.com', 'iucc-f4d.firebaseapp.com'];
      const authAssets = ['apis.google.com', 'gstatic.com', 'googleusercontent.com', 'fonts.googleapis.com'];
      if (identityHosts.includes(url.hostname)) return route.continue();
      if (request.method() === 'GET' && authAssets.some(host => url.hostname === host || url.hostname.endsWith('.' + host))) return route.continue();
    }
    return route.abort();
  });
  await page.goto(reggie);
  const brokerWindow = page.waitForEvent('popup');
  await page.getByRole('button', {name:'Sign in with Google'}).click();
  const broker = await brokerWindow;
  await broker.getByRole('button', {name:'Continue with Google'}).click();
  console.log('Choose your account in the Google window. The check continues automatically.');
  const analyze = page.getByRole('link', {name:'Analyze'});
  await expect(analyze).toBeVisible({timeout:180_000});
  const newTab = context.waitForEvent('page');
  await analyze.click();
  const analysis = await newTab;
  await expect(analysis).toHaveURL(field + '/#/dashboard', {timeout:20000});
  await expect(analysis.getByRole('button',{name:'Sign in with Google'})).toHaveCount(0);
  await analysis.close();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await page.getByRole('button',{name:'Sign out'}).click();
  await expect(page.getByRole('button',{name:'Sign in with Google'})).toBeEnabled();
});
