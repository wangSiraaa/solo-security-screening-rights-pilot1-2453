/**
 * 窗口回归：用 baseline_checks/cut.mjs 与 baseline_checks/window.mjs 区分两条变更路径。
 *
 *   cut.mjs    → 复办原案 REPLAY_ORIGINAL_CASE（“cut”指版次剪辑版订正）：
 *       CR-2026-011 把乙馆旧别名回执订正为导演剪辑版封签 LOCK-HB-DIRECTORS-CUT →
 *       两馆重开一次性会话（新回执无同版见证）→ 撤回 REL-HB →
 *       在【原工单 WO-HB-1212】上追加复办轮次 → LIFTED_DIFFERENT_CUT，SCR-B-HB 解除暂停。
 *       输出：“Edition correction releases the one blocked screening ...”
 *
 *   window.mjs → 只取消一晚限制 ONLY_ONE_NIGHT_RESTRICTION_CUT（“window”指独占窗口）：
 *       保持 SP 同版，仅把 LIC-A-SP 独占截止从 2026-12-19 22:30 缩短到 18:00（晚场 19:30 前）→
 *       在【原工单 WO-SP-1219】上复办 → 下午场 SCR-A-SP-PM 仍 PAUSE，晚场 SCR-A-SP-EVE 变为 PLAYABLE。
 *       输出：“The noon hold survives the shorter window and the evening screening becomes playable.”
 *
 * 用法：
 *   node baseline_checks/run-window-regression.mjs
 *   node baseline_checks/run-window-regression.mjs --root /workspace/.worktrees/start \
 *        --out /workspace/exports/window-regression-start-checkout.json
 */

import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const mainRoot = resolve(here, '..');

const PATH_CHECKS = [
  {
    pathCode: 'REPLAY_ORIGINAL_CASE',
    pathLabel: '复办原案',
    script: 'cut.mjs',
    expectedPhrase: 'Edition correction releases the one blocked screening',
  },
  {
    pathCode: 'ONLY_ONE_NIGHT_RESTRICTION_CUT',
    pathLabel: '只取消一晚限制',
    script: 'window.mjs',
    expectedPhrase: 'The noon hold survives the shorter window',
  },
];

function parseArgs(argv) {
  const opts = { root: mainRoot, out: join(mainRoot, 'exports', 'window-regression.json') };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--root') opts.root = resolve(argv[++i]);
    else if (argv[i] === '--out') opts.out = resolve(argv[++i]);
  }
  return opts;
}

function runCheckScript(root, check) {
  const file = join(root, 'baseline_checks', check.script);
  const result = spawnSync(process.execPath, [file], { cwd: root, encoding: 'utf8' });
  const stdout = (result.stdout || '').trim();
  const stderr = (result.stderr || '').trim();
  return {
    pathCode: check.pathCode,
    pathLabel: check.pathLabel,
    script: check.script,
    file,
    exitCode: result.status,
    expectedPhrase: check.expectedPhrase,
    phraseMatched: stdout.includes(check.expectedPhrase),
    stdout,
    stderr,
  };
}

