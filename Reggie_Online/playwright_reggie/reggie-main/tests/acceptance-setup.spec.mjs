import { test, expect, openFixture, enterPending, saveLocations, completeWithSkips, createExperiment, selectTab, settings, dismissNotice, makeSensor, LIVE, PENDING } from '../acceptance/fixtures.mjs';

for (let mask=0;mask<16;mask++) {
  test('START EXP four-step readiness combination '+mask.toString(2).padStart(4,'0'), async ({page,context,world})=>{
    const sensor=world.sensors.find(s=>s.exp_name===PENDING);
    Object.assign(sensor,{location:mask&1?'PENDING-LOCATION':'',names_reviewed:Boolean(mask&1),
      coordinates:mask&2?{x:1,y:1,z:1}:{x:null,y:null,z:null},
      alert_message:mask&4?'Synthetic existing alert':'',label:mask&8?['TEST']:[]});
    await enterPending(page,context,world);
    const ready=mask===15;
    await expect(page.locator('.start-exp-btn')).toBeVisible();
    if (ready) await expect(page.locator('.start-exp-btn')).toBeEnabled(); else await expect(page.locator('.start-exp-btn')).toBeDisabled();
    const menu=await settings(page), start=menu.getByRole('button',{name:'START EXP',exact:true});
    await expect(start).toBeVisible();
    if (ready) await expect(start).toBeEnabled(); else await expect(start).toBeDisabled();
    const alerts=page.locator('[data-tour="setup-alerts"]');
    await expect(alerts).toHaveText('AlertsCOMING SOON');
    await expect(alerts).toBeDisabled(); await expect(alerts).not.toHaveClass(/done/);
    await expect(alerts.locator('.chk-icon')).toHaveCount(0);
    await expect(page.locator('.setup-checklist .setup-modal-skip-button')).toHaveCount(0);
    expect(world.writes()).toEqual([]);
  });
}

