import { test as base, expect } from '@playwright/test';

export const ORIGIN = 'http://127.0.0.1:5199';
export const EMAIL = 'researcher@example.invalid';
export const SYSTEM_NAME = 'Development-Testing (Faculta)';
export const OWNER = 'fixture-owner';
export const MAC = 'aabbccddeeff';
export const LIVE = 'FIXTURE LIVE';
export const PENDING = 'FIXTURE PENDING';
export const DASHBOARD_KEY = 'field4d_dashboard_tutorial_seen_v1';
export const EXPERIMENT_KEY = 'field4d_experiment_tutorial_seen_v1';

export function makeSensor(lla, exp_name, location, overrides = {}) {
  return { owner: OWNER, mac_address: MAC, lla, exp_name, location, exp_location: 'SYNTHETIC GREENHOUSE',
    active_exp: exp_name === LIVE, exp_status: exp_name === LIVE ? 'LIVE' : exp_name ? 'PENDING' : '',
    exp_started_at: exp_name === LIVE ? '2026-12-01T10:00:00Z' : null,
    names_reviewed: Boolean(location), coordinates: { x: null, y: null, z: null }, label: [], label_options: [],
    frequency: 60, last_seen: new Date().toISOString(),
    last_package: { hdc_temp: 23.45, hdc_humidity: 61.25, light: 543, battery: 3876 }, ...overrides };
}

