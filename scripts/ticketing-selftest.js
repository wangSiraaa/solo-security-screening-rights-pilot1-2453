import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTicketing } from '../src/ticketing.js';
import { runNarrativeScenario } from '../src/ticketing-scenario.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'exports', 'ticketing');
await mkdir(outDir, { recursive: true });

const writeJson = async (name, value) => {
  const path = join(outDir, name);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
};

// 1. 完整叙事场景（含断言），落盘报告。
const scenario = runNarrativeScenario();
await writeJson('narrative-scenario.json', scenario);
assert.equal(scenario.ok, true);

// 2. 干净种子实例：岗位级投影、场次台账、按号追查、对账落盘。
const tk = createTicketing();
const desk = tk.deskView();
await writeJson('desk.json', desk);

const ledger = tk.sessionLedger('SCR-B-HB');
await writeJson('session-SCR-B-HB-ledger.json', ledger);
assert.equal(ledger.tickets.length, 63);
assert.equal(ledger.notificationBatch.ticketCount, 63);

const canonicalTrace = tk.trace('T-B-HB-0001');
await writeJson('trace-T-B-HB-0001.json', canonicalTrace);
assert.equal(canonicalTrace.vouchers[0].redemption.receiptNo, 'HX-0001');

const reconcile = tk.reconcile();
await writeJson('reconcile.json', reconcile);
assert.equal(reconcile.ok, true, `对账失败：${reconcile.checks.filter((c) => !c.ok).map((c) => c.code).join(',')}`);

// 3. 隐私边界：场次之外的 desk 投影不得包含逐票台账（tickets 行）与任何个人身份字段。
const deskText = JSON.stringify(desk);
for (const forbidden of ['"phone"', '"mobile"', '"idCard"', '"realName"', '"holderName"', '"email"']) {
  assert.ok(!deskText.includes(forbidden), `desk 投影不得含个人字段 ${forbidden}`);
}
assert.equal(desk.privacyBoundary.scope, 'DESK_OUTSIDE_SESSION');
assert.ok(!('tickets' in desk)); // deskView 不直接输出 63 行票台账
// 场次台账与按号追查允许票号/座位/类别，但同样不含身份字段。
const ledgerText = JSON.stringify(ledger);
for (const forbidden of ['"phone"', '"mobile"', '"idCard"', '"realName"']) {
  assert.ok(!ledgerText.includes(forbidden), `场次台账不得含个人字段 ${forbidden}`);
}

// 4. 与核心“复办原案”链（baseline_checks/cut.mjs 同一路径：HB 剪辑版订正）对接：
//    真实跑 CR-2026-011 + 新会话 + WO-HB-1212 复办解除，票务侧同步为 RESUMED 且变更链可查。
const resumeTk = createTicketing();
const resumed = resumeTk.resumeOriginalViaCoreReplay({ at: '2026-12-13T11:00:00+08:00' });
assert.equal(resumed.core.workOrderId, 'WO-HB-1212');
assert.equal(resumed.core.workOrderStatus, 'LIFTED_DIFFERENT_CUT');
assert.equal(resumed.core.reasonCode, 'DIFFERENT_CUT');
assert.deepEqual(resumed.core.targetScreeningIds, []);
assert.equal(resumed.ticketingStatusChange.to, 'RESUMED');
assert.deepEqual(resumed.ticketingStatusChange.changedFields, ['status']);
const chainAfterResume = resumeTk.trace('T-B-HB-0003').changeChain;
assert.ok(chainAfterResume.some((c) => String(c.ref).includes('WO-HB-1212#round-2')));
const dailyResumed = resumeTk.dailyEntry();
assert.equal(dailyResumed.headline, 'ORIGINAL_RESUME_RECALL');
await writeJson('core-replay-resume.json', resumed);

// 5. 与“只取消一晚限制”路径（baseline_checks/window.mjs：SP 独占窗口缩短）在票务侧互不混淆：
//    SP 是另一工单/另一场，票务模块接管的停映原场始终是 SCR-B-HB（HB 链），SP 窗口订正不改变本票务原场号。
const spSystem = tk.coreSystem;
// tk 的 core 已在构造时 prepare；直接调用 SP 缩短并复办（cut 路径）。
const sp = spSystem.shortenSpExclusivityToBeforeEvening();
const spRound = sp.workOrder.rounds.at(-1);
const spMap = new Map(spRound.evaluation.screeningDecisions.map((d) => [d.screeningId, d.decision]));
assert.equal(spMap.get('SCR-A-SP-PM'), 'PAUSE');
assert.equal(spMap.get('SCR-A-SP-EVE'), 'PLAYABLE');
assert.equal(tk.dailyEntry().originalSession.screeningId, 'SCR-B-HB');
await writeJson('cut-path-distinction.json', {
  path: 'ONLY_ONE_NIGHT_RESTRICTION_CUT',
  workOrderId: 'WO-SP-1219',
  pm: spMap.get('SCR-A-SP-PM'),
  eve: spMap.get('SCR-A-SP-EVE'),
  ticketingOriginalScreeningStill: 'SCR-B-HB',
  note: 'window.mjs 的 SP 窗口订正（只取消一晚限制）与 cut.mjs 的 HB 剪辑版复办（复办原案）是两条不同变更链；补看票务锚定 HB 停映原场。',
});

// 6. 汇总。
const summary = {
  ok: true,
  answer: scenario.answer,
  exports: [
    'exports/ticketing/desk.json',
    'exports/ticketing/session-SCR-B-HB-ledger.json',
    'exports/ticketing/trace-T-B-HB-0001.json',
    'exports/ticketing/reconcile.json',
    'exports/ticketing/narrative-scenario.json',
    'exports/ticketing/daily-two-treatments.json',
    'exports/ticketing/core-replay-resume.json',
    'exports/ticketing/cut-path-distinction.json',
  ],
  checks: {
    narrativeTimelineSteps: scenario.timeline.length,
    reconcileOk: reconcile.ok,
    twoTreatmentsDistinguished: scenario.outcomes.twoTreatments.distinctionVerified,
    coreReplayResume: resumed.core.workOrderStatus,
    cutPath: { pm: 'PAUSE', eve: 'PLAYABLE' },
    privacyBoundary: 'NO_PERSONAL_FIELDS',
  },
};
await writeJson('summary.json', summary);
console.log(JSON.stringify(summary, null, 2));
console.log('\n票务自检通过：类别核查、真实兑票、变更链、无记名凭条核销、按号双轨、两段路径、分配、两种日常处理、隐私边界均符合预期。');
