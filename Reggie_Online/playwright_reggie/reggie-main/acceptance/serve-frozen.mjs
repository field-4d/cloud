import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const testRoot = path.resolve(here, '..');
const appRoot = path.resolve(testRoot, '../../Reggie-main');
const appRequire = createRequire(path.join(appRoot, 'package.json'));
// No real environment file or inherited service configuration reaches Vite.
for (const key of Object.keys(process.env)) {
  if (/^(VITE_|FIREBASE_|GOOGLE_|GCLOUD|GCP_|SENDGRID_|TWILIO_|OPENAI_|ALERT_|FIELD4D_)/.test(key)) delete process.env[key];
}
const { createServer } = await import(pathToFileURL(appRequire.resolve('vite')).href);
const { default: react } = await import(pathToFileURL(appRequire.resolve('@vitejs/plugin-react')).href);
const emptyEnv = path.join(testRoot, '.runtime/empty-env');
fs.mkdirSync(emptyEnv, { recursive: true });
const settings = {
  VITE_FIELD4D_API_BASE: 'http://127.0.0.1:5199',
  VITE_FIELD4D_PERMISSIONS_BASE: 'http://127.0.0.1:5199',
  VITE_FIREBASE_API_KEY: 'synthetic-reggie-key',
  VITE_FIREBASE_AUTH_DOMAIN: 'demo-reggie-acceptance.firebaseapp.com',
  VITE_FIREBASE_PROJECT_ID: 'demo-reggie-acceptance',
  VITE_FIREBASE_APP_ID: '1:123456789:web:synthetic-reggie',
  VITE_FIELD4D_SHARED_LOGIN_ORIGIN: '',
};
const server = await createServer({
  root: appRoot, configFile: false, envDir: emptyEnv, envPrefix: 'REGGIE_TEST_ONLY_',
  cacheDir: path.join(testRoot, '.runtime/vite-cache'),
  define: Object.fromEntries(Object.entries(settings).map(([key, value]) => ['import.meta.env.' + key, JSON.stringify(value)])),
  plugins: [react(), {
    name: 'test-only-auth-driver',
    resolveId(id) { if (id === '/__test__/auth.js') return '\0test-only-auth-driver'; },
    load(id) {
      if (id !== '\0test-only-auth-driver') return;
      return `import { getAuth, signInWithCredential, GoogleAuthProvider } from 'firebase/auth';
export async function authenticate(email, verified = true) {
  const claims = {sub: email.split('@')[0], email, email_verified: verified, name: 'Synthetic Researcher'};
  return signInWithCredential(getAuth(), GoogleAuthProvider.credential(JSON.stringify(claims)));
}`;
    },
  }],
  server: { host: '127.0.0.1', port: 5199, strictPort: true, hmr: false,
    fs: { strict: true, allow: [appRoot, testRoot] } },
});
await server.listen();
process.stdout.write('Frozen v1.1.10 test server ready on http://127.0.0.1:5199; synthetic settings, no proxies or real env files.\n');
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await server.close(); process.exit(0); });