export class SyntheticWorld {
  constructor() {
    this.sensors = [
      makeSensor('fixture-live-a', LIVE, 'ROW-1', { coordinates: { x: 1, y: 2, z: 3 }, label: ['NORTH', ...Array.from({length:30}, (_, i) => 'ZONE-' + String(i+1).padStart(2,'0'))] }),
      makeSensor('fixture-live-b', LIVE, 'ROW-2', { last_seen: new Date(Date.now() - 25 * 60_000).toISOString(), label: ['SOUTH'] }),
      makeSensor('fixture-pending-a', PENDING, '', { names_reviewed: false }),
      makeSensor('fixture-spare-a', '', ''), makeSensor('fixture-spare-b', '', ''),
    ];
    this.experiments = [
      { id: LIVE, name: LIVE, exp_name: LIVE, status: 'LIVE', owner: OWNER, mac_address: MAC, active_count: 2, exp_location: 'SYNTHETIC GREENHOUSE' },
      { id: PENDING, name: PENDING, exp_name: PENDING, status: 'PENDING', owner: OWNER, mac_address: MAC, active_count: 0, exp_location: 'SYNTHETIC GREENHOUSE' },
    ];
    this.calls = []; this.blocked = []; this.unexpected = []; this.errors = []; this.sockets = [];
    this.failures = new Map(); this.gates = new Map(); this.leaseUntil = 0; this.permissions = null;
    this.temperature = null; this.snapshotReads = 0; this.metadataReads = 0; this.deletedSensors = new Map();
  }
  hold(path) {
    let release;
    const promise = new Promise(resolve => { release = resolve; });
    this.gates.set(path, promise);
    return () => { this.gates.delete(path); release(); };
  }
  fail(path, status = 500, count = 1) { this.failures.set(path, {status, count}); }
  writes() { return this.calls.filter(call => !['GET','HEAD','OPTIONS'].includes(call.method)); }
  rows(url) {
    let rows = this.sensors;
    if (url.searchParams.has('exp_name')) rows = rows.filter(row => row.exp_name === url.searchParams.get('exp_name'));
    if (url.searchParams.has('lla')) rows = rows.filter(row => row.lla === url.searchParams.get('lla'));
    return rows.map(row => ({...row, last_package: {...row.last_package,
      ...(this.temperature !== null ? {hdc_temp: this.temperature} : {})} }));
  }
  async install(context) {
    context.on('page', page => page.on('pageerror', error => this.errors.push(error.message)));
    await context.addInitScript(() => {
      window.__FIREBASE_DEFAULTS__ = { emulatorHosts: { auth: '127.0.0.1:9099' } };
      // This SDK-owned test banner is absent in production and can cover mobile controls.
      // Suppress only that emulator artifact; do not alter application styling or hit targets.
      document.addEventListener('DOMContentLoaded',()=>{
        const style=document.createElement('style');
        style.textContent='.firebase-emulator-warning { display: none !important; }';
        document.head.appendChild(style);
      },{once:true});
    });
    await context.routeWebSocket('**/*', socket => { this.sockets.push(socket); });
    await context.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url()), method = req.method();
      const path = url.pathname;
      // Explicit loopback-only Firebase Auth emulator. Never use production identity services.
      if (url.origin === 'http://127.0.0.1:9099') return route.continue();
      // Analyze is an offline local response, even though its link retains the original destination.
      if (url.origin === 'https://field4d.com' && method === 'GET')
        return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Synthetic Analyze destination</title><h1>Offline Field4D analysis fixture</h1>'});
      if (url.origin !== ORIGIN) { this.blocked.push({method,path,host:url.hostname}); return route.abort('blockedbyclient'); }
      const isAPI = /^\/(GCP-FS|FS|api)(\/|$)/.test(path);
      if (!isAPI && method === 'GET') return route.continue();
      let body = null;
      try { body = req.postDataJSON(); } catch {}
      this.calls.push({method,path,query:Object.fromEntries(url.searchParams),body});
      if (this.gates.has(path)) await this.gates.get(path);
      const failure = this.failures.get(path);
      if (failure?.count > 0) {
        failure.count--;
        return route.fulfill({status:failure.status,json:{success:false,message:'Synthetic injected failure',error:'Synthetic injected failure'}});
      }
      if (path === '/api/permissions') return route.fulfill({json:{success:true,permissions:this.permissions || [
        {email: EMAIL, owner: OWNER, mac_address: MAC, role:'admin',experiment:'*',device_name:SYSTEM_NAME},
      ]}});
      if (method === 'GET' && path.endsWith('/metadata/experiments')) {
        const items = this.experiments.map(exp => ({...exp, active_count:this.sensors.filter(s=>s.exp_name===exp.exp_name && s.active_exp).length}));
        return route.fulfill({json:{success:true,experiments:items}});
      }
      if (method === 'GET' && /\/(metadata\/(sensors|active)|last-package)$/.test(path)) {
        if (path.endsWith('last-package')) this.snapshotReads++; else this.metadataReads++;
        return route.fulfill({json:{success:true,data:this.rows(url)}});
      }
      if (path === '/GCP-FS/device' || path === '/FS/device/stream') {
        if (method === 'POST') this.leaseUntil = body.duration_seconds ? Date.now() + body.duration_seconds * 1000 : Date.now();
        return route.fulfill({json:{success:true,owner:OWNER,mac_address:MAC,
          stream:{active:this.leaseUntil>Date.now(),open_until:this.leaseUntil ? new Date(this.leaseUntil).toISOString() : null,
            remaining_seconds:Math.max(0,Math.floor((this.leaseUntil-Date.now())/1000))}}});
      }
      if (method === 'POST' && path === '/FS/sensor/update-metadata') {
        const row = this.sensors.find(s=>s.lla===body.lla);
        if (!row || body.hostname !== OWNER || body.mac_address !== MAC) {
          this.unexpected.push({method,path,reason:'Unknown synthetic sensor identity'});
          return route.fulfill({status:400,json:{success:false,message:'Unknown synthetic sensor'}});
        }
        const updates = body.updates || {};
        Object.assign(row, updates);
        if (updates.exp_name && !this.experiments.some(exp=>exp.exp_name===updates.exp_name))
          this.experiments.push({id:updates.exp_name,name:updates.exp_name,exp_name:updates.exp_name,status:'PENDING',owner:OWNER,mac_address:MAC});
        const exp = this.experiments.find(exp=>exp.exp_name===row.exp_name);
        if (exp && 'active_exp' in updates) exp.status = updates.active_exp ? 'LIVE' : updates.exp_ended_at ? 'ENDED' : 'PENDING';
        return route.fulfill({json:{success:true,message:'Synthetic update saved'}});
      }
      if (method === 'POST' && path === '/FS/sensor/delete') {
        const prior=this.sensors.find(s=>s.lla===body.lla);
        if (prior) this.deletedSensors.set(body.lla,prior);
        this.sensors=this.sensors.filter(s=>s.lla!==body.lla);
        return route.fulfill({json:{success:true,message:'Synthetic sensor deleted',deleted:true}});
      }
      if (method === 'POST' && path === '/FS/sensor/register') {
        const prior=this.deletedSensors.get(body.lla);
        if (!this.sensors.some(s=>s.lla===body.lla)) this.sensors.push({owner:OWNER,mac_address:MAC,lla:body.lla,
          exp_name:'',exp_location:'',location:'',active_exp:false,coordinates:{x:null,y:null,z:null},label:[],label_options:[],
          last_seen:prior?.last_seen,last_package:prior?.last_package});
        return route.fulfill({json:{success:true,message:'Synthetic registration'}});
      }
      if (path.startsWith('/api/alerts') && method === 'GET') return route.fulfill({json:{success:true,rules:[],alerts:[],events:[],assignments:[],executions:[],deliveries:[]}});
      // Unknown operations are never forwarded, even to another localhost service.
      this.unexpected.push({method,path});
      return route.fulfill({status:501,json:{success:false,error:'No synthetic handler for '+method+' '+path}});
    });
  }
}

