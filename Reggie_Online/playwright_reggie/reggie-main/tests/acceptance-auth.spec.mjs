import { test, expect, EMAIL, OWNER, MAC, LIVE, DASHBOARD_KEY, EXPERIMENT_KEY, settings } from '../acceptance/fixtures.mjs';

async function signIn(page,context,email=EMAIL) {
  await context.addInitScript(({dashboard,experiment})=>{
    localStorage.setItem(dashboard,'1');localStorage.setItem(experiment,'1');
  },{dashboard:DASHBOARD_KEY,experiment:EXPERIMENT_KEY});
  await page.goto('/');
  await expect(page.getByRole('button',{name:'Sign in with Google',exact:true})).toBeEnabled();
  await page.evaluate(async email=>{
    const driver=await import('/__test__/auth.js'); await driver.authenticate(email);
  },email);
}

test('real Firebase SDK restores synthetic emulator session and signs out',async({page,context,world})=>{
  await signIn(page,context);
  await expect(page.getByRole('heading',{name:'Welcome back',exact:true})).toBeVisible();
  await expect(page.getByTestId('reggie-entry-email')).toHaveText(EMAIL);
  await expect(page.locator('.local-version-badge')).toHaveText('Local v1.1.10');
  await page.reload();
  await expect(page.getByRole('heading',{name:'Open a dashboard',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Open dashboard',exact:true}).click();
  await expect(page.locator('.card')).toHaveCount(5);
  const menu=await settings(page); await menu.getByRole('button',{name:'Sign out',exact:true}).click();
  await expect(page.getByRole('button',{name:'Sign in with Google',exact:true})).toBeEnabled();
  await expect(page.locator('.header-exp-tab')).toHaveCount(0);
  expect(world.writes()).toEqual([]);
});

test('permission request failure preserves Sign out and retry recovers',async({page,context,world})=>{
  world.fail('/api/permissions',503);
  await signIn(page,context);
  await expect(page.getByRole('alert')).toContainText('503');
  await expect(page.getByRole('button',{name:'Sign out',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'Reload permissions',exact:true}).click();
  await expect(page.getByRole('button',{name:'Open dashboard',exact:true})).toBeEnabled();
});

test('empty, expired and wrong-account grants never expose an experiment',async({page,context,world})=>{
  world.permissions=[
    {email:EMAIL,owner:OWNER,mac_address:MAC,role:'admin',experiment:'*',valid_until:'2020-01-01T00:00:00Z'},
    {email:'someone-else@example.invalid',owner:OWNER,mac_address:MAC,role:'admin',experiment:'*'},
    {email:EMAIL,owner:OWNER,mac_address:MAC,role:'admin',experiment:'*',valid_from:'2099-01-01T00:00:00Z'},
  ];
  await signIn(page,context);
  await expect(page.getByRole('status')).toContainText('No current Field4D permissions');
  await expect(page.getByRole('button',{name:'Open dashboard',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Sign out',exact:true})).toBeEnabled();
  expect(world.calls.filter(c=>c.path.includes('/metadata/'))).toEqual([]);
});

test('read-only authenticated user keeps scoped reads and disabled management',async({page,context,world})=>{
  world.permissions=[{email:EMAIL,owner:OWNER,mac_address:MAC,role:'read',experiment:LIVE,device_name:'Synthetic greenhouse'}];
  await signIn(page,context);
  await page.getByRole('button',{name:'Open dashboard',exact:true}).click();
  await expect(page.locator('[data-testid="reggie-readings"]')).toBeVisible();
  await expect(page.getByRole('button',{name:'New EXP',exact:true})).toBeDisabled();
  for(const call of world.calls.filter(c=>/metadata\/sensors|last-package/.test(c.path))) expect(call.query.exp_name).toBe(LIVE);
  expect(world.writes()).toEqual([]);
});

test('permission loading has a stable entry account and no premature dashboard',async({page,context,world})=>{
  const release=world.hold('/api/permissions');
  await signIn(page,context);
  await expect(page.getByRole('status')).toContainText('Loading permissions');
  await expect(page.getByTestId('reggie-entry-email')).toHaveText(EMAIL);
  await expect(page.getByRole('button',{name:'Sign out',exact:true})).toBeEnabled();
  await expect(page.getByRole('button',{name:'Open dashboard',exact:true})).toHaveCount(0);
  release();
  await expect(page.getByRole('button',{name:'Open dashboard',exact:true})).toBeEnabled();
});
