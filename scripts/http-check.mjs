// 零依赖 HTTP 合同自检：起一个真实 server.js，走公开页/公开导出/岗位视图/撤回。
// 这补足 scripts/selftest.js 只测内存系统的缺；无需浏览器即可核对公开岗位合同。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const port = 40000 + Math.floor(Math.random() * 8000);
const base = `http://127.0.0.1:${port}`;

const server = spawn(process.execPath, [join(root, 'server.js')], {
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
  stdio: 'ignore',
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`${base}/public.json`);
      if (res.ok) return;
    } catch { /* not up yet */ }
    await wait(100);
  }
  throw new Error('server did not start');
}

const results = [];
function check(name, fn) {
  try { fn(); results.push({ name, ok: true }); console.log(`PASS  ${name}`); }
  catch (error) { results.push({ name, ok: false, error: error.message }); console.log(`FAIL  ${name} :: ${error.message}`); }
}

try {
  await waitForServer();

  // 幂等：重复准备不重跑、不叠加场次。
  const p1 = await (await fetch(`${base}/api/demo/reset-and-prepare`, { method: 'POST' })).json();
  const p2 = await (await fetch(`${base}/api/demo/reset-and-prepare`, { method: 'POST' })).json();
  check('reset-and-prepare 幂等', () => assert.deepEqual(p2, { ok: true, alreadyPrepared: true }));

  // 公开页自包含、只读、内容正确。
  const htmlRes = await fetch(`${base}/public`);
  const html = await htmlRes.text();
  check('公开页单文档无外链 JS', () => assert.equal((html.match(/<script/g) || []).length, 0));
  check('公开页显示公开节目与场次', () => {
    assert.ok(html.includes('雾港回声') && html.includes('SCR-B-HB') && html.includes('春分特快'));
  });
  check('公开页不含内部备注/底价/近似名', () => {
    for (const bad of ['采购底价', '首任独占', 'internalNote', '午夜信笺', '午夜信札']) assert.ok(!html.includes(bad), `泄漏 ${bad}`);
  });

  // 首次传输体积：/public 单次响应显著小于旧版首屏（shell+css+js+API ≈ 58KB）。
  check('首次公开页体积不高于基线', () => assert.ok(Buffer.byteLength(html) <= 33000, `bytes=${Buffer.byteLength(html)}`));

  // 岗位视图：甲馆只见 A 场，乙馆只见 B 场。
  const aView = await (await fetch(`${base}/api/public/archive-a`)).json();
  const bView = await (await fetch(`${base}/api/public/archive-b`)).json();
  check('甲馆公开视图仅本馆场次', () => assert.ok(aView.works.every((w) => w.screenings.every((s) => s.archive === 'a'))));
  check('乙馆公开视图仅本馆场次', () => assert.ok(bView.works.every((w) => w.screenings.every((s) => s.archive === 'b'))));

  // 撤回：改版后公开页/公开导出退出 HB；值班台仍保留历史。
  const cut = await (await fetch(`${base}/api/demo/correct-cut-and-replay`, { method: 'POST' })).json();
  check('改版复办原工单', () => assert.equal(cut.workOrder.status, 'LIFTED_DIFFERENT_CUT'));
  const html2 = await (await fetch(`${base}/public`)).text();
  check('撤回项从公开页退出', () => {
    for (const gone of ['雾港回声', '夜航雾港', 'SCR-B-HB', 'REL-HB', 'WIT-0002']) assert.ok(!html2.includes(gone), `残留 ${gone}`);
    assert.ok(html2.includes('春分特快'));
  });
  const pubExport = await (await fetch(`${base}/public-export`)).json();
  const pubExportText = JSON.stringify(pubExport);
  check('公开导出不含撤回项', () => {
    for (const gone of ['SCR-B-HB', 'REL-HB', 'WIT-0002']) assert.ok(!pubExportText.includes(gone), `残留 ${gone}`);
  });
  const desk = await (await fetch(`${base}/api/role/desk`)).json();
  check('排映台保留撤回历史与复办轮次', () => {
    const hb = desk.workOrders.find((w) => w.id === 'WO-HB-1212');
    assert.equal(hb.status, 'LIFTED_DIFFERENT_CUT');
    assert.ok(hb.rounds.length >= 2);
  });
  const archiveA = await (await fetch(`${base}/api/role/archive-a`)).json();
  check('合法值班本馆仍可见内部备注', () => {
    assert.ok(archiveA.originalLicenses.some((l) => l.internalNote && l.internalNote.length > 0));
  });

  // 迟到的正常回复：SP 合同订正只更新 SP，SP 场次版本随新独占期。
  await fetch(`${base}/api/demo/shorten-sp-and-replay`, { method: 'POST' });
  const proj = await (await fetch(`${base}/public.json`)).json();
  const sp = proj.works.find((w) => w.workKey === 'SP');
  check('SP 订正后下午场暂停、晚场可放映', () => {
    assert.equal(sp.screenings.find((s) => s.screeningId === 'SCR-A-SP-PM').status, 'PAUSED');
    assert.equal(sp.screenings.find((s) => s.screeningId === 'SCR-A-SP-EVE').status, 'PLAYABLE');
  });
  check('撤回仍在公开投影中保持退出', () => {
    assert.deepEqual(proj.works.map((w) => w.workKey), ['SP']);
  });
} finally {
  server.kill();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
