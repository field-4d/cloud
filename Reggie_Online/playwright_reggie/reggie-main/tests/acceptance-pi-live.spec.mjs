import { test, expect, openFixture, OWNER, MAC } from '../acceptance/fixtures.mjs';

test('Pi LIVE starts extends and stops only after explicit confirmation',async({page,context,world})=>{
  await openFixture(page,context,world);
  const toolbar=page.locator('[aria-label="Pi LIVE viewing"]');
  await expect(toolbar).toContainText('Device lease inactive');
  await expect(toolbar.getByRole('button',{name:'Stop LIVE',exact:true})).toBeDisabled();
  await toolbar.getByRole('button',{name:'Start LIVE',exact:true}).click();
  await expect(toolbar.getByRole('button',{name:'Extend LIVE',exact:true})).toBeVisible();
  expect(world.writes().filter(c=>c.path==='/FS/device/stream')).toHaveLength(1);
  const first=world.writes().find(c=>c.path==='/FS/device/stream').body;
  expect(first.owner).toBe(OWNER);expect(first.mac_address).toBe(MAC);
  expect(first.duration_seconds).toBeGreaterThan(0);expect(first.duration_seconds).toBeLessThanOrEqual(600);
  await toolbar.getByRole('button',{name:'Extend LIVE',exact:true}).click();
  await toolbar.getByRole('button',{name:'Stop LIVE',exact:true}).click();
  const confirm=page.getByRole('dialog',{name:'Stop LIVE for everyone viewing this device?',exact:true});
  await expect(confirm).toBeVisible();
  expect(world.writes().some(c=>c.body?.duration_seconds===0)).toBe(false);
  await confirm.getByRole('button',{name:'Cancel',exact:true}).click();
  expect(world.writes().some(c=>c.body?.duration_seconds===0)).toBe(false);
  await toolbar.getByRole('button',{name:'Stop LIVE',exact:true}).click();
  await page.getByRole('button',{name:'Confirm Stop LIVE',exact:true}).click();
  await expect(toolbar).toContainText('Stop requested');
  expect(world.writes().filter(c=>c.body?.duration_seconds===0)).toHaveLength(1);
});

test('failed Pi LIVE initial read offers safe retry without sending a command',async({page,context,world})=>{
  world.fail('/GCP-FS/device',503);
  await openFixture(page,context,world);
  const toolbar=page.locator('[aria-label="Pi LIVE viewing"]');
  await expect(toolbar).toContainText('Pi LIVE request failed');
  await expect(toolbar.getByRole('button',{name:'Start LIVE',exact:true})).toBeDisabled();
  await toolbar.getByRole('button',{name:'Retry device state',exact:true}).click();
  await expect(toolbar).toContainText('Device lease inactive');
  await expect(toolbar.getByRole('button',{name:'Start LIVE',exact:true})).toBeEnabled();
  expect(world.writes()).toEqual([]);
});

test('Pi LIVE rejects a device-identity mismatch and does not enable commands',async({page,context,world})=>{
  await context.route('**/GCP-FS/device?*',route=>route.fulfill({json:{success:true,owner:'wrong-fixture-owner',mac_address:MAC,stream:{active:false,open_until:null}}}),{times:1});
  await openFixture(page,context,world);
  const toolbar=page.locator('[aria-label="Pi LIVE viewing"]');
  await expect(toolbar).toContainText('Unexpected device identity');
  await expect(toolbar.getByRole('button',{name:'Start LIVE',exact:true})).toBeDisabled();
  expect(world.writes()).toEqual([]);
});

test('Pi LIVE request failure does not claim a lease was started',async({page,context,world})=>{
  await openFixture(page,context,world);
  world.fail('/FS/device/stream',503);
  const toolbar=page.locator('[aria-label="Pi LIVE viewing"]');
  await toolbar.getByRole('button',{name:'Start LIVE',exact:true}).click();
  await expect(toolbar).toContainText('Pi LIVE request failed');
  expect(world.leaseUntil).toBe(0);
  await expect(toolbar.getByRole('button',{name:'Stop LIVE',exact:true})).toBeDisabled();
});
