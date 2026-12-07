import { test, expect, openFixture, enterPending, settings, dismissNotice, selectTab, saveLocations, completeWithSkips, finishGuide, LIVE, PENDING, EMAIL, OWNER } from '../acceptance/fixtures.mjs';

test('New EXP requires name and location, normalizes them, and never starts automatically',async({page,context,world})=>{
  await openFixture(page,context,world);
  await page.getByRole('button',{name:'New EXP',exact:true}).click();
  const submit=page.getByRole('button',{name:'OK — Continue to Dashboard to edit sensors →',exact:true});
  await submit.click(); await expect(page.locator('.notice-modal')).toContainText('both Name and Location'); await dismissNotice(page);
  await page.getByPlaceholder('e.g. MELON').fill('synthetic lower case');
  await submit.click(); await expect(page.locator('.notice-modal')).toContainText('both Name and Location'); await dismissNotice(page);
  await page.getByPlaceholder('e.g. GREENHOUSE').fill('test house');
  await submit.click();
  await expect(page.locator('.header-exp-tab.active')).toContainText('SYNTHETIC LOWER CASE');
  await expect(page.locator('.header-exp-tab.active')).toContainText('PENDING');
  expect(world.writes()).toEqual([]);
});

test('closing a saving setup modal cancels automatic section navigation',async({page,context,world})=>{
  await enterPending(page,context,world);
  await page.locator('[data-tour="setup-locations"]').click();
  const modal=page.locator('.batch-edit-modal');
  await modal.locator('input.modal-input').fill('ASYNC-LOCATION');
  const release=world.hold('/FS/sensor/update-metadata');
  await modal.getByRole('button',{name:'Save All Locations',exact:true}).click();
  await expect.poll(()=>world.writes().length).toBe(1);
  await modal.locator('.experiment-modal-close').click();
  release();
  await expect.poll(()=>world.sensors.find(s=>s.exp_name===PENDING).location).toBe('ASYNC-LOCATION');
  await expect(page.locator('.coordinates-management-modal')).toHaveCount(0);
  await expect(page.locator('.setup-coming-soon-modal')).toHaveCount(0);
});

test('keyboard setup navigation completes the same four checks without an automatic start',async({page,context,world})=>{
  await enterPending(page,context,world);
  const locations=page.locator('[data-tour="setup-locations"]');
  await locations.focus(); await locations.press('Enter');
  await page.locator('.batch-edit-modal input.modal-input').fill('KEYBOARD-LOCATION');
  await page.getByRole('button',{name:'Save All Locations',exact:true}).click();
  await page.getByRole('button',{name:'Skip Assigning Coordinates',exact:true}).click();
  await page.locator('.setup-coming-soon-modal').getByRole('button',{name:'SKIP',exact:true}).click();
  await page.getByRole('button',{name:'Skip Assigning Labels',exact:true}).click();
  await expect(page.locator('.start-exp-btn')).toBeEnabled();
  expect(world.writes().some(c=>c.body?.updates?.active_exp===true)).toBe(false);
});

test('label removal remains in Assign and does not silently finish Labels',async({page,context,world})=>{
  Object.assign(world.sensors.find(s=>s.exp_name===PENDING),{location:'PENDING-ROW',names_reviewed:true,label:['REMOVE_ME']});
  await enterPending(page,context,world);
  await page.locator('[data-tour="setup-labels"]').click();
  const modal=page.locator('.labels-management-modal');
  await modal.getByRole('button',{name:/^(All|Select All)$/i}).click();
  await modal.getByPlaceholder('e.g. ZONE_A').fill('REMOVE_ME');
  await modal.getByRole('button',{name:'Remove Label',exact:true}).click();
  await expect(modal.locator('.modal-tab-btn.active')).toHaveText('Assign');
  await expect(modal).toBeVisible();
  await expect(modal.getByRole('button',{name:'Complete Labels',exact:true})).toBeDisabled();
});

test('summary start becomes disabled when fresh metadata invalidates a required check',async({page,context,world})=>{
  const row=world.sensors.find(s=>s.exp_name===PENDING);
  Object.assign(row,{location:'READY-ROW',names_reviewed:true,coordinates:{x:1,y:2,z:3},label:['READY'],alert_message:'Existing synthetic alert'});
  await enterPending(page,context,world);
  await page.locator('.start-exp-btn').click();
  const confirm=page.locator('.start-summary-modal').getByRole('button',{name:'Start EXP',exact:true});
  await expect(confirm).toBeEnabled();
  row.location='';row.names_reviewed=false;
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await expect(confirm).toBeDisabled();
  await expect(page.locator('.start-exp-btn')).toBeDisabled();
  expect(world.writes()).toEqual([]);
});

test('END EXP backend failure is visible and leaves synthetic sensors unmodified',async({page,context,world})=>{
  await openFixture(page,context,world,{tab:LIVE});
  await (await settings(page)).getByRole('button',{name:'END EXP',exact:true}).click();
  const modal=page.locator('.experiment-management-modal');
  await modal.getByLabel('Name of EXP',{exact:true}).fill(LIVE);
  await modal.getByLabel('Confirm Name',{exact:true}).fill(LIVE);
  world.fail('/FS/sensor/update-metadata',503,20);
  world.fail('/FS/sensor/delete',503,20);
  await page.getByRole('button',{name:'Confirm End',exact:true}).click();
  await expect(page.locator('.notice-modal')).toContainText(/failure|failed|did not confirm|did not clear/i);
  expect(world.sensors.filter(s=>s.exp_name===LIVE)).toHaveLength(2);
});

test('sensor edit cancellation writes nothing and explicit Save preserves metadata routing',async({page,context,world})=>{
  await openFixture(page,context,world,{tab:PENDING});
  const card=page.locator('.card').filter({hasText:'fixture-pending-a'});
  await card.click(); await page.getByRole('button',{name:'Edit',exact:true}).click();
  const modal=page.locator('.sensor-details-modal');
  await modal.locator('.sensor-edit-header input').fill('CANCELLED-NAME');
  await modal.locator('.close-modal').click(); expect(world.writes()).toEqual([]);
  await card.click(); await page.getByRole('button',{name:'Edit',exact:true}).click();
  await modal.locator('.sensor-edit-header input').fill('SAVED-NAME');
  await modal.getByRole('button',{name:'Save',exact:true}).click();
  await expect.poll(()=>world.sensors.find(s=>s.lla==='fixture-pending-a').location).toBe('SAVED-NAME');
});

test('initial metadata failure does not freeze an uninitialized tutorial and can recover',async({page,context,world})=>{
  world.fail('/GCP-FS/v2/metadata/sensors',503,20);
  await openFixture(page,context,world,{seenDashboard:false});
  await expect.poll(()=>world.calls.filter(c=>c.path.endsWith('/metadata/sensors')).length).toBeGreaterThan(0);
  await expect(page.locator('.tourRoot')).toHaveCount(0);
  world.failures.clear();
  await dismissNotice(page);
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('.tourRoot')).toHaveAccessibleName('Welcome to Reggie');
  await page.keyboard.press('Escape');
  expect(world.writes()).toEqual([]);
});

test('systems without a valid Pi lease API still show their first guide after loading',async({page,context,world})=>{
  world.sensors=[];world.experiments=[];
  await openFixture(page,context,world,{seenDashboard:false,grants:[{email:EMAIL,owner:OWNER,mac_address:'legacy-system-id',role:'admin',experiment:'*',device_name:'Synthetic legacy system'}]});
  await expect(page.locator('.tourRoot')).toHaveAccessibleName('Welcome to Reggie');
  await expect(page.locator('[aria-label="Pi LIVE viewing"]')).toContainText('valid device MAC');
  await page.keyboard.press('Escape');
  expect(world.calls.some(c=>c.path==='/GCP-FS/device')).toBe(false);
});

test('generated CSV blob has original schema even if host download policy cancels saving',async({page,context,world},info)=>{
  await openFixture(page,context,world,{tab:LIVE});
  await page.evaluate(()=>{const create=URL.createObjectURL.bind(URL);URL.createObjectURL=blob=>{window.__syntheticCsvText=blob.text();return create(blob);};});
  const event=page.waitForEvent('download');
  await page.getByRole('button',{name:'Download data',exact:true}).click();
  const download=await event;
  const text=await page.evaluate(()=>window.__syntheticCsvText);
  for(const field of ['LLA','Location','Exp_name','Exp_location','Coordinate_X','Coordinate_Y','Coordinate_Z']) expect(text.split(/\r?\n/)[0]).toContain(field);
  expect(text).toContain('fixture-live-a');expect(text).toContain('fixture-live-b');
  expect(text).not.toContain('fixture-spare-a');expect(text).not.toContain('fixture-pending-a');
  expect(download.suggestedFilename()).toBe('FIXTURE_LIVE_sensor_template.csv');
  await info.attach('generated-synthetic-csv',{contentType:'text/csv',body:text});
  expect(world.writes()).toEqual([]);
});
