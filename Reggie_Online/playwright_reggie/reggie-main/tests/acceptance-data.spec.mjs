import fs from 'node:fs/promises';
import { test, expect, openFixture, selectTab, settings, dismissNotice, LIVE, PENDING, OWNER, MAC } from '../acceptance/fixtures.mjs';

async function downloadCsv(page,info) {
  const pending=page.waitForEvent('download');
  await page.getByRole('button',{name:'Download data',exact:true}).click();
  const download=await pending;
  const file=info.outputPath('synthetic-sensor-template.csv');
  await download.saveAs(file);
  const text=await fs.readFile(file,'utf8');
  await info.attach('synthetic CSV template',{path:file,contentType:'text/csv'});
  return text;
}

function fixtureCsv(world) {
  const header='LLA,Location,Exp_name,Exp_location,Coordinate_X,Coordinate_Y,Coordinate_Z';
  return [header,...world.sensors.filter(s=>s.exp_name===LIVE).map(s=>[s.lla,s.location,s.exp_name,s.exp_location,s.coordinates.x??'',s.coordinates.y??'',s.coordinates.z??''].join(','))].join('\n');
}

test('CSV download preserves original headers and contains only selected experiment sensors',async({page,context,world},info)=>{
  await openFixture(page,context,world,{tab:LIVE});
  const text=await downloadCsv(page,info);
  for(const column of ['LLA','Location','Exp_name','Exp_location','Coordinate_X','Coordinate_Y','Coordinate_Z']) expect(text.split(/\r?\n/)[0]).toContain(column);
  expect(text).toContain('fixture-live-a'); expect(text).toContain('fixture-live-b');
  expect(text).not.toContain('fixture-spare-a'); expect(text).not.toContain('fixture-pending-a');
  expect(world.writes()).toEqual([]);
});

test('valid CSV upload changes synthetic metadata through the existing contract',async({page,context,world},info)=>{
  await openFixture(page,context,world,{tab:LIVE});
  const text=fixtureCsv(world).replace('ROW-1','CSV-ROW-1');
  await page.locator('input[type="file"]').setInputFiles({name:'synthetic-valid.csv',mimeType:'text/csv',buffer:Buffer.from(text)});
  await expect.poll(()=>world.writes().filter(c=>c.path==='/FS/sensor/update-metadata').length).toBe(2);
  await dismissNotice(page);
  expect(world.sensors.find(s=>s.lla==='fixture-live-a').location).toBe('CSV-ROW-1');
  expect(world.sensors.find(s=>s.lla==='fixture-live-a').active_exp).toBe(true);
});

test('invalid CSV opens correction editor, blocks writes, and can be cancelled',async({page,context,world})=>{
  await openFixture(page,context,world,{tab:LIVE});
  await page.locator('input[type="file"]').setInputFiles({name:'synthetic-invalid.csv',mimeType:'text/csv',buffer:Buffer.from('LLA,Location\nwrong-id,ROW-1\n')});
  await expect(page.getByRole('heading',{name:'CSV needs correction',exact:true})).toBeVisible();
  await expect(page.locator('.csv-editor-error')).toBeVisible();
  expect(world.writes()).toEqual([]);
  await page.locator('.csv-editor-modal').getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(page.locator('.csv-editor-modal')).toHaveCount(0);
  expect(world.writes()).toEqual([]);
});

test('CSV duplicate locations can be corrected before continuing upload',async({page,context,world},info)=>{
  await openFixture(page,context,world,{tab:LIVE});
  const text=fixtureCsv(world).replace('ROW-2','ROW-1');
  await page.locator('input[type="file"]').setInputFiles({name:'synthetic-duplicate.csv',mimeType:'text/csv',buffer:Buffer.from(text)});
  await expect(page.locator('.csv-editor-modal')).toBeVisible();
  expect(world.writes()).toEqual([]);
  await page.getByRole('textbox',{name:'Row 3, Location',exact:true}).fill('CSV-CORRECTED-ROW');
  await page.locator('.csv-editor-modal').getByRole('button',{name:'Continue',exact:true}).click();
  await expect.poll(()=>world.writes().length).toBeGreaterThan(0);
  await expect(page.locator('.csv-editor-modal')).toHaveCount(0);
});

