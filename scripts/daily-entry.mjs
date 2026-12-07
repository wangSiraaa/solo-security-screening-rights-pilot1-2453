#!/usr/bin/env node
/**
 * 日常入口：node scripts/daily-entry.mjs
 *
 * 从日常票务入口（同一 dailyEntry 投影）演示任务书要求的两种不同处理：
 *   路径一：保留那张合法补看的票（种子 T-B-HB-0001 → BV-0001 → HX-0001），
 *           先【仅改场次状态】SCR-B-HB STOPPED→RESUMED（余位一字段不动）；
 *   路径二：另起干净实例，【再单改剩余位】MK-IMM-1212 remainingSeats 9→0（场次状态不动）。
 * 并把结构化结果写入 exports/ticketing/daily-two-treatments.json。
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTicketing, runTwoTreatmentDemo, ANSWER } from '../src/ticketing.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'exports', 'ticketing');
await mkdir(outDir, { recursive: true });

const demo = runTwoTreatmentDemo();

// 再取一份当前种子台账的日常视图与对账，作为入口默认输出。
const desk = createTicketing();
const daily = desk.dailyEntry();
const reconcile = desk.reconcile();
const canonical = desk.trace('T-B-HB-0001');

const payload = {
  generatedAt: new Date().toISOString(),
  entry: 'scripts/daily-entry.mjs（日常入口）',
  answer: ANSWER,
  preservedLegalMakeupTicket: {
    originalTicketNo: 'T-B-HB-0001',
    voucherNo: canonical.vouchers[0].voucherNo,
    voucherLabel: ANSWER.answerLabel,
    status: canonical.vouchers[0].status,
    receiptNo: canonical.vouchers[0].redemption.receiptNo,
    redeemedAt: canonical.vouchers[0].redemption.redeemedAt,
    sessionId: canonical.vouchers[0].scope.sessionId,
    seatNo: canonical.vouchers[0].redemption.seatNo,
    shareAccount: canonical.shareAccount,
  },
  twoTreatmentDemo: demo,
  defaultDailyView: {
    headline: daily.headline,
    primaryCode: daily.primaryTreatment.code,
    immediateSessionTreatment: daily.immediateSessionTreatment,
    queueCounts: daily.queueCounts,
    counts: daily.counts,
    allocationPolicy: daily.allocationPolicy,
  },
  reconcile: { ok: reconcile.ok, checks: reconcile.checks.map((c) => ({ code: c.code, ok: c.ok, detail: c.detail })) },
};

const outPath = join(outDir, 'daily-two-treatments.json');
await writeFile(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

const line = (s) => console.log(s);
line('');
line('═══════════════════════════════════════════════════════════');
line(`问：${ANSWER.question}`);
line(`答：观众凭原场号 ${ANSWER.originalScreeningId} 核验“替代资格”后，领取【${ANSWER.answerLabel}】（BV-*，无记名、可实际核销）。`);
line('═══════════════════════════════════════════════════════════');
line('');
line('【保留的一张合法补看票】');
line(`  原票 T-B-HB-0001（普通场）→ 资格 AQ-0001 → 凭条 ${payload.preservedLegalMakeupTicket.voucherNo}`);
line(`  → 核销回执 ${payload.preservedLegalMakeupTicket.receiptNo} @ ${payload.preservedLegalMakeupTicket.sessionId} 座位 ${payload.preservedLegalMakeupTicket.seatNo}`);
line('');
line('【处理一】先仅改场次状态：SCR-B-HB STOPPED → RESUMED（只改 status）');
line(`  日常入口产出：${demo.statusOnlyPath.dailyAfter.headline}`);
line(`  标题：${demo.statusOnlyPath.dailyAfter.primaryTitle}`);
line(`  隔离核验：changedFields=${demo.statusOnlyPath.mutation.changedFields.join('+')}；紧接新场余位仍为 ${demo.statusOnlyPath.isolation.mkImmRemainingSeatsAfterStatusOnlyChange}（基线 9，未触碰）`);
line('');
line('【处理二】再单改剩余位：MK-IMM-1212 remainingSeats 9 → 0（只改 remainingSeats）');
line(`  日常入口产出：${demo.seatsOnlyPath.dailyAfter.headline}`);
line(`  紧接新场处理：${demo.seatsOnlyPath.dailyAfter.immediate.code}（余位 ${demo.seatsOnlyPath.dailyAfter.immediate.remainingSeats}）`);
line(`  隔离核验：changedFields=${demo.seatsOnlyPath.mutation.changedFields.join('+')}；原场状态仍为 ${demo.seatsOnlyPath.isolation.originalStatusAfterSeatOnlyChange}，新场状态仍为 ${demo.seatsOnlyPath.isolation.immediateSessionStatusAfterSeatOnlyChange}`);
line('');
line(`【两种处理可区分】headlinesDiffer=${demo.distinction.headlinesDiffer}，verified=${demo.distinction.verified}`);
line(`【全局对账】${reconcile.ok ? '全部通过' : '存在失败'}：${reconcile.checks.map((c) => `${c.code}=${c.ok ? 'OK' : 'FAIL'}`).join('；')}`);
line(`【报告】${outPath}`);
line('');

if (!demo.distinction.verified || !reconcile.ok) {
  console.error('日常入口演示未通过：两种处理区分或对账失败。');
  process.exit(1);
}
console.log('日常入口两种处理演示通过。');
