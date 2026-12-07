import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const manifestPath = require.resolve('@playwright/test/package.json');
const manifest = require(manifestPath);
const args = process.argv.slice(2);
const result = spawnSync(process.execPath, [path.resolve(path.dirname(manifestPath), manifest.bin.playwright),
  'test', '--config', 'ci.config.mjs', ...args], { stdio: 'inherit' });
if (result.error) { console.error(result.error.message); process.exit(1); }
if (result.status !== 0) process.exit(result.status ?? 1);
if (!args.includes('--list')) await import('./check-ci-results.mjs');
