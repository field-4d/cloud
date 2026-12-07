import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const manifestPath = require.resolve('firebase-tools/package.json');
const manifest = require(manifestPath);
const env = { ...process.env, FIREBASE_CLI_DISABLE_UPDATE_CHECK: 'true' };
for (const key of Object.keys(env)) {
  if (/^(GOOGLE_|GCLOUD|GCP_|FIREBASE_TOKEN|FIREBASE_CONFIG)/.test(key)) delete env[key];
}
// Public, locked CLI; demo project and Auth-only loopback config, without cloud services.
const child = spawn(process.execPath, ['--import', pathToFileURL(path.join(root, 'acceptance/loopback-only.mjs')).href,
  path.resolve(path.dirname(manifestPath), manifest.bin.firebase),
  'emulators:start', '--only', 'auth', '--project', 'demo-reggie-acceptance',
  '--config', 'acceptance/firebase.json', '--non-interactive'], { cwd: root, env, stdio: 'inherit' });
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
