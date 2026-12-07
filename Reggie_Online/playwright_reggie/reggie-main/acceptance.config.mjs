import { defineConfig } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const run = process.env.REGGIE_RUN || 'run-01';
const out = path.join(root, 'evidence/local-v1.1.10', run);
process.env.REGGIE_TEST_URL = 'http://127.0.0.1:5199';
export default defineConfig({
  testDir: './tests',
  testMatch: ['**/acceptance-*.spec.mjs'],
  forbidOnly: true,
  outputDir: path.join(out, 'test-results'),
  workers: 1, fullyParallel: false, retries: 0, maxFailures: 0,
  grepInvert: /Google entry and branding at 390px|Skip persists, keyboard stays in the guide, and empty\/mobile views|Spotlight and focus remain correct after scroll and viewport changes/,
  timeout: 40_000, expect: { timeout: 8_000 },
  reporter: [ ['./acceptance/evidence-reporter.mjs', { output: out }], ['list'],
    ['html', { outputFolder: path.join(out, 'html-report'), open: 'never' }],
    ['json', { outputFile: path.join(out, 'results.json') }] ],
  metadata: { applicationVersion: 'Local v1.1.10', baseline: '890078b48f2267f9b4f17a0947895fd370da5592', syntheticOnly: true, releaseScope: 'Desktop Chrome only' },
  use: {
    baseURL: 'http://127.0.0.1:5199', channel: 'chrome', headless: true,
    launchOptions: { slowMo: 0, args: ['--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=127.0.0.1;localhost', '--disable-background-networking', '--disable-component-update'] },
    timezoneId: 'Asia/Jerusalem', locale: 'en-US', serviceWorkers: 'block', actionTimeout: 8_000,
    video: { mode: 'on', size: { width: 1440, height: 1000 } },
    trace: 'retain-on-failure', screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop-chrome', use: { viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false } },
  ],
  webServer: [
    { command: '"' + process.execPath + '" acceptance/serve-frozen.mjs', url: 'http://127.0.0.1:5199',
      reuseExistingServer: false, timeout: 90_000, stdout: 'pipe', stderr: 'pipe' },
    { command: '"' + process.execPath + '" acceptance/serve-auth.mjs', url: 'http://127.0.0.1:9099',
      reuseExistingServer: false, timeout: 90_000, stdout: 'pipe', stderr: 'pipe' },
  ],
});
