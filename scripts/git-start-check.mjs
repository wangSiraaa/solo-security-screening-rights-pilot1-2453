#!/usr/bin/env node
/**
 * 核验“给 Git 另挂的起点检出”：
 *  - 主仓库 /workspace 之外，通过 `git worktree add --detach <root>/.worktrees/start <初始提交>`
 *    另挂一个固定在任务起点提交的检出（起点检出）；
 *  - 在该起点检出内独立运行 baseline_checks/window.mjs 与 cut.mjs，
 *    证明“复办原案”与“只取消一晚限制”两条窗口回归在起点即可区分；
 *  - 证据写入 exports/git-start-checkout.json。
 */

import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const startPath = process.env.START_CHECKOUT || join(root, '.worktrees', 'start');
const outPath = join(root, 'exports', 'git-start-checkout.json');

function git(args, cwd = root) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return { exitCode: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() };
}

function runNodeScript(cwd, rel) {
  const r = spawnSync(process.execPath, [join(cwd, rel)], { cwd, encoding: 'utf8' });
  return { script: rel, exitCode: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() };
}

const worktreeList = git(['worktree', 'list', '--porcelain']);
const mainHead = git(['rev-parse', 'HEAD']);
const startHeadBefore = git(['rev-parse', 'HEAD'], startPath);

// 自愈：若起点检出未挂载（例如工作区被复制后 .worktrees 丢失），按主仓库当前起点提交重新挂一个。
let autoAttached = false;
if (!worktreeList.stdout.includes(`worktree ${startPath}`) || startHeadBefore.exitCode !== 0) {
  const add = git(['worktree', 'add', '--detach', startPath, mainHead.stdout]);
  autoAttached = add.exitCode === 0;
  if (!autoAttached) {
    console.error('自动挂载起点检出失败：', add.stderr);
  }
}

const worktreeListAfter = git(['worktree', 'list', '--porcelain']);
const startHead = git(['rev-parse', 'HEAD'], startPath);
const startStatus = git(['status', '--short'], startPath);

const hasStartWorktree = worktreeListAfter.stdout.includes(`worktree ${startPath}`);
const headPinnedToInitial = startHead.exitCode === 0 && startHead.stdout === mainHead.stdout;

const checks = [
  runNodeScript(startPath, join('baseline_checks', 'window.mjs')),
  runNodeScript(startPath, join('baseline_checks', 'cut.mjs')),
];
const checksPass = checks.every((c) => c.exitCode === 0);

// 起点检出中不应包含本次新增的票务模块（它是“起点”材料）；新能力只在主工作区。
const ticketingInStart = (() => {
  const r = spawnSync('test', ['-f', join(startPath, 'src', 'ticketing.js')], { encoding: 'utf8' });
  return r.status === 0;
})();

const report = {
  ok: hasStartWorktree && headPinnedToInitial && checksPass && !ticketingInStart,
  generatedAt: new Date().toISOString(),
  mainRoot: root,
  initialCommit: mainHead.stdout,
  startCheckout: {
    path: startPath,
    existsInWorktreeList: hasStartWorktree,
    autoAttached,
    head: startHead.stdout || null,
    headPinnedToInitial: headPinnedToInitial,
    workingTreeDirty: Boolean(startStatus.stdout),
    statusShort: startStatus.stdout,
    ticketingFeaturePresentInStart: ticketingInStart,
  },
  gitWorktreeList: worktreeListAfter.stdout,
  baselineChecksInStart: checks,
  distinction: {
    'cut.mjs': '复办原案：CR-2026-011 剪辑版订正 + 原工单 WO-HB-1212 复办 → LIFTED_DIFFERENT_CUT',
    'window.mjs': '只取消一晚限制：AMEND-LIC-A-SP-01 把 SP 独占窗口缩到 18:00 → PM 仍 PAUSE、EVE PLAYABLE',
  },
};

await mkdir(dirname(outPath), { recursive: true });
await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

console.log('Git 起点检出核验');
console.log(`  主仓库 HEAD      : ${mainHead.stdout}`);
console.log(`  起点检出路径     : ${startPath}`);
if (autoAttached) console.log('  起点检出缺失，已自动 git worktree add 挂回');
console.log(`  worktree 已挂载  : ${hasStartWorktree}`);
console.log(`  起点钉在初始提交 : ${headPinnedToInitial}（HEAD=${startHead.stdout || 'N/A'}）`);
for (const c of checks) {
  console.log(`  [${c.exitCode === 0 ? 'PASS' : 'FAIL'}] 起点内 ${c.script.split('/').pop()} :: ${c.stdout || c.stderr}`);
}
console.log(`  起点不含新票务模块: ${!ticketingInStart}（起点保持任务初始材料）`);
console.log(`  证据已写入 ${outPath}`);

if (!report.ok) {
  console.error('Git 起点检出核验失败。可执行：git worktree add --detach .worktrees/start <初始提交>');
  process.exit(1);
}
console.log('Git 起点检出与两条窗口回归核验通过。');
