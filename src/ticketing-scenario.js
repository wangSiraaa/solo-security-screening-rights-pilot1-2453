/**
 * 补看凭条完整叙事场景（可被自检 / baseline_checks / HTTP 演示接口复用）。
 *
 * 时间线（虚构情景，+08:00）：
 *  12-12 18:30  SCR-B-HB 因 WO-HB-1212 权利撞期停映；18:35 按原场号通知 63 张票。
 *  12-12 18:42  保留的合法补看票 T-B-HB-0001 走完全链：AQ-0001 → BV-0001 → HX-0001（MK-IMM-1212 21:40 新场）。
 *  12-12 18:50  路径 A：陪看票 T-B-HB-0004 早先承兑唯一陪看段 → BV 签发并冻结 → 次日 14:52 在独立陪看场核销 HX。
 *  12-13 10:00  原场恢复（晚于紧接新场出票）；T-B-HB-0004 未转化的正片段在恢复原场兑票；已兑陪看段拒绝再领。
 *  12-13 18:58  路径 B：普通票 T-B-HB-0006 到 MK-REG-1213 签到前才确定兑现（签发即核销）。
 *  12-13 18:00/18:20  稀缺余位分配：已通知未决者按票号优先；余位释放给后到者 LC-01/LC-02（FIFO）。
 *
 * 任何不变量被破坏都会抛错；成功则返回可写盘/可展示的报告。
 */

import assert from 'node:assert/strict';
import { createTicketing, runTwoTreatmentDemo, ANSWER } from './ticketing.js';

const AT = {
  earlyAccept: '2026-12-12T18:50:00+08:00',
  companionRedeem: '2026-12-13T14:52:00+08:00',
  resume: '2026-12-13T10:00:00+08:00',
  admitCompanionTicketScreen: '2026-12-13T18:40:00+08:00',
  allocateNotified: '2026-12-13T18:00:00+08:00',
  allocateLate: '2026-12-13T18:20:00+08:00',
  lateCheckin: '2026-12-13T18:58:00+08:00',
  daily: '2026-12-13T19:10:00+08:00',
};