test('replacement is unavailable while PENDING and LIVE replacement can be cancelled',async({page,context,world})=>{
  await openFixture(page,context,world,{tab:PENDING});
  await page.locator('.card').filter({hasText:'fixture-pending-a'}).click();
  await expect(page.getByRole('button',{name:'Swap / Switch Sensor',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Remove from Experiment',exact:true})).toBeVisible();
  await page.locator('.sensor-details-modal .close-modal').click();
  await selectTab(page,LIVE);
  await page.locator('.card').filter({hasText:'fixture-live-a'}).click();
  await page.getByRole('button',{name:'Swap / Switch Sensor',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Swap Sensor Unit',exact:true})).toBeVisible();
  await page.locator('.modal-content').filter({has:page.getByRole('heading',{name:'Swap Sensor Unit',exact:true})}).locator('.experiment-modal-close').click();
  expect(world.writes()).toEqual([]);
});

test('unassigned sensor deletion requires explicit confirmation and uses only synthetic identity',async({page,context,world})=>{
  await openFixture(page,context,world);
  await (await settings(page)).getByRole('button',{name:'DELETE SENSORS',exact:true}).click();
  const card=page.locator('.card').filter({hasText:'fixture-spare-a'});
  await card.locator('.card-delete-button').click();
  await expect(page.getByRole('heading',{name:'Delete Sensor?',exact:true})).toBeVisible();
  expect(world.writes()).toEqual([]);
  await page.getByRole('button',{name:'Delete Sensor',exact:true}).click();
  await expect.poll(()=>world.sensors.some(s=>s.lla==='fixture-spare-a')).toBe(false);
  expect(world.writes().find(c=>c.path==='/FS/sensor/delete').body).toEqual({hostname:OWNER,mac_address:MAC,lla:'fixture-spare-a'});
});

test('3D map renders original coordinate data and closes without metadata changes',async({page,context,world})=>{
  await openFixture(page,context,world,{tab:LIVE});
  await (await settings(page)).getByRole('button',{name:'3D MAP VIEW',exact:true}).click();
  await expect(page.getByRole('button',{name:'Close map',exact:true})).toBeVisible();
  await expect(page.locator('.sensor-map-canvas-host canvas')).toBeVisible();
  await page.getByRole('button',{name:'Close map',exact:true}).click();
  await expect(page.locator('.sensor-map-canvas-host')).toHaveCount(0);
  expect(world.writes()).toEqual([]);
});

test('scoped synthetic Ping opens feedback while foreign-device Ping is ignored',async({page,context,world})=>{
  await openFixture(page,context,world,{tab:LIVE});
  await expect.poll(()=>world.sockets.length).toBeGreaterThan(0);
  const socket=world.sockets.at(-1);
  socket.send(JSON.stringify({type:'PING',owner:'foreign-fixture',mac_address:MAC,lla:'fixture-live-a'}));
  await expect(page.locator('.ping-toast')).toHaveCount(0);
  socket.send(JSON.stringify({type:'PING',owner:OWNER,mac_address:MAC,lla:'fixture-live-a'}));
  await expect(page.locator('.ping-toast')).toContainText('ROW-1');
  expect(world.writes()).toEqual([]);
});

test('normal closed-tutorial polling displays fresh metadata without freezing',async({page,context,world})=>{
  await openFixture(page,context,world);
  const before=world.metadataReads;
  world.sensors[0].location='LIVE POLL UPDATE';
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(()=>world.metadataReads).toBeGreaterThan(before);
  await expect(page.locator('.card').filter({hasText:'LIVE POLL UPDATE'})).toHaveCount(1);
  await expect(page.locator('.tourRoot')).toHaveCount(0);
  expect(world.writes()).toEqual([]);
});

test('browser title favicon and defensive Indefinite styling retain approved branding',async({page,context,world})=>{
  await page.goto('/');
  await expect(page).toHaveTitle('reggie.field4d');
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href','/logo.png');
  await expect(page.locator('.local-version-badge')).toHaveText('Local v1.1.10');
  await openFixture(page,context,world);
  const color=await page.evaluate(()=>{
    for(const sheet of document.styleSheets) for(const rule of sheet.cssRules)
      if(rule.selectorText==='.status-pill.indefinite') return rule.style.color;
  });
  expect(color).toBe('rgb(75, 85, 99)');
});
