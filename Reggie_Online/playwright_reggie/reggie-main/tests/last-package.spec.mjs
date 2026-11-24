import { test, expect } from '@playwright/test';

const target = {
  email: process.env.REGGIE_EMAIL || 'nir.averbuch@mail.huji.ac.il',
  owner: 'f4dv2',
  mac: 'd83adde261b0',
  pi: 'Development (Faculta)',
  experiment: 'test last-package',
  lla: 'fd002124b0012052c6a'
};
const api = 'https://apisync-vqohwnsvaq-uc.a.run.app';
const snapshotPath = '/GCP-FS/v2/last-package';
const piReads = new Set([
  '/GCP-FS/v2/metadata/experiments', '/GCP-FS/v2/metadata/sensors',
  '/GCP-FS/v2/metadata/active', snapshotPath
]);

function allowedRead(url, baseURL) {
  if (url.origin === baseURL) {
    return ['/', '/index.html', '/@vite/client', '/@react-refresh', '/favicon.ico'].includes(url.pathname)
      || ['/src/', '/node_modules/', '/assets/'].some(prefix => url.pathname.startsWith(prefix));
  }
  if (url.origin !== api) return false;
  const params = url.searchParams;
  if (url.pathname === '/GCP-FS/permissions/resolve') return params.get('email') === target.email;
  return piReads.has(url.pathname) && params.get('owner') === target.owner
    && params.get('mac_address') === target.mac
    && (!params.get('exp_name') || params.get('exp_name') === target.experiment)
    && (!params.has('lla') || params.get('lla') === target.lla);
}

function localTime(iso) {
  const fields = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(iso));
  const d = Object.fromEntries(fields.map(({ type, value }) => [type, value]));
  return `${d.year}-${d.month}-${d.day} ${d.hour}:${d.minute}:${d.second}`;
}

test('Faculta • sensor A • last-package snapshot', async ({ page, context, baseURL }, info) => {
  test.skip(process.env.REGGIE_LEGACY_CHECK !== "1", "This snapshot check targets the legacy email-entry screen.");
  const events = [];
  const record = (event, detail) => events.push({ at: new Date().toISOString(), event, detail });
  // Install all guards before navigation. Keep WebSockets local to this test.
  await context.routeWebSocket('**/*', ws => { record('socket isolated', new URL(ws.url()).pathname); });
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'GET' || !allowedRead(url, baseURL)) {
      record('blocked', request.method() + ' ' + url.pathname);
      return route.abort('blockedbyclient');
    }
    if (url.origin === baseURL) return route.continue();
    // Refuse redirects to destinations outside the reviewed read endpoints.
    const response = await route.fetch({ maxRedirects: 0, timeout: 25_000 });
    record('API', response.status() + ' ' + url.pathname);
    if (response.status() >= 300 && response.status() < 400) return route.abort();
    return route.fulfill({ response });
  });
  page.on('pageerror', error => record('page error', error.message));
  page.on('console', msg => {
    if (['warning', 'error'].includes(msg.type())) record('console ' + msg.type(), msg.text());
  });
  try {
    await test.step('Load permitted Pis and open Development (Faculta)', async () => {
      await page.goto('/');
      await page.getByRole('button', { name: 'Skip', exact: true }).click();
      await page.getByPlaceholder('Enter email to load available PIs').fill(target.email);
      await page.getByRole('button', { name: 'Load PIs', exact: true }).click();
      const manage = page.locator('.home-panel').filter({ has: page.getByRole('heading', { name: 'Manage experiments' }) });
      await manage.getByRole('combobox').selectOption({ label: target.pi });
      await expect(manage.getByRole('combobox')).toHaveValue(target.owner + '::' + target.mac);
      await manage.getByRole('button', { name: /Open Dashboard/ }).click();
    });
    await test.step('Open sensor A once and compare the packet used for its detail view', async () => {
      const card = page.locator('.card:visible').filter({ hasText: target.lla });
      await expect(card.locator('.sensor-name')).toHaveText('A');
      const freshPacket = page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.origin === api && url.pathname === snapshotPath
          && !url.searchParams.has('exp_name') && url.searchParams.get('mac_address') === target.mac;
      });
      const [response] = await Promise.all([freshPacket, card.click()]);
      expect(response.status()).toBe(200);
      const payload = await response.json();
      expect(payload.success).toBe(true);
      const rows = payload.data.filter(row => row.lla?.toLowerCase() === target.lla && row.exp_name === target.experiment);
      expect(rows).toHaveLength(1);
      const { last_seen, last_package: packet } = rows[0];
      for (const field of ['hdc_temp', 'hdc_humidity', 'light', 'battery']) {
        expect(Number.isFinite(packet?.[field]), field + ' in snapshot').toBe(true);
      }
      const expected = {
        'Time Stamp': localTime(last_seen),
        'Temperature': packet.hdc_temp.toFixed(1) + '°C',
        'RH (Humidity)': packet.hdc_humidity.toFixed(1) + '%',
        'Light': packet.light + ' lux',
        'Battery': packet.battery + ' mV',
        'LLA (Sensor ID)': target.lla
      };
      await expect(page.locator('.modal-title:visible')).toHaveText('A Details');
      await expect(page.locator('.modal-title-exp:visible')).toContainText(target.experiment);
      const observed = {};
      for (const [label, value] of Object.entries(expected)) {
        const field = page.locator('.detail-item:visible').filter({ has: page.getByText(label, { exact: true }) }).locator('.detail-value');
        observed[label] = await field.innerText();
        record('comparison', { label, expected: value, observed: observed[label] });
        expect(observed[label], label).toBe(value);
      }
      await info.attach('sensor-A.json', { contentType: 'application/json',
        body: JSON.stringify({ pi: target.pi, experiment: target.experiment, last_seen, packet, observed }, null, 2) });
      await info.attach('sensor-A.png', { contentType: 'image/png', body: await page.screenshot() });
    });
  } finally {
    await info.attach('diagnostics.json', { contentType: 'application/json', body: JSON.stringify(events, null, 2) });
  }
});
