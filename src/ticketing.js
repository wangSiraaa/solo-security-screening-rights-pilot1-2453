/**
 * 本馆票务 · 停映替代资格与无记名补看凭条（零第三方依赖）。
 *
 * 业务主线（对应任务书）：
 *  1. 片厅因权利撞期停映（原场号 SCR-B-HB，来自 src/system.js 的 WO-HB-1212 暂停链）。
 *  2. 票务按原场号建立可核查的“替代资格”：本场已售类别（普通/陪看）、真实兑票（原服务检票）、
 *     有效变更链（排映工单轮次 + 票务变更）三者缺一不可。
 *  3. 补看处同时具备：独立陪看接待能力、票类互换条款、真实空位（余位台账逐笔可查）。
 *  4. 消费资格签发“无记名替代补看凭条”BV-*；凭条可在补看场真实核销 HX-*，核销占用真实座位。
 *  5. 按号双轨追查：原票份额（AVAILABLE/FROZEN/CONVERTED/REDEEMED_ORIGINAL）与替代凭条核销一起对账。
 *  6. 陪看合同只含一段陪看接待份额；该段一旦经替代陪看场核销，原场恢复时不得再领。
 *  7. 日常入口 dailyEntry() 只读取“场次状态”和“剩余位”两个相互独立的字段，
 *     因此“先仅改状态”与“再单改剩余位”会产生两种不同处理。
 *
 * 隐私边界：全模块不保存姓名/手机号/证件号；号段（原票号 T-*、凭条号 BV-*、资格号 AQ-*、
 * 请求号 LC-*）是审计键。场次级台账只在 sessionLedger(原场号) 内返回票号行；
 * deskView() 等场次之外的投影只给计数与无记名凭条，不输出个人记录。
 */

import { createSystem } from './system.js';

export const ANSWER = {
  question: '片厅停映后，观众能用原场号领到哪种无记名补看凭条？',
  answerCode: 'BEARER_ALTERNATIVE_MAKEUP_VOUCHER',
  answerLabel: '无记名替代补看凭条',
  qualificationPrefix: 'AQ',
  voucherPrefix: 'BV',
  receiptPrefix: 'HX',
  originalScreeningId: 'SCR-B-HB',
  keyBy: '原场号 SCR-B-HB + 原票号 T-B-HB-#### 按号追查',
  summary:
    '观众凭原场号 SCR-B-HB 与原票号核验出“替代资格”AQ-* 后，可在联合补看处领取不记名、可实际核销的替代补看凭条 BV-*；' +
    '凭条载明明确范围（补看场、普通/陪看类别、合同段、互换条款版本），到补看场签到时按真实空位核销为 HX-*，' +
    '同时原票对应份额转为已替代/冻结，两条用票轨迹按号并账。',
};

export const CATEGORY = {
  REGULAR: 'REGULAR', // 普通场票：正片放映段
  COMPANION: 'COMPANION', // 陪看场票：正片段 + 恰好一段陪看接待段
};

export const SEGMENT = {
  SCREENING: 'SCREENING',
  COMPANION: 'COMPANION',
};

export const SEGMENT_STATE = {
  AVAILABLE: 'AVAILABLE', // 原票可用份额
  FROZEN: 'FROZEN', // 已早先承兑一部分，原票相应份额冻结
  CONVERTED: 'CONVERTED', // 替代凭条已核销，原份额已转化为替代权益
  REDEEMED_ORIGINAL: 'REDEEMED_ORIGINAL', // 原服务已真实兑票（检票），不得再兑陪看
};

export const AQ_STATUS = {
  ELIGIBLE: 'ELIGIBLE', // 资格已核验，尚未选择兑现范围
  ACCEPTED_PARTIAL: 'ACCEPTED_PARTIAL', // 早先承兑一部分（已有凭条签发、份额冻结）
  VOUCHER_ISSUED: 'VOUCHER_ISSUED', // 凭条已签发待核销
  SETTLED: 'SETTLED', // 凭条全部核销完毕
  ORIGINAL_FULFILLED: 'ORIGINAL_FULFILLED', // 恢复后的原场已按号兑原服务
  VOID: 'VOID',
};

export const VOUCHER_STATUS = {
  ISSUED: 'ISSUED',
  REDEEMED: 'REDEEMED',
  VOID: 'VOID',
};

export const ORIGINAL_STATUS = {
  STOPPED: 'STOPPED', // 片厅停映（权利暂停）
  RESUMED: 'RESUMED', // 原场恢复（可能晚于新场出票）
  CANCELLED: 'CANCELLED',
};

export const SESSION_STATUS = {
  OPEN: 'OPEN',
  FULL: 'FULL',
  CLOSED: 'CLOSED',
};

export const TREATMENT = {
  ORIGINAL_RESUME_RECALL: 'ORIGINAL_RESUME_RECALL',
  ALTERNATIVE_OFFER_ALLOCATE: 'ALTERNATIVE_OFFER_ALLOCATE',
  ALTERNATIVE_FULL_WAITLIST: 'ALTERNATIVE_FULL_WAITLIST',
  IMMEDIATE_SESSION_SEATS_AVAILABLE: 'IMMEDIATE_SESSION_SEATS_AVAILABLE',
  IMMEDIATE_SESSION_FULL_LATE_WAITLIST: 'IMMEDIATE_SESSION_FULL_LATE_WAITLIST',
};

export const ALLOCATION_POLICY = {
  priorityOrder: [
    'EARLY_COMMITTED：已早先承兑/已核销者，席位与原票份额已锁定，不再参与分配',
    'NOTIFIED_PENDING：停映公告已通知且尚未选择者，按原票号（通知批次内顺序）分配',
    'LATE_ARRIVAL：后到者，按到场时间 FIFO 分配通知者未领完的真实余位',
  ],
  rules: [
    '停映通知按原场号批次发出，台账只记票号/座位号/类别与通知时间，不记姓名或联系方式。',
    '已通知者可在替代场签到截止前选择“明确范围”的替代权益；早先承兑一部分即冻结原票对应份额。',
    '分配只扣真实余位：签发凭条即预留座位，核销把预留转为占用，作废则释放；任何一步都不超卖。',
    '余位不足时，已通知未决者与后到者进入下一场或原场恢复召回队列，不生成无法核销的凭条。',
    '原场恢复晚于新场出票时：已合法核销的替代凭条继续有效；已转化份额与已兑陪看段不回滚、不重复领取；未转化份额在恢复原场按号使用。',
    '陪看合同只有一段陪看接待份额；该段一旦在独立陪看场核销，原场恢复后不再发放同一段。',
  ],
};

// 固定情景时间（虚构排映日 2026-12-12/13，全部 +08:00）。
const T = {
  seedAt: '2026-12-12T18:20:00+08:00',
  incidentAt: '2026-12-12T18:30:00+08:00',
  noticeAt: '2026-12-12T18:35:00+08:00',
  canonicalIssueAt: '2026-12-12T18:42:00+08:00',
  canonicalRedeemAt: '2026-12-12T21:28:00+08:00',
  demoAt: '2026-12-12T18:45:00+08:00',
};

// 12 张陪看票的序号（票号尾号）；3 张在停映前已真实检票兑原服务。
const COMPANION_TAILS = new Set([4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48]);
const ORIGINAL_REDEEMED = new Map([
  [2, { at: '2026-12-12T18:02:00+08:00', gate: '西潮二厅·1 号检票口' }],
  [10, { at: '2026-12-12T18:07:00+08:00', gate: '西潮二厅·1 号检票口' }],
  [25, { at: '2026-12-12T18:11:00+08:00', gate: '西潮二厅·2 号检票口' }],
]);

const FORBIDDEN_PERSONAL_KEYS = ['holderName', 'realName', 'personName', 'phone', 'mobile', 'idCard', 'idNumber', 'email', 'homeAddress'];

export class TicketingError extends Error {
  constructor(code, message, details = {}, httpStatus = 400) {
    super(message);
    this.name = 'TicketingError';
    this.code = code;
    this.details = details;
    this.httpStatus = httpStatus;
  }
}

const clone = (value) => structuredClone(value);
const iso = (at) => at || new Date().toISOString();
const pad4 = (n) => String(n).padStart(4, '0');

function seatNoFor(tail, hallPrefix) {
  const row = String(Math.ceil(tail / 9)).padStart(2, '0');
  const seat = String(((tail - 1) % 9) + 1).padStart(2, '0');
  return `${hallPrefix}-R${row}-S${seat}`;
}

/** 票类互换条款：明确 from 票类/合同段 → 目标补看场类别 的允许范围。 */
function seedInterchangeTerms() {
  return [
    {
      id: 'IT-SAME-KIND-REBOOK',
      version: 'v2026.12',
      name: '同类别原票改补看条款',
      allows: [
        { fromCategory: CATEGORY.REGULAR, segmentKind: SEGMENT.SCREENING, toKind: CATEGORY.REGULAR },
        { fromCategory: CATEGORY.COMPANION, segmentKind: SEGMENT.SCREENING, toKind: CATEGORY.REGULAR },
        { fromCategory: CATEGORY.COMPANION, segmentKind: SEGMENT.COMPANION, toKind: CATEGORY.COMPANION },
      ],
      scopeText: '原票未兑份额可按原票号改领同类别补看场凭条，一个合同段对应一个真实座位份额。',
      requires: ['ORIGINAL_SEGMENT_AVAILABLE', 'TARGET_SESSION_REAL_FREE_SEAT'],
    },
    {
      id: 'IT-REG-TO-COMPANION',
      version: 'v2026.12',
      name: '普通票互换陪看接待条款',
      allows: [
        { fromCategory: CATEGORY.REGULAR, segmentKind: SEGMENT.SCREENING, toKind: CATEGORY.COMPANION },
      ],
      scopeText: '普通场原票可在补看处互换为陪看补看场权益，使用独立陪看接待能力与陪看厅真实空位；范围以凭条载明的一场一段为限。',
      requires: ['ORIGINAL_SEGMENT_AVAILABLE', 'COMPANION_RECEPTION_INDEPENDENT', 'TARGET_COMPANION_REAL_FREE_SEAT'],
    },
    {
      id: 'IT-CMP-SCREEN-TO-REG',
      version: 'v2026.12',
      name: '陪看票正片段改普通补看条款',
      allows: [
        { fromCategory: CATEGORY.COMPANION, segmentKind: SEGMENT.SCREENING, toKind: CATEGORY.REGULAR },
      ],
      scopeText: '陪看合同的正片放映段可单独改普通补看场；陪看接待段仍按“本合同限兑一段、兑出不补”处理。',
      requires: ['ORIGINAL_SEGMENT_AVAILABLE', 'TARGET_SESSION_REAL_FREE_SEAT'],
    },
    {
      id: 'IT-COMPANION-ONCE',
      version: 'v2026.12',
      name: '陪看段单次履行条款',
      allows: [
        { fromCategory: CATEGORY.COMPANION, segmentKind: SEGMENT.COMPANION, toKind: CATEGORY.COMPANION },
      ],
      scopeText: '陪看课/陪看接待在本合同中只对应一段；该段一经陪看补看场核销即告履行，原场恢复时不得再领同一段。',
      requires: ['COMPANION_SEGMENT_STILL_AVAILABLE', 'TARGET_COMPANION_REAL_FREE_SEAT'],
    },
  ];
}

