import { test, expect } from '../acceptance/fixtures.mjs';

test('[environment probe] localhost HTTP attachment can be downloaded',async({page,context,world},info)=>{
  await context.route('**/__test__/probe.csv',route=>route.fulfill({contentType:'text/csv',headers:{'Content-Disposition':'attachment; filename="synthetic-probe.csv"'},body:'synthetic,value\nprobe,1\n'}));
  await page.goto('/');
  const pending=page.waitForEvent('download');
  await page.evaluate(()=>{const a=document.createElement('a');a.href='/__test__/probe.csv';a.download='synthetic-probe.csv';document.body.appendChild(a);a.click();a.remove();});
  const download=await pending;
  expect(await download.failure()).toBeNull();
  await download.saveAs(info.outputPath('synthetic-http-probe.csv'));
});

test('[environment probe] deferred-revoke Blob attachment can be downloaded',async({page,context,world},info)=>{
  await page.goto('/');
  const pending=page.waitForEvent('download');
  await page.evaluate(()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['synthetic,value\nprobe,1\n'],{type:'text/csv'}));a.download='synthetic-blob-probe.csv';document.body.appendChild(a);a.click();});
  const download=await pending;
  expect(await download.failure()).toBeNull();
  await download.saveAs(info.outputPath('synthetic-blob-probe.csv'));
});