export function runNarrativeScenario() {
  const tk = createTicketing();
  const timeline = [];
  const record = (stage, at, summary, extra = {}) => {
    timeline.push({ stage, at, summary, ...extra });
  };
  const expectThrow = (fn, codePart, label) => {
    try {
      fn();
    } catch (error) {
      assert.ok(
        error.code && error.code.includes(codePart),
        `${label}：期望错误码含 ${codePart}，实际 ${error.code} / ${error.message}`,
      );
      return error;
    }
    throw new assert.AssertionError({ message: `${label}：应当被拒绝（${codePart}）但成功了` });
  };

  // —— 0. 开场答案与那张保留的合法补看票 ——
  const canonicalTrace = tk.trace('T-B-HB-0001');
  const canonicalVoucher = canonicalTrace.vouchers[0];
  assert.equal(canonicalVoucher.status, 'REDEEMED');
  assert.equal(canonicalVoucher.bearer, true);
  assert.ok(canonicalVoucher.redemption?.receiptNo?.startsWith('HX-'));
  assert.equal(canonicalTrace.shareAccount.convertedAlternativeShares, 1);
  assert.equal(canonicalTrace.reconciliation.ok, true);
  record('CANONICAL_MAKEUP_PRESERVED', AT.earlyAccept, 'T-B-HB-0001 的无记名凭条已真实核销，原正片份额已转化', {
    voucherNo: canonicalVoucher.voucherNo,
    receiptNo: canonicalVoucher.redemption.receiptNo,
    sessionId: canonicalVoucher.scope.sessionId,
    seatNo: canonicalVoucher.redemption.seatNo,
  });

  // —— 1. 本场已售类别 / 真实兑票 / 变更链核查 ——
  const sales = tk.categorySales('SCR-B-HB');
  assert.equal(sales.ledgerTotal, 63);
  assert.equal(sales.sheetSold, 63);
  assert.equal(sales.ledgerMatchesSheetSold, true);
  assert.equal(sales.categories.REGULAR.sold, 51);
  assert.equal(sales.categories.COMPANION.sold, 12);
  assert.equal(sales.categories.REGULAR.originalRedeemed + sales.categories.COMPANION.originalRedeemed, 3);
  const chain = tk.sessionLedger('SCR-B-HB').changeChain;
  assert.ok(chain.some((c) => String(c.kind).startsWith('CORE') && c.ref === 'WO-HB-1212#round-1'), '变更链须含 WO-HB-1212 第 1 轮真实暂停');
  assert.ok(chain.some((c) => c.kind === 'SCREENING_HALT'));
  assert.ok(chain.some((c) => c.kind === 'NOTICE_BATCH'));
  record('CATEGORY_REDEMPTION_CHAIN_VERIFIED', AT.earlyAccept, '63 张=51 普通+12 陪看；3 张停映前已真实检票；变更链含 WO-HB-1212 暂停轮', {
    categories: { REGULAR: 51, COMPANION: 12 },
    preHaltRedeemed: ['T-B-HB-0002', 'T-B-HB-0010', 'T-B-HB-0025'],
    chainSteps: chain.length,
  });

  // —— 2. 停映前已兑原服务的票，不能再建替代资格/兑陪看 ——
  const rejected = expectThrow(() => tk.createQualification({ ticketNo: 'T-B-HB-0002' }), 'ORIGINAL_SERVICE_ALREADY_REDEEMED', '已兑原服务票 T-B-HB-0002');
  record('ORIGINAL_REDEEMED_EXCLUDED', AT.earlyAccept, 'T-B-HB-0002/0010/0025 已真实兑原服务，资格核验直接拒绝', { code: rejected.code });

  // —— 3. 路径 A：早先承兑陪看一段并冻结原票相应权益 ——
  const early = tk.acceptEarlyPartial({
    ticketNo: 'T-B-HB-0004',
    segmentKind: 'COMPANION',
    sessionId: 'MK-CMP-1213',
    termsId: 'IT-COMPANION-ONCE',
    at: AT.earlyAccept,
  });
  assert.equal(early.voucher.status, 'ISSUED');
  assert.equal(early.voucher.bearer, true);
  assert.equal(early.share.frozenShares, 1);
  assert.equal(early.share.availableOriginalShares, 1); // 正片段仍可用
  const cmpSessionAfterIssue = tk.trace(early.voucher.voucherNo);
  assert.equal(cmpSessionAfterIssue.voucher.scope.sessionKind, 'COMPANION');
  assert.ok(cmpSessionAfterIssue.voucher.scope.explicitScope.includes('陪看接待段'));
  record('EARLY_PARTIAL_FREEZE', AT.earlyAccept, 'T-B-HB-0004 早先承兑唯一陪看段，BV 签发即预留陪看厅真位并冻结该段', {
    ticketNo: 'T-B-HB-0004',
    voucherNo: early.voucher.voucherNo,
    termsId: early.voucher.termsId,
    frozenSegment: 'COMPANION',
    remainingAfterReserve: early.seat.remainingSeats,
  });

  // 陪看场独立接待能力与真实空位
  const desk = tk.deskView();
  const cmpSession = desk.makeupDesk.sessions.find((s) => s.id === 'MK-CMP-1213');
  assert.equal(cmpSession.companionReception.independent, true);
  assert.ok(cmpSession.remainingSeats >= 0);

  // —— 4. 陪看凭条实际核销（独立陪看接待台签到） ——
  const earlyRedeem = tk.redeemVoucher(early.voucher.voucherNo, {
    seatNo: 'CMP-R1-S02',
    at: AT.companionRedeem,
    clerk: '陪看接待岗 C1',
    gate: '陪看接待厅·独立签到核销口',
  });
  assert.equal(earlyRedeem.voucher.status, 'REDEEMED');
  assert.ok(earlyRedeem.receipt.receiptNo.startsWith('HX-'));
  assert.equal(earlyRedeem.share.convertedAlternativeShares, 1);
  assert.equal(earlyRedeem.share.frozenShares, 0);
  expectThrow(() => tk.redeemVoucher(early.voucher.voucherNo, {}), 'VOUCHER_ALREADY_REDEEMED', '陪看凭条重复核销');
  record('COMPANION_SEGMENT_REDEEMED', AT.companionRedeem, '陪看段在独立陪看场核销为 HX，原票该段转为 CONVERTED；重复核销被拒', {
    voucherNo: early.voucher.voucherNo,
    receiptNo: earlyRedeem.receipt.receiptNo,
    seatNo: 'CMP-R1-S02',
  });

  // —— 5. 原场恢复（晚于新场出票）：仅改状态的日常处理 ——
  const resumeChange = tk.setSessionStatus('SCR-B-HB', 'RESUMED', {
    reason: '权利暂停随后解除（场景化状态恢复；复办原案另见 resumeOriginalViaCoreReplay）',
    chainRef: 'SCENARIO-RESUME-AFTER-NEW-TICKETS',
    at: AT.resume,
  });
  assert.deepEqual(resumeChange.changedFields, ['status']);

  // T-0004 未转化的正片段在恢复原场按号兑票（两类票的实际用票效果）
  const admit = tk.admitOriginalTicket('T-B-HB-0004', { at: AT.admitCompanionTicketScreen });
  assert.equal(admit.originalRedemption.kind, 'ORIGINAL_SERVICE_CHECKED_IN_AFTER_RESUME');
  assert.equal(admit.share.redeemedOriginalShares, 1);
  assert.equal(admit.share.convertedAlternativeShares, 1);
  record('ORIGINAL_RESUME_AND_SEGMENT_EFFECTS', AT.resume, '原场恢复后 T-B-HB-0004 正片段兑原服务；陪看段保持已转化', {
    changedFields: resumeChange.changedFields,
    admitAt: AT.admitCompanionTicketScreen,
    screeningEffect: 'REDEEMED_ORIGINAL',
    companionEffect: 'CONVERTED_VIA_HX',
  });

  // 已经兑出的陪看段不能在原场恢复时再领
  expectThrow(
    () => tk.issueVoucher({ ticketNo: 'T-B-HB-0004', sessionId: 'MK-CMP-1213', segmentKind: 'COMPANION' }),
    'SEGMENT_ALREADY_CONVERTED',
    '原场恢复后重复领取已兑陪看段',
  );
  // 同一原票正片段重复办理原场兑票是幂等的（不会产生第二条兑票）。
  const admitAgain = tk.admitOriginalTicket('T-B-HB-0004', { at: AT.admitCompanionTicketScreen });
  assert.equal(admitAgain.reused, true);
  record('CONSUMED_COMPANION_SEGMENT_NOT_REISSUED', AT.resume, 'T-B-HB-0004 已兑陪看段再次申领被 SEGMENT_ALREADY_CONVERTED 拒绝；正片段重复检票幂等');

  // —— 6. 路径 B：后到决策——到替代场签到前才确定兑现 ——
  const late = tk.commitAtCheckin({
    ticketNo: 'T-B-HB-0006',
    sessionId: 'MK-REG-1213',
    segmentKind: 'SCREENING',
    seatNo: 'REG-R2-S07',
    at: AT.lateCheckin,
  });
  assert.equal(late.voucher.status, 'REDEEMED');
  assert.equal(late.redemption.seatNo, 'REG-R2-S07');
  assert.equal(late.share.convertedAlternativeShares, 1);
  const lateQual = tk.verifyQualification(late.issued.qualificationId || tk.trace(late.voucher.voucherNo).voucher.qualificationId);
  assert.equal(lateQual.qualification.path, 'LATE_CHECKIN');
  record('LATE_COMMIT_BEFORE_CHECKIN', AT.lateCheckin, 'T-B-HB-0006 直到 MK-REG-1213 签到前才确定：资格→凭条→核销一次完成', {
    ticketNo: 'T-B-HB-0006',
    voucherNo: late.voucher.voucherNo,
    receiptNo: late.redemption.receiptNo,
  });

  // 签到截止后不能再“签到前才确定”
  expectThrow(
    () => tk.commitAtCheckin({ ticketNo: 'T-B-HB-0007', sessionId: 'MK-REG-1213', at: '2026-12-13T19:20:00+08:00' }),
    'CHECKIN_CLOSED',
    '超过签到截止的晚决策',
  );

  // —— 7. 稀缺余位分配：已通知者优先 ——
  tk.setRemainingSeats('MK-REG-1213', 3, { reason: '场景：该场仅剩 3 个可分配余位', at: AT.allocateNotified });
  const allocNotified = tk.allocateSession('MK-REG-1213', { at: AT.allocateNotified });
  assert.equal(allocNotified.issuedCount, 3);
  assert.deepEqual(allocNotified.issued.map((i) => i.ticketNo), ['T-B-HB-0003', 'T-B-HB-0005', 'T-B-HB-0007']);
  assert.ok(allocNotified.issued.every((i) => i.cohort === 'NOTIFIED_PENDING'));
  assert.equal(allocNotified.remainingSeats, 0);
  const lc01 = tk.trace('LC-20261212-01').latecomer;
  const lc02 = tk.trace('LC-20261212-02').latecomer;
  assert.equal(lc01.status, 'WAITING');
  assert.equal(lc02.status, 'WAITING');
  record('NOTIFIED_FIRST_ALLOCATION', AT.allocateNotified, '3 个余位按票号优先分给已通知未决者 T-0003/0005/0007；后到者仍等候', {
    issued: allocNotified.issued.map((i) => ({ ticketNo: i.ticketNo, voucherNo: i.voucherNo, cohort: i.cohort })),
    lateWaiting: ['LC-20261212-01', 'LC-20261212-02'],
  });

  // —— 8. 追加真实余位后，后到者按到场 FIFO 分配 ——
  tk.setRemainingSeats('MK-REG-1213', 2, { reason: '场景：开放两个加座/解封两个座位给后到者', at: AT.allocateLate });
  const allocLate = tk.allocateLatecomers('MK-REG-1213', { at: AT.allocateLate });
  assert.equal(allocLate.issued.length, 2);
  assert.deepEqual(allocLate.issued.map((i) => i.requestNo), ['LC-20261212-01', 'LC-20261212-02']);
  assert.equal(allocLate.issued[0].ticketNo, 'T-B-HB-0017');
  assert.equal(allocLate.issued[1].ticketNo, 'T-B-HB-0036');
  // 后到者凭条也能实际核销
  const lateFirstVoucher = allocLate.issued[0].voucherNo;
  const lateRedeem = tk.redeemVoucher(lateFirstVoucher, { seatNo: 'REG-R3-S01', at: '2026-12-13T18:35:00+08:00' });
  assert.equal(lateRedeem.voucher.status, 'REDEEMED');
  record('LATECOMER_FIFO_ALLOCATION', AT.allocateLate, '加出的 2 个真位按到场先后分给 LC-01(T-0017)、LC-02(T-0036)，首张已核销', {
    allocated: allocLate.issued,
    firstRedemption: lateRedeem.receipt.receiptNo,
  });

  // —— 9. 全局对账与日常入口结论 ——
  const reconcile = tk.reconcile();
  assert.equal(reconcile.ok, true, `对账失败：${reconcile.checks.filter((c) => !c.ok).map((c) => c.code).join(',')}`);
  const dailyAfterResume = tk.dailyEntry({ at: AT.daily });
  assert.equal(dailyAfterResume.headline, 'ORIGINAL_RESUME_RECALL');
  assert.ok(
    dailyAfterResume.primaryTreatment.actions.some((a) => a.action === 'WITHHOLD_CONSUMED_COMPANION_SEGMENT'),
    '恢复后的日常处理必须包含“已兑陪看段不再领”动作',
  );

  // —— 10. 两种单点变更的日常处理（独立实例） ——
  const twoTreatments = runTwoTreatmentDemo();
  assert.equal(twoTreatments.ok, true);
  assert.equal(twoTreatments.distinction.verified, true);

  const report = {
    ok: true,
    answer: ANSWER,
    timeline,
    outcomes: {
      canonical: { ticketNo: 'T-B-HB-0001', voucherNo: canonicalVoucher.voucherNo, receiptNo: canonicalVoucher.redemption.receiptNo },
      categorySales: { REGULAR: 51, COMPANION: 12, preHaltRedeemed: 3, ledgerMatchesSheet: true },
      earlyPartialPath: {
        ticketNo: 'T-B-HB-0004',
        voucherNo: early.voucher.voucherNo,
        receiptNo: earlyRedeem.receipt.receiptNo,
        companionSegment: 'CONVERTED',
        screeningSegmentAfterResume: 'REDEEMED_ORIGINAL',
        reClaimBlocked: 'SEGMENT_ALREADY_CONVERTED',
      },
      lateCheckinPath: { ticketNo: 'T-B-HB-0006', voucherNo: late.voucher.voucherNo, receiptNo: late.redemption.receiptNo },
      allocation: {
        notified: allocNotified.issued.map((i) => i.ticketNo),
        latecomers: allocLate.issued.map((i) => ({ requestNo: i.requestNo, ticketNo: i.ticketNo, voucherNo: i.voucherNo })),
        policy: 'NOTIFIED_PENDING_BY_TICKET_NO_FIRST; LATE_ARRIVAL_BY_ARRIVAL_FIFO',
      },
      reconcile: { ok: reconcile.ok, checks: reconcile.checks.map((c) => ({ code: c.code, ok: c.ok })), totals: reconcile.totals },
      dailyAfterResumeHeadline: dailyAfterResume.headline,
      twoTreatments: {
        statusOnlyHeadline: twoTreatments.statusOnlyPath.dailyAfter.headline,
        seatsOnlyImmediateCode: twoTreatments.seatsOnlyPath.dailyAfter.immediate.code,
        distinctionVerified: twoTreatments.distinction.verified,
      },
      allocationExplanation: {
        notified: '停映批次已通知的 63 张票持有人：可在签到截止前选择明确范围替代；早先承兑者份额已冻结/锁定；稀缺余位时已通知未决者按票号顺序优先分配。',
        latecomers: '未在通知批次内完成选择、现场后到者登记 LC-*：在已通知者分配后，按到场时间 FIFO 分配真实余位；无原票号的散客只进下一场/原场召回等候，不签发无依据凭条。',
        resumeAfterNewTickets: '原场恢复晚于新场出票时，已核销 BV/HX 继续有效且份额不回滚；未转化份额回恢复原场按号使用；已兑陪看段不重复发放。',
      },
    },
  };
  return report;
}