export const test = base.extend({
  world: async ({ context }, use, info) => {
    const world = new SyntheticWorld();
    await world.install(context);
    await use(world);
    for (const [name,body] of Object.entries({'synthetic-network-audit.json':{calls:world.calls,blocked:world.blocked,unexpected:world.unexpected},'browser-errors.json':world.errors}))
      await info.attach(name,{contentType:'application/json',body:JSON.stringify(body,null,2)});
    expect(world.unexpected, 'No unhandled mock API operations').toEqual([]);
  },
});
export { expect };

export async function openFixture(page, context, world, options = {}) {
  const role = options.role || 'admin';
  const grants = options.grants || [{email:EMAIL,role,owner:OWNER,mac_address:MAC,experiment:role==='read'?LIVE:'*',device_name:SYSTEM_NAME}];
  await context.addInitScript(({grants,seenDashboard,seenExperiment,skips})=>{
    window.__REGGIE_PICKER_FIXTURE__={email:'researcher@example.invalid',grants};
    if (seenDashboard) localStorage.setItem('field4d_dashboard_tutorial_seen_v1','1');
    if (seenExperiment) localStorage.setItem('field4d_experiment_tutorial_seen_v1','1');
    if (skips) localStorage.setItem('field4d_setup_skips_v2',JSON.stringify(skips));
  },{grants,seenDashboard:options.seenDashboard!==false,seenExperiment:options.seenExperiment!==false,skips:options.skips});
  await page.goto('/review/picker.html');
  if (options.pickerOnly) return;
  await page.getByRole('button',{name:'Open dashboard',exact:true}).click();
  await expect(page.locator('[aria-label="Pi LIVE viewing"]')).toBeVisible();
  if (options.tab) await selectTab(page, options.tab);
  if (options.seenDashboard!==false) await expect(page.locator('dialog.tourDialog')).toHaveCount(0);
}
export async function selectTab(page, label) {
  await page.locator('.header-exp-tab').filter({hasText:label}).first().click();
  await expect(page.locator('.header-exp-tab.active')).toContainText(label);
}
export async function settings(page) {
  if (!(await page.locator('[data-tour="main-settings-menu"]').evaluate(el=>el.classList.contains('open'))))
    await page.getByRole('button',{name:'Settings',exact:true}).click();
  return page.locator('[data-tour="main-settings-menu"]');
}
export async function dismissNotice(page) {
  const ok=page.locator('.notice-modal').getByRole('button',{name:'OK',exact:true});
  if (await ok.isVisible()) await ok.click();
}
export async function createExperiment(page,name='SYNTHETIC NEW EXP') {
  await page.getByRole('button',{name:'New EXP',exact:true}).click();
  await page.getByPlaceholder('e.g. MELON').fill(name);
  await page.getByPlaceholder('e.g. GREENHOUSE').fill('SYNTHETIC HOUSE');
  await page.getByRole('button',{name:'OK — Continue to Dashboard to edit sensors →',exact:true}).click();
  await expect(page.locator('.header-exp-tab.active')).toContainText(name.toUpperCase());
}
export async function enterPending(page,context,world, options={}) {
  await openFixture(page,context,world,{tab:PENDING,...options});
  await expect(page.locator('.setup-checklist')).toBeVisible();
}
export async function saveLocations(page) {
  await page.locator('[data-tour="setup-locations"]').click();
  const inputs=page.locator('.batch-edit-modal input.modal-input');
  for (let i=0;i<await inputs.count();i++) await inputs.nth(i).fill('TEST-LOCATION-'+(i+1));
  await page.getByRole('button',{name:'Save All Locations',exact:true}).click();
}
export async function completeWithSkips(page) {
  await saveLocations(page);
  await expect(page.getByRole('heading',{name:'Assign Coordinates',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Skip Assigning Coordinates',exact:true}).click();
  await expect(page.locator('.setup-coming-soon-modal')).toBeVisible();
  await page.locator('.setup-coming-soon-modal').getByRole('button',{name:'SKIP',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Labels Management',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Skip Assigning Labels',exact:true}).click();
  await expect(page.locator('.labels-management-modal')).toHaveCount(0);
  await expect(page.locator('.start-exp-btn')).toBeEnabled();
}
export async function replay(page) {
  const menu=await settings(page);
  await menu.getByRole('button',{name:'View tutorial',exact:true}).click();
  await expect(page.locator('dialog')).toBeVisible();
}
export async function finishGuide(page, onStep=async()=>{}) {
  const titles=[];
  for (let n=0;n<30;n++) {
    const dialog=page.locator('dialog');
    await expect(dialog).toBeVisible();
    const title=await dialog.locator('h3').innerText(); titles.push(title);
    await onStep(title,dialog);
    const finish=dialog.getByRole('button',{name:'Finish',exact:true});
    if (await finish.isVisible()) { await finish.click(); await expect(dialog).toHaveCount(0); return titles; }
    await dialog.getByRole('button',{name:'Next',exact:true}).click();
  }
  throw new Error('Tutorial did not finish in 30 steps');
}
