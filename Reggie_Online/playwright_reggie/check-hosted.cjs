// Run: node .\check-hosted.cjs
// Uses the existing Field4D Playwright package and installed Chrome; no installation.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const dependencyRoot = path.resolve(__dirname, '../../21. Field4D Site- FastAPI (Long)');
const { chromium } = require(require.resolve('playwright', { paths: [dependencyRoot] }));
const hostedUrl = 'https://storage.googleapis.com/field4d-frontend-site-reggie/index.html';
const output = path.join(__dirname, 'artifacts');
const localLogo = path.resolve(__dirname, '../frontend_reggie/logo.png');
const report = { url: hostedUrl, checkedAt: new Date().toISOString(), checks: [] };
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
let browser;

async function checkContent(page, label) {
  await page.getByRole('heading', { name: 'Reggie Online', exact: true }).waitFor({ state: 'visible' });
  assert(await page.getByText('Coming soon', { exact: true }).isVisible());
  const logo = page.getByRole('img', { name: 'Field4D', exact: true });
  await logo.waitFor({ state: 'visible' });
  await logo.evaluate((image) => image.decode());
  const image = await logo.evaluate((element) => ({
    loaded: element.complete && element.naturalWidth > 0,
    intrinsicRatio: element.naturalWidth / element.naturalHeight,
    displayedRatio: element.getBoundingClientRect().width / element.getBoundingClientRect().height,
  }));
  assert(image.loaded, 'Logo must load');
  assert(Math.abs(image.intrinsicRatio - image.displayedRatio) < 0.01, 'Logo aspect ratio must be preserved');
  const link = page.getByRole('link', { name: 'Back to Field4D', exact: true });
  assert(await link.isVisible());
  assert.equal(await link.getAttribute('href'), 'https://field4d.com/');
  const layout = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth }));
  assert(layout.scrollWidth <= layout.width, 'No horizontal overflow');
  for (const element of [logo, page.getByRole('heading', { name: 'Reggie Online', exact: true }), link]) {
    const box = await element.boundingBox();
    assert(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= layout.width + 1 && box.y + box.height <= layout.height + 1, 'Content must fit the viewport');
  }
  report.checks.push({ name: label + ' content, loaded logo, proportions, link and layout', result: 'PASS', viewport: page.viewportSize() });
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    report.browser = browser.version();
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const response = await page.goto(hostedUrl, { waitUntil: 'networkidle', timeout: 45000 });
    assert.equal(response.status(), 200);
    assert.match(response.headers()['content-type'], /^text\/html(?:;|$)/i);
    assert.match(response.headers()['cache-control'], /no-store/i);
    await checkContent(page, 'Desktop');
    await page.screenshot({ path: path.join(output, 'desktop.png'), fullPage: true });

    const logoResponse = await context.request.get(new URL(await page.locator('img').getAttribute('src'), hostedUrl).href);
    assert.equal(logoResponse.status(), 200);
    assert.match(logoResponse.headers()['content-type'], /^image\/png(?:;|$)/i);
    const downloadedHash = sha256(await logoResponse.body());
    assert.equal(downloadedHash, sha256(await fs.readFile(localLogo)));
    report.checks.push({ name: 'Anonymous HTML/PNG responses, no-store HTML and logo SHA-256', result: 'PASS', logoSha256: downloadedHash });

    await page.keyboard.press('Tab');
    const link = page.getByRole('link', { name: 'Back to Field4D', exact: true });
    const focus = await link.evaluate((element) => {
      const style = getComputedStyle(element);
      return { focused: document.activeElement === element, focusVisible: element.matches(':focus-visible'), outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, outlineOffset: style.outlineOffset };
    });
    assert(focus.focused && focus.focusVisible && focus.outlineStyle !== 'none' && parseFloat(focus.outlineWidth) >= 2);
    await page.screenshot({ path: path.join(output, 'keyboard-focus.png'), fullPage: true });
    report.checks.push({ name: 'Keyboard Tab reaches link with visible focus outline', result: 'PASS', ...focus });

    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    const mobilePage = await mobileContext.newPage();
    await mobilePage.goto(hostedUrl, { waitUntil: 'networkidle', timeout: 45000 });
    await checkContent(mobilePage, 'Mobile');
    await mobilePage.screenshot({ path: path.join(output, 'mobile.png'), fullPage: true });
    assert.deepEqual(pageErrors, [], 'Placeholder must not have JavaScript errors');

    const [destination] = await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 45000 }),
      link.click(),
    ]);
    const destinationUrl = new URL(page.url());
    assert.equal(destinationUrl.origin, 'https://field4d.com');
    assert.equal(destinationUrl.pathname, '/');
    assert(destination && destination.status() === 200, 'Field4D destination must return HTTP 200');
    report.checks.push({ name: 'Actual Back to Field4D click and navigation', result: 'PASS', destination: page.url(), status: destination.status(), title: await page.title() });
    report.result = 'PASS';
  } catch (error) {
    report.result = 'FAIL';
    report.error = error.stack || String(error);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });