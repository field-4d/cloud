import acceptance from './acceptance.config.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '.runtime/ci');
export default {
  ...acceptance,
  testMatch: '**/ci-start-exp.spec.mjs',
  grepInvert: undefined,
  outputDir: path.join(out, 'test-results'),
  reporter: [['list'], ['html', { outputFolder: path.join(out, 'html-report'), open: 'never' }],
    ['json', { outputFile: path.join(out, 'results.json') }]],
  // START EXP uses the component fixture and mocked APIs; real login is outside this CI scope.
  webServer: [acceptance.webServer[0]],
};