async function structuredClassification(root) {
  const systemUrl = pathToFileURL(join(root, 'src', 'system.js')).href;
  const { createSystem } = await import(systemUrl);

  // 路径一：复办原案（cut.mjs 的结构化等价复算）。
  const hb = createSystem();
  hb.prepareInitialCollision();
  const hbBefore = hb.roleExport('desk').workOrders.find((w) => w.id === 'WO-HB-1212');
  const hbResult = hb.runCorrectionAndReplayHb();
  const hbAfter = hb.roleExport('desk').workOrders.find((w) => w.id === 'WO-HB-1212');
  const hbRound = hbAfter.rounds.at(-1);
  const replayOriginalCase = {
    pathCode: 'REPLAY_ORIGINAL_CASE',
    checkScript: 'cut.mjs',
    workOrderId: 'WO-HB-1212',
    sameWorkOrderPreserved: hbResult.workOrder.id === hbBefore.id,
    beforeStatus: hbBefore.status,
    afterStatus: hbAfter.status,
    latestReasonCode: hbRound.reasonCode,
    targetScreeningIdsAfter: hbAfter.targetScreeningIds,
    roundCount: hbAfter.rounds.length,
    correctionId: 'CR-2026-011',
    classificationOk:
      hbBefore.status === 'PAUSED'
      && hbAfter.status === 'LIFTED_DIFFERENT_CUT'
      && hbRound.reasonCode === 'DIFFERENT_CUT'
      && Array.isArray(hbAfter.targetScreeningIds)
      && hbAfter.targetScreeningIds.length === 0
      && hbAfter.rounds.length > hbBefore.rounds.length,
  };

  // 路径二：只缩短一晚独占窗口（window.mjs 的结构化等价复算）。
  const sp = createSystem();
  sp.prepareInitialCollision();
  sp.shortenSpExclusivityToBeforeEvening();
  const spWo = sp.roleExport('desk').workOrders.find((w) => w.id === 'WO-SP-1219');
  const spRound = spWo.rounds.at(-1);
  const observed = new Map(
    (spRound.evaluation?.screeningDecisions || []).map((d) => [d.screeningId, d.decision]),
  );
  const amendment = sp._debugState().corrections.find((c) => c.id === 'AMEND-LIC-A-SP-01');
  const onlyOneNightRestrictionCut = {
    pathCode: 'ONLY_ONE_NIGHT_RESTRICTION_CUT',
    checkScript: 'window.mjs',
    workOrderId: 'WO-SP-1219',
    amendmentId: 'AMEND-LIC-A-SP-01',
    exclusiveEndAfter: amendment?.after || null,
    pmDecision: observed.get('SCR-A-SP-PM'),
    eveDecision: observed.get('SCR-A-SP-EVE'),
    pmStillPaused: observed.get('SCR-A-SP-PM') === 'PAUSE',
    eveningPlayable: observed.get('SCR-A-SP-EVE') === 'PLAYABLE',
    classificationOk:
      observed.get('SCR-A-SP-PM') === 'PAUSE'
      && observed.get('SCR-A-SP-EVE') === 'PLAYABLE'
      && amendment?.after === '2026-12-19T18:00:00+08:00',
  };

  const distinct = replayOriginalCase.workOrderId !== onlyOneNightRestrictionCut.workOrderId
    && replayOriginalCase.classificationOk
    && onlyOneNightRestrictionCut.classificationOk
    && replayOriginalCase.latestReasonCode === 'DIFFERENT_CUT'
    && onlyOneNightRestrictionCut.pmStillPaused && onlyOneNightRestrictionCut.eveningPlayable;

  return { replayOriginalCase, onlyOneNightRestrictionCut, pathsDistinct: distinct };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const scriptResults = PATH_CHECKS.map((check) => runCheckScript(opts.root, check));
  const scriptsPass = scriptResults.every((r) => r.exitCode === 0 && r.phraseMatched);

  let classification;
  let classificationError = null;
  try {
    classification = await structuredClassification(opts.root);
  } catch (error) {
    classificationError = error.stack || error.message;
  }

  const ok = scriptsPass && classification?.pathsDistinct === true;
  const report = {
    ok,
    generatedAt: new Date().toISOString(),
    root: opts.root,
    runner: 'baseline_checks/run-window-regression.mjs',
    scriptPathMapping: {
      'cut.mjs': 'REPLAY_ORIGINAL_CASE（复办原案：版次剪辑版订正 + 原工单 WO-HB-1212 复办解除）',
      'window.mjs': 'ONLY_ONE_NIGHT_RESTRICTION_CUT（只取消一晚限制：SP 独占窗口缩到 18:00，PM 暂停/EVE 可播）',
    },
    scripts: scriptResults,
    classification,
    classificationError,
  };

  await mkdir(dirname(opts.out), { recursive: true });
  await writeFile(opts.out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(`窗口回归（root=${opts.root}）`);
  for (const r of scriptResults) {
    const tag = r.exitCode === 0 && r.phraseMatched ? 'PASS' : 'FAIL';
    console.log(`  [${tag}] ${r.script} [${r.pathLabel}/${r.pathCode}] :: ${r.stdout || r.stderr}`);
  }
  if (classification) {
    const a = classification.replayOriginalCase;
    const b = classification.onlyOneNightRestrictionCut;
    console.log(`  [${a.classificationOk ? 'PASS' : 'FAIL'}] 复办原案（${a.checkScript}）${a.workOrderId} → ${a.afterStatus}（${a.latestReasonCode}，保留同一工单，轮次 ${a.roundCount}）`);
    console.log(`  [${b.classificationOk ? 'PASS' : 'FAIL'}] 只取消一晚限制（${b.checkScript}）${b.workOrderId}：PM=${b.pmDecision}，EVE=${b.eveDecision}（独占截止 ${b.exclusiveEndAfter}）`);
    console.log(`  [${classification.pathsDistinct ? 'PASS' : 'FAIL'}] 两条路径在脚本、工单、机制与结论上可区分`);
  } else {
    console.error(classificationError);
  }
  console.log(`报告已写入 ${opts.out}`);
  if (!ok) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
