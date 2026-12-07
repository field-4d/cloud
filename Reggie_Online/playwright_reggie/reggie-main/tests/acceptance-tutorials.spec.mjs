import { test, expect, openFixture, selectTab, replay, finishGuide, createExperiment, makeSensor, LIVE, PENDING, DASHBOARD_KEY, EXPERIMENT_KEY } from '../acceptance/fixtures.mjs';

test('Dashboard guide opens explanatory menus without closing them on navigation',async({page,context,world},info)=>{
  await openFixture(page,context,world,{seenDashboard:false});
  const dialog=page.locator('.tourRoot');
  const titles=await finishGuide(page,async(title)=>{
    await expect(dialog.locator('input')).toHaveCount(0);
    if(title==='Sort the sensor cards') await expect(page.locator('[data-tour="main-sort-menu"]')).toHaveClass(/open/);
    if(title==='Filter by activity') {
      await expect(page.locator('[data-tour="main-filter-menu"]')).toHaveClass(/open/);
      await expect(page.locator('.filter-panel.active .filter-status-dot')).toHaveCount(5);
      await dialog.getByRole('button',{name:'Back',exact:true}).click();
      await expect(page.locator('[data-tour="main-sort-menu"]')).toHaveClass(/open/);
      await dialog.getByRole('button',{name:'Next',exact:true}).click();
      await expect(page.locator('[data-tour="main-filter-menu"]')).toHaveClass(/open/);
    }
    if(title==='Filter by labels') await expect(page.locator('.filter-tab.active')).toHaveText('Label');
    if(['Settings','Experiment settings','More Settings actions'].includes(title)) await expect(page.locator('[data-tour="main-settings-menu"]')).toHaveClass(/open/);
    const box=await dialog.locator('.tourCard').boundingBox();
    const viewport=page.viewportSize();
    expect(box.x).toBeGreaterThanOrEqual(15); expect(box.y).toBeGreaterThanOrEqual(15);
    expect(box.x+box.width).toBeLessThanOrEqual(viewport.width-15);
    expect(box.y+box.height).toBeLessThanOrEqual(viewport.height-15);
  });
  expect(titles).toHaveLength(20);
  expect(await page.evaluate(k=>localStorage.getItem(k),DASHBOARD_KEY)).toBe('1');
  expect(world.writes()).toEqual([]);
  await info.attach('dashboard-step-order.json',{contentType:'application/json',body:JSON.stringify(titles,null,2)});
});

for (const exit of ['Skip','Escape','Finish']) {
  test('tutorial '+exit+' immediately restores latest background inventory',async({page,context,world},info)=>{
    await openFixture(page,context,world);
    await replay(page);
    const initial=await page.locator('.header-sensor-count').innerText();
    const reads=world.metadataReads;
    world.sensors[0].location='UPDATED WHILE TUTORIAL OPEN';
    world.sensors.push(makeSensor('fixture-arrived-during-tour',LIVE,'NEW LIVE LOCATION'));
    world.temperature=31.5;
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await expect.poll(()=>world.metadataReads).toBeGreaterThan(reads);
    // Wait for the fulfilled metadata body to reach live React state, without closing the guide.
    await page.waitForTimeout(150);
    await expect(page.locator('.card')).toHaveCount(5);
    await expect(page.locator('.header-sensor-count')).toHaveText(initial);
    await expect(page.locator('.card').filter({hasText:'UPDATED WHILE TUTORIAL OPEN'})).toHaveCount(0);
    const readsAtExit=world.metadataReads;
    if(exit==='Escape') await page.keyboard.press('Escape');
    else if(exit==='Finish') await finishGuide(page);
    else await page.locator('.tourRoot').getByRole('button',{name:'Skip',exact:true}).click();
    await expect(page.locator('.tourRoot')).toHaveCount(0);
    await expect(page.locator('.card')).toHaveCount(6,{timeout:1500});
    await expect(page.locator('.card').filter({hasText:'UPDATED WHILE TUTORIAL OPEN'})).toHaveCount(1);
    expect(world.metadataReads).toBe(readsAtExit);
    expect(world.writes()).toEqual([]);
    await info.attach('freeze-and-immediate-release.json',{contentType:'application/json',body:JSON.stringify({initialCards:5,restoredCards:6,readsBefore:reads,readsAtExit,readsAfter:world.metadataReads,exit},null,2)});
  });
}

test('guide waits for initial metadata and Pi LIVE then freezes a settled screen',async({page,context,world})=>{
  const releaseMetadata=world.hold('/GCP-FS/v2/metadata/sensors');
  const releaseLease=world.hold('/GCP-FS/device');
  await openFixture(page,context,world,{seenDashboard:false});
  await expect(page.locator('.tourRoot')).toHaveCount(0);
  await expect(page.locator('[aria-label="Pi LIVE viewing"]')).toContainText('Reading device lease');
  releaseMetadata();
  await expect(page.locator('.card')).toHaveCount(5);
  await expect(page.locator('.tourRoot')).toHaveCount(0);
  releaseLease();
  await expect(page.locator('.tourRoot')).toHaveAccessibleName('Welcome to Reggie');
  await expect(page.locator('[aria-label="Pi LIVE viewing"]')).not.toContainText('Reading device lease');
  await page.locator('.tourRoot').getByRole('button',{name:'Skip',exact:true}).click();
  expect(world.writes()).toEqual([]);
});

