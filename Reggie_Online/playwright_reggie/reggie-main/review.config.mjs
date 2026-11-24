import { defineConfig } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const reggie = path.resolve(here, '../../Reggie-main');
const field = path.resolve(here, '../../../21. Field4D Site- FastAPI (Long)/frontend');

export default defineConfig({
  testDir: './tests',
  testMatch: 'review-login.spec.mjs',
  workers: 1,
  timeout: 240_000,
  reporter: 'list',
  use: { channel: 'chrome', headless: false, serviceWorkers: 'block', trace: 'off', video: 'off', screenshot: 'off' },
  webServer: [
    {
      command: 'npm run dev -- --host localhost --port 5198 --strictPort',
      cwd: field, url: 'http://localhost:5198', reuseExistingServer: false,
      env: { VITE_REGGIE_SIGNIN_ORIGINS: 'http://localhost:5197', VITE_USE_LOCAL_BACKEND: 'false',
        VITE_API_BASE_URL: 'https://f4d-fastapi-backend-1000435921680.us-central1.run.app' }
    },
    {
      command: 'npm run dev:app -- --host localhost --port 5197 --strictPort',
      cwd: reggie, url: 'http://localhost:5197', reuseExistingServer: false,
      env: { VITE_FIELD4D_SHARED_LOGIN_ORIGIN: 'http://localhost:5198' }
    }
  ],
  metadata: { interactiveSharedLogin: true }
});
