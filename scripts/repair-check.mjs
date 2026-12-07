import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSystem } from '../src/system.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'exports');
await mkdir(outDir, { recursive: true });

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}\n    ${error.message}`);
    throw error;
  }
}
async function checkAsync(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}\n    ${error.stack || error.message}`);
    throw error;
  }
}

const LEAK_TOKENS = [
  '许勤', '赵经办人', 'HTTP-SECRET-TERMS', 'XYZ-保密', '138-0000', '139-0000', '137-0000',
  'PRV-0001', 'LOCKED_PENDING_REVIEW', 'Z-B-H2', 'Z-A-H1', 'CR-2026-011', 'AMEND-LIC-A-SP-01',
  'WO-HB-1212', 'WO-SP-1219', 'SCR-B-HB', 'SCR-A-SP-PM', 'SCR-A-SP-EVE',
  '高岩', '林岚', '陈炬', '顾衡', '韩峤', '周闻', '罗慎', 'feePrivate', 'internalNote',
];

function freshSystem() {
  const system = createSystem();
  system.reset();
  system.prepareRepairScenario();
  return system;
}

console.log('\n[1] 公开粒度与“内勤只改内部字段 → 公开列表/按号回查不变”');
{
  const s = freshSystem();
  const boardBefore = JSON.stringify(s.publicRepairBoard());
  const lookBefore = JSON.stringify(s.publicRepairLookup('PUB-MNT-0001'));

  const board = s.publicRepairBoard();
  check('公开看板有两个维修单，公开号为 PUB-MNT-0001/0002', () => {
    assert.deepEqual(board.items.map((i) => i.publicNo), ['PUB-MNT-0001', 'PUB-MNT-0002']);
  });
  check('HB 旧安排 v1 只到粗后台块粒度（18:00–23:00）', () => {
    const hb = board.items.find((i) => i.publicNo === 'PUB-MNT-0001');
    assert.equal(hb.currentVersion, 'v1');
    assert.equal(hb.granularity, 'COARSE_BLOCK');
    assert.equal(hb.window.start, '2026-12-12T18:00:00+08:00');
    assert.equal(hb.window.end, '2026-12-12T23:00:00+08:00');
  });
  check('SP v1 正常公开两个维修时窗段（下午/晚场暂停段）', () => {
    const sp = board.items.find((i) => i.publicNo === 'PUB-MNT-0002');
    assert.equal(sp.segments.length, 2);
    assert.deepEqual(sp.segments.map((x) => x.start), [
      '2026-12-19T14:30:00+08:00', '2026-12-19T19:30:00+08:00',
    ]);
  });

  const edit = s.updateRepairInternalDetails('PUB-MNT-0001', {
    handlerName: '赵经办人',
    detailTerms: '全新内部细条款 XYZ-保密：光源舱作业步骤与验收标准',
    internalNote: '仅内勤可见的新备注',
  }, { at: '2026-12-07T16:05:00+08:00', actorId: 'REP-HANDLER' });
  check('内部修改被记录为 INTERNAL_ONLY_AMENDMENT，公开号/公告窗/版本不变', () => {
    assert.deepEqual(edit.changed.sort(), ['detailTerms', 'handlerName', 'internalNote']);
    assert.equal(edit.revision.kind, 'INTERNAL_ONLY_AMENDMENT');
    assert.equal(edit.revision.publicNoUnchanged, true);
    assert.equal(edit.revision.announcementWindowUnchanged, true);
    assert.equal(edit.revision.currentVersionUnchanged, true);
    assert.equal(edit.revision.currentVersion, 'v1');
  });
  check('改经办人/细条款后，公开列表整体逐字节相同', () => {
    assert.equal(JSON.stringify(s.publicRepairBoard()), boardBefore);
  });
  check('改经办人/细条款后，按号回查结果逐字节相同', () => {
    assert.equal(JSON.stringify(s.publicRepairLookup('PUB-MNT-0001')), lookBefore);
  });
  check('内勤投影确实能看到新经办人与细条款', () => {
    const o = s.repairBackoffice().orders.find((o) => o.publicNo === 'PUB-MNT-0001');
    assert.equal(o.handlerName, '赵经办人');
    assert.ok(o.detailTerms.includes('XYZ-保密'));
  });
  check('公开投影不含任何内勤/隐私/案号敏感 token', () => {
    const text = JSON.stringify(s.publicRepairBoard()) + JSON.stringify(s.publicRepairLookup('PUB-MNT-0001'));
    for (const token of LEAK_TOKENS) assert.ok(!text.includes(token), `公开投影泄漏 ${token}`);
  });
}

console.log('\n[2] 只换承包商公开字段许可：承包商入口字段变化，匿名公开与内勤数据不变');
{
  const s = freshSystem();
  const anonBefore = JSON.stringify(s.publicRepairBoard());
  const cv0 = s.contractorRepairView({ contractorId: 'CTR-LZ-01', workerId: 'W-02' });
  const hb0 = cv0.orders.find((o) => o.publicNo === 'PUB-MNT-0001');
  check('默认许可：承包商可见细时段、区域代码、签署角色但不见签署人真名', () => {
    assert.equal(hb0.segments[0].start, '2026-12-12T18:00:00+08:00');
    assert.equal(hb0.segments[0].zoneCode, 'Z-B-H2');
    const sig = hb0.availabilitySignal;
    assert.ok(sig.signOffs.every((x) => !x.actorName), '默认不返回签署人真名');
    assert.ok(sig.signOffs.some((x) => x.actorRole === '联合排映台值班长'));
    assert.ok(JSON.stringify(cv0).includes('WO-HB-1212'));
  });

  s.updateRepairFieldGrant('GRANT-LZ-01', {
    fields: { exactWindowTime: false, zoneCode: false, signerIdentity: true, sourceCaseRefs: false },
  }, { at: '2026-12-07T11:00:00+08:00', actorId: 'DSK-LEAD' });

  const cv1 = s.contractorRepairView({ contractorId: 'CTR-LZ-01', workerId: 'W-02' });
  const hb1 = cv1.orders.find((o) => o.publicNo === 'PUB-MNT-0001');
  check('收紧许可后：细时段降级为日期粒度、区域代码剥离', () => {
    assert.equal(hb1.segments[0].granularity, 'DAY');
    assert.equal(hb1.segments[0].date, '2026-12-12');
    assert.equal(hb1.segments[0].start, undefined);
    assert.equal(hb1.segments[0].zoneCode, undefined);
  });
  check('放开签署人真名后承包商可见姓名；关闭案号引用后不再带 sourceCaseRefs', () => {
    const sig = hb1.availabilitySignal;
    assert.ok(sig.signOffs.some((x) => x.actorName === '顾衡'));
    assert.equal(hb1.sourceCaseRefs, undefined);
  });
  check('字段许可变更不影响匿名公开看板（仍按已批准公告投影）', () => {
    assert.equal(JSON.stringify(s.publicRepairBoard()), anonBefore);
  });
  check('内勤入口的业务数据与许可台账完整保留', () => {
    const bo = s.repairBackoffice();
    assert.equal(bo.orders[0].announcements[0].segments[0].start, '2026-12-12T18:00:00+08:00');
    assert.equal(bo.fieldGrants[0].fields.exactWindowTime, false);
    assert.equal(bo.fieldGrants[0].history.at(-1).change, 'FIELD_PERMISSION_UPDATE');
  });
}

console.log('\n[3] HB 批次：暂停→可播（整单解除），信号可从旧案追到，并驱动撤提醒/锁复核');
{
  const s = freshSystem();
  const publicBefore = JSON.stringify(s.publicRepairLookup('PUB-MNT-0001'));
  const r = s.propagateHbRepairs();

  check('信号类型为 FULL_LIFT，且唯一被暂停场 SCR-B-HB 转为散场后夜间段', () => {
    assert.equal(r.signal.changeKind, 'FULL_LIFT');
    assert.equal(r.signal.sourceWorkOrderId, 'WO-HB-1212');
    assert.equal(r.signal.sourceRound, 2);
    const w = r.signal.windows[0];
    assert.equal(w.screeningId, 'SCR-B-HB');
    assert.equal(w.derivation, 'POST_SHOW_NIGHT_MAINT_BLOCK');
    assert.equal(w.start, '2026-12-12T21:20:00+08:00'); // 21:05 散场 + 15 分钟清场
    assert.equal(w.end, '2026-12-12T23:50:00+08:00');
  });
  check('信号保留旧案追溯链：同一原工单、旧轮次、附小测路径', () => {
    assert.equal(r.signal.traceFromCase.workOrderId, 'WO-HB-1212');
    assert.equal(r.signal.traceFromCase.sameWorkOrderPreserved, true);
    assert.deepEqual(r.signal.traceFromCase.attachedChecks, ['baseline_checks/cut.mjs', 'baseline_checks/window.mjs']);
    assert.ok(r.signal.revisionRefs.includes('CR-2026-011'));
  });
  check('每一次修改都有谁签过的签字记录（角色/人/时间/签名指纹）', () => {
    const actors = r.signal.signOffs.map((x) => x.actorId);
    assert.deepEqual(actors, ['ARCH-B-OPS', 'ARCH-A-OPS', 'DSK-LEAD']);
    for (const sg of r.signal.signOffs) {
      assert.ok(sg.signId && sg.signature.startsWith('SIG-'));
      assert.ok(sg.at && sg.actorName && sg.actorRole);
    }
  });
  check('底层原工单确为 LIFTED_DIFFERENT_CUT 且轮次追加（与 cut.mjs 同一事实）', () => {
    const wo = s._debugState().desk.workOrders.find((w) => w.id === 'WO-HB-1212');
    assert.equal(wo.status, 'LIFTED_DIFFERENT_CUT');
    assert.ok(wo.rounds.length >= 2);
    assert.equal(wo.rounds.at(-1).reasonCode, 'DIFFERENT_CUT');
  });
  check('失实的独立提醒 REM-0001 被撤销并留痕', () => {
    assert.equal(r.revokedReminder.id, 'REM-0001');
    assert.equal(r.revokedReminder.status, 'REVOKED_STALE');
    assert.ok(r.revokedReminder.revokeReason.includes('MNT-SIG-HB-02'));
    const rem = s.repairBackoffice().reminders.find((m) => m.id === 'REM-0001');
    assert.equal(rem.status, 'REVOKED_STALE');
  });
  check('隐私复核事项 PRV-0001 被锁定为内部待复查', () => {
    assert.equal(r.lockedReview.status, 'LOCKED_PENDING_REVIEW');
    assert.equal(r.lockedReview.lockedBy, 'PRIV-OFFICER');
  });
  check('方案 B 闸门：仅 HB 批次核齐时公开当前版本仍是 v1（不抢发第二次重排）', () => {
    assert.equal(s.publicRepairLookup('PUB-MNT-0001').order.currentVersion, 'v1');
    assert.equal(JSON.stringify(s.publicRepairLookup('PUB-MNT-0001')), publicBefore);
  });
  await checkAsync('两馆未齐时发布细时段返回 409 REPAIR_BATCHES_NOT_RECONCILED', async () => {
    assert.throws(() => s.publishFineRepairReschedule(), (e) => e.code === 'REPAIR_BATCHES_NOT_RECONCILED' && e.status === 409);
  });
  check('承包商受权入口此刻已能看到 HB 新信号窗口（对外最小信号先行）', () => {
    const cv = s.contractorRepairView({ workerId: 'W-02' });
    const o = cv.orders.find((x) => x.publicNo === 'PUB-MNT-0001');
    assert.equal(o.availabilitySignal.signalId, 'MNT-SIG-HB-02');
    assert.equal(o.availabilitySignal.windows[0].start, '2026-12-12T21:20:00+08:00');
  });
}

console.log('\n[4] SP 批次：仅一部分时窗解除；核齐后方案 B 一次发布细时段并真建行程');
{
  const s = freshSystem();
  s.propagateHbRepairs();
  const sp = s.propagateSpRepairs();

  check('SP 信号为 PARTIAL_LIFT：晚场解除、下午场保留暂停', () => {
    assert.equal(sp.signal.changeKind, 'PARTIAL_LIFT');
    assert.deepEqual(sp.diff.liftedScreeningIds, ['SCR-A-SP-EVE']);
    assert.deepEqual(sp.diff.stillPausedScreeningIds, ['SCR-A-SP-PM']);
    const byScreen = Object.fromEntries(sp.signal.windows.map((w) => [w.screeningId, w]));
    assert.equal(byScreen['SCR-A-SP-PM'].derivation, 'PAUSED_SCREENING_SLOT');
    assert.equal(byScreen['SCR-A-SP-PM'].start, '2026-12-19T14:30:00+08:00');
    assert.equal(byScreen['SCR-A-SP-PM'].end, '2026-12-19T16:20:00+08:00');
    assert.equal(byScreen['SCR-A-SP-EVE'].derivation, 'POST_SHOW_NIGHT_MAINT_BLOCK');
    assert.equal(byScreen['SCR-A-SP-EVE'].start, '2026-12-19T21:35:00+08:00'); // 21:20 + 15
    assert.equal(byScreen['SCR-A-SP-EVE'].end, '2026-12-20T00:05:00+08:00'); // +150
  });
  check('SP 签字链含合同订正 AMEND-LIC-A-SP-01 与甲馆馆务', () => {
    assert.ok(sp.signal.revisionRefs.includes('AMEND-LIC-A-SP-01'));
    assert.ok(sp.signal.signOffs.some((x) => x.actorId === 'ARCH-A-OPS'));
  });

  const pub = s.publishFineRepairReschedule();
  check('协调发布成功：两单各出 v2，且只产生一次看板重排记录', () => {
    assert.deepEqual(pub.publishedVersions.map((v) => [v.publicNo, v.version]), [
      ['PUB-MNT-0001', 'v2'], ['PUB-MNT-0002', 'v2'],
    ]);
    assert.equal(s.repairBackoffice().boardReschedules.length, 1);
    assert.equal(pub.boardReschedule.id, 'BR-0001');
  });

  const board = s.publicRepairBoard();
  const hb = board.items.find((i) => i.publicNo === 'PUB-MNT-0001');
  const spView = board.items.find((i) => i.publicNo === 'PUB-MNT-0002');
  check('公开粒度答案：更新后只公开到“已批准时窗段”（日期+起止+区域概称），HB 为散场后细段', () => {
    assert.equal(hb.currentVersion, 'v2');
    assert.equal(hb.segments.length, 1);
    assert.equal(hb.segments[0].start, '2026-12-12T21:20:00+08:00');
    assert.equal(hb.segments[0].end, '2026-12-12T23:50:00+08:00');
    assert.equal(hb.segments[0].areaLabel, '西潮影像馆 · 二厅');
  });
  check('SP 按段分别公开：下午暂停段保留、晚场替换为夜间段，不合并整单；公开段号不内嵌案号', () => {
    assert.deepEqual(spView.segments.map((x) => [x.segmentId, x.start, x.end, x.basis]), [
      ['PUB-SEG-0002-V2-01', '2026-12-19T14:30:00+08:00', '2026-12-19T16:20:00+08:00', 'PAUSED_SCREENING_SLOT'],
      ['PUB-SEG-0002-V2-02', '2026-12-19T21:35:00+08:00', '2026-12-20T00:05:00+08:00', 'POST_SHOW_NIGHT_MAINT_BLOCK'],
    ]);
    assert.ok(!JSON.stringify(spView).includes('SCR-'));
  });
  check('旧版仍可按公开号回查：v1 粗块与 SP 旧两段都在历史中', () => {
    const hbV1 = s.publicRepairLookup('PUB-MNT-0001', { version: 'v1' });
    assert.equal(hbV1.order.currentVersion, 'v1');
    assert.equal(hbV1.order.window.granularity, 'COARSE_BLOCK');
    const current = s.publicRepairLookup('PUB-MNT-0001');
    assert.deepEqual(current.history.map((h) => h.currentVersion), ['v1', 'v2']);
    const spV1 = s.publicRepairLookup('PUB-MNT-0002', { version: 'v1' });
    assert.equal(spV1.order.segments.length, 2);
    assert.equal(spV1.order.segments[1].start, '2026-12-19T19:30:00+08:00');
  });

  check('信号真正创建了 3 条值班行程，ID 唯一且时间=细段', () => {
    const trips = s.repairBackoffice().dutyTrips;
    assert.equal(trips.length, 3);
    assert.equal(new Set(trips.map((t) => t.id)).size, 3);
    const hbTrip = trips.find((t) => t.publicNo === 'PUB-MNT-0001');
    assert.equal(hbTrip.id, 'DUTY-0001-B-HB-NIGHT');
    assert.deepEqual(hbTrip.workerIds, ['W-02']); // 刚接受旧安排且授权 Z-B-H2 的工人明确接到新单
    assert.equal(hbTrip.status, 'SCHEDULED');
    assert.equal(hbTrip.start, '2026-12-12T21:20:00+08:00');
    assert.equal(hbTrip.sourceSignalId, 'MNT-SIG-HB-02');
    const spTrips = trips.filter((t) => t.publicNo === 'PUB-MNT-0002');
    assert.deepEqual(spTrips.map((t) => t.workerIds), [['W-01'], ['W-01']]);
    assert.deepEqual(spTrips.map((t) => t.id).sort(), ['DUTY-0002-A-SP-EVE-NIGHT', 'DUTY-0002-A-SP-PM-PAUSE'].sort());
  });
  check('维护区授权名单：Z-B-H2 可接工人为 W-02、W-03', () => {
    const eligible = s.repair.eligibleWorkers('PUB-MNT-0001', 'SEG-HB-V2-SCR-B-HB-POSTSHOW').map((w) => w.id).sort();
    assert.deepEqual(eligible, ['W-02', 'W-03']);
  });
  await checkAsync('把未授权工人 W-01 派到二厅段被拒 403 WORKER_ZONE_NOT_AUTHORIZED', async () => {
    assert.throws(
      () => s.createRepairDutyTrip({ publicNo: 'PUB-MNT-0001', segmentId: 'SEG-HB-V2-SCR-B-HB-POSTSHOW', workerIds: ['W-01'] }),
      (e) => e.code === 'WORKER_ZONE_NOT_AUTHORIZED' && e.status === 403
        && e.unauthorizedWorkerIds.includes('W-01')
        && e.eligibleWorkerIds.includes('W-02'),
    );
  });
  await checkAsync('同日第二次重排触发白天一次配额 409', async () => {
    assert.throws(() => s.publishFineRepairReschedule(), (e) => e.code === 'DAYTIME_RESCHEDULE_LIMIT_ONE' && e.status === 409);
  });
  check('最终公开看板全文无内部/隐私/案号泄漏', () => {
    const text = JSON.stringify(s.publicRepairBoard()) + JSON.stringify(s.publicRepairLookup('PUB-MNT-0001'))
      + JSON.stringify(s.publicRepairLookup('PUB-MNT-0002'));
    for (const token of LEAK_TOKENS) assert.ok(!text.includes(token), `最终公开投影泄漏 ${token}`);
  });
}

console.log('\n[5] 备选路线 A 原语：粗承诺 + 独立可撤提醒（本样例选定 B，A 仍可用且受同一配额约束）');
{
  const s = freshSystem();
  const res = s.publishCoarseRepairPromise('PUB-MNT-0001', { at: '2026-12-07T10:00:00+08:00', actorId: 'DSK-LEAD' });
  check('路线 A 发布 v2 粗块并生成独立可撤提醒', () => {
    assert.equal(res.announcement.version, 'v2');
    assert.equal(res.announcement.policy, 'A_COARSE_PROMISE_REVOCABLE_REMINDER');
    assert.equal(res.reminder.independent, true);
    assert.equal(res.reminder.revocable, true);
    assert.equal(res.reminder.status, 'ACTIVE');
    assert.equal(res.reminder.id, 'REM-0002');
  });
  await checkAsync('路线 A 同日第二次承诺同样受一次重排配额限制', async () => {
    assert.throws(
      () => s.publishCoarseRepairPromise('PUB-MNT-0002', { at: '2026-12-07T10:30:00+08:00' }),
      (e) => e.code === 'DAYTIME_RESCHEDULE_LIMIT_ONE',
    );
  });
  const revoked = s.revokeRepairReminder('REM-0002', { reason: '批次核齐后改走细时段公告，粗提醒失实', actorId: 'DSK-LEAD', at: '2026-12-07T15:45:00+08:00' });
  check('独立提醒可单独撤销且不影响公告版本链', () => {
    assert.equal(revoked.status, 'REVOKED_STALE');
    const look = s.publicRepairLookup('PUB-MNT-0001');
    assert.equal(look.order.currentVersion, 'v2');
    assert.equal(look.history.length, 2);
  });
  check('粗承诺不产生可直接出工的值班行程（细时段才建行程）', () => {
    assert.equal(s.repairBackoffice().dutyTrips.length, 0);
  });
}

console.log('\n[6] 三个入口的能力矩阵');
{
  const s = freshSystem();
  const bo = s.repairBackoffice();
  const pub = bo.capabilityMatrix.public;
  const ctr = bo.capabilityMatrix.contractor;
  const intern = bo.capabilityMatrix.internal;
  check('公开入口：可读看板/按号回查/已批准段时间，但不能写、不见内部字段', () => {
    assert.equal(pub.readBoard, true);
    assert.equal(pub.lookupByPublicNo, true);
    assert.equal(pub.publishReschedule, false);
    assert.equal(pub.dispatchDuty, false);
    assert.equal(pub.revokeReminder, false);
    assert.equal(pub.lockReview, false);
    assert.equal(pub.editInternalDetails, false);
    assert.equal(pub.seeInternalHandler, false);
    assert.equal(pub.seeDetailTerms, false);
    assert.equal(pub.seeZoneCode, false);
  });
  check('承包商 W-02：可接受安排、可见授权区；无发布/派单/撤销/锁定权', () => {
    assert.deepEqual(ctr.workerAuthorizedZones, ['Z-B-H2', 'Z-B-EXT']);
    assert.equal(ctr.acceptArrangement, true);
    assert.equal(ctr.dispatchDuty, false);
    assert.equal(ctr.publishReschedule, false);
    assert.equal(ctr.revokeReminder, false);
    assert.equal(ctr.seeSignerName, false);
  });
  check('内勤入口：全部读模型与动作可用（仍受业务规则约束，如配额/授权）', () => {
    for (const k of ['publishReschedule', 'acceptArrangement', 'dispatchDuty', 'revokeReminder', 'lockReview', 'editInternalDetails', 'seeDetailTerms', 'seeWorkerPhone']) {
      assert.equal(intern[k], true, `internal.${k} 应为 true`);
    }
  });
}

console.log('\n[7] HTTP 端到端（真实 server.js 子进程 + fetch）');
const PORT = process.env.REPAIR_TEST_PORT || '4391';
const server = spawn(process.execPath, [join(root, 'server.js')], {
  cwd: root,
  env: { ...process.env, PORT, HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d.toString(); });
server.stderr.on('data', (d) => { serverLog += d.toString(); });

async function waitForServer() {
  const base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`${base}/api/overview`);
      if (res.ok) return base;
    } catch { /* 还没起来 */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server did not start. log:\n${serverLog}`);
}
async function api(base, path, options = {}) {
  const res = await fetch(`${base}${path}`, {
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

try {
  const base = await waitForServer();
  await checkAsync('GET /api/public/repair-board 初始可达', async () => {
    const r = await api(base, '/api/public/repair-board');
    assert.equal(r.status, 200);
    assert.equal(r.body.entry, 'public');
    assert.equal(r.body.items.length, 2);
  });
  await checkAsync('POST /api/repair/demo/prepare 准备维修旧案', async () => {
    const r = await api(base, '/api/repair/demo/prepare', { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.publicNos, ['PUB-MNT-0001', 'PUB-MNT-0002']);
  });
  await checkAsync('按号回查与 /api/public/repairs 别名都返回 v1', async () => {
    const a = await api(base, '/api/public/repair-orders/PUB-MNT-0001');
    const b = await api(base, '/api/public/repairs/PUB-MNT-0001?version=v1');
    assert.equal(a.body.order.currentVersion, 'v1');
    assert.equal(b.body.order.currentVersion, 'v1');
    assert.equal(b.body.order.window.granularity, 'COARSE_BLOCK');
  });
  await checkAsync('HB 传导后未齐批次发布被 HTTP 409 拒绝', async () => {
    const hb = await api(base, '/api/repair/demo/propagate-hb', { method: 'POST', body: {} });
    assert.equal(hb.status, 200);
    assert.equal(hb.body.signal.changeKind, 'FULL_LIFT');
    const pub = await api(base, '/api/repair/demo/publish-fine', { method: 'POST', body: {} });
    assert.equal(pub.status, 409);
    assert.equal(pub.body.code, 'REPAIR_BATCHES_NOT_RECONCILED');
  });
  await checkAsync('SP 传导 + 核齐发布成功，公开看板出现 v2 细段', async () => {
    const sp = await api(base, '/api/repair/demo/propagate-sp', { method: 'POST', body: {} });
    assert.equal(sp.body.signal.changeKind, 'PARTIAL_LIFT');
    const pub = await api(base, '/api/repair/demo/publish-fine', { method: 'POST', body: {} });
    assert.equal(pub.status, 200, JSON.stringify(pub.body));
    assert.equal(pub.body.dutyTrips.length, 3);
    const board = await api(base, '/api/public/repair-board');
    const text = JSON.stringify(board.body);
    for (const token of ['许勤', 'PRV-0001', 'Z-B-H2', 'CR-2026-011', 'WO-HB-1212', '林岚']) {
      assert.ok(!text.includes(token), `HTTP 公开看板泄漏 ${token}`);
    }
  });
  await checkAsync('承包商入口按 workerId 返回授权区与能力', async () => {
    const r = await api(base, '/api/contractor/repair-board?workerId=W-02');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.capabilities.workerAuthorizedZones, ['Z-B-H2', 'Z-B-EXT']);
    assert.equal(r.body.orders.find((o) => o.publicNo === 'PUB-MNT-0001').myDutyTrips.length, 1);
  });
  await checkAsync('HTTP 换字段许可后承包商视图降级，匿名公开不变', async () => {
    const anonBefore = JSON.stringify((await api(base, '/api/public/repair-board')).body);
    const g = await api(base, '/api/repair/grants/GRANT-LZ-01', { method: 'POST', body: { fields: { exactWindowTime: false } } });
    assert.equal(g.status, 200);
    assert.deepEqual(g.body.changed, ['exactWindowTime']);
    const cv = await api(base, '/api/contractor/repair-board?workerId=W-02');
    const hb = cv.body.orders.find((o) => o.publicNo === 'PUB-MNT-0001');
    assert.equal(hb.segments[0].granularity, 'DAY');
    const anonAfter = JSON.stringify((await api(base, '/api/public/repair-board')).body);
    assert.equal(anonAfter, anonBefore);
  });
  await checkAsync('HTTP 仅改内勤经办人/细条款，公开列表与按号回查保持相同', async () => {
    const lookBefore = JSON.stringify((await api(base, '/api/public/repair-orders/PUB-MNT-0001')).body);
    const upd = await api(base, '/api/repair/orders/PUB-MNT-0001/internal', {
      method: 'POST',
      body: { handlerName: 'HTTP 内勤经办人', detailTerms: 'HTTP-SECRET-TERMS 细条款' },
    });
    assert.equal(upd.status, 200);
    const lookAfter = await api(base, '/api/public/repair-orders/PUB-MNT-0001');
    assert.equal(JSON.stringify(lookAfter.body), lookBefore);
    const pubText = JSON.stringify((await api(base, '/api/public/repair-board')).body);
    assert.ok(!pubText.includes('HTTP-SECRET-TERMS'));
    assert.ok(!pubText.includes('HTTP 内勤经办人'));
  });
  await checkAsync('HTTP 越权派单 403、未知公开号 404、内勤导出完整', async () => {
    const bad = await api(base, '/api/repair/duty-trips', {
      method: 'POST',
      body: { publicNo: 'PUB-MNT-0001', segmentId: 'SEG-HB-V2-SCR-B-HB-POSTSHOW', workerIds: ['W-01'] },
    });
    assert.equal(bad.status, 403);
    assert.equal(bad.body.code, 'WORKER_ZONE_NOT_AUTHORIZED');
    const nf = await api(base, '/api/public/repair-orders/NO-SUCH-NO');
    assert.equal(nf.status, 404);
    const bo = await api(base, '/api/repair/backoffice');
    assert.equal(bo.status, 200);
    assert.equal(bo.body.dutyTrips.length, 3);
    assert.equal(bo.body.reviewItems[0].status, 'LOCKED_PENDING_REVIEW');
  });
} finally {
  server.kill('SIGTERM');
  await new Promise((r) => server.on('exit', r));
}

console.log('\n[8] 重新生成维修子系统导出物');
{
  const s = createSystem();
  s.reset();
  s.prepareRepairScenario();
  s.propagateHbRepairs();
  s.propagateSpRepairs();
  s.publishFineRepairReschedule();
  s.updateRepairInternalDetails('PUB-MNT-0001', { handlerName: '许勤', detailTerms: '内部细条款 v2（批次核齐后更新）：按 v2 细时段出工，完工签认。' }, { at: '2026-12-07T16:10:00+08:00' });
  await writeFile(join(outDir, 'repair-desk.json'), `${JSON.stringify(s.repairBackoffice(), null, 2)}\n`, 'utf8');
  await writeFile(join(outDir, 'repair-public-board.json'), `${JSON.stringify(s.publicRepairBoard(), null, 2)}\n`, 'utf8');
  await writeFile(join(outDir, 'repair-contractor-view.json'), `${JSON.stringify(s.contractorRepairView({ workerId: 'W-02' }), null, 2)}\n`, 'utf8');
  const summary = {
    ok: true,
    answerToOpeningQuestion: '场次暂停说明更新后，馆外维修单公开到“已批准公告版本内的维修时窗段”粒度：公开号 + 看板栏目 + 日期/起止时段 + 区域公开概称 + 公开版本；部分时窗解除必须逐段投影。经办人、细工单条款、工人身份/电话、授权维护区名单、隐私复核范围、签署人真名、排映案号与未批草稿不进匿名公开投影。',
    chosenPath: 'B_BATCH_VERIFIED_FINE_SEGMENTS',
    pathDecision: '白天看板一次重排配额留给两馆批次（CR-2026-011 的 HB 整单解除、AMEND-LIC-A-SP-01 的 SP 部分解除）核齐签字后的协调细时段发布；旧粗安排与独立提醒保留为可查版本，失实提醒被撤销，隐私事项锁定，按维护区授权创建值班行程。',
    granularity: s.repairOverview(),
    traceChecks: ['baseline_checks/cut.mjs', 'baseline_checks/window.mjs'],
    exports: ['exports/repair-desk.json', 'exports/repair-public-board.json', 'exports/repair-contractor-view.json'],
  };
  await writeFile(join(outDir, 'repair-summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  const md = [
    '# 馆外维修单：场次暂停更新后的公开粒度',
    '',
    '## 结论',
    '',
    summary.answerToOpeningQuestion,
    '',
    '## 选定路线：B（两馆批次核齐后发布可直接出工的细时段）',
    '',
    '- 白天对外看板只允许一次重排（按上海日配额）；该配额用于 HB/SP 两批次核齐签字后的协调发布（`BR-0001`，两单同出 v2）。',
    '- 旧安排 v1（HB 粗后台块 18:00–23:00，工人 W-02 已接受）保留在公开版本历史中，仍可凭公开号 `PUB-MNT-0001` 回查。',
    '- HB 批次信号 `MNT-SIG-HB-02`（FULL_LIFT）：`SCR-B-HB` 恢复可播，可用段为散场后 21:20–23:50；独立提醒 `REM-0001` 因前提失实撤销；隐私事项 `PRV-0001` 锁定为内部待复查。',
    '- SP 批次信号 `MNT-SIG-SP-02`（PARTIAL_LIFT）：下午场 `SCR-A-SP-PM` 暂停段 14:30–16:20 保留；晚场 `SCR-A-SP-EVE` 解除暂停，替换为散场后段 21:35–次日 00:05。',
    '- 值班行程按段创建并校验维护区授权：HB 段指派已接受旧安排且获授权的 W-02（W-03 同为 Z-B-H2 授权备员）；SP 两段指派 W-01（Z-A-H1 授权）。未授权工人派单返回 403。',
    '',
    '## 三个入口',
    '',
    '| 入口 | 能办/能看 | 边界 |',
    '|---|---|---|',
    '| 公开看板（匿名） | 公开列表、按公开号回查、已批准时窗段、历史版本 | 无任何写操作；不见经办人/细条款/区域代码/工人/隐私范围/签署人真名/排映案号 |',
    '| 承包商入口 | 按字段许可看细时段/区域代码/签署角色/案号追溯；工人可见本人行程与授权区；可接受安排 | 字段许可可逐字段收紧（细时段降级为日期）；不能发布/派单/撤提醒/锁复核/改内部条款 |',
    '| 内勤入口 | 全量工单、信号与签署链、批次闸门、许可台账、行程、提醒、复核、配额 | 所有写动作仍受配额、批次闸门与维护区授权约束 |',
    '',
    '## 不变量',
    '',
    '- 仅改复办有效范围：信号窗口按轮次更新（FULL_LIFT / PARTIAL_LIFT），公开公告只在核齐发布后换版。',
    '- 仅换承包商公开字段许可：承包商投影逐字段变化，匿名公开看板与内勤数据不变。',
    '- 公告窗与公开号不变、仅改内勤经办人或细条款：公开列表与按号回查 JSON 深相等（见 `scripts/repair-check.mjs` [1]）。',
    '',
  ].join('\n');
  await writeFile(join(outDir, 'repair-public-granularity.md'), `${md}\n`, 'utf8');
  console.log('  ✓ exports/repair-desk.json, repair-public-board.json, repair-contractor-view.json, repair-summary.json, repair-public-granularity.md');
}

console.log(`\n维修子系统自检全部通过：${passed} 组断言。`);