test('failed snapshots and Pi LIVE settle before an explanatory guide starts',async({page,context,world})=>{
  world.fail('/GCP-FS/v2/last-package',503,20);
  world.fail('/GCP-FS/device',503);
  await openFixture(page,context,world,{seenDashboard:false});
  await expect(page.locator('.tourRoot')).toHaveAccessibleName('Welcome to Reggie');
  await expect(page.locator('[aria-label="Pi LIVE viewing"]')).toContainText('Pi LIVE request failed');
  await expect(page.locator('[aria-label="Pi LIVE viewing"]')).not.toContainText('Reading device lease');
  await page.locator('.tourRoot').getByRole('button',{name:'Skip',exact:true}).click();
});

test('empty successful metadata results still permit a navigable Dashboard guide',async({page,context,world})=>{
  world.sensors=[]; world.experiments=[];
  await openFixture(page,context,world,{seenDashboard:false});
  await expect(page.locator('.tourRoot')).toHaveAccessibleName('Welcome to Reggie');
  await finishGuide(page);
  await expect(page.locator('.card')).toHaveCount(0);
  expect(world.writes()).toEqual([]);
});

test('replay waits for current-tab loading rather than capturing the previous tab',async({page,context,world})=>{
  await openFixture(page,context,world);
  const release=world.hold('/GCP-FS/v2/metadata/sensors');
  await selectTab(page,'INDEFINITE');
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await page.getByRole('button',{name:'View tutorial',exact:true}).click();
  await expect(page.locator('.tourRoot')).toHaveCount(0);
  release();
  await expect(page.locator('.tourRoot')).toHaveAccessibleName('Welcome to Reggie');
  await expect(page.locator('.card')).toHaveCount(2);
  await page.keyboard.press('Escape');
});

test('New EXP guide never configures sensors and remains independent of Dashboard completion',async({page,context,world},info)=>{
  await openFixture(page,context,world,{seenExperiment:false});
  await createExperiment(page,'GUIDED SYNTHETIC EXP');
  await expect(page.locator('.tourRoot')).toHaveAccessibleName('Prepare your new experiment');
  const titles=await finishGuide(page,async title=>{
    await expect(page.locator('.tourRoot input')).toHaveCount(0);
    if(title==='3. Alerts') await expect(page.locator('[data-tour="setup-alerts"]')).toBeDisabled();
    if(title==='Review before Start EXP') await expect(page.locator('.start-exp-btn')).toBeDisabled();
  });
  expect(titles).toHaveLength(9);
  expect(await page.evaluate(k=>localStorage.getItem(k),EXPERIMENT_KEY)).toBe('1');
  expect(await page.evaluate(k=>localStorage.getItem(k),DASHBOARD_KEY)).toBe('1');
  await expect(page.locator('.header-exp-tab.active')).toContainText('PENDING');
  expect(world.writes()).toEqual([]);
  await replay(page);
  await expect(page.locator('.tourRoot')).toHaveAccessibleName('Prepare your new experiment');
  await page.keyboard.press('Escape');
  await info.attach('new-exp-step-order.json',{contentType:'application/json',body:JSON.stringify(titles,null,2)});
});

test('Spotlight and focus remain correct after scroll and viewport changes',async({page,context,world})=>{
  await openFixture(page,context,world);
  await replay(page);
  const dialog=page.locator('.tourRoot');
  await dialog.getByRole('button',{name:'Next',exact:true}).click();
  for(const viewport of [{width:320,height:568},{width:844,height:390},{width:1440,height:900}]) {
    await page.setViewportSize(viewport);
    await expect.poll(()=>dialog.locator('.tourCard').evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=15&&r.top>=15&&r.right<=innerWidth-15&&r.bottom<=innerHeight-15;})).toBe(true);
    await expect(dialog.locator('.tourHighlight')).toHaveCount(1);
    for(let i=0;i<4;i++) {
      await page.keyboard.press('Tab');
      expect(await dialog.evaluate(el=>el.contains(document.activeElement))).toBe(true);
    }
    await page.evaluate(()=>window.scrollBy(0,120));
  }
  await page.keyboard.press('Escape');
  expect(world.writes()).toEqual([]);
});

test('Pi LIVE clock stays visually frozen in the tutorial while its lease remains live',async({page,context,world})=>{
  await openFixture(page,context,world);
  const toolbar=page.locator('[aria-label="Pi LIVE viewing"]');
  await toolbar.getByRole('button',{name:'Start LIVE',exact:true}).click();
  await expect(toolbar.getByRole('button',{name:'Extend LIVE',exact:true})).toBeVisible();
  const writesBefore=world.writes().length;
  await replay(page);
  const frozen=await toolbar.innerText();
  await page.waitForTimeout(2200);
  expect(await toolbar.innerText()).toBe(frozen);
  await page.keyboard.press('Escape');
  await expect.poll(()=>toolbar.innerText()).not.toBe(frozen);
  expect(world.writes()).toHaveLength(writesBefore);
});
