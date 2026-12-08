// 可选：在真实浏览器中核对公开节目表、值班视图、撤回与岗位切换合同。
// 依赖：`npm i playwright-core` 并在能启动 Chromium 的环境运行
// （需要 libnspr4/libnss3 等系统库）。默认指向本地 4318 端口。
//
//   node scripts/browser-check.mjs
//
// 它不改变应用逻辑，只在浏览器层验证：公开页只读且无越界字段、撤回后的场次
// 从页面与公开导出中退出、快速切换岗位后公开画面不被迟到的值班回复覆盖、
// 换到公开岗位后无残留值班状态，以及首次打开公开页的传输体积不高于基线。
import { chromium } from 'playwright-core';

const BASE = process.env.BASE || 'http://127.0.0.1:4318';
const results = [];
const record = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' :: ' + detail : ''}`);
};

const browser = await chromium.launch();

// 1. 公众节目表：公开节目/场次/说明可见；内部备注、非重合近似名不可见。
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/public`, { waitUntil: 'load' });
  const body = await page.textContent('body');
  record('公开页显示 HB 标题', body.includes('雾港回声'));
  record('公开页显示 SCR-B-HB', body.includes('SCR-B-HB'));
  record('公开页显示 SP 标题', body.includes('春分特快'));
  record('公开页不含内部备注/底价', !body.includes('采购底价') && !body.includes('首任独占') && !body.includes('internalNote'));
  record('公开页不含近似名 LT', !body.includes('午夜信笺') && !body.includes('午夜信札'));
  const scripts = await page.evaluate(() => document.querySelectorAll('script').length);
  record('公开页是自包含单文档（无外部 JS）', scripts === 0, `scripts=${scripts}`);
  await ctx.close();
}

// 2. 迟到的正常回复：观众已打开旧页，馆内确认的新版本随后到达。
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/public`, { waitUntil: 'load' });
  const before = await page.textContent('body');
  record('更新前公开页含 HB', before.includes('SCR-B-HB'));
  await page.request.post(`${BASE}/api/demo/correct-cut-and-replay`);
  await page.reload({ waitUntil: 'load' });
  const after = await page.textContent('body');
  record('刷新后撤回的 SCR-B-HB 退出公开页', !after.includes('SCR-B-HB') && !after.includes('雾港回声'));
  record('刷新后 SP 仍在', after.includes('春分特快'));
  await ctx.close();
}

// 3. 同名节目与迟到回复保持各自场次/版本。
{
  await fetch(`${BASE}/api/demo/reset`, { method: 'POST' });
  await fetch(`${BASE}/api/demo/reset-and-prepare`, { method: 'POST' });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/public.json`, { waitUntil: 'load' });
  const proj = JSON.parse(await page.textContent('body'));
  const hb = proj.works.find((w) => w.workKey === 'HB');
  const sp = proj.works.find((w) => w.workKey === 'SP');
  record('公开投影把 HB、SP 作为独立节目', Boolean(hb) && Boolean(sp) && hb.releaseId !== sp.releaseId);
  record('各自带有自己的见证', hb.witnessId !== sp.witnessId, `${hb.witnessId} vs ${sp.witnessId}`);
  await ctx.close();
}

// 4. 等待回应/重复切换/刷新/前进后退都适用同一合同。
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.route('**/api/role/archive-a', async (route) => {
    await new Promise((r) => setTimeout(r, 800));
    try { await route.continue(); } catch { /* aborted */ }
  });
  await page.goto(`${BASE}/desk.html`, { waitUntil: 'load' });
  await page.waitForTimeout(300);
  for (let i = 0; i < 5; i += 1) {
    await page.click('.tab[data-tab="archive-a"]');
    await page.click('.tab[data-tab="public"]');
  }
  await page.waitForTimeout(1600);
  const title = await page.textContent('#view-title');
  const body = await page.textContent('#role-view');
  const publicOk = title.includes('公开岗位') && body.includes('SCR-A-SP') && !body.includes('internalNote') && !body.includes('采购底价');
  record('快速切换后公开画面未被迟到的值班回复覆盖', publicOk, title.trim());
  const exportHidden = await page.evaluate(() => document.querySelector('#export-link').hidden);
  record('公开岗位隐藏岗位导出', exportHidden === true);
  const writesHidden = await page.evaluate(() => ['#btn-prepare', '#btn-cut', '#btn-shorten', '#btn-alone'].every((s) => document.querySelector(s).hidden));
  record('公开岗位隐藏写操作', writesHidden === true);

  await page.click('.tab[data-tab="archive-a"]');
  await page.waitForTimeout(1000);
  const staffBody = await page.textContent('#role-view');
  record('合法值班岗位可见本馆内部备注', staffBody.includes('首任独占') || staffBody.includes('采购底价'));
  const exportVisible = await page.evaluate(() => document.querySelector('#export-link').hidden === false);
  record('值班岗位恢复岗位导出', exportVisible);

  await page.goBack().catch(() => {});
  await page.waitForTimeout(400);
  await page.goForward().catch(() => {});
  await page.waitForTimeout(400);
  await page.click('.tab[data-tab="public"]');
  await page.waitForTimeout(400);
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(600);
  const reloadBody = await page.textContent('#role-view');
  record('刷新/前进后退后公开岗位无残留值班数据', !reloadBody.includes('采购底价') && !reloadBody.includes('internalNote') && reloadBody.includes('SCR-A-SP'));
  await ctx.close();
}

// 5. 首次打开公众节目表前的传输体积不高于基线（旧版首次视图 shell+CSS+JS≈33KB）。
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  let bytes = 0;
  page.on('response', async (res) => {
    try { bytes += Number((await res.allHeaders())['content-length'] || 0); } catch { /* ignore */ }
  });
  await page.goto(`${BASE}/public`, { waitUntil: 'load' });
  record('首次公开页传输体积不高于基线', bytes > 0 && bytes <= 33000, `bytes=${bytes}`);
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