test('Save and explicit SKIP progress through setup without auto-starting',async({page,context,world})=>{
  await enterPending(page,context,world);
  await saveLocations(page);
  await expect(page.getByRole('heading',{name:'Assign Coordinates',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Skip Assigning Coordinates',exact:true}).click();
  await expect(page.locator('.setup-coming-soon-modal')).toBeVisible();
  await expect(page.locator('.setup-coming-soon-modal .settingsPrimaryButton')).toBeDisabled();
  await expect(page.locator('.start-exp-btn')).toBeDisabled();
  expect(world.writes().some(c=>c.body?.updates?.active_exp===true)).toBe(false);
  await page.locator('.setup-coming-soon-modal').getByRole('button',{name:'SKIP',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Labels Management',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Skip Assigning Labels',exact:true}).click();
  await expect(page.locator('.labels-management-modal')).toHaveCount(0);
  await expect(page.locator('.start-exp-btn')).toBeEnabled();
  await expect(page.locator('[data-tour="setup-alerts"]')).not.toHaveClass(/done/);
  await expect(page.locator('[data-tour="setup-alerts"] .chk-icon')).toHaveCount(0);
  await expect(page.locator('.setup-checklist .done')).toHaveCount(3);
  expect(world.writes().filter(c=>c.body?.updates?.active_exp===true)).toEqual([]);
});

test('Alerts sidebar matches Settings neutral colors before and after completion',async({page,context,world})=>{
  await enterPending(page,context,world);
  const menu=await settings(page), settingsAlerts=menu.getByRole('button',{name:'ALERTS',exact:true});
  const sidebar=page.locator('[data-tour="setup-alerts"]');
  const style=el=>({color:getComputedStyle(el).color,background:getComputedStyle(el).backgroundColor});
  expect(await sidebar.evaluate(style)).toEqual(await settingsAlerts.evaluate(style));
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await completeWithSkips(page);
  expect(await sidebar.evaluate(style)).toEqual({color:'rgb(80, 90, 96)',background:'rgb(245, 247, 247)'});
  await expect(sidebar).toBeDisabled(); await expect(sidebar.locator('.chk-icon')).toHaveCount(0);
});

test('assignment All prompts heartbeat, deselection stops it, and success clears selection',async({page,context,world})=>{
  await enterPending(page,context,world);
  const assignment=page.locator('[data-tour="assign-sensors"]');
  await assignment.getByRole('button',{name:'All',exact:true}).click();
  const assign=assignment.getByRole('button',{name:/^Assign Selected/});
  await expect(assign).toHaveClass(/assignment-heartbeat/);
  await assignment.getByRole('button',{name:/^(Clear|None)$/i}).click();
  await expect(assign).not.toHaveClass(/assignment-heartbeat/);
  await assignment.getByRole('button',{name:'All',exact:true}).click();
  await assign.click();
  await expect(assignment.locator('.card')).toHaveCount(0);
  await expect(page.locator('.assignment-heartbeat')).toHaveCount(0);
  expect(world.writes().filter(c=>c.path==='/FS/sensor/update-metadata')).toHaveLength(2);
  expect(world.sensors.filter(s=>s.exp_name===PENDING)).toHaveLength(3);
});

test('assignment heartbeat respects reduced motion and preserves failed selection',async({page,context,world})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await enterPending(page,context,world);
  const assignment=page.locator('[data-tour="assign-sensors"]');
  await assignment.getByRole('button',{name:'All',exact:true}).click();
  const assign=assignment.getByRole('button',{name:/^Assign Selected/});
  expect(await assign.evaluate(el=>getComputedStyle(el).animationName)).toBe('none');
  world.fail('/FS/sensor/update-metadata',500,2);
  await assign.click();
  await expect(page.locator('.notice-modal')).toContainText('Failed to assign');
  await dismissNotice(page);
  await expect(assignment.locator('.assignable-selected')).toHaveCount(2);
  await expect(assign).toBeEnabled();
});

test('failed Locations save stays in place without opening the next section',async({page,context,world})=>{
  await enterPending(page,context,world);
  world.fail('/FS/sensor/update-metadata',500);
  await saveLocations(page);
  await expect(page.locator('.notice-modal')).toContainText('Failed to save the sensor locations');
  await dismissNotice(page);
  await expect(page.getByRole('heading',{name:'Assign Locations',exact:true})).toBeVisible();
  await expect(page.locator('.coordinates-management-modal')).toHaveCount(0);
  await expect(page.locator('.start-exp-btn')).toBeDisabled();
});

test('partial coordinate input is rejected and empty save never silently skips',async({page,context,world})=>{
  await enterPending(page,context,world);
  await page.locator('[data-tour="setup-coords"]').click();
  const fields=page.locator('.coordinates-management-modal .coordInput');
  await fields.nth(0).fill('1');
  await page.getByRole('button',{name:'Save Coordinates',exact:true}).click();
  await expect(page.locator('.notice-modal')).toContainText('X, Y, and Z together');
  expect(world.writes()).toHaveLength(0); await dismissNotice(page);
  await fields.nth(0).fill('');
  await page.getByRole('button',{name:'Save Coordinates',exact:true}).click();
  await expect(page.locator('.notice-modal')).toContainText('Missing coordinates');
  await dismissNotice(page);
  await expect(page.getByRole('heading',{name:'Assign Coordinates',exact:true})).toBeVisible();
  await expect(page.locator('.setup-coming-soon-modal')).toHaveCount(0);
  await expect(page.locator('.start-exp-btn')).toBeDisabled();
});

test('valid Coordinates Save opens Alerts only after success',async({page,context,world})=>{
  await enterPending(page,context,world);
  await saveLocations(page);
  const fields=page.locator('.coordinates-management-modal .coordInput');
  for(let i=0;i<3;i++) await fields.nth(i).fill(String(i+1));
  await page.getByRole('button',{name:'Save Coordinates',exact:true}).click();
  await expect(page.locator('.setup-coming-soon-modal')).toBeVisible();
  await expect(page.locator('.coordinates-management-modal')).toHaveCount(0);
  const writes=world.writes().filter(c=>c.body?.updates?.coordinates);
  expect(writes.at(-1).body.updates.coordinates).toEqual({x:1,y:2,z:3});
});

test('individual label saves remain in Assign until explicit Complete Labels',async({page,context,world})=>{
  const sensor=world.sensors.find(s=>s.exp_name===PENDING);
  Object.assign(sensor,{location:'PENDING-LOCATION',names_reviewed:true,coordinates:{x:1,y:2,z:3},alert_message:'Synthetic existing alert'});
  await enterPending(page,context,world);
  await page.locator('[data-tour="setup-labels"]').click();
  const modal=page.locator('.labels-management-modal');
  await modal.getByRole('button',{name:/^(All|Select All)$/i}).click();
  await modal.getByPlaceholder('e.g. ZONE_A').fill('TEST_GROUP');
  await modal.getByRole('button',{name:'Assign Label',exact:true}).click();
  await expect(modal.locator('.modal-tab-btn.active')).toHaveText('Assign');
  await expect(modal).toBeVisible();
  await expect(modal.getByRole('button',{name:'Complete Labels',exact:true})).toBeEnabled();
  expect(world.writes().some(c=>c.body?.updates?.active_exp===true)).toBe(false);
  await modal.getByRole('button',{name:'Complete Labels',exact:true}).click();
  await expect(modal).toHaveCount(0);
  await expect(page.locator('.start-exp-btn')).toBeEnabled();
});

test('finishing Labels returns to the earlier incomplete Locations requirement',async({page,context,world})=>{
  await enterPending(page,context,world);
  await page.locator('[data-tour="setup-labels"]').click();
  await page.getByRole('button',{name:'Skip Assigning Labels',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Assign Locations',exact:true})).toBeVisible();
  await expect(page.locator('.start-exp-btn')).toBeDisabled();
  expect(world.writes()).toEqual([]);
});

test('START EXP summary requires explicit confirmation and keeps existing payload contract',async({page,context,world})=>{
  await enterPending(page,context,world); await completeWithSkips(page);
  const before=world.writes().length;
  await page.locator('.start-exp-btn').click(); await dismissNotice(page);
  const summary=page.locator('.start-summary-modal');
  await expect(summary).toBeVisible();
  expect(world.writes()).toHaveLength(before);
  await summary.getByRole('button',{name:'Start EXP',exact:true}).click();
  await expect(page.locator('.header-exp-tab.active')).toContainText('LIVE');
  await expect(page.locator('.setup-checklist')).toHaveCount(0);
  const started=world.writes().filter(c=>c.body?.updates?.active_exp===true);
  expect(started).toHaveLength(1);
  expect(Object.keys(started[0].body).sort()).toEqual(['hostname','lla','mac_address','updates']);
  expect(started[0].body.updates.exp_started_at).toMatch(/T.*Z$/);
});

test('START EXP failure leaves the experiment pending and retryable',async({page,context,world})=>{
  await enterPending(page,context,world); await completeWithSkips(page);
  await page.locator('.start-exp-btn').click(); await dismissNotice(page);
  world.fail('/FS/sensor/update-metadata',500);
  await page.getByRole('button',{name:'Start EXP',exact:true}).click();
  await expect(page.locator('.notice-modal')).toContainText(/did not confirm updates|Failed to start/i);
  await dismissNotice(page);
  await expect(page.locator('.header-exp-tab.active')).toContainText('PENDING');
});

test('END EXP is red directly below DELETE SENSORS and preserves typed confirmation',async({page,context,world})=>{
  await openFixture(page,context,world,{tab:LIVE});
  const menu=await settings(page), end=menu.getByRole('button',{name:'END EXP',exact:true});
  expect(await end.evaluate(el=>el.previousElementSibling?.textContent?.trim())).toBe('DELETE SENSORS');
  await expect(end).toHaveCSS('color','rgb(185, 28, 28)');
  await end.click();
  const modal=page.locator('.experiment-management-modal');
  await expect(page.getByRole('heading',{name:'End Current Experiment',exact:true})).toBeVisible();
  const confirm=page.getByRole('button',{name:'Confirm End',exact:true});
  await expect(confirm).toBeDisabled();
  await modal.getByLabel('Name of EXP',{exact:true}).fill(LIVE);
  await modal.getByLabel('Confirm Name',{exact:true}).fill('wrong');
  await expect(confirm).toBeDisabled();
  await modal.getByLabel('Confirm Name',{exact:true}).fill(LIVE);
  await expect(confirm).toBeEnabled();
  expect(world.writes()).toEqual([]);
  await modal.locator('.experiment-modal-close').click();
  await expect(modal).toHaveCount(0); expect(world.writes()).toEqual([]);
});

test('confirmed END EXP writes only synthetic lifecycle metadata',async({page,context,world})=>{
  await openFixture(page,context,world,{tab:LIVE});
  await (await settings(page)).getByRole('button',{name:'END EXP',exact:true}).click();
  const modal=page.locator('.experiment-management-modal');
  await modal.getByLabel('Name of EXP',{exact:true}).fill(LIVE);
  await modal.getByLabel('Confirm Name',{exact:true}).fill(LIVE);
  await page.getByRole('button',{name:'Confirm End',exact:true}).click();
  await expect(page.getByRole('heading',{name:'End Current Experiment',exact:true})).toHaveCount(0);
  await expect.poll(()=>world.sensors.filter(s=>s.exp_name===LIVE).length).toBe(0);
  await expect.poll(()=>world.writes().filter(c=>c.path==='/FS/sensor/register').length).toBe(2);
  expect(world.writes().filter(c=>c.path==='/FS/sensor/delete')).toHaveLength(2);
  await expect(page.locator('.notice-modal')).toHaveCount(0);
  for (const lla of ['fixture-live-a','fixture-live-b']) {
    expect(world.sensors.find(s=>s.lla===lla)).toMatchObject({exp_name:'',location:'',active_exp:false,label:[]});
  }
});

test('empty pending experiment cannot START even with optional setup skipped',async({page,context,world})=>{
  world.sensors=world.sensors.filter(s=>s.exp_name!==PENDING);
  await enterPending(page,context,world);
  await expect(page.locator('.start-exp-btn')).toBeDisabled();
  const menu=await settings(page);
  await expect(menu.getByRole('button',{name:'START EXP',exact:true})).toBeDisabled();
  expect(world.writes()).toEqual([]);
});