function seedSessions() {
  const specs = [
    {
      id: 'MK-IMM-1212',
      name: '停映当晚紧接着开放的补看新场',
      kind: CATEGORY.REGULAR,
      venue: '两馆联合补看处',
      hall: '补看一号厅',
      start: '2026-12-12T21:40:00+08:00',
      end: '2026-12-12T23:40:00+08:00',
      checkinDeadline: '2026-12-12T21:45:00+08:00',
      capacity: 40,
      directSold: 30,
      companionReception: null,
      note: '原场停映后紧接着出票的新场；其出票早于原场可能的恢复。',
    },
    {
      id: 'MK-REG-1213',
      name: '次日普通补看场',
      kind: CATEGORY.REGULAR,
      venue: '两馆联合补看处',
      hall: '补看二号厅',
      start: '2026-12-13T19:00:00+08:00',
      end: '2026-12-13T21:05:00+08:00',
      checkinDeadline: '2026-12-13T19:05:00+08:00',
      capacity: 60,
      directSold: 20,
      companionReception: null,
      note: '供已通知者与后到者选择的明确范围普通补看场。',
    },
    {
      id: 'MK-CMP-1213',
      name: '次日独立陪看补看场',
      kind: CATEGORY.COMPANION,
      venue: '两馆联合补看处·陪看接待区',
      hall: '陪看接待厅',
      start: '2026-12-13T15:00:00+08:00',
      end: '2026-12-13T16:50:00+08:00',
      checkinDeadline: '2026-12-13T15:05:00+08:00',
      capacity: 16,
      directSold: 6,
      companionReception: {
        independent: true,
        station: '补看处·独立陪看接待台',
        attendants: ['陪看接待岗 C1', '陪看接待岗 C2'],
        serviceSegment: SEGMENT.COMPANION,
        note: '与普通补看接待能力相互独立，可单独签到、核销陪看段。',
      },
      note: '补看处同时具备的独立陪看接待能力与真实陪看空位。',
    },
  ];
  return specs.map((spec) => {
    const remainingSeats = spec.capacity - spec.directSold;
    return {
      ...spec,
      status: SESSION_STATUS.OPEN,
      remainingSeats,
      reservedVouchers: 0,
      occupiedVouchers: 0,
      initialRemaining: remainingSeats,
    };
  });
}

function buildTicketLedger() {
  const tickets = [];
  for (let tail = 1; tail <= 63; tail += 1) {
    const ticketNo = `T-B-HB-${pad4(tail)}`;
    const category = COMPANION_TAILS.has(tail) ? CATEGORY.COMPANION : CATEGORY.REGULAR;
    const redeemed = ORIGINAL_REDEEMED.get(tail) || null;
    const segments = [
      {
        segmentId: `SEG-SCREENING-${pad4(tail)}`,
        kind: SEGMENT.SCREENING,
        label: '正片放映段（一个座位份额）',
        share: 1,
        state: redeemed ? SEGMENT_STATE.REDEEMED_ORIGINAL : SEGMENT_STATE.AVAILABLE,
        voucherNo: null,
        at: redeemed?.at || null,
      },
    ];
    if (category === CATEGORY.COMPANION) {
      segments.push({
        segmentId: `SEG-COMPANION-${pad4(tail)}`,
        kind: SEGMENT.COMPANION,
        label: '陪看接待段（本合同限兑一段）',
        share: 1,
        state: SEGMENT_STATE.AVAILABLE,
        voucherNo: null,
        at: null,
      });
    }
    tickets.push({
      ticketNo,
      screeningId: ANSWER.originalScreeningId,
      workKey: 'HB',
      seatNo: seatNoFor(tail, category === CATEGORY.COMPANION ? 'B2C' : 'B2'),
      category,
      saleStatus: 'SOLD',
      originalRedemption: redeemed
        ? { at: redeemed.at, gate: redeemed.gate, kind: 'ORIGINAL_SERVICE_CHECKED_IN' }
        : null,
      notifiedAt: T.noticeAt,
      notifyBatchId: 'NTF-HB-20261212-1835',
      qualificationId: null,
      contract: {
        contractNo: `CT-B-HB-${pad4(tail)}`,
        termsVersion: 'TKT-CONTRACT-v1',
        companionSegmentLimit: category === CATEGORY.COMPANION ? 1 : 0,
        segments,
      },
      createdAt: T.seedAt,
    });
  }
  return tickets;
}

function freshSeedState(coreSystem) {
  const desk = coreSystem.roleExport('desk');
  const wo = desk.workOrders.find((w) => w.id === 'WO-HB-1212');
  const archiveB = coreSystem.roleExport('archive-b');
  const sheet = archiveB.electronicScreeningSheets.find((s) => s.id === ANSWER.originalScreeningId);
  const initialRound = wo?.rounds?.[0];
  const hbDecision = initialRound?.evaluation?.screeningDecisions?.find(
    (d) => d.screeningId === ANSWER.originalScreeningId,
  );

  const chain = [
    {
      at: initialRound?.at || T.seedAt,
      kind: 'CORE_WORK_ORDER_ROUND',
      ref: 'WO-HB-1212#round-1',
      workOrderId: 'WO-HB-1212',
      round: 1,
      status: wo?.status || 'PAUSED',
      reasonCode: hbDecision?.reasonCode || 'SOLD_SHOW_IN_DOUBLE_EXCLUSIVE_OVERLAP_LATER_GRANT',
      detail: `原场 ${ANSWER.originalScreeningId}（${sheet?.hall || '西潮二厅'}）已售 ${sheet?.sold ?? 63} 张，落入双重独占交集且为后授予方，排映台判定 PAUSE。`,
    },
    {
      at: T.incidentAt,
      kind: 'SCREENING_HALT',
      ref: 'HALT-SCR-B-HB-20261212',
      screeningId: ANSWER.originalScreeningId,
      from: sheet?.holdStatus || 'SCHEDULED',
      to: 'STOPPED_FOR_RIGHTS_COLLISION',
      detail: '片厅停映：原场号冻结为停映状态，票务启动替代资格核验。',
    },
    {
      at: T.noticeAt,
      kind: 'NOTICE_BATCH',
      ref: 'NTF-HB-20261212-1835',
      screeningId: ANSWER.originalScreeningId,
      channel: '原购票渠道 + 馆方公告',
      ticketCount: 63,
      detail: '按原场号批次通知全部 63 张已售票；通知台账只含票号/座位/类别，不含个人身份信息。',
    },
  ];

  return {
    idCounters: {},
    seededAt: T.seedAt,
    original: {
      screeningId: ANSWER.originalScreeningId,
      workKey: 'HB',
      venue: '西潮影像馆（乙馆）',
      hall: sheet?.hall || '西潮二厅',
      start: sheet?.start || '2026-12-12T19:00:00+08:00',
      end: sheet?.end || '2026-12-12T21:05:00+08:00',
      capacity: sheet?.capacity || 90,
      sheetSold: sheet?.sold || 63,
      status: ORIGINAL_STATUS.STOPPED,
      statusChangedAt: T.incidentAt,
      workOrderId: 'WO-HB-1212',
      coreHoldStatus: sheet?.holdStatus || 'PAUSED_FOR_RIGHTS_COLLISION',
      changeChain: chain,
    },
    tickets: buildTicketLedger(),
    qualification: [],
    vouchers: [],
    receipts: [],
    sessions: seedSessions(),
    terms: seedInterchangeTerms(),
    seatLedger: [],
    seatAssignments: [],
    notificationBatches: [
      {
        id: 'NTF-HB-20261212-1835',
        at: T.noticeAt,
        screeningId: ANSWER.originalScreeningId,
        channel: '原购票渠道 + 馆方公告',
        ticketCount: 63,
        ticketNos: Array.from({ length: 63 }, (_, i) => `T-B-HB-${pad4(i + 1)}`),
      },
    ],
    latecomers: [
      {
        requestNo: 'LC-20261212-01',
        arrivedAt: '2026-12-12T21:05:00+08:00',
        category: CATEGORY.REGULAR,
        originalScreeningId: ANSWER.originalScreeningId,
        ticketNo: 'T-B-HB-0017',
        cohort: 'LATE_ARRIVAL',
        status: 'WAITING',
        allocatedVoucherNo: null,
      },
      {
        requestNo: 'LC-20261212-02',
        arrivedAt: '2026-12-12T21:20:00+08:00',
        category: CATEGORY.COMPANION,
        originalScreeningId: ANSWER.originalScreeningId,
        ticketNo: 'T-B-HB-0036',
        cohort: 'LATE_ARRIVAL',
        status: 'WAITING',
        allocatedVoucherNo: null,
      },
    ],
    allocationRuns: [],
    events: [],
  };
}

