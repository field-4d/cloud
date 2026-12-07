import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const report = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../.runtime/ci/results.json', import.meta.url)), 'utf8'));
const tests = [];
function collect(suite) {
  for (const spec of suite.specs || []) for (const test of spec.tests || []) tests.push(test);
  for (const child of suite.suites || []) collect(child);
}
collect(report);
if (report.errors?.length || tests.length !== 2 || tests.some(test => test.status !== 'expected' ||
  test.results.length !== 1 || test.results[0].status !== 'passed')) {
  console.error('START EXP CI requires exactly two executed passing scenarios; skipped/missing tests fail.');
  process.exitCode = 1;
} else console.log('START EXP CI: both required scenarios executed and passed.');
