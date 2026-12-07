import { test, expect, openFixture, selectTab, settings, LIVE, PENDING, OWNER, MAC } from '../acceptance/fixtures.mjs';

test('isolated dashboard loads synthetic inventory and original tab scopes', async ({page,context,world}) => {
  await openFixture(page,context,world);
  await expect(page.locator('.header-exp-tab.active')).toHaveText('ALL');
  await expect(page.locator('.card')).toHaveCount(5);
  await expect(page.getByRole('button',{name:'Upload data',exact:true})).toBeDisabled();
  await selectTab(page,LIVE);
  await expect(page.locator('.header-exp-tab.active')).toContainText('LIVE');
  await expect(page.getByRole('button',{name:'Upload data',exact:true})).toBeEnabled();
  await expect(page.locator('.card').filter({hasText:'fixture-pending-a'})).toHaveCount(0);
  await selectTab(page,'INDEFINITE');
  await expect(page.locator('.card')).toHaveCount(2);
  await expect(page.locator('.setup-checklist')).toHaveCount(0);
  expect(world.writes()).toEqual([]);
});

test('native toolbar hover titles switch between ALL and an experiment', async ({page,context,world}) => {
  await openFixture(page,context,world);
  for (const name of ['Home','Sort','Filter','Settings'])
    await expect(page.getByRole('button',{name,exact:true})).toHaveAttribute('title',name);
  await expect(page.getByRole('button',{name:'Upload data',exact:true})).toHaveAttribute('title','Open an experiment tab to upload data');
  await expect(page.getByRole('button',{name:'Download data',exact:true})).toHaveAttribute('title','Open an experiment tab to download data');
  await expect(page.getByRole('button',{name:'New EXP',exact:true})).not.toHaveAttribute('title',/.+/);
  await expect(page.locator('.reg-analyze')).toHaveAttribute('title','Analyze in F4D');
  await selectTab(page,LIVE);
  await expect(page.getByRole('button',{name:'Upload data',exact:true})).toHaveAttribute('title','Upload data');
  await expect(page.getByRole('button',{name:'Download data',exact:true})).toHaveAttribute('title','Download data');
});

test('activity dots use distinct original theme colors and filters restore cards', async ({page,context,world}) => {
  await openFixture(page,context,world);
  await page.getByRole('button',{name:'Filter',exact:true}).click();
  const panel=page.locator('.filter-panel.active');
  await expect(panel.locator('.filter-status-dot')).toHaveCount(5);
  const colors=await panel.locator('.filter-status-dot').evaluateAll(nodes=>Object.fromEntries(nodes.map(n=>[n.className.split(' ').at(-1),getComputedStyle(n).backgroundColor])));
  expect(new Set(Object.values(colors)).size).toBe(5);
  expect(colors.indefinite).toBe('rgb(114, 130, 160)');
  expect(colors.active).not.toBe(colors.indefinite);
  await panel.getByRole('button',{name:'Clear',exact:true}).click();
  await expect(page.locator('.card')).toHaveCount(0);
  await panel.getByRole('button',{name:'Select All',exact:true}).click();
  await expect(page.locator('.card')).toHaveCount(5);
  const active=panel.getByText('active',{exact:true});
  await active.click();
  await expect(panel.locator('label').filter({hasText:/^active$/i}).getByRole('checkbox')).not.toBeChecked();
  expect(world.writes()).toEqual([]);
});

test('long label list scrolls to its final label without viewport resizing', async ({page,context,world}) => {
  await openFixture(page,context,world);
  await page.getByRole('button',{name:'Filter',exact:true}).click();
  await page.getByRole('button',{name:'Label',exact:true}).click();
  const panel=page.locator('.filter-panel.active');
  const list=panel.locator('.filter-options');
  expect(await list.evaluate(el=>el.scrollHeight>el.clientHeight)).toBe(true);
  const last=panel.getByText('ZONE-30',{exact:true});
  await last.scrollIntoViewIfNeeded(); await expect(last).toBeVisible();
  await panel.getByRole('button',{name:'Clear',exact:true}).click();
  await expect(page.locator('.card')).toHaveCount(0);
  await panel.getByRole('button',{name:'Select All',exact:true}).click();
  await expect(page.locator('.card')).toHaveCount(5);
});