export function createTicketing(options = {}) {
  const coreSystem = options.system || createSystem();
  // 替代资格的“有效变更链”必须有真实排映工单可依：无论自建还是注入，都确保 HB 初始暂停链已跑通。
  const ensureCorePrepared = () => {
    const desk = coreSystem.roleExport('desk');
    if (!desk.workOrders.some((w) => w.id === 'WO-HB-1212')) {
      coreSystem.prepareInitialCollision();
    }
  };
  ensureCorePrepared();

  let state = freshSeedState(coreSystem);

  function nextId(prefix) {
    state.idCounters[prefix] = (state.idCounters[prefix] || 0) + 1;
    return `${prefix}-${pad4(state.idCounters[prefix])}`;
  }

  function log(action, detail = {}) {
    state.events.push({ at: new Date().toISOString(), scope: 'ticketing', action, detail });
  }

  function getTicket(ticketNo) {
    const ticket = state.tickets.find((t) => t.ticketNo === ticketNo);
    if (!ticket) {
      throw new TicketingError('TICKET_NOT_FOUND', `未知原票号 ${ticketNo}`, { ticketNo }, 404);
    }
    return ticket;
  }

  function getSession(sessionId) {
    const session = state.sessions.find((s) => s.id === sessionId);
    if (!session) {
      throw new TicketingError('SESSION_NOT_FOUND', `未知补看场 ${sessionId}`, { sessionId }, 404);
    }
    return session;
  }

  function getQualification(qualificationId) {
    const aq = state.qualification.find((q) => q.qualificationId === qualificationId);
    if (!aq) {
      throw new TicketingError('QUALIFICATION_NOT_FOUND', `未知替代资格 ${qualificationId}`, { qualificationId }, 404);
    }
    return aq;
  }

  function getVoucher(voucherNo) {
    const voucher = state.vouchers.find((v) => v.voucherNo === voucherNo);
    if (!voucher) {
      throw new TicketingError('VOUCHER_NOT_FOUND', `未知凭条号 ${voucherNo}`, { voucherNo }, 404);
    }
    return voucher;
  }

  function activeQualificationForTicket(ticketNo) {
    return state.qualification
      .filter((q) => q.ticketNo === ticketNo && q.status !== AQ_STATUS.VOID)
      .at(-1) || null;
  }

  function segmentOf(ticket, segmentKind) {
    const segment = ticket.contract.segments.find((s) => s.kind === segmentKind);
    if (!segment) {
      throw new TicketingError(
        'SEGMENT_NOT_IN_CONTRACT',
        `原票 ${ticket.ticketNo} 的合同不含 ${segmentKind} 段`,
        { ticketNo: ticket.ticketNo, segmentKind },
        409,
      );
    }
    return segment;
  }

  function shareSummary(ticket) {
    const byState = {};
    for (const seg of ticket.contract.segments) {
      byState[seg.state] = (byState[seg.state] || 0) + seg.share;
    }
    return {
      ticketNo: ticket.ticketNo,
      category: ticket.category,
      totalShares: ticket.contract.segments.reduce((n, s) => n + s.share, 0),
      availableOriginalShares: byState[SEGMENT_STATE.AVAILABLE] || 0,
      frozenShares: byState[SEGMENT_STATE.FROZEN] || 0,
      convertedAlternativeShares: byState[SEGMENT_STATE.CONVERTED] || 0,
      redeemedOriginalShares: byState[SEGMENT_STATE.REDEEMED_ORIGINAL] || 0,
      segments: clone(ticket.contract.segments),
    };
  }

  function categorySales(screeningId = ANSWER.originalScreeningId) {
    const tickets = state.tickets.filter((t) => t.screeningId === screeningId);
    assertScreeningKnown(screeningId);
    const groups = {};
    for (const category of [CATEGORY.REGULAR, CATEGORY.COMPANION]) {
      const rows = tickets.filter((t) => t.category === category);
      groups[category] = {
        category,
        label: category === CATEGORY.REGULAR ? '普通场票' : '陪看场票',
        sold: rows.length,
        originalRedeemed: rows.filter((t) => Boolean(t.originalRedemption)).length,
        eligibleTickets: rows.filter((t) =>
          t.contract.segments.some((s) => s.state === SEGMENT_STATE.AVAILABLE),
        ).length,
        usableSegmentShares: rows.reduce(
          (n, t) => n + t.contract.segments.filter((s) => s.state === SEGMENT_STATE.AVAILABLE).length,
          0,
        ),
      };
    }
    const sheet = coreSystem
      .roleExport('archive-b')
      .electronicScreeningSheets.find((s) => s.id === screeningId);
    return {
      screeningId,
      originalStatus: state.original.status,
      sheetSold: sheet?.sold ?? state.original.sheetSold,
      ledgerTotal: tickets.length,
      ledgerMatchesSheetSold: tickets.length === (sheet?.sold ?? state.original.sheetSold),
      categories: groups,
      totalOriginalRedeemed: tickets.filter((t) => Boolean(t.originalRedemption)).length,
      totalEligibleTickets: tickets.filter((t) =>
        t.contract.segments.some((s) => s.state === SEGMENT_STATE.AVAILABLE),
      ).length,
      note: '已售类别来自真实票台账（逐票号），不是场次 sold 计数的转述；真实兑票以原服务检票记录为准。',
    };
  }

  function assertScreeningKnown(screeningId) {
    if (screeningId !== ANSWER.originalScreeningId) {
      throw new TicketingError('UNKNOWN_ORIGINAL_SCREENING', `本馆票务只接管停映原场 ${ANSWER.originalScreeningId}，收到 ${screeningId}`, { screeningId }, 404);
    }
  }

  function buildChangeChain() {
    // 有效变更链 = 核心排映工单真实轮次（实时投影）+ 票务侧状态/分配/核销事件链。
    const desk = coreSystem.roleExport('desk');
    const wo = desk.workOrders.find((w) => w.id === state.original.workOrderId);
    const coreRounds = (wo?.rounds || []).map((r) => ({
      at: r.at,
      kind: 'CORE_WO_ROUND_LIVE',
      ref: `${wo.id}#round-${r.round}`,
      workOrderId: wo.id,
      round: r.round,
      status: r.status,
      reasonCode: r.reasonCode || r.evaluation?.screeningDecisions?.find((d) => d.decision === 'PAUSE')?.reasonCode || null,
      trigger: r.trigger || null,
    }));
    const ticketChain = state.original.changeChain.map((c) => ({ ...c }));
    const latestTicketEvents = state.events
      .filter((e) => ['STATUS_CHANGED', 'ORIGINAL_RESUMED', 'SEAT_REMAINING_SET', 'VOUCHER_ISSUED', 'VOUCHER_REDEEMED', 'VOUCHER_VOID', 'EARLY_PARTIAL_ACCEPTED', 'CHECKIN_COMMITTED', 'ALLOCATION_RUN', 'ORIGINAL_TICKET_ADMITTED'].includes(e.action))
      .map((e) => ({ at: e.at, kind: `TICKET_${e.action}`, ref: e.detail?.voucherNo || e.detail?.qualificationId || e.detail?.sessionId || e.action, detail: e.detail }));
    return [...coreRounds, ...ticketChain, ...latestTicketEvents].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  }

  function publicSession(session) {
    return {
      id: session.id,
      name: session.name,
      kind: session.kind,
      kindLabel: session.kind === CATEGORY.REGULAR ? '普通补看场' : '陪看补看场',
      venue: session.venue,
      hall: session.hall,
      start: session.start,
      end: session.end,
      checkinDeadline: session.checkinDeadline,
      status: session.status,
      capacity: session.capacity,
      directSold: session.directSold,
      remainingSeats: session.remainingSeats,
      reservedVouchers: session.reservedVouchers,
      occupiedVouchers: session.occupiedVouchers,
      realFreeSeats: session.remainingSeats,
      companionReception: session.companionReception ? clone(session.companionReception) : null,
      note: session.note,
    };
  }

  function publicVoucher(voucher) {
    return {
      voucherNo: voucher.voucherNo,
      kind: ANSWER.answerCode,
      label: ANSWER.answerLabel,
      bearer: true,
      qualificationId: voucher.qualificationId,
      originalTicketNo: voucher.originalTicketNo,
      originalScreeningId: voucher.originalScreeningId,
      termsId: voucher.termsId,
      termsVersion: voucher.termsVersion,
      scope: clone(voucher.scope),
      status: voucher.status,
      issuedAt: voucher.issuedAt,
      issuedBy: voucher.issuedBy,
      redemption: voucher.redemption ? clone(voucher.redemption) : null,
      voidInfo: voucher.voidInfo ? clone(voucher.voidInfo) : null,
    };
  }

  function publicQualification(aq) {
    return clone(aq);
  }

  function appendSeatLedger(session, type, delta, balance, detail = {}) {
    state.seatLedger.push({
      at: new Date().toISOString(),
      sessionId: session.id,
      type,
      delta,
      balance,
      ...detail,
    });
  }

  function findTermFor(ticket, segmentKind, toKind, termsId) {
    if (termsId) {
      const term = state.terms.find((x) => x.id === termsId);
      if (!term) throw new TicketingError('TERM_NOT_FOUND', `未知互换条款 ${termsId}`, { termsId }, 404);
      const ok = term.allows.some(
        (a) => a.fromCategory === ticket.category && a.segmentKind === segmentKind && a.toKind === toKind,
      );
      if (!ok) {
        throw new TicketingError(
          'TERM_SCOPE_MISMATCH',
          `条款 ${termsId} 不允许 ${ticket.category}/${segmentKind} → ${toKind}`,
          { termsId, ticketCategory: ticket.category, segmentKind, toKind },
          409,
        );
      }
      return term;
    }
    const term = state.terms.find((x) =>
      x.allows.some(
        (a) => a.fromCategory === ticket.category && a.segmentKind === segmentKind && a.toKind === toKind,
      ),
    );
    if (!term) {
      throw new TicketingError(
        'NO_INTERCHANGE_TERM',
        `没有覆盖 ${ticket.category}/${segmentKind} → ${toKind} 的票类互换条款`,
        { ticketCategory: ticket.category, segmentKind, toKind },
        409,
      );
    }
    return term;
  }

  function assertSegmentAvailableForCommit(ticket, segmentKind) {
    const segment = segmentOf(ticket, segmentKind);
    if (segment.state === SEGMENT_STATE.REDEEMED_ORIGINAL) {
      throw new TicketingError(
        'ORIGINAL_SERVICE_ALREADY_REDEEMED',
        `原票 ${ticket.ticketNo} 的 ${segmentKind} 段已真实兑换原服务（${ticket.originalRedemption?.gate || '原检票口'}），不能再兑替代/陪看。`,
        { ticketNo: ticket.ticketNo, segmentKind, originalRedemption: ticket.originalRedemption },
        409,
      );
    }
    if (segment.state === SEGMENT_STATE.CONVERTED) {
      throw new TicketingError(
        'SEGMENT_ALREADY_CONVERTED',
        `原票 ${ticket.ticketNo} 的 ${segmentKind} 段已由凭条 ${segment.voucherNo} 核销转化，不能重复兑现。`,
        { ticketNo: ticket.ticketNo, segmentKind, voucherNo: segment.voucherNo },
        409,
      );
    }
    if (segment.state === SEGMENT_STATE.FROZEN) {
      throw new TicketingError(
        'SEGMENT_FROZEN_BY_VOUCHER',
        `原票 ${ticket.ticketNo} 的 ${segmentKind} 段已被早先承兑的凭条 ${segment.voucherNo} 冻结；请先核销或作废该凭条。`,
        { ticketNo: ticket.ticketNo, segmentKind, voucherNo: segment.voucherNo },
        409,
      );
    }
    return segment;
  }

  /** 核验并建立替代资格（幂等：同一原票已有未作废资格则返回原资格）。 */
  function createQualification({ ticketNo, source = 'DESK', at } = {}) {
    const ticket = getTicket(ticketNo);
    const existing = activeQualificationForTicket(ticketNo);
    if (existing) {
      return { qualification: publicQualification(existing), reused: true, share: shareSummary(ticket) };
    }
    const usable = ticket.contract.segments.filter((s) => s.state === SEGMENT_STATE.AVAILABLE);
    if (!usable.length) {
      const redeemedOriginal = ticket.contract.segments.some((s) => s.state === SEGMENT_STATE.REDEEMED_ORIGINAL);
      throw new TicketingError(
        redeemedOriginal ? 'ORIGINAL_SERVICE_ALREADY_REDEEMED' : 'NOT_ELIGIBLE_NO_USABLE_SHARE',
        redeemedOriginal
          ? `原票 ${ticketNo} 已兑换原服务，按规则不能再兑陪看/替代。`
          : `原票 ${ticketNo} 没有可用于替代的原票份额。`,
        { ticketNo, share: shareSummary(ticket) },
        409,
      );
    }
    const sales = categorySales(ticket.screeningId);
    const aq = {
      qualificationId: nextId('AQ'),
      ticketNo,
      originalScreeningId: ticket.screeningId,
      category: ticket.category,
      seatNo: ticket.seatNo,
      status: AQ_STATUS.ELIGIBLE,
      source,
      createdAt: iso(at),
      verifiedAt: iso(at),
      notified: Boolean(ticket.notifiedAt),
      notifiedAt: ticket.notifiedAt || null,
      verify: {
        soldCategories: {
          ledgerTotal: sales.ledgerTotal,
          sheetSold: sales.sheetSold,
          ledgerMatchesSheetSold: sales.ledgerMatchesSheetSold,
          categories: sales.categories,
        },
        realOriginalRedemptions: state.tickets
          .filter((t) => t.screeningId === ticket.screeningId && t.originalRedemption)
          .map((t) => ({ ticketNo: t.ticketNo, at: t.originalRedemption.at, gate: t.originalRedemption.gate })),
        changeChain: buildChangeChain(),
      },
      scopeItems: [],
      voucherNos: [],
      path: null,
      changes: [
        { at: iso(at), action: 'QUALIFICATION_VERIFIED', detail: '已核查本场已售类别、真实兑票与有效变更链' },
      ],
    };
    state.qualification.push(aq);
    ticket.qualificationId = aq.qualificationId;
    log('QUALIFICATION_CREATED', { qualificationId: aq.qualificationId, ticketNo, category: ticket.category });
    return { qualification: publicQualification(aq), reused: false, share: shareSummary(ticket) };
  }

  /** 消费资格，签发一张无记名替代补看凭条（同时预留真实座位、冻结对应原票段）。 */
  function issueVoucher({
    qualificationId,
    ticketNo,
    sessionId,
    segmentKind = SEGMENT.SCREENING,
    termsId,
    path = 'DESK_ISSUE',
    at,
    issuedBy = '补看处票务台',
  } = {}) {
    let aq;
    if (qualificationId) {
      aq = getQualification(qualificationId);
    } else if (ticketNo) {
      const created = createQualification({ ticketNo, source: path, at });
      aq = getQualification(created.qualification.qualificationId);
    } else {
      throw new TicketingError('MISSING_QUALIFICATION', '签发凭条需要 qualificationId 或 ticketNo', {}, 400);
    }
    const ticket = getTicket(aq.ticketNo);
    const session = getSession(sessionId);
    if (session.status === SESSION_STATUS.CLOSED) {
      throw new TicketingError('SESSION_CLOSED', `补看场 ${sessionId} 已关闭，不能签发`, { sessionId }, 409);
    }
    if (session.remainingSeats < 1) {
      throw new TicketingError('NO_REAL_SEAT', `补看场 ${sessionId} 已无真实空位，不能签发凭条`, {
        sessionId,
        remainingSeats: session.remainingSeats,
      }, 409);
    }
    const segment = assertSegmentAvailableForCommit(ticket, segmentKind);
    const term = findTermFor(ticket, segmentKind, session.kind, termsId);
    if (session.kind === CATEGORY.COMPANION && !session.companionReception?.independent) {
      throw new TicketingError('COMPANION_RECEPTION_NOT_INDEPENDENT', `陪看场 ${sessionId} 没有独立陪看接待能力`, { sessionId }, 409);
    }

    const voucherNo = nextId('BV');
    // 签发即预留一个真实座位份额：余位台账扣减，预留计数增加。
    session.remainingSeats -= 1;
    session.reservedVouchers += 1;
    appendSeatLedger(session, 'VOUCHER_ISSUED_RESERVE', -1, session.remainingSeats, { voucherNo, ticketNo: ticket.ticketNo });

    segment.state = SEGMENT_STATE.FROZEN;
    segment.voucherNo = voucherNo;
    segment.frozenAt = iso(at);

    const voucher = {
      voucherNo,
      kind: ANSWER.answerCode,
      label: ANSWER.answerLabel,
      bearer: true, // 无记名：凭条本身不挂姓名/联系方式；与原票的关联只留在审计台账。
      holderIdentity: null,
      qualificationId: aq.qualificationId,
      originalTicketNo: ticket.ticketNo,
      originalScreeningId: ticket.screeningId,
      termsId: term.id,
      termsVersion: term.version,
      scope: {
        sessionId: session.id,
        sessionName: session.name,
        sessionKind: session.kind,
        hall: session.hall,
        start: session.start,
        segmentKind,
        segmentLabel: segment.label,
        seats: 1,
        explicitScope: `${session.name} / ${session.hall} / ${session.start} / ${segment.label} / 1 座份额`,
      },
      status: VOUCHER_STATUS.ISSUED,
      issuedAt: iso(at),
      issuedBy,
      path,
      redemption: null,
      voidInfo: null,
      changes: [{ at: iso(at), action: 'VOUCHER_ISSUED', detail: `消费 ${aq.qualificationId}，适用 ${term.id}@${term.version}` }],
    };
    state.vouchers.push(voucher);

    aq.voucherNos.push(voucherNo);
    aq.scopeItems.push({
      voucherNo,
      termsId: term.id,
      termsVersion: term.version,
      scope: clone(voucher.scope),
      status: VOUCHER_STATUS.ISSUED,
      at: iso(at),
    });
    aq.status = path === 'EARLY_PARTIAL' ? AQ_STATUS.ACCEPTED_PARTIAL : AQ_STATUS.VOUCHER_ISSUED;
    aq.path = path;
    aq.changes.push({ at: iso(at), action: 'VOUCHER_ISSUED', detail: { voucherNo, segmentKind, sessionId, termsId: term.id } });

    log('VOUCHER_ISSUED', { voucherNo, qualificationId: aq.qualificationId, ticketNo: ticket.ticketNo, sessionId, segmentKind });
    return { voucher: publicVoucher(voucher), qualification: publicQualification(aq), seat: publicSession(session) };
  }

  /** 凭条实际核销（签到）：预留转占用，原票段转为 CONVERTED，生成可核查核销回执 HX-*。 */
  function redeemVoucher(voucherNo, { seatNo, at, clerk = '补看处核销岗 M-01', gate } = {}) {
    const voucher = getVoucher(voucherNo);
    if (voucher.status === VOUCHER_STATUS.REDEEMED) {
      throw new TicketingError('VOUCHER_ALREADY_REDEEMED', `凭条 ${voucherNo} 已核销（回执 ${voucher.redemption?.receiptNo}），不得重复核销`, {
        voucherNo,
        redemption: voucher.redemption,
      }, 409);
    }
    if (voucher.status === VOUCHER_STATUS.VOID) {
      throw new TicketingError('VOUCHER_VOID', `凭条 ${voucherNo} 已作废，不能核销`, { voucherNo }, 409);
    }
    const session = getSession(voucher.scope.sessionId);
    const ticket = getTicket(voucher.originalTicketNo);
    const segment = segmentOf(ticket, voucher.scope.segmentKind);
    if (segment.voucherNo !== voucherNo) {
      throw new TicketingError('SEGMENT_VOUCHER_MISMATCH', '原票段与凭条不匹配，拒绝核销', { voucherNo, ticket: ticket.ticketNo }, 409);
    }

    const assignedSeat = seatNo || `MKSEAT-${session.id}-${String(session.occupiedVouchers + 1).padStart(2, '0')}`;
    const seatTaken = state.seatAssignments.some((a) => a.sessionId === session.id && a.seatNo === assignedSeat);
    if (seatTaken) {
      throw new TicketingError('SEAT_TAKEN', `座位 ${assignedSeat} 已被占用`, { sessionId: session.id, seatNo: assignedSeat }, 409);
    }

    const receiptNo = nextId('HX');
    const redeemedAt = iso(at);
    voucher.status = VOUCHER_STATUS.REDEEMED;
    voucher.redemption = {
      receiptNo,
      voucherNo,
      sessionId: session.id,
      sessionName: session.name,
      seatNo: assignedSeat,
      redeemedAt,
      clerk,
      gate: gate || `${session.hall}·签到核销口`,
      method: 'BEARER_VOUCHER_SCAN',
      verifiable: true,
    };
    voucher.changes.push({ at: redeemedAt, action: 'VOUCHER_REDEEMED', detail: { receiptNo, seatNo: assignedSeat } });

    // 预留转真实占用：remainingSeats 在签发时已扣，这里只迁移计数并登记座位。
    session.reservedVouchers -= 1;
    session.occupiedVouchers += 1;
    state.seatAssignments.push({
      sessionId: session.id,
      seatNo: assignedSeat,
      voucherNo,
      ticketNo: ticket.ticketNo,
      segmentKind: voucher.scope.segmentKind,
      at: redeemedAt,
    });
    appendSeatLedger(session, 'VOUCHER_REDEEMED_OCCUPY', 0, session.remainingSeats, {
      voucherNo, receiptNo, seatNo: assignedSeat,
    });

    // 原票份额轨迹：冻结 → 已转化（替代权益实际核销）。
    segment.state = SEGMENT_STATE.CONVERTED;
    segment.convertedAt = redeemedAt;
    segment.receiptNo = receiptNo;

    const aq = getQualification(voucher.qualificationId);
    const pending = state.vouchers.some((v) => v.qualificationId === aq.qualificationId && v.status === VOUCHER_STATUS.ISSUED);
    aq.status = pending ? AQ_STATUS.ACCEPTED_PARTIAL : AQ_STATUS.SETTLED;
    aq.changes.push({ at: redeemedAt, action: 'VOUCHER_REDEEMED', detail: { voucherNo, receiptNo } });
    const scopeItem = aq.scopeItems.find((i) => i.voucherNo === voucherNo);
    if (scopeItem) scopeItem.status = VOUCHER_STATUS.REDEEMED;

    state.receipts.push(clone(voucher.redemption));
    log('VOUCHER_REDEEMED', { voucherNo, receiptNo, sessionId: session.id, ticketNo: ticket.ticketNo, seatNo: assignedSeat });
    return {
      voucher: publicVoucher(voucher),
      receipt: clone(voucher.redemption),
      share: shareSummary(ticket),
      seat: publicSession(session),
    };
  }

  /** 作废未核销凭条并释放预留座位、解冻原票段。 */
  function voidVoucher(voucherNo, { reason = '持条人放弃替代', at, by = '补看处票务台' } = {}) {
    const voucher = getVoucher(voucherNo);
    if (voucher.status === VOUCHER_STATUS.REDEEMED) {
      throw new TicketingError('REDEEMED_VOUCHER_IRREVERSIBLE', `凭条 ${voucherNo} 已核销，权益已实际履行，不能作废`, { voucherNo }, 409);
    }
    if (voucher.status === VOUCHER_STATUS.VOID) return { voucher: publicVoucher(voucher), reused: true };
    const session = getSession(voucher.scope.sessionId);
    const ticket = getTicket(voucher.originalTicketNo);
    const segment = segmentOf(ticket, voucher.scope.segmentKind);

    voucher.status = VOUCHER_STATUS.VOID;
    voucher.voidInfo = { at: iso(at), reason, by };
    voucher.changes.push({ at: iso(at), action: 'VOUCHER_VOID', detail: { reason } });

    session.remainingSeats += 1;
    session.reservedVouchers -= 1;
    appendSeatLedger(session, 'VOUCHER_VOID_RELEASE', 1, session.remainingSeats, { voucherNo });

    if (segment.voucherNo === voucherNo && segment.state === SEGMENT_STATE.FROZEN) {
      segment.state = SEGMENT_STATE.AVAILABLE;
      segment.voucherNo = null;
      segment.frozenAt = null;
    }
    const aq = getQualification(voucher.qualificationId);
    const stillActive = state.vouchers.some((v) => v.qualificationId === aq.qualificationId && v.status === VOUCHER_STATUS.ISSUED);
    if (!stillActive) aq.status = AQ_STATUS.ELIGIBLE;
    aq.changes.push({ at: iso(at), action: 'VOUCHER_VOID', detail: { voucherNo, reason } });
    const scopeItem = aq.scopeItems.find((i) => i.voucherNo === voucherNo);
    if (scopeItem) scopeItem.status = VOUCHER_STATUS.VOID;

    log('VOUCHER_VOID', { voucherNo, reason, ticketNo: ticket.ticketNo });
    return { voucher: publicVoucher(voucher), share: shareSummary(ticket), seat: publicSession(session) };
  }

  /** 路径 A：早先承兑一部分（如先兑陪看段），签发凭条并冻结原票相应份额；核销另走 redeemVoucher。 */
  function acceptEarlyPartial(input = {}) {
    const result = issueVoucher({ ...input, path: 'EARLY_PARTIAL' });
    const ticket = getTicket(result.voucher.originalTicketNo);
    const segmentKind = input.segmentKind || result.voucher.scope.segmentKind;
    if (segmentKind === SEGMENT.COMPANION) {
      state.companionEarlyAcceptances = state.companionEarlyAcceptances || [];
      state.companionEarlyAcceptances.push({
        ticketNo: ticket.ticketNo,
        voucherNo: result.voucher.voucherNo,
        segmentKind: SEGMENT.COMPANION,
        at: result.voucher.issuedAt,
        note: '陪看合同唯一一段早先承兑并冻结；核销后原场恢复不得再领。',
      });
    }
    log('EARLY_PARTIAL_ACCEPTED', { ticketNo: ticket.ticketNo, voucherNo: result.voucher.voucherNo, segmentKind });
    return { ...result, path: 'EARLY_PARTIAL', share: shareSummary(ticket) };
  }

  /** 路径 B：到替代场签到前才确定兑现——资格核验 + 签发 + 当场核销一次完成。 */
  function commitAtCheckin({ ticketNo, sessionId, segmentKind = SEGMENT.SCREENING, termsId, seatNo, at, clerk } = {}) {
    const session = getSession(sessionId);
    const decisionAt = iso(at);
    if (Date.parse(decisionAt) > Date.parse(session.checkinDeadline)) {
      throw new TicketingError(
        'CHECKIN_CLOSED',
        `已过 ${session.id} 签到截止 ${session.checkinDeadline}，不能在签到前才确定兑现`,
        { sessionId, checkinDeadline: session.checkinDeadline, decisionAt },
        409,
      );
    }
    const issued = issueVoucher({ ticketNo, sessionId, segmentKind, termsId, path: 'LATE_CHECKIN', at: decisionAt, issuedBy: '补看处签到台' });
    const redeemed = redeemVoucher(issued.voucher.voucherNo, { seatNo, at: decisionAt, clerk: clerk || '补看处签到核销岗' });
    const aq = getQualification(issued.qualification.qualificationId);
    aq.path = 'LATE_CHECKIN';
    aq.changes.push({ at: decisionAt, action: 'CHECKIN_COMMITTED', detail: { ticketNo, sessionId, voucherNo: issued.voucher.voucherNo } });
    log('CHECKIN_COMMITTED', { ticketNo, sessionId, voucherNo: issued.voucher.voucherNo });
    return { issued: issued.voucher, redemption: redeemed.receipt, voucher: redeemed.voucher, share: redeemed.share, seat: redeemed.seat };
  }

  /** 后到者登记（可带原票号；无原票号的散客不进入资格凭条链，只进下一场等候）。 */
  function registerLatecomer({ requestNo, arrivedAt, category = CATEGORY.REGULAR, ticketNo = null } = {}) {
    if (ticketNo) getTicket(ticketNo);
    const entry = {
      requestNo: requestNo || nextId('LC'),
      arrivedAt: iso(arrivedAt),
      category,
      originalScreeningId: ANSWER.originalScreeningId,
      ticketNo,
      cohort: 'LATE_ARRIVAL',
      status: 'WAITING',
      allocatedVoucherNo: null,
    };
    state.latecomers.push(entry);
    log('LATECOMER_REGISTERED', { requestNo: entry.requestNo, ticketNo });
    return clone(entry);
  }

  function candidateTicketsForSession(session) {
    // 可分配对象：原场台账中仍有 AVAILABLE 段、且没有“已签发未核销凭条”冻结段的票。
    return state.tickets
      .filter((t) => t.screeningId === ANSWER.originalScreeningId)
      .filter((t) => t.contract.segments.some((s) => s.state === SEGMENT_STATE.AVAILABLE))
      .filter((t) => !t.contract.segments.some((s) => s.state === SEGMENT_STATE.FROZEN))
      .map((t) => {
        const late = state.latecomers.find((l) => l.ticketNo === t.ticketNo && l.status === 'WAITING');
        const cohort = late ? 'LATE_ARRIVAL' : 'NOTIFIED_PENDING';
        return { ticket: t, cohort, lateRequest: late || null };
      });
  }

  function segmentForSession(ticket, session) {
    if (session.kind === CATEGORY.COMPANION) {
      // 陪看场优先履行陪看段（仅陪看票有）；普通票经互换条款用正片段换陪看权益。
      const companion = ticket.contract.segments.find((s) => s.kind === SEGMENT.COMPANION && s.state === SEGMENT_STATE.AVAILABLE);
      if (companion) return SEGMENT.COMPANION;
      const screening = ticket.contract.segments.find((s) => s.kind === SEGMENT.SCREENING && s.state === SEGMENT_STATE.AVAILABLE);
      if (screening && ticket.category === CATEGORY.REGULAR) return SEGMENT.SCREENING;
      return null;
    }
    const screening = ticket.contract.segments.find((s) => s.kind === SEGMENT.SCREENING && s.state === SEGMENT_STATE.AVAILABLE);
    return screening ? SEGMENT.SCREENING : null;
  }

  /**
   * 按分配政策把真实余位分配给候选：
   * 已通知未决（票号序）优先于后到者（到场 FIFO）。签发凭条即预留座位。
   */
  function allocateSession(sessionId, { limit = null, at, includeLatecomers = true } = {}) {
    const session = getSession(sessionId);
    const candidates = candidateTicketsForSession(session);
    const notified = candidates
      .filter((c) => c.cohort === 'NOTIFIED_PENDING')
      .sort((a, b) => a.ticket.ticketNo.localeCompare(b.ticket.ticketNo));
    const late = candidates
      .filter((c) => c.cohort === 'LATE_ARRIVAL')
      .sort((a, b) => String(a.lateRequest.arrivedAt).localeCompare(String(b.lateRequest.arrivedAt)) || a.ticket.ticketNo.localeCompare(b.ticket.ticketNo));
    const ordered = [...notified, ...(includeLatecomers ? late : [])];

    const issued = [];
    const skipped = [];
    let allocated = 0;
    for (const c of ordered) {
      if (limit != null && allocated >= limit) {
        skipped.push({ ticketNo: c.ticket.ticketNo, cohort: c.cohort, reason: 'ALLOCATION_LIMIT_REACHED' });
        continue;
      }
      if (session.remainingSeats < 1) {
        skipped.push({ ticketNo: c.ticket.ticketNo, cohort: c.cohort, reason: 'NO_REAL_SEAT' });
        continue;
      }
      const segmentKind = segmentForSession(c.ticket, session);
      if (!segmentKind) {
        skipped.push({ ticketNo: c.ticket.ticketNo, cohort: c.cohort, reason: 'NO_COMPATIBLE_SEGMENT' });
        continue;
      }
      try {
        const result = issueVoucher({
          ticketNo: c.ticket.ticketNo,
          sessionId,
          segmentKind,
          path: 'ALLOCATION',
          at,
          issuedBy: '补看处分配岗',
        });
        issued.push({
          voucherNo: result.voucher.voucherNo,
          ticketNo: c.ticket.ticketNo,
          cohort: c.cohort,
          segmentKind,
          termsId: result.voucher.termsId,
          seatRemainingAfter: result.seat.remainingSeats,
        });
        allocated += 1;
        if (c.lateRequest) {
          c.lateRequest.status = 'ALLOCATED';
          c.lateRequest.allocatedVoucherNo = result.voucher.voucherNo;
        }
      } catch (error) {
        skipped.push({ ticketNo: c.ticket.ticketNo, cohort: c.cohort, reason: error.code || error.message });
      }
    }

    const run = {
      allocationRunId: nextId('ALC'),
      sessionId,
      at: iso(at),
      policy: 'NOTIFIED_PENDING_FIRST_THEN_LATE_FIFO',
      issuedCount: issued.length,
      issued,
      skipped,
      cohortsServed: {
        NOTIFIED_PENDING: issued.filter((i) => i.cohort === 'NOTIFIED_PENDING').length,
        LATE_ARRIVAL: issued.filter((i) => i.cohort === 'LATE_ARRIVAL').length,
      },
      remainingSeats: session.remainingSeats,
    };
    state.allocationRuns.push(run);
    log('ALLOCATION_RUN', { allocationRunId: run.allocationRunId, sessionId, issued: issued.length, remaining: session.remainingSeats });
    return clone(run);
  }

  /** 只分配后到者队列（FIFO），用于“通知者领完后余位给后到者”的验证。 */
  function allocateLatecomers(sessionId, { limit = null, at } = {}) {
    const session = getSession(sessionId);
    const queue = state.latecomers
      .filter((l) => l.status === 'WAITING')
      .sort((a, b) => String(a.arrivedAt).localeCompare(String(b.arrivedAt)) || a.requestNo.localeCompare(b.requestNo));
    const issued = [];
    const skipped = [];
    for (const req of queue) {
      if (limit != null && issued.length >= limit) {
        skipped.push({ requestNo: req.requestNo, ticketNo: req.ticketNo, reason: 'ALLOCATION_LIMIT_REACHED' });
        continue;
      }
      if (session.remainingSeats < 1) {
        skipped.push({ requestNo: req.requestNo, ticketNo: req.ticketNo, reason: 'NO_REAL_SEAT' });
        continue;
      }
      const ticket = req.ticketNo ? getTicket(req.ticketNo) : null;
      if (!ticket) {
        skipped.push({ requestNo: req.requestNo, reason: 'TICKETLESS_WALK_IN_NEXT_SESSION' });
        continue;
      }
      const segmentKind = segmentForSession(ticket, session);
      if (!segmentKind) {
        skipped.push({ requestNo: req.requestNo, ticketNo: req.ticketNo, reason: 'NO_COMPATIBLE_SEGMENT' });
        continue;
      }
      try {
        const result = issueVoucher({ ticketNo: ticket.ticketNo, sessionId, segmentKind, path: 'LATE_ALLOCATION', at, issuedBy: '补看处后到接待岗' });
        req.status = 'ALLOCATED';
        req.allocatedVoucherNo = result.voucher.voucherNo;
        issued.push({ requestNo: req.requestNo, voucherNo: result.voucher.voucherNo, ticketNo: ticket.ticketNo, segmentKind });
      } catch (error) {
        skipped.push({ requestNo: req.requestNo, ticketNo: req.ticketNo, reason: error.code || error.message });
      }
    }
    const run = {
      allocationRunId: nextId('ALC'),
      scope: 'LATECOMERS_ONLY',
      sessionId,
      at: iso(at),
      issued,
      skipped,
      remainingSeats: session.remainingSeats,
    };
    state.allocationRuns.push(run);
    log('ALLOCATION_RUN', { allocationRunId: run.allocationRunId, scope: 'LATECOMERS_ONLY', sessionId, issued: issued.length });
    return clone(run);
  }

  /**
   * 日常入口的两个相互独立的字段操作之一：只改场次状态，不碰任何余位。
   * 可对原场 SCR-B-HB（停映→恢复）或补看场（OPEN/CLOSED）操作。
   */
  function setSessionStatus(sessionId, status, { reason = '', chainRef = null, at, operator = '日常入口·场务' } = {}) {
    const valid = new Set([...Object.values(ORIGINAL_STATUS), ...Object.values(SESSION_STATUS)]);
    if (!valid.has(status)) throw new TicketingError('INVALID_STATUS', `未知场次状态 ${status}`, { status }, 400);
    const seatSnapshot = thisSeatSnapshot(sessionId);
    let change;
    if (sessionId === ANSWER.originalScreeningId) {
      const from = state.original.status;
      if (from === status) return { target: 'ORIGINAL', sessionId, from, to: status, changedFields: ['status'], unchangedSeatSnapshot: seatSnapshot, reused: true };
      state.original.status = status;
      state.original.statusChangedAt = iso(at);
      change = {
        at: iso(at),
        kind: 'ORIGINAL_STATUS_CHANGED',
        ref: chainRef || `STATUS-${from}-${status}`,
        screeningId: sessionId,
        from,
        to: status,
        reason,
        operator,
        changedFields: ['status'],
        seatFieldsTouched: false,
      };
      state.original.changeChain.push(change);
      log(status === ORIGINAL_STATUS.RESUMED ? 'ORIGINAL_RESUMED' : 'STATUS_CHANGED', { sessionId, from, to: status, reason, chainRef });
      return {
        target: 'ORIGINAL',
        sessionId,
        from,
        to: status,
        changedFields: ['status'],
        seatFieldsTouched: false,
        makeupSeatSnapshotsAfter: state.sessions.map((s) => thisSeatSnapshot(s.id)),
        change,
      };
    }
    const session = getSession(sessionId);
    const from = session.status;
    if (from === status) return { target: 'MAKEUP_SESSION', sessionId, from, to: status, changedFields: ['status'], unchangedSeatSnapshot: seatSnapshot, reused: true };
    session.status = status;
    log('STATUS_CHANGED', { sessionId, from, to: status, reason, operator, changedFields: ['status'] });
    return { target: 'MAKEUP_SESSION', sessionId, from, to: status, changedFields: ['status'], seatSnapshotAfter: seatSnapshot, reason };
  }

  function thisSeatSnapshot(sessionId) {
    const session = state.sessions.find((s) => s.id === sessionId);
    if (!session) return null;
    return {
      sessionId,
      capacity: session.capacity,
      directSold: session.directSold,
      remainingSeats: session.remainingSeats,
      reservedVouchers: session.reservedVouchers,
      occupiedVouchers: session.occupiedVouchers,
    };
  }

  /** 日常入口的另一个独立字段操作：只单改剩余位（余位订正/封座），不碰场次状态。 */
  function setRemainingSeats(sessionId, remainingSeats, { reason = '余位订正', at, operator = '日常入口·票务' } = {}) {
    const session = getSession(sessionId);
    const next = Number(remainingSeats);
    if (!Number.isInteger(next) || next < 0) {
      throw new TicketingError('INVALID_REMAINING', '剩余位必须是非负整数', { remainingSeats }, 400);
    }
    if (next > session.capacity - session.directSold) {
      throw new TicketingError(
        'REMAINING_EXCEEDS_CAPACITY',
        `剩余位 ${next} 超过容量减直售 ${session.capacity - session.directSold}`,
        { sessionId, next, max: session.capacity - session.directSold },
        409,
      );
    }
    const before = session.remainingSeats;
    const delta = next - before;
    session.remainingSeats = next;
    appendSeatLedger(session, 'MANUAL_REMAINING_SET', delta, next, { reason, operator, before, after: next });
    log('SEAT_REMAINING_SET', { sessionId, before, after: next, delta, reason, operator, changedFields: ['remainingSeats'] });
    return {
      sessionId,
      before,
      after: next,
      delta,
      changedFields: ['remainingSeats'],
      statusUntouched: session.status,
      reason,
    };
  }

  /** 走真实“复办原案”回归链（window.mjs 同一路径）：版次订正→新会话→原 WO 复办解除，再同步票务恢复状态。 */
  function resumeOriginalViaCoreReplay({ at } = {}) {
    const coreResult = coreSystem.runCorrectionAndReplayHb();
    const wo = coreResult.workOrder;
    const latest = wo.rounds.at(-1);
    const statusChange = setSessionStatus(ANSWER.originalScreeningId, ORIGINAL_STATUS.RESUMED, {
      reason: `复办原案 ${wo.id} 第 ${wo.rounds.length} 轮：${wo.status} / ${latest.reasonCode}`,
      chainRef: `${wo.id}#round-${latest.round}-${latest.reasonCode}`,
      at,
      operator: '复办原案链（baseline_checks/cut.mjs 的 HB 剪辑版订正复办路径）',
    });
    return {
      core: {
        correction: coreResult.correction?.id || null,
        workOrderId: wo.id,
        workOrderStatus: wo.status,
        round: latest.round,
        reasonCode: latest.reasonCode,
        targetScreeningIds: wo.targetScreeningIds,
      },
      ticketingStatusChange: statusChange,
    };
  }

  /** 原场恢复后，按原票号为仍有可用正片份额的票办理原场真实兑票（两类票各自的用票效果）。 */
  function admitOriginalTicket(ticketNo, { at, gate = null, clerk = '恢复原场检票口' } = {}) {
    if (state.original.status !== ORIGINAL_STATUS.RESUMED) {
      throw new TicketingError('ORIGINAL_NOT_RESUMED', `原场 ${ANSWER.originalScreeningId} 尚未恢复，不能办理原场兑票`, { status: state.original.status }, 409);
    }
    const ticket = getTicket(ticketNo);
    const segment = segmentOf(ticket, SEGMENT.SCREENING);
    if (segment.state === SEGMENT_STATE.REDEEMED_ORIGINAL) {
      return { ticketNo, reused: true, originalRedemption: ticket.originalRedemption, share: shareSummary(ticket) };
    }
    if (segment.state === SEGMENT_STATE.FROZEN) {
      throw new TicketingError('SHARE_FROZEN_BY_VOUCHER', `原票 ${ticketNo} 正片段已被凭条 ${segment.voucherNo} 冻结，需先了结替代权益`, { ticketNo, voucherNo: segment.voucherNo }, 409);
    }
    if (segment.state === SEGMENT_STATE.CONVERTED) {
      throw new TicketingError('ORIGINAL_SHARE_CONVERTED', `原票 ${ticketNo} 正片份额已通过凭条 ${segment.receiptNo || segment.voucherNo} 转化为替代权益，原场不再兑该段`, { ticketNo }, 409);
    }
    const redeemedAt = iso(at);
    const redemption = { at: redeemedAt, gate: gate || `${state.original.hall}·恢复场检票口`, kind: 'ORIGINAL_SERVICE_CHECKED_IN_AFTER_RESUME', clerk };
    segment.state = SEGMENT_STATE.REDEEMED_ORIGINAL;
    segment.at = redeemedAt;
    ticket.originalRedemption = redemption;
    const aq = activeQualificationForTicket(ticketNo);
    if (aq) {
      const anyOpen = ticket.contract.segments.some((s) => s.state === SEGMENT_STATE.AVAILABLE || s.state === SEGMENT_STATE.FROZEN);
      if (!anyOpen) aq.status = AQ_STATUS.ORIGINAL_FULFILLED;
      aq.changes.push({ at: redeemedAt, action: 'ORIGINAL_TICKET_ADMITTED', detail: { gate: redemption.gate } });
    }
    log('ORIGINAL_TICKET_ADMITTED', { ticketNo, gate: redemption.gate });
    return { ticketNo, originalRedemption: redemption, share: shareSummary(ticket) };
  }

  /**
   * 日常入口：只根据“场次状态”和“剩余位”两个独立字段，给出当前应执行的处理。
   * 同一入口在两种单点变更后产出两种不同处理（见 runTwoTreatmentDemo / scripts/daily-entry.mjs）。
   */
  function dailyEntry({ at } = {}) {
    const original = state.original;
    const sessions = state.sessions.map(publicSession);
    const immediate = sessions.find((s) => s.id === 'MK-IMM-1212');
    const openSeatSessions = sessions.filter((s) => s.status === SESSION_STATUS.OPEN && s.remainingSeats > 0);

    const availableRecallTickets = state.tickets
      .filter((t) => t.contract.segments.some((s) => s.kind === SEGMENT.SCREENING && s.state === SEGMENT_STATE.AVAILABLE))
      .map((t) => t.ticketNo);
    const settledMakeup = state.vouchers
      .filter((v) => v.status === VOUCHER_STATUS.REDEEMED)
      .map((v) => ({ voucherNo: v.voucherNo, ticketNo: v.originalTicketNo, receiptNo: v.redemption.receiptNo, sessionId: v.scope.sessionId }));
    const consumedCompanion = state.tickets
      .filter((t) => t.contract.segments.some((s) => s.kind === SEGMENT.COMPANION && s.state === SEGMENT_STATE.CONVERTED))
      .map((t) => t.ticketNo);
    const frozenShares = state.tickets
      .flatMap((t) => t.contract.segments.filter((s) => s.state === SEGMENT_STATE.FROZEN).map((s) => ({ ticketNo: t.ticketNo, segmentKind: s.kind, voucherNo: s.voucherNo })));
    const lateWaiting = state.latecomers.filter((l) => l.status === 'WAITING').length;
    const notifiedPending = candidateTicketsForSession({ id: 'MK-REG-1213' }).filter((c) => c.cohort === 'NOTIFIED_PENDING').length;

    let headline;
    let primary;
    if (original.status === ORIGINAL_STATUS.RESUMED) {
      headline = TREATMENT.ORIGINAL_RESUME_RECALL;
      primary = {
        code: TREATMENT.ORIGINAL_RESUME_RECALL,
        title: '原场恢复：日常入口生成“按原场号召回已通知者”处理',
        drivenBy: '仅场次状态字段 status=RESUMED（剩余位字段未参与本次变更）',
        actions: [
          { action: 'RECALL_NOTIFIED_BY_ORIGINAL_NUMBER', target: '已通知者', count: availableRecallTickets.length, ticketNos: availableRecallTickets.slice(0, 12), instruction: '凭原票号 T-B-HB-* 到恢复的 SCR-B-HB 检票口兑原服务；按号核销。' },
          { action: 'HONOR_FROZEN_SHARES', target: '早先承兑者', count: frozenShares.length, items: frozenShares, instruction: '已冻结的原票份额与已签发凭条绑定：凭条核销则份额转化；凭条作废则解冻回原场。' },
          { action: 'KEEP_SETTLED_MAKEUP', target: '已合法补看者', count: settledMakeup.length, items: settledMakeup, instruction: '已实际核销的无记名凭条继续有效，替代权益不回滚。' },
          { action: 'WITHHOLD_CONSUMED_COMPANION_SEGMENT', target: '陪看段已兑者', count: consumedCompanion.length, ticketNos: consumedCompanion, instruction: '陪看合同已兑出的那一段不在原场恢复时再领。' },
          { action: 'ROUTE_LATECOMERS', target: '后到者', count: lateWaiting, instruction: '未持原票/未登记资格的后到者分配后续补看场真实余位或原场召回队列。' },
        ],
      };
    } else if (openSeatSessions.length > 0) {
      headline = TREATMENT.ALTERNATIVE_OFFER_ALLOCATE;
      primary = {
        code: TREATMENT.ALTERNATIVE_OFFER_ALLOCATE,
        title: '原场仍停映：日常入口生成“替代资格 → 无记名凭条 → 按真实空位分配/核销”处理',
        drivenBy: '场次状态仍为 STOPPED；处理随各补看场 remainingSeats 实时变化',
        actions: [
          { action: 'VERIFY_QUALIFICATION', target: '原场已售票', instruction: '按 SCR-B-HB 核验已售类别、真实兑票与 WO-HB-1212 变更链后签发 AQ-*。' },
          { action: 'ISSUE_BEARER_VOUCHER', target: '选择替代权益者', instruction: '消费 AQ 签发 BV-* 无记名凭条，载明明确范围与互换条款版本，签发即预留真实座位。' },
          { action: 'ALLOCATE_NOTIFIED_FIRST_THEN_LATE', target: '已通知未决/后到者', counts: { notifiedPending, lateWaiting }, instruction: ALLOCATION_POLICY.priorityOrder.join(' → ') },
          { action: 'REDEEM_AT_CHECKIN', target: '补看场签到', instruction: '凭 BV 扫码核销为 HX，占用真实座位并把原票段转为 CONVERTED。' },
        ],
        openSessions: openSeatSessions.map((s) => ({ id: s.id, kind: s.kind, remainingSeats: s.remainingSeats })),
      };
    } else {
      headline = TREATMENT.ALTERNATIVE_FULL_WAITLIST;
      primary = {
        code: TREATMENT.ALTERNATIVE_FULL_WAITLIST,
        title: '补看场全部无真实空位：日常入口生成“等候/转下一场”处理',
        drivenBy: '剩余位字段全部为 0（状态仍 STOPPED/OPEN）',
        actions: [
          { action: 'WAITLIST_NEXT_SESSION', target: '已通知者与后到者', count: lateWaiting + notifiedPending, instruction: '不签发无法核销的凭条；登记下一场或原场恢复召回。' },
        ],
      };
    }

    const immediateTreatment = immediate
      ? {
          code: immediate.remainingSeats > 0 ? TREATMENT.IMMEDIATE_SESSION_SEATS_AVAILABLE : TREATMENT.IMMEDIATE_SESSION_FULL_LATE_WAITLIST,
          sessionId: immediate.id,
          remainingSeats: immediate.remainingSeats,
          status: immediate.status,
          note: '紧接开放的新场：余位>0 时可对后到者 FIFO 出票；余位被单改为 0 时后到者转等候。',
        }
      : null;

    return {
      at: iso(at),
      entry: 'dailyEntry（日常入口：scripts/daily-entry.mjs / GET /api/ticketing/daily）',
      answer: ANSWER,
      originalSession: { screeningId: original.screeningId, status: original.status, statusChangedAt: original.statusChangedAt, workOrderId: original.workOrderId },
      headline,
      primaryTreatment: primary,
      immediateSessionTreatment: immediateTreatment,
      sessions,
      queueCounts: { notifiedPending, lateWaiting },
      counts: {
        tickets: state.tickets.length,
        qualifications: state.qualification.length,
        vouchers: state.vouchers.length,
        redeemedVouchers: state.vouchers.filter((v) => v.status === VOUCHER_STATUS.REDEEMED).length,
        voidVouchers: state.vouchers.filter((v) => v.status === VOUCHER_STATUS.VOID).length,
        receipts: state.receipts.length,
        allocationRuns: state.allocationRuns.length,
      },
      allocationPolicy: ALLOCATION_POLICY,
    };
  }

  /** 按号追查：原票号 / 资格号 / 凭条号 / 核销号 / 后到请求号。 */
  function trace(number) {
    const key = decodeURIComponent(String(number));
    if (key.startsWith('T-B-HB-') || /^T-/.test(key)) {
      const ticket = getTicket(key);
      const aqs = state.qualification.filter((q) => q.ticketNo === key).map(publicQualification);
      const vouchers = state.vouchers.filter((v) => v.originalTicketNo === key).map(publicVoucher);
      return {
        query: key,
        kind: 'ORIGINAL_TICKET',
        answer: ANSWER,
        ticket: clone(ticket),
        shareAccount: shareSummary(ticket),
        qualifications: aqs,
        vouchers,
        changeChain: buildChangeChain().filter((c) => true).slice(-24),
        reconciliation: reconcileTicket(ticket),
      };
    }
    if (key.startsWith('AQ-')) {
      const aq = getQualification(key);
      const ticket = getTicket(aq.ticketNo);
      return {
        query: key,
        kind: 'QUALIFICATION',
        qualification: publicQualification(aq),
        ticket: clone(ticket),
        shareAccount: shareSummary(ticket),
        vouchers: state.vouchers.filter((v) => v.qualificationId === key).map(publicVoucher),
        changeChain: buildChangeChain(),
      };
    }
    if (key.startsWith('BV-')) {
      const voucher = getVoucher(key);
      const ticket = getTicket(voucher.originalTicketNo);
      const session = state.sessions.find((s) => s.id === voucher.scope.sessionId);
      return {
        query: key,
        kind: 'BEARER_VOUCHER',
        voucher: publicVoucher(voucher),
        redeemable: voucher.status === VOUCHER_STATUS.ISSUED && (session?.remainingSeats >= 0),
        linkedTicket: { ticketNo: ticket.ticketNo, category: ticket.category, seatNo: ticket.seatNo },
        shareAccount: shareSummary(ticket),
        receipt: voucher.redemption ? clone(voucher.redemption) : null,
        seatAssignment: state.seatAssignments.find((a) => a.voucherNo === key) || null,
      };
    }
    if (key.startsWith('HX-')) {
      const receipt = state.receipts.find((r) => r.receiptNo === key);
      if (!receipt) throw new TicketingError('RECEIPT_NOT_FOUND', `未知核销回执 ${key}`, { key }, 404);
      const voucher = getVoucher(receipt.voucherNo);
      return { query: key, kind: 'REDEMPTION_RECEIPT', receipt: clone(receipt), voucher: publicVoucher(voucher) };
    }
    if (key.startsWith('LC-')) {
      const req = state.latecomers.find((l) => l.requestNo === key);
      if (!req) throw new TicketingError('LATECOMER_NOT_FOUND', `未知后到请求 ${key}`, { key }, 404);
      return { query: key, kind: 'LATECOMER_REQUEST', latecomer: clone(req) };
    }
    throw new TicketingError('TRACE_KEY_UNRECOGNIZED', `无法识别的追查号 ${key}（支持 T-* / AQ-* / BV-* / HX-* / LC-*）`, { key }, 400);
  }

  function reconcileTicket(ticket) {
    const segments = ticket.contract.segments;
    const accounted = segments.reduce((n, s) => n + s.share, 0);
    const voucherLinks = state.vouchers.filter((v) => v.originalTicketNo === ticket.ticketNo);
    const problems = [];
    for (const seg of segments) {
      if (seg.state === SEGMENT_STATE.FROZEN || seg.state === SEGMENT_STATE.CONVERTED) {
        const linked = voucherLinks.find((v) => v.voucherNo === seg.voucherNo);
        if (!linked) problems.push(`${seg.kind} 段指向不存在的凭条 ${seg.voucherNo}`);
        if (seg.state === SEGMENT_STATE.CONVERTED && linked?.status !== VOUCHER_STATUS.REDEEMED) {
          problems.push(`${seg.kind} 段标记 CONVERTED 但凭条 ${seg.voucherNo} 未核销`);
        }
        if (seg.state === SEGMENT_STATE.FROZEN && linked?.status !== VOUCHER_STATUS.ISSUED) {
          problems.push(`${seg.kind} 段标记 FROZEN 但凭条 ${seg.voucherNo} 状态为 ${linked?.status}`);
        }
      }
    }
    return { totalShares: accounted, voucherCount: voucherLinks.length, problems, ok: problems.length === 0 };
  }

  /** 全局对账：份额守恒、座位台账、陪看段单次、隐私字段。 */
  function reconcile() {
    const checks = [];
    const add = (code, ok, detail) => checks.push({ code, ok: Boolean(ok), detail });

    const sales = categorySales();
    add('LEDGER_COUNT_EQUALS_SHEET_SOLD', sales.ledgerMatchesSheetSold, { ledgerTotal: sales.ledgerTotal, sheetSold: sales.sheetSold });
    add('CATEGORY_SUMS_TO_TOTAL', sales.categories.REGULAR.sold + sales.categories.COMPANION.sold === sales.ledgerTotal, {
      regular: sales.categories.REGULAR.sold,
      companion: sales.categories.COMPANION.sold,
    });

    let shareOk = true;
    const shareDetails = [];
    for (const ticket of state.tickets) {
      const r = reconcileTicket(ticket);
      if (!r.ok) shareOk = false;
      const sum = ticket.contract.segments.reduce((n, s) => n + s.share, 0);
      const states = Object.values(SEGMENT_STATE).map((st) => ticket.contract.segments.filter((s) => s.state === st).reduce((n, s) => n + s.share, 0));
      const stateSum = states.reduce((a, b) => a + b, 0);
      if (stateSum !== sum) shareOk = false;
      shareDetails.push({ ticketNo: ticket.ticketNo, ...shareSummary(ticket), problems: r.problems });
    }
    add('TICKET_SHARE_CONSERVATION_AND_VOUCHER_LINKS', shareOk, { tickets: state.tickets.length });

    let seatOk = true;
    const seatDetails = [];
    for (const session of state.sessions) {
      const ledgerSum = state.seatLedger
        .filter((e) => e.sessionId === session.id)
        .reduce((n, e) => n + e.delta, 0);
      // 台账以 SEED 初始余位为起点（若有 SEED 分录）；种子未写 SEED 分录时用 initialRemaining 核对。
      const seedEntry = state.seatLedger.find((e) => e.sessionId === session.id && e.type === 'SEED_REMAINING');
      const expected = seedEntry ? seedEntry.delta + ledgerSum - seedEntry.delta : session.initialRemaining + ledgerSum;
      const nonNegative = session.remainingSeats >= 0;
      const assignmentUnique = new Set(state.seatAssignments.filter((a) => a.sessionId === session.id).map((a) => a.seatNo)).size
        === state.seatAssignments.filter((a) => a.sessionId === session.id).length;
      const countsMatch = session.occupiedVouchers === state.seatAssignments.filter((a) => a.sessionId === session.id).length;
      if (expected !== session.remainingSeats || !nonNegative || !assignmentUnique || !countsMatch) seatOk = false;
      seatDetails.push({ id: session.id, remaining: session.remainingSeats, ledgerExpected: expected, nonNegative, assignmentUnique, countsMatch });
    }
    add('SEAT_LEDGER_AND_REAL_OCCUPANCY', seatOk, seatDetails);

    const companionDouble = state.tickets.some((t) => {
      const comp = t.contract.segments.find((s) => s.kind === SEGMENT.COMPANION);
      if (!comp) return false;
      const redeemedCompanionVouchers = state.vouchers.filter(
        (v) => v.originalTicketNo === t.ticketNo && v.scope.segmentKind === SEGMENT.COMPANION && v.status === VOUCHER_STATUS.REDEEMED,
      );
      return redeemedCompanionVouchers.length > 1;
    });
    add('COMPANION_SEGMENT_REDEEMED_AT_MOST_ONCE', !companionDouble, {});

    // 停映前已真实兑换原服务（种子检票记录 kind=ORIGINAL_SERVICE_CHECKED_IN）的票，
    // 权利即使随后解除也不能再兑替代/陪看。恢复后对“未转化的另一合同段”办理原场兑票
    // （kind=*_AFTER_RESUME）属于合法的两段分别履行，不在此列。
    const preHaltOriginalRedeemed = state.tickets.filter(
      (t) => t.originalRedemption?.kind === 'ORIGINAL_SERVICE_CHECKED_IN',
    );
    const originalRedeemedHasNoAlternative = preHaltOriginalRedeemed.every((t) => {
      return !state.vouchers.some((v) => v.originalTicketNo === t.ticketNo && v.status !== VOUCHER_STATUS.VOID);
    });
    add('PRE_HALT_ORIGINAL_REDEMPTION_EXCLUDED_FROM_ALTERNATIVE', originalRedeemedHasNoAlternative, {
      preHaltRedeemedTickets: preHaltOriginalRedeemed.map((t) => t.ticketNo),
    });

    const canonical = state.vouchers.find((v) => v.originalTicketNo === 'T-B-HB-0001');
    add('CANONICAL_LEGAL_MAKEUP_TICKET_PRESERVED', Boolean(canonical && canonical.status === VOUCHER_STATUS.REDEEMED && canonical.redemption?.receiptNo), {
      voucherNo: canonical?.voucherNo || null,
      receiptNo: canonical?.redemption?.receiptNo || null,
    });

    const personalScope = [...state.tickets, ...state.latecomers, ...state.vouchers];
    const stateText = JSON.stringify(personalScope);
    const leakedKeys = FORBIDDEN_PERSONAL_KEYS.filter((k) => new RegExp(`"${k}"\\s*:`).test(stateText));
    add('NO_PERSONAL_IDENTITY_RECORDS', leakedKeys.length === 0, { leakedKeys, scannedRecords: personalScope.length });

    return {
      ok: checks.every((c) => c.ok),
      at: new Date().toISOString(),
      checks,
      totals: {
        tickets: state.tickets.length,
        categories: { REGULAR: sales.categories.REGULAR.sold, COMPANION: sales.categories.COMPANION.sold },
        qualifications: state.qualification.length,
        vouchers: state.vouchers.length,
        redeemed: state.vouchers.filter((v) => v.status === VOUCHER_STATUS.REDEEMED).length,
        seatAssignments: state.seatAssignments.length,
        latecomers: state.latecomers.length,
      },
    };
  }

  /** 补看处总览（场次之外的投影：计数 + 无记名凭条，不含逐票个人台账）。 */
  function deskView() {
    const sales = categorySales();
    return {
      at: new Date().toISOString(),
      answer: ANSWER,
      privacyBoundary: {
        scope: 'DESK_OUTSIDE_SESSION',
        rule: '场次之外只输出类别计数、座位余位、条款与无记名凭条；逐票记录仅在 sessionLedger(screeningId) 与 trace(number) 按号返回。',
        personalFieldsStored: [],
      },
      originalSession: {
        screeningId: state.original.screeningId,
        hall: state.original.hall,
        start: state.original.start,
        end: state.original.end,
        status: state.original.status,
        workOrderId: state.original.workOrderId,
        notifiedBatch: state.notificationBatches[0]
          ? { id: state.notificationBatches[0].id, at: state.notificationBatches[0].at, ticketCount: state.notificationBatches[0].ticketCount }
          : null,
        soldCategories: {
          ledgerTotal: sales.ledgerTotal,
          sheetSold: sales.sheetSold,
          ledgerMatchesSheetSold: sales.ledgerMatchesSheetSold,
          REGULAR: sales.categories.REGULAR,
          COMPANION: sales.categories.COMPANION,
          totalOriginalRedeemed: sales.totalOriginalRedeemed,
          totalEligibleTickets: sales.totalEligibleTickets,
        },
        changeChainLength: buildChangeChain().length,
      },
      makeupDesk: {
        independentCompanionReception: true,
        interchangeTerms: clone(state.terms),
        sessions: state.sessions.map(publicSession),
        allocationPolicy: ALLOCATION_POLICY,
        latecomerQueue: state.latecomers.map((l) => ({
          requestNo: l.requestNo,
          arrivedAt: l.arrivedAt,
          category: l.category,
          ticketNo: l.ticketNo,
          status: l.status,
          allocatedVoucherNo: l.allocatedVoucherNo,
        })),
      },
      instruments: {
        qualifications: state.qualification.map(publicQualification),
        vouchers: state.vouchers.map(publicVoucher),
        receipts: clone(state.receipts),
        allocationRuns: clone(state.allocationRuns),
      },
      counts: {
        tickets: state.tickets.length,
        qualifications: state.qualification.length,
        vouchers: state.vouchers.length,
        redeemedVouchers: state.vouchers.filter((v) => v.status === VOUCHER_STATUS.REDEEMED).length,
        latecomersWaiting: state.latecomers.filter((l) => l.status === 'WAITING').length,
      },
      reconcile: reconcile(),
    };
  }

  /** 场次级台账（场次之内允许按票号输出核查行；仍无姓名/联系方式）。 */
  function sessionLedger(screeningId = ANSWER.originalScreeningId) {
    assertScreeningKnown(screeningId);
    const rows = state.tickets
      .filter((t) => t.screeningId === screeningId)
      .map((t) => ({
        ticketNo: t.ticketNo,
        seatNo: t.seatNo,
        category: t.category,
        saleStatus: t.saleStatus,
        originalRedeemed: t.originalRedemption ? { at: t.originalRedemption.at, gate: t.originalRedemption.gate } : null,
        notifiedAt: t.notifiedAt,
        qualificationId: t.qualificationId,
        segmentStates: Object.fromEntries(t.contract.segments.map((s) => [s.kind, s.state])),
        linkedVouchers: state.vouchers.filter((v) => v.originalTicketNo === t.ticketNo).map((v) => ({ voucherNo: v.voucherNo, status: v.status, sessionId: v.scope.sessionId })),
      }));
    return {
      scope: 'SESSION_LEDGER',
      screeningId,
      privacyNote: '仅场次内按号核查；不含任何个人身份字段。',
      categorySales: categorySales(screeningId),
      changeChain: buildChangeChain(),
      tickets: rows,
      notificationBatch: clone(state.notificationBatches.find((b) => b.screeningId === screeningId) || null),
    };
  }

  function reset() {
    ensureCorePrepared();
    state = freshSeedState(coreSystem);
    seedCanonicalLegalMakeup();
    return { ok: true, answer: ANSWER.answerCode };
  }

  /** 保留一张合法补看的票：T-B-HB-0001 走完 资格→凭条→真实核销 全链（种子固定证据）。 */
  function seedCanonicalLegalMakeup() {
    const aq = createQualification({ ticketNo: 'T-B-HB-0001', source: 'SEED_CANONICAL', at: T.seedAt });
    const issued = issueVoucher({
      qualificationId: aq.qualification.qualificationId,
      sessionId: 'MK-IMM-1212',
      segmentKind: SEGMENT.SCREENING,
      termsId: 'IT-SAME-KIND-REBOOK',
      path: 'SEED_CANONICAL',
      at: T.canonicalIssueAt,
      issuedBy: '补看处票务台（种子合法补看）',
    });
    redeemVoucher(issued.voucher.voucherNo, {
      seatNo: 'MK1-R01-S03',
      at: T.canonicalRedeemAt,
      clerk: '补看处核销岗 M-01',
      gate: '补看一号厅·签到核销口',
    });
    // 种子操作的审计时间使用固定情景时间，覆盖事件时间戳以便报告叙事一致。
    for (const e of state.events) {
      if (e.detail?.voucherNo === issued.voucher.voucherNo && (e.action === 'VOUCHER_ISSUED' || e.action === 'VOUCHER_REDEEMED')) {
        e.at = e.action === 'VOUCHER_ISSUED' ? T.canonicalIssueAt : T.canonicalRedeemAt;
      }
    }
  }

  // 构造即播种那张“合法补看的票”。
  seedCanonicalLegalMakeup();

  return {
    ANSWER,
    constants: { CATEGORY, SEGMENT, SEGMENT_STATE, AQ_STATUS, VOUCHER_STATUS, ORIGINAL_STATUS, SESSION_STATUS, TREATMENT, ALLOCATION_POLICY },
    coreSystem,
    // 查询/核查
    categorySales,
    sessionLedger,
    deskView,
    trace,
    reconcile,
    dailyEntry,
    verifyQualification: (id) => {
      const aq = getQualification(id);
      return { qualification: publicQualification(aq), verification: aq.verify, chain: buildChangeChain(), share: shareSummary(getTicket(aq.ticketNo)) };
    },
    voucherView: (no) => publicVoucher(getVoucher(no)),
    // 资格与凭条生命周期
    createQualification,
    issueVoucher,
    redeemVoucher,
    voidVoucher,
    acceptEarlyPartial,
    commitAtCheckin,
    // 分配与后到者
    registerLatecomer,
    allocateSession,
    allocateLatecomers,
    // 日常入口的两个独立字段操作
    setSessionStatus,
    setRemainingSeats,
    resumeOriginalViaCoreReplay,
    admitOriginalTicket,
    reset,
    // 测试/脚本只读投影
    _state: () => state,
  };
}

