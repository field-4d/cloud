import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: ['**/auth-ui.spec.mjs', '**/last-package.spec.mjs', '**/shared-login.spec.mjs', '**/review-login.spec.mjs', '**/tutorial.spec.mjs'],
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 30_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:5173',
    channel: 'chrome',
    headless: false,
    launchOptions: { slowMo: 350 },
    timezoneId: 'Asia/Jerusalem',
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  }
});