test('sort arrows are enlarged and change direction without metadata writes', async ({page,context,world}) => {
  await openFixture(page,context,world,{tab:LIVE});
  await page.getByRole('button',{name:'Sort',exact:true}).click();
  const menu=page.locator('[data-tour="main-sort-menu"]');
  await expect(menu).toBeVisible();
  const location=menu.getByRole('button',{name:/^Location/});
  const before=await location.locator('.arrow').innerText();
  expect(await location.locator('.arrow').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(20);
  await location.click();
  await expect(location.locator('.arrow')).not.toHaveText(before);
  for (const name of ['Last Seen','Activity','Label','Coordinates']) await menu.getByRole('button',{name:new RegExp('^'+name)}).click();
  await menu.getByRole('button',{name:'Apply',exact:true}).click();
  await expect(menu).not.toHaveClass(/open/);
  expect(world.writes()).toEqual([]);
});

test('Analyze opens an isolated offline destination and preserves the Reggie tab', async ({page,context,world}) => {
  await openFixture(page,context,world,{tab:LIVE});
  const link=page.locator('.reg-analyze');
  await expect(link).toHaveAttribute('href','https://field4d.com/');
  await expect(link).toHaveAttribute('rel',/noopener/);
  const opened=context.waitForEvent('page'); await link.click(); const analysis=await opened;
  await expect(analysis.getByRole('heading')).toHaveText('Offline Field4D analysis fixture');
  expect(await analysis.evaluate(()=>window.opener===null)).toBe(true);
  await analysis.close();
  await expect(page.locator('.header-exp-tab.active')).toContainText(LIVE);
  expect(world.writes()).toEqual([]);
});

test('sensor detail fields match the exact synthetic last-package snapshot', async ({page,context,world},info) => {
  await openFixture(page,context,world,{tab:LIVE});
  const sensor=world.sensors.find(s=>s.lla==='fixture-live-a');
  await page.locator('.card').filter({hasText:sensor.lla}).click();
  await expect(page.locator('.modal-title:visible')).toHaveText('ROW-1 Details');
  const parts=Object.fromEntries(new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(sensor.last_seen)).map(p=>[p.type,p.value]));
  const expected={'Time Stamp':parts.year+'-'+parts.month+'-'+parts.day+' '+parts.hour+':'+parts.minute+':'+parts.second,
    'Temperature':sensor.last_package.hdc_temp.toFixed(1)+'°C','RH (Humidity)':sensor.last_package.hdc_humidity.toFixed(1)+'%',
    'Light':sensor.last_package.light+' lux','Battery':sensor.last_package.battery+' mV','LLA (Sensor ID)':sensor.lla};
  for (const [label,value] of Object.entries(expected)) {
    const field=page.locator('.detail-item:visible').filter({has:page.getByText(label,{exact:true})}).locator('.detail-value');
    await expect(field).toHaveText(value);
  }
  await info.attach('last-package-comparison.json',{contentType:'application/json',body:JSON.stringify(expected,null,2)});
  expect(world.writes()).toEqual([]);
});

test('read-only grants exclude unassigned and unauthorized experiment data', async ({page,context,world}) => {
  await openFixture(page,context,world,{role:'read'});
  await expect(page.locator('[data-testid="reggie-readings"]')).toBeVisible();
  await expect(page.locator('.card')).toHaveCount(2);
  await expect(page.getByRole('button',{name:'New EXP',exact:true})).toBeDisabled();
  await expect(page.locator('.header-exp-tab').filter({hasText:PENDING})).toHaveCount(0);
  for (const call of world.calls.filter(c=>/metadata\/sensors|last-package/.test(c.path))) expect(call.query.exp_name).toBe(LIVE);
  const menu=await settings(page);
  await expect(menu.getByRole('button',{name:'START EXP',exact:true})).toHaveCount(0);
  expect(world.writes()).toEqual([]);
});

test('management home navigation keeps selected system private and reopens explicitly', async ({page,context,world}) => {
  await openFixture(page,context,world);
  await page.getByRole('button',{name:'Home',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Open a dashboard',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Open dashboard',exact:true})).toBeVisible();
  await expect(page.locator('body')).not.toContainText(MAC);
  await page.getByRole('button',{name:'Open dashboard',exact:true}).click();
  await expect(page.locator('.card')).toHaveCount(5);
  expect(world.writes()).toEqual([]);
});