/**
 * “先仅改场次状态，再单改剩余位”的两种不同处理演示：
 * 两个互不影响的新实例分别执行一种单点变更，再从同一个日常入口 dailyEntry() 取处理。
 */
export function runTwoTreatmentDemo() {
  const statusOnly = createTicketing();
  const beforeStatus = statusOnly.dailyEntry({ at: T.demoAt });
  const statusMutation = statusOnly.setSessionStatus(ANSWER.originalScreeningId, ORIGINAL_STATUS.RESUMED, {
    reason: '日常入口演示：先仅改场次状态（不碰剩余位）',
    at: T.demoAt,
  });
  const afterStatus = statusOnly.dailyEntry({ at: T.demoAt });
  const immSeatAfterStatus = statusOnly._state().sessions.find((s) => s.id === 'MK-IMM-1212').remainingSeats;

  const seatsOnly = createTicketing();
  const beforeSeats = seatsOnly.dailyEntry({ at: T.demoAt });
  const seatMutation = seatsOnly.setRemainingSeats('MK-IMM-1212', 0, {
    reason: '日常入口演示：再单改紧接新场剩余位（封座/余位订正，不碰场次状态）',
    at: T.demoAt,
  });
  const afterSeats = seatsOnly.dailyEntry({ at: T.demoAt });
  const origStatusAfterSeatMutation = seatsOnly._state().original.status;
  const immStatusAfterSeatMutation = seatsOnly._state().sessions.find((s) => s.id === 'MK-IMM-1212').status;

  const report = {
    ok: true,
    answer: ANSWER,
    principle: '日常入口 dailyEntry() 只读取相互独立的 status 与 remainingSeats；两类单点变更分别产出不同处理。',
    statusOnlyPath: {
      mutation: statusMutation,
      dailyBeforeHeadline: beforeStatus.headline,
      dailyAfter: {
        headline: afterStatus.headline,
        primaryCode: afterStatus.primaryTreatment.code,
        primaryTitle: afterStatus.primaryTreatment.title,
        immediate: afterStatus.immediateSessionTreatment,
      },
      isolation: {
        changedFields: statusMutation.changedFields,
        mkImmRemainingSeatsAfterStatusOnlyChange: immSeatAfterStatus,
        mkImmRemainingSeatsBaseline: 9,
        seatsUntouched: immSeatAfterStatus === 9,
      },
    },
    seatsOnlyPath: {
      mutation: seatMutation,
      dailyBeforeHeadline: beforeSeats.headline,
      dailyAfter: {
        headline: afterSeats.headline,
        primaryCode: afterSeats.primaryTreatment.code,
        primaryTitle: afterSeats.primaryTreatment.title,
        immediate: afterSeats.immediateSessionTreatment,
      },
      isolation: {
        changedFields: seatMutation.changedFields,
        originalStatusAfterSeatOnlyChange: origStatusAfterSeatMutation,
        immediateSessionStatusAfterSeatOnlyChange: immStatusAfterSeatMutation,
        statusUntouched: origStatusAfterSeatMutation === ORIGINAL_STATUS.STOPPED && immStatusAfterSeatMutation === SESSION_STATUS.OPEN,
      },
    },
    distinction: {
      headlinesDiffer: afterStatus.headline !== afterSeats.headline,
      statusPathTreatment: TREATMENT.ORIGINAL_RESUME_RECALL,
      seatsPathImmediateTreatment: TREATMENT.IMMEDIATE_SESSION_FULL_LATE_WAITLIST,
      verified: afterStatus.headline === TREATMENT.ORIGINAL_RESUME_RECALL
        && afterSeats.immediateSessionTreatment.code === TREATMENT.IMMEDIATE_SESSION_FULL_LATE_WAITLIST
        && immSeatAfterStatus === 9
        && origStatusAfterSeatMutation === ORIGINAL_STATUS.STOPPED,
    },
  };
  report.ok = report.distinction.verified;
  return report;
}

export default createTicketing;
