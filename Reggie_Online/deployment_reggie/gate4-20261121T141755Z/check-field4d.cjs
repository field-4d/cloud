const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const dependencyRoot = 'C:/Users/nir/Documents/xps drive/PhD/8. Field 4D/21. Field4D Site- FastAPI (Long)';
const { chromium } = require(require.resolve('playwright', { paths: [dependencyRoot] }));
const phase = process.argv[2] || 'manual';
if (!/^[a-z0-9-]+$/.test(phase)) throw new Error('Invalid evidence phase');
const result = { phase, checkedAt: new Date().toISOString(), url: 'https://field4d.com/' };
(async () => {
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const context = await browser.newContext({ ignoreHTTPSErrors: false });
    const page = await context.newPage();
    const response = await page.goto(result.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    result.status = response.status();
    assert.equal(result.status, 200);
    result.title = await page.title();
    assert.equal(result.title, 'Field4D');
    await page.getByRole('heading', { name: 'Sign in to Field4D', exact: true }).waitFor({ state: 'visible', timeout: 45000 });
    const logo = page.locator('img[src="/logo.png"]').last();
    await logo.waitFor({ state: 'visible' });
    await logo.evaluate((image) => image.decode());
    result.security = await response.securityDetails();
    assert(result.security && result.security.protocol.startsWith('TLS'));
    result.heading = 'Sign in to Field4D';
    result.logoLoaded = true;
    result.tlsValidation = 'enabled';
    result.result = 'PASS';
  } catch (error) {
    result.result = 'FAIL';
    result.error = error.stack || String(error);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    await fs.writeFile(path.join(__dirname, 'field4d-' + phase + '.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result, null, 2));
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });