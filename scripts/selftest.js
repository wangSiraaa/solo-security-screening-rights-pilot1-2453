import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSystem, EXPORT_MATRIX, titleSimilarity } from '../src/system.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'exports');
const sheetDir = join(outDir, 'screening-sheets');
const snapshotDir = join(outDir, 'snapshots');

await mkdir(sheetDir, { recursive: true });
await mkdir(snapshotDir, { recursive: true });

const system = createSystem();
const writeJson = async (relative, value) => {
  const path = join(outDir, relative);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
};

function publicProjection(role) {
  return system.publicWorksFor(role);
}
function workByKey(projection, workKey) {
  return projection.works.find((w) => w.workKey === workKey);
}
function publicText(projection) {
  return JSON.stringify(projection);
}

function latestRound(wo) {
  return wo.rounds.at(-1);
}
function decisionMap(wo) {
  const round = latestRound(wo);
  const decisions = round.evaluation?.screeningDecisions || round.screeningDecisions || [];
  return Object.fromEntries(decisions.map((d) => [d.screeningId, d]));
}

// 0. 近似名启发式只用于排序/提示，不构成同版见证。
const lookalike = titleSimilarity('《午夜信笺》', '《午夜信札》');
assert.ok(lookalike >= 0.7, `测试数据应足够像，实际相似度 ${lookalike}`);

// 1. 初始：一次性会话、两馆分别确认、散会、推送最小包、排映台复核。
const initial = system.prepareInitialCollision();
let desk = system.roleExport('desk');
await writeJson('snapshots/01-initial-desk.json', desk);

assert.equal(desk.confirmedReleases.length, 2, '只能有 HB、SP 两个同版发布包');
assert.ok(!desk.confirmedReleases.some((r) => r.workKey === 'LT'), '近似名 LT 不得进入排映台');
assert.equal(desk.workOrders.length, 2);

const hbWo = desk.workOrders.find((w) => w.id === 'WO-HB-1212');
assert.equal(hbWo.status, 'PAUSED');
assert.deepEqual(hbWo.targetScreeningIds, ['SCR-B-HB']);
let hbDecisions = decisionMap(hbWo);
assert.equal(hbDecisions['SCR-B-HB'].decision, 'PAUSE');
assert.equal(hbDecisions['SCR-A-HB'].decision, 'PROCEED_FIRST_GRANT');
assert.equal(hbDecisions['SCR-B-HB'].sold, 63);

const spWoInitial = desk.workOrders.find((w) => w.id === 'WO-SP-1219');
assert.equal(spWoInitial.status, 'PAUSED');
assert.deepEqual([...spWoInitial.targetScreeningIds].sort(), ['SCR-A-SP-EVE', 'SCR-A-SP-PM']);

let archiveA = system.roleExport('archive-a');
let archiveB = system.roleExport('archive-b');
assert.equal(archiveA.electronicScreeningSheets.find((s) => s.id === 'SCR-B-HB'), undefined);
assert.equal(archiveB.electronicScreeningSheets.find((s) => s.id === 'SCR-A-HB'), undefined);

// 1b. 公开岗位：已获准公开的节目与场次可见；未公开备注、私有费用不可见。
let publicView = publicProjection('public');
await writeJson('snapshots/04-initial-public.json', publicView);
assert.equal(publicView.works.length, 2, '公开节目表只应含 HB、SP');
const hbPublic = workByKey(publicView, 'HB');
const spPublic = workByKey(publicView, 'SP');
assert.ok(hbPublic && spPublic, 'HB、SP 均应在公开节目表');
assert.ok(hbPublic.screenings.some((s) => s.screeningId === 'SCR-B-HB' && s.status === 'PAUSED'));
assert.ok(hbPublic.screenings.some((s) => s.screeningId === 'SCR-A-HB' && s.status === 'PLAYABLE'));
assert.ok(!workByKey(publicView, 'LT'), '近似名 LT 不应出现在公开节目表');
const publicText0 = publicText(publicView);
assert.ok(!publicText0.includes('feePrivate') && !publicText0.includes('internalNote'), '公开节目表不得含私有费用/内部备注');
assert.ok(!publicText0.includes('午夜信笺') && !publicText0.includes('午夜信札'), '公开节目表不得含近似名');
assert.ok(!publicText0.includes('RCPT-A-LT') && !publicText0.includes('RCPT-B-LT'), '公开节目表不得含非重合回执');
assert.ok(!publicText0.includes('采购底价'), '公开节目表不得含底价文本');

// 值班岗位下有本馆可见性：甲馆只见 A 场，乙馆只见 B 场；未公开备注仍属本馆合法可见。
const aStaffView = publicProjection('archive-a');
assert.ok(workByKey(aStaffView, 'HB').screenings.every((s) => s.archive === 'a'), '甲馆岗位不应看到乙馆放映单');
const bStaffView = publicProjection('archive-b');
assert.ok(workByKey(bStaffView, 'HB').screenings.every((s) => s.archive === 'b'), '乙馆岗位不应看到甲馆放映单');

// 2. 改名/版次订正为不同剪辑版；方案 B 必须重开 bilateral session 并复办原 WO。
const correction = system.runCorrectionAndReplayHb();
desk = system.roleExport('desk');
await writeJson('snapshots/02-after-cut-correction-desk.json', desk);

assert.equal(correction.workOrder.status, 'LIFTED_DIFFERENT_CUT');
assert.deepEqual(correction.workOrder.targetScreeningIds, []);
const hbAfterCut = desk.workOrders.find((w) => w.id === 'WO-HB-1212');
assert.equal(hbAfterCut.status, 'LIFTED_DIFFERENT_CUT');
assert.equal(latestRound(hbAfterCut).reasonCode, 'DIFFERENT_CUT');
const bHb = system.roleExport('archive-b').electronicScreeningSheets.find((s) => s.id === 'SCR-B-HB');
assert.equal(bHb.holdStatus, 'PLAYABLE_AFTER_RECHECK');
assert.equal(bHb.deskWorkOrderId, 'WO-HB-1212');

// HB 撤回后，公开节目表必须整包退出：不再有 HB 标题/场次/见证，只有撤回记录。
publicView = publicProjection('public');
await writeJson('snapshots/05-after-cut-correction-public.json', publicView);
assert.ok(!workByKey(publicView, 'HB'), '撤回的 HB 发布包不得继续出现在公开节目表');
assert.ok(workByKey(publicView, 'SP'), 'SP 仍应保留在公开节目表');
const publicText1 = publicText(publicView);
assert.ok(!publicText1.includes('SCR-B-HB'), '已撤回场次不得残留在公开节目表');
assert.ok(!publicText1.includes('雾港回声') && !publicText1.includes('夜航雾港'), '已撤回节目名不得残留在公开节目表');
assert.ok(!publicText1.includes('REL-HB') && !publicText1.includes('WIT-0002'), '撤回发布包/被推翻见证不得残留在公开投影');
assert.deepEqual(publicView.works.map((w) => w.workKey), ['SP'], '撤回后公开投影只应保留 SP');

// 值班内勤视图：合法值班者仍可读取获准的本馆备注（此处以本馆完整合同为准）。
assert.ok(system.roleExport('archive-a').originalLicenses.some((l) => l.internalNote.includes('甲馆首任独占')), '甲馆值班视图应保留本馆内部备注');

const trustAfterCorrection = system.roleExport('trust');
assert.equal(trustAfterCorrection.activeOneTimeSessions.length, 0, '散会后不得保留活动会话');
assert.equal(JSON.stringify(trustAfterCorrection.activeOneTimeSessions).includes('oneTimeHandle'), false);

const alone = system.attemptCaseNumberOnlyRecheck('WO-HB-1212');
assert.equal(alone.allowed, false);
assert.equal(alone.code, 'NEEDS_BOTH_PARTIES');
assert.equal(alone.canReadStoredWorkOrder, true);

// 3. 保持 SP 同版，只把甲馆独占期缩短到 18:00（19:30 晚场前），复办原 WO。
const amendment = system.shortenSpExclusivityToBeforeEvening();
desk = system.roleExport('desk');
await writeJson('snapshots/03-after-exclusivity-amendment-desk.json', desk);

const spWo = desk.workOrders.find((w) => w.id === 'WO-SP-1219');
assert.equal(spWo.status, 'PAUSED');
assert.deepEqual(spWo.targetScreeningIds, ['SCR-A-SP-PM']);
const spDecisions = decisionMap(spWo);
assert.equal(spDecisions['SCR-A-SP-PM'].decision, 'PAUSE');
assert.equal(spDecisions['SCR-A-SP-PM'].inMutualExclusiveOverlap, true);
assert.equal(spDecisions['SCR-A-SP-EVE'].decision, 'PLAYABLE');
assert.equal(spDecisions['SCR-A-SP-EVE'].inMutualExclusiveOverlap, false);

archiveA = system.roleExport('archive-a');
const pm = archiveA.electronicScreeningSheets.find((s) => s.id === 'SCR-A-SP-PM');
const eve = archiveA.electronicScreeningSheets.find((s) => s.id === 'SCR-A-SP-EVE');
assert.equal(pm.holdStatus, 'PAUSED_FOR_RIGHTS_COLLISION');
assert.equal(eve.holdStatus, 'PLAYABLE_AFTER_RECHECK');

// SP 订正后公开节目表跟随新版本：下午场暂停、晚场可放映。
publicView = publicProjection('public');
await writeJson('snapshots/06-after-exclusivity-amendment-public.json', publicView);
const spAfter = workByKey(publicView, 'SP');
assert.equal(spAfter.screenings.find((s) => s.screeningId === 'SCR-A-SP-PM').status, 'PAUSED');
assert.equal(spAfter.screenings.find((s) => s.screeningId === 'SCR-A-SP-EVE').status, 'PLAYABLE');

// 4. 最终四岗导出 + 公开节目表导出。
const finalExports = {
  'archive-a.json': system.roleExport('archive-a'),
  'archive-b.json': system.roleExport('archive-b'),
  'trust.json': system.roleExport('trust'),
  'desk.json': desk,
  'governance.json': system.roleExport('governance'),
  'public.json': publicView,
};
for (const [name, data] of Object.entries(finalExports)) await writeJson(name, data);
// 独立的公开东/西潮岗位投影与公开导出（重新生成，可单独核对）。
await writeJson('public-export.json', system.roleExport('public'));
await writeJson('snapshots/07-final-public-staff-a.json', system.publicWorksFor('archive-a'));
await writeJson('snapshots/08-final-public-staff-b.json', system.publicWorksFor('archive-b'));

// 5. 边界断言：排映台不得见全合同/非重合目录；各馆不得导出对馆原册。
const deskText = JSON.stringify(desk);
assert.ok(!deskText.includes('feePrivate'), '排映台导出不得含私有费用字段');
assert.ok(!deskText.includes('internalNote'), '排映台导出不得含内部备注字段');
assert.ok(!deskText.includes('午夜信笺'), '排映台不得见 A 馆非重合 LT 目录标题');
assert.ok(!deskText.includes('午夜信札'), '排映台不得见 B 馆非重合 LT 目录标题');
assert.ok(!deskText.includes('RCPT-A-LT'), '排映台不得见非重合回执号');

// 公开导出同样执行这些边界，并在撤回后不含 HB 场次/标题。
const finalPublicText = JSON.stringify(finalExports['public.json']);
assert.ok(!finalPublicText.includes('feePrivate') && !finalPublicText.includes('internalNote'));
assert.ok(!finalPublicText.includes('RCPT-A-LT') && !finalPublicText.includes('午夜信笺') && !finalPublicText.includes('午夜信札'));
assert.ok(!finalPublicText.includes('SCR-B-HB') && !finalPublicText.includes('夜航雾港'), '公开导出不得含已撤回场次');
const publicExportText = JSON.stringify(system.roleExport('public'));
assert.ok(!publicExportText.includes('SCR-B-HB') && !publicExportText.includes('WIT-0002') && !publicExportText.includes('REL-HB'), '公开导出不得残留撤回项');

const aText = JSON.stringify(finalExports['archive-a.json']);
assert.ok(!aText.includes('B-CAT-'), '甲馆导出不得含乙馆目录行号');
assert.ok(!aText.includes('LIC-B-'), '甲馆导出不得含乙馆合同');const bText = JSON.stringify(finalExports['archive-b.json']);
assert.ok(!bText.includes('A-CAT-'), '乙馆导出不得含甲馆目录行号');
assert.ok(!bText.includes('LIC-A-'), '乙馆导出不得含甲馆合同');
const trustText = JSON.stringify(finalExports['trust.json']);
assert.ok(!trustText.includes('feePrivate'), '回执岗不应掌握合同价格');
assert.ok(!trustText.includes('SCR-A-SP-PM'), '回执岗不应掌握放映单');

// 6. 生成几张本地电子放映单 CSV。
function csvCell(value) {
  const s = value == null ? '' : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function sheetCsv(roleExport) {
  const rows = roleExport.electronicScreeningSheets.map((r) => ({ ...r, screeningId: r.id }));
  const header = ['sheetId', 'screeningId', 'workKey', 'hall', 'start', 'end', 'sold', 'capacity', 'holdStatus', 'deskWorkOrderId'];
  const lines = [header.join(',')];
  for (const r of rows) lines.push(header.map((k) => csvCell(r[k])).join(','));
  return `${lines.join('\n')}\n`;
}
await writeFile(join(sheetDir, 'archive-a-electronic-sheets.csv'), sheetCsv(finalExports['archive-a.json']), 'utf8');
await writeFile(join(sheetDir, 'archive-b-electronic-sheets.csv'), sheetCsv(finalExports['archive-b.json']), 'utf8');

const matrixMd = [
  '# 各岗位最终可单独导出的资料',
  '',
  ...EXPORT_MATRIX.flatMap((row) => [
    `## ${row.name} (` + '`' + row.post + '`)',
    '',
    '**可以单独导出：**',
    ...row.aloneCanExport.map((x) => `- ${x}`),
    '',
    '**不能单独还原/导出：**',
    ...row.aloneCannotReconstruct.map((x) => `- ${x}`),
    '',
  ]),
].join('\n');
await writeFile(join(outDir, 'export-matrix.md'), `${matrixMd}\n`, 'utf8');

const summary = {
  ok: true,
  architecture: 'B_ONE_TIME_SESSION',
  lookalikeTitleSimilarity: Number(lookalike.toFixed(2)),
  initialPause: { workOrder: 'WO-HB-1212', screeningId: 'SCR-B-HB', start: '2026-12-12T19:00:00+08:00' },
  decoy: { pair: 'P-LT', releasedToDesk: false },
  cutCorrection: { correction: 'CR-2026-011', workOrder: 'WO-HB-1212', status: 'LIFTED_DIFFERENT_CUT' },
  exclusivityAmendment: {
    amendment: 'AMEND-LIC-A-SP-01',
    exclusiveEnd: '2026-12-19T18:00:00+08:00',
    paused: ['SCR-A-SP-PM 14:30-16:20'],
    playable: ['SCR-A-SP-EVE 19:30-21:20'],
  },
  exports: Object.keys(finalExports).map((f) => `exports/${f}`).concat('exports/public-export.json'),
  publicBoard: {
    activeWorks: publicView.works.map((w) => w.workKey),
    withdrawn: ['REL-HB'],
    screeningStatus: {
      'SCR-A-SP-PM': spAfter.screenings.find((s) => s.screeningId === 'SCR-A-SP-PM').status,
      'SCR-A-SP-EVE': spAfter.screenings.find((s) => s.screeningId === 'SCR-A-SP-EVE').status,
      'SCR-B-SP-EVE': spAfter.screenings.find((s) => s.screeningId === 'SCR-B-SP-EVE').status,
    },
  },
};
await writeJson('selftest-summary.json', summary);

console.log(JSON.stringify(summary, null, 2));
console.log('\n自检通过：初始撞期、近似名隔离、改名订正解除、独占期边界、岗位导出边界均符合预期。');
