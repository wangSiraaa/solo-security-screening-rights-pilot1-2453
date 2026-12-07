import { createHash } from 'node:crypto';

// 馆外承包商维修单子系统。
// 边界原则与 src/system.js 一致：公开入口只拿到“已批准公告版本”的最小时窗投影；
// 承包商入口再按“公开字段许可”逐字段放行；经办人、细工单条款、工人身份、
// 隐私复核范围、签署人真名与排映案号只留在内勤投影。

export const REPAIR_POLICY = {
  // 题目要求在两条路线中选一条：本样例选择 B——
  // 等两馆批次（HB 剪辑订正批次、SP 独占缩短批次）核齐并签字后，
  // 才发布可直接据此出工的细时段；白天看板的一次重排配额只用于这一次协调发布。
  chosenPath: 'B_BATCH_VERIFIED_FINE_SEGMENTS',
  rejectedPath: 'A_COARSE_BACKEND_BLOCK_WITH_INDEPENDENT_REVOCABLE_REMINDER',
  publicGranularity: 'APPROVED_TIME_SEGMENT',
  daytimeRescheduleLimitPerBoardDay: 1,
  turnoverMinutes: 15,
  postShowBlockMinutes: 150,
  ruleNote: 'PAUSE 场次的原排映时窗即可用检修段；恢复可播的场次，检修排在散场后（15 分钟清场 + 150 分钟检修块）。该常数是联合台本地受案约定，可由两馆/承包商替换。',
};

// 场景固定时钟（Asia/Shanghai），让自检与导出可复现；交互接口也可用 body.at 覆盖。
export const CLOCK = {
  seed: '2026-12-07T08:10:00+08:00',
  announceV1: '2026-12-07T09:10:00+08:00',
  accept: '2026-12-07T09:40:00+08:00',
  hbBatch: '2026-12-07T14:20:00+08:00',
  spBatch: '2026-12-07T15:10:00+08:00',
  publishFine: '2026-12-07T15:40:00+08:00',
  internalEdit: '2026-12-07T16:05:00+08:00',
  coarsePromise: '2026-12-07T10:00:00+08:00',
};

export const BOARD_COLUMNS = [
  { id: 'COL-PLAN', name: '待核排期', public: true, desc: '批次未齐或信号未签，只挂内部待核，不公开细时段。' },
  { id: 'COL-ANNOUNCED', name: '已公告维修时段', public: true, desc: '已批准公告窗与维修时窗段，公开号可回查。' },
  { id: 'COL-ONGOING', name: '检修进行中', public: true, desc: '值班行程已出工。' },
  { id: 'COL-DONE', name: '已完工', public: true, desc: '检修完成并由馆务签认。' },
  { id: 'COL-REVOKED', name: '已撤销/改期', public: true, desc: '提醒或公告因事实变化被撤销，旧版仍可按号回查。' },
];

export const GRANT_FIELD_KEYS = [
  'publicNo', 'boardColumn', 'windowDate', 'exactWindowTime', 'zoneCode',
  'zonePublicLabel', 'sourceCaseRefs', 'signerRole', 'signerIdentity',
  'workerIdOnly', 'workerName', 'workerPhone', 'internalHandler',
  'detailTerms', 'privacyReviewScope',
];

export const DEFAULT_GRANT_FIELDS = {
  publicNo: true,
  boardColumn: true,
  windowDate: true,
  exactWindowTime: true, // 承包商可据此出工的细时段
  zoneCode: true,        // 区域代码（调度用），匿名公开看板不给
  zonePublicLabel: true,
  sourceCaseRefs: true,  // 排映工单号/场次号/信号修订，便于据实追溯
  signerRole: true,      // 可见签署角色
  signerIdentity: false, // 签署人真名需单独许可
  workerIdOnly: true,    // 只可见工人编号
  workerName: false,
  workerPhone: false,
  internalHandler: false,
  detailTerms: false,
  privacyReviewScope: false,
};

// 匿名公开投影中允许出现的顶层/段字段白名单；其余一律不得出现在公开入口。
export const PUBLIC_ORDER_KEYS = [
  'publicNo', 'boardColumn', 'boardColumnName', 'publicStatus', 'currentVersion',
  'publishedAt', 'granularity', 'window', 'segments', 'notice', 'history',
];
const PUBLIC_SEGMENT_KEYS = ['segmentId', 'granularity', 'start', 'end', 'date', 'areaLabel', 'basis'];
const PUBLIC_HISTORY_KEYS = ['version', 'kind', 'policyLabel', 'publishedAt', 'dayKey', 'granularity', 'window', 'status'];

export class RepairError extends Error {
  constructor(code, message, status = 400, extra = {}) {
    super(message);
    this.name = 'RepairError';
    this.code = code;
    this.status = status;
    Object.assign(this, extra);
  }
}

const sha12 = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12).toUpperCase();

export function cstIso(d) {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}+08:00`;
}

export const dayKeyOf = (iso) => cstIso(new Date(iso)).slice(0, 10);

export function addMinutesIso(iso, minutes) {
  return cstIso(new Date(new Date(iso).getTime() + minutes * 60000));
}

export function seedRepairState() {
  return {
    prepared: false,
    seq: { sign: 0, duty: 0, reminder: 0, reschedule: 0, acceptance: 0 },
    policy: { ...REPAIR_POLICY },
    columns: structuredClone(BOARD_COLUMNS),
    actors: {
      'DSK-LEAD': { actorId: 'DSK-LEAD', name: '顾衡', role: '联合排映台值班长', org: '联合排映台' },
      'DSK-REVIEW': { actorId: 'DSK-REVIEW', name: '沈砚', role: '联合台复核员', org: '联合排映台' },
      'REP-HANDLER': { actorId: 'REP-HANDLER', name: '许勤', role: '维修联合台经办人', org: '联合排映台维修受理' },
      'ARCH-A-OPS': { actorId: 'ARCH-A-OPS', name: '周闻', role: '东屿资料馆馆务值班', org: '东屿资料馆' },
      'ARCH-B-OPS': { actorId: 'ARCH-B-OPS', name: '韩峤', role: '西潮影像馆馆务值班', org: '西潮影像馆' },
      'PRIV-OFFICER': { actorId: 'PRIV-OFFICER', name: '罗慎', role: '隐私复核员', org: '联合台隐私复核' },
      'CTR-DISPATCH': { actorId: 'CTR-DISPATCH', name: '澜州维保调度台', role: '承包商调度', org: '澜州夜间设施维保承包商' },
    },
    zones: [
      { id: 'Z-B-H2', venue: 'b', internalName: '西潮二厅放映设备区（含光源舱 RACK-03）', publicAreaLabel: '西潮影像馆 · 二厅', privacyScope: 'HALL_EQUIPMENT' },
      { id: 'Z-B-EXT', venue: 'b', internalName: '西潮馆外外立面灯箱与导引区', publicAreaLabel: '西潮影像馆 · 馆外区', privacyScope: 'EXTERIOR' },
      { id: 'Z-A-H1', venue: 'a', internalName: '东屿一号厅放映设备区', publicAreaLabel: '东屿资料馆 · 一号厅', privacyScope: 'HALL_EQUIPMENT' },
      { id: 'Z-A-EXT', venue: 'a', internalName: '东屿馆外灯箱与外景设备区', publicAreaLabel: '东屿资料馆 · 馆外区', privacyScope: 'EXTERIOR' },
    ],
    contractors: [
      { id: 'CTR-LZ-01', name: '澜州夜间设施维保承包商', contactPrivate: '合同联系人：马经理（仅内勤）' },
    ],
    workers: [
      { id: 'W-01', name: '高岩', contractorId: 'CTR-LZ-01', phonePrivate: '138-0000-0101', authorizedZoneIds: ['Z-A-H1', 'Z-A-EXT'], status: 'ACTIVE' },
      { id: 'W-02', name: '林岚', contractorId: 'CTR-LZ-01', phonePrivate: '139-0000-0202', authorizedZoneIds: ['Z-B-H2', 'Z-B-EXT'], status: 'ACTIVE' },
      { id: 'W-03', name: '陈炬', contractorId: 'CTR-LZ-01', phonePrivate: '137-0000-0303', authorizedZoneIds: ['Z-A-H1', 'Z-B-H2'], status: 'ACTIVE' },
    ],
    fieldGrants: [
      {
        id: 'GRANT-LZ-01', contractorId: 'CTR-LZ-01',
        updatedAt: CLOCK.seed, updatedBy: 'DSK-LEAD',
        fields: { ...DEFAULT_GRANT_FIELDS },
        history: [{ at: CLOCK.seed, by: 'DSK-LEAD', change: 'INITIAL_GRANT', patch: { ...DEFAULT_GRANT_FIELDS } }],
      },
    ],
    batches: {
      'BATCH-HB-CR-2026-011': {
        id: 'BATCH-HB-CR-2026-011', kind: 'EDITION_CORRECTION', workOrderId: 'WO-HB-1212',
        correctionId: 'CR-2026-011', venueSignerIds: ['ARCH-A-OPS', 'ARCH-B-OPS'],
        reconciledAt: null, signalId: null,
      },
      'BATCH-SP-AMEND-LIC-A-SP-01': {
        id: 'BATCH-SP-AMEND-LIC-A-SP-01', kind: 'LICENSE_SCOPE_AMENDMENT', workOrderId: 'WO-SP-1219',
        amendmentId: 'AMEND-LIC-A-SP-01', venueSignerIds: ['ARCH-A-OPS'],
        reconciledAt: null, signalId: null,
      },
    },
    orders: [
      {
        id: 'MRO-HB-1212',
        publicNo: 'PUB-MNT-0001',
        titleInternal: '西潮二厅放映机光源模块与馆外导引灯夜间检修（联动 WO-HB-1212）',
        contractorId: 'CTR-LZ-01',
        zoneId: 'Z-B-H2',
        sourceWorkOrderIds: ['WO-HB-1212'],
        sourceScreeningIds: ['SCR-B-HB'],
        batchIds: ['BATCH-HB-CR-2026-011'],
        boardColumn: 'COL-ANNOUNCED',
        publicStatus: 'PUBLISHED',
        handlerId: 'REP-HANDLER',
        handlerName: '许勤',
        detailTerms: '内部细条款 v1：夜间断电后更换二厅放映机光源模块；承包商须持高空/电工证；噪声≤45dB；完工后恢复封签并由西潮馆务签认；备件由承包商自带。',
        internalNote: '旧安排按 SCR-B-HB 暂停假设给出粗后台块；工人 W-02 已接受 v1。',
        createdAt: CLOCK.seed,
        currentVersion: null,
        announcements: [],
        draftSegments: [],
        publicNoticeText: '12 月 12 日夜间西潮影像馆二厅区域安排设施检修；公开号可按号回查，细时段以联合台批次核齐后的最新公告为准。',
        internalRevisions: [],
      },
      {
        id: 'MRO-SP-1219',
        publicNo: 'PUB-MNT-0002',
        titleInternal: '东屿一号厅放映设备检修（联动 WO-SP-1219，下午场/晚场两时窗）',
        contractorId: 'CTR-LZ-01',
        zoneId: 'Z-A-H1',
        sourceWorkOrderIds: ['WO-SP-1219'],
        sourceScreeningIds: ['SCR-A-SP-PM', 'SCR-A-SP-EVE'],
        batchIds: ['BATCH-SP-AMEND-LIC-A-SP-01'],
        boardColumn: 'COL-ANNOUNCED',
        publicStatus: 'PUBLISHED',
        handlerId: 'REP-HANDLER',
        handlerName: '许勤',
        detailTerms: '内部细条款 v1：下午停场时窗做放映机除尘与光路检查；晚场散场后做服务器固件与排映同步；两项分别出工、分别签认。',
        internalNote: 'SP 为部分时窗解除样例：下午场始终在双重独占交集内。',
        createdAt: CLOCK.seed,
        currentVersion: null,
        announcements: [],
        draftSegments: [],
        publicNoticeText: '12 月 19 日东屿资料馆一号厅分时段安排检修；下午与晚间时窗分别公告，解除范围以复办决定为准。',
        internalRevisions: [],
      },
    ],
    signals: [],
    signLedger: [],
    acceptances: [],
    reminders: [],
    dutyTrips: [],
    reviewItems: [
      {
        id: 'PRV-0001',
        scope: 'PUBLIC_FINE_WINDOW_ZONE_DETAIL_AND_WORKER_ID',
        title: '细时段公告是否可写到二厅设备位与当班工人编号',
        orderPublicNo: 'PUB-MNT-0001',
        status: 'OPEN',
        requestedAt: CLOCK.seed,
        requestedBy: 'PRIV-OFFICER',
        privacyFields: ['zoneEquipmentPosition', 'workerAssignment', 'exactEntryPoint'],
        note: '公开看板只发维修时窗段与区域公开概称；设备位、工人指派与入场点属隐私复核范围。',
        lockedAt: null, lockedBy: null, lockReason: null,
      },
    ],
    boardReschedules: [],
  };
}

function actorName(R, actorId) {
  return R.actors[actorId]?.name || actorId;
}
function actorRole(R, actorId) {
  return R.actors[actorId]?.role || actorId;
}

// 由某轮排映工单决定推导维修可用时窗段。
export function windowsFromDecisions(decisions, getScreening, policy) {
  const out = [];
  for (const d of decisions || []) {
    const scr = getScreening(d.screeningId);
    const start = d.start || scr?.start;
    const end = d.end || scr?.end;
    if (!start || !end) continue;
    if (d.decision === 'PAUSE') {
      out.push({
        windowId: `WIN-${d.screeningId}-PAUSE`,
        screeningId: d.screeningId,
        decision: 'PAUSE',
        available: true,
        start,
        end,
        granularity: 'TIME_SEGMENT',
        derivation: 'PAUSED_SCREENING_SLOT',
        basis: '该场次暂停，原排映时窗可直接用于检修。',
      });
    } else {
      const winStart = addMinutesIso(end, policy.turnoverMinutes);
      const winEnd = addMinutesIso(winStart, policy.postShowBlockMinutes);
      out.push({
        windowId: `WIN-${d.screeningId}-POSTSHOW`,
        screeningId: d.screeningId,
        decision: d.decision,
        available: true,
        start: winStart,
        end: winEnd,
        granularity: 'TIME_SEGMENT',
        derivation: 'POST_SHOW_NIGHT_MAINT_BLOCK',
        sourceShowStart: start,
        sourceShowEnd: end,
        derivationNote: `场次结论 ${d.decision}（${d.reasonCode || ''}）：演出占用 ${start}–${end}，检修排散场后 ${policy.turnoverMinutes} 分钟清场 + ${policy.postShowBlockMinutes} 分钟检修块。`,
        basis: `场次恢复可播，可用检修时段为散场后 ${winStart}–${winEnd}。`,
      });
    }
  }
  return out;
}

function diffWindows(previous, current) {
  const prevByScreen = new Map((previous || []).map((w) => [w.screeningId, w]));
  const released = [];
  const retained = [];
  const replaced = [];
  for (const w of current) {
    const p = prevByScreen.get(w.screeningId);
    if (!p) continue;
    if (p.derivation === 'PAUSED_SCREENING_SLOT' && w.derivation !== 'PAUSED_SCREENING_SLOT') {
      released.push(w.screeningId);
      replaced.push({ screeningId: w.screeningId, from: { start: p.start, end: p.end }, to: { start: w.start, end: w.end } });
    } else if (p.start === w.start && p.end === w.end && p.derivation === w.derivation) {
      retained.push(w.screeningId);
    } else {
      replaced.push({ screeningId: w.screeningId, from: { start: p.start, end: p.end }, to: { start: w.start, end: w.end } });
    }
  }
  const prevPaused = new Set((previous || []).filter((w) => w.derivation === 'PAUSED_SCREENING_SLOT').map((w) => w.screeningId));
  const nowPaused = new Set(current.filter((w) => w.derivation === 'PAUSED_SCREENING_SLOT').map((w) => w.screeningId));
  const stillPaused = [...prevPaused].filter((id) => nowPaused.has(id));
  const lifted = [...prevPaused].filter((id) => !nowPaused.has(id));
  let changeKind = 'INITIAL';
  if (lifted.length > 0 && stillPaused.length === 0) changeKind = 'FULL_LIFT';
  else if (lifted.length > 0 && stillPaused.length > 0) changeKind = 'PARTIAL_LIFT';
  return { changeKind, liftedScreeningIds: lifted, stillPausedScreeningIds: stillPaused, released, retained, replaced };
}

function segmentFromWindow(w, zone, prefix) {
  return {
    segmentId: `${prefix}-${w.windowId.replace(/^WIN-/, '')}`,
    windowId: w.windowId,
    screeningId: w.screeningId,
    zoneId: zone.id,
    granularity: 'TIME_SEGMENT',
    start: w.start,
    end: w.end,
    areaLabel: zone.publicAreaLabel,
    basis: w.derivation,
    restrictedEquipmentPosition: zone.id === 'Z-B-H2' ? '二厅放映机房光源舱 RACK-03（内勤/受权承包商可见，公开投影剥离）' : null,
  };
}

function publicSegmentCode(publicNo, version, index) {
  const no = String(publicNo).replace(/^PUB-MNT-/, '');
  const v = String(version).replace(/^v/, '');
  return `PUB-SEG-${no}-V${v}-${String(index + 1).padStart(2, '0')}`;
}

function publicSegment(seg, grant, publicCode) {
  const exact = !grant || grant.fields.exactWindowTime !== false;
  // 公开投影使用不内嵌排映案号的不透明段号；富段号/场次号只在许可 sourceCaseRefs
  // 的承包商投影与内勤投影中出现。
  const out = {
    segmentId: publicCode,
    granularity: exact ? 'TIME_SEGMENT' : 'DAY',
    areaLabel: seg.areaLabel,
    basis: seg.basis,
  };
  if (exact) {
    out.start = seg.start;
    out.end = seg.end;
  } else {
    out.date = dayKeyOf(seg.start);
  }
  if (grant && grant.fields.zoneCode === true) out.zoneCode = seg.zoneId;
  if (grant && grant.fields.sourceCaseRefs === true) {
    out.sourceSegmentId = seg.segmentId;
    if (seg.screeningId) out.screeningId = seg.screeningId;
  }
  return out;
}

function publicHistorySummary(a) {
  const h = {};
  for (const k of PUBLIC_HISTORY_KEYS) h[k] = a[k];
  return h;
}

// 匿名公开投影：白名单逐字段构造，保证内部字段不可能随对象展开泄漏。
export function projectPublicOrder(order, announcement, { grant = null, includeHistory = true } = {}) {
  if (!announcement) {
    return {
      publicNo: order.publicNo,
      boardColumn: order.boardColumn,
      boardColumnName: BOARD_COLUMNS.find((c) => c.id === order.boardColumn)?.name || order.boardColumn,
      publicStatus: order.publicStatus === 'PUBLISHED' && !order.currentVersion ? 'DRAFT_AWAITING_BATCH' : order.publicStatus,
      currentVersion: null,
      granularity: null,
      window: null,
      segments: [],
      notice: order.publicNoticeText,
      history: [],
    };
  }
  const exact = !grant || grant.fields.exactWindowTime !== false;
  const windowView = announcement.approvedWindow
    ? (exact || announcement.approvedWindow.granularity === 'DAY'
      ? { ...announcement.approvedWindow }
      : { granularity: 'DAY', date: dayKeyOf(announcement.approvedWindow.start) })
    : null;
  const view = {
    publicNo: order.publicNo,
    boardColumn: order.boardColumn,
    boardColumnName: BOARD_COLUMNS.find((c) => c.id === order.boardColumn)?.name || order.boardColumn,
    publicStatus: order.publicStatus,
    currentVersion: announcement.version,
    publishedAt: announcement.publishedAt,
    granularity: announcement.approvedWindow?.granularity || 'TIME_SEGMENT',
    window: windowView,
    segments: announcement.segments.map((s, i) => publicSegment(s, grant, publicSegmentCode(order.publicNo, announcement.version, i))),
    notice: order.publicNoticeText,
    history: includeHistory
      ? order.announcements.filter((a) => a.status !== 'DRAFT').map(publicHistorySummary)
      : undefined,
  };
  // 防御性白名单：只保留 PUBLIC_ORDER_KEYS（history 为对象数组，键已在构造时限定）。
  for (const key of Object.keys(view)) {
    if (!PUBLIC_ORDER_KEYS.includes(key)) delete view[key];
  }
  return view;
}

export function entryCapabilities(R, entry, opts = {}) {
  const base = {
    public: {
      entry: 'public', name: '公开看板入口（匿名）',
      readBoard: true, lookupByPublicNo: true,
      seeApprovedSegmentTime: true, // 仅已批准公告版本内的时窗段
      seeExactTimeOnlyForApproved: true,
      seeZoneCode: false, seeSignerRole: false, seeSignerName: false,
      seeSourceCaseRefs: false, seeWorkers: false, seeWorkerAssignments: false,
      seeInternalHandler: false, seeDetailTerms: false, seePrivacyScope: false,
      publishReschedule: false, acceptArrangement: false, dispatchDuty: false,
      revokeReminder: false, lockReview: false, editInternalDetails: false,
    },
    contractor: null, // 按 grant + worker 授权实时计算
    internal: {
      entry: 'internal', name: '维修联合台内勤入口',
      readBoard: true, lookupByPublicNo: true,
      seeApprovedSegmentTime: true, seeExactTimeOnlyForApproved: true,
      seeZoneCode: true, seeSignerRole: true, seeSignerName: true,
      seeSourceCaseRefs: true, seeWorkers: true, seeWorkerAssignments: true,
      seeWorkerName: true, seeWorkerPhone: true,
      seeInternalHandler: true, seeDetailTerms: true, seePrivacyScope: true,
      publishReschedule: true, acceptArrangement: true, dispatchDuty: true,
      revokeReminder: true, lockReview: true, editInternalDetails: true,
    },
  };
  if (entry !== 'contractor') return structuredClone(base[entry]);
  const grant = R.fieldGrants.find((g) => g.contractorId === (opts.contractorId || 'CTR-LZ-01')) || R.fieldGrants[0];
  const f = grant.fields;
  const worker = opts.workerId ? R.workers.find((w) => w.id === opts.workerId) : null;
  return {
    entry: 'contractor', name: '设施承包商入口（字段许可 + 维护区授权）',
    contractorId: grant.contractorId,
    workerId: worker?.id || null,
    workerAuthorizedZones: worker ? [...worker.authorizedZoneIds] : [],
    readBoard: true, lookupByPublicNo: true,
    seeApprovedSegmentTime: f.exactWindowTime,
    seeExactTimeOnlyForApproved: f.exactWindowTime,
    seeZoneCode: f.zoneCode,
    seeSignerRole: f.signerRole, seeSignerName: f.signerIdentity,
    seeSourceCaseRefs: f.sourceCaseRefs,
    seeWorkers: f.workerIdOnly, seeWorkerAssignments: f.workerIdOnly,
    seeWorkerName: f.workerName, seeWorkerPhone: f.workerPhone,
    seeInternalHandler: f.internalHandler, seeDetailTerms: f.detailTerms, seePrivacyScope: f.privacyReviewScope,
    publishReschedule: false, acceptArrangement: Boolean(worker && worker.status === 'ACTIVE'),
    dispatchDuty: false, revokeReminder: false, lockReview: false, editInternalDetails: false,
    grantId: grant.id,
  };
}

export function createRepairApi(deps) {
  const { getState, log, clone, getScreening, ensureInitialDesk, runHbBatch, runSpBatch } = deps;
  const R = () => getState().repair;
  const atOr = (at) => at || new Date().toISOString();

  function findOrder(publicNoOrId) {
    const o = R().orders.find((o) => o.publicNo === publicNoOrId || o.id === publicNoOrId);
    if (!o) throw new RepairError('REPAIR_ORDER_NOT_FOUND', `未知维修单公开号/内部单号：${publicNoOrId}`, 404);
    return o;
  }
  function findGrant(grantId) {
    const g = R().fieldGrants.find((g) => g.id === grantId);
    if (!g) throw new RepairError('REPAIR_GRANT_NOT_FOUND', `未知字段许可 ${grantId}`, 404);
    return g;
  }
  function findWorker(workerId) {
    const w = R().workers.find((w) => w.id === workerId);
    if (!w) throw new RepairError('REPAIR_WORKER_NOT_FOUND', `未知工人 ${workerId}`, 404);
    return w;
  }
  function zoneOf(zoneId) {
    return R().zones.find((z) => z.id === zoneId);
  }

  function signRecord({ targetType, targetId, action, actorId, at, note = '' }) {
    const r = R();
    r.seq.sign += 1;
    const signId = `SG-${String(r.seq.sign).padStart(4, '0')}`;
    const actor = r.actors[actorId] || { actorId, name: actorId, role: '未知签署人', org: '' };
    const signature = `SIG-${sha12(`${targetType}|${targetId}|${actorId}|${at}|${action}`)}`;
    const record = {
      signId, targetType, targetId, action, at,
      actorId: actor.actorId, actorName: actor.name, actorRole: actor.role, org: actor.org,
      note, signature,
    };
    r.signLedger.push(record);
    return record;
  }

  function signChainFor(targetId) {
    return R().signLedger.filter((s) => s.targetId === targetId);
  }

  function currentAnnouncement(order) {
    return order.announcements.find((a) => a.version === order.currentVersion) || null;
  }

  // 承包商投影：在公开投影之上按 grant 增补信号/签署链/本人行程。
  function contractorOrderView(order, grant, worker) {
    const ann = currentAnnouncement(order);
    const view = projectPublicOrder(order, ann, { grant, includeHistory: true });
    const f = grant.fields;
    if (f.sourceCaseRefs) {
      view.sourceCaseRefs = {
        internalOrderId: order.id,
        workOrderIds: [...order.sourceWorkOrderIds],
        screeningIds: [...order.sourceScreeningIds],
        latestSignalId: R().signals.filter((s) => s.orderPublicNo === order.publicNo).at(-1)?.signalId || null,
      };
    }
    const latestSignal = R().signals.filter((s) => s.orderPublicNo === order.publicNo).at(-1);
    if (latestSignal) {
      view.availabilitySignal = {
        signalId: latestSignal.signalId,
        changeKind: latestSignal.changeKind,
        sourceRound: latestSignal.sourceRound,
        trigger: latestSignal.trigger,
        revisionRefs: [...latestSignal.revisionRefs],
        windows: latestSignal.windows.map((w) => ({
          windowId: w.windowId, screeningId: w.screeningId, decision: w.decision,
          start: w.start, end: w.end, derivation: w.derivation, basis: w.basis,
        })),
        signOffs: latestSignal.signOffs.map((s) => grant.fields.signerIdentity
          ? { ...s }
          : { signId: s.signId, action: s.action, at: s.at, actorRole: s.actorRole, org: s.org, signature: s.signature, note: s.note }),
      };
      if (!f.signerRole) delete view.availabilitySignal.signOffs;
    }
    if (f.workerIdOnly && worker) {
      view.myDutyTrips = R().dutyTrips
        .filter((d) => d.publicNo === order.publicNo && d.workerIds.includes(worker.id))
        .map((d) => ({ dutyId: d.id, version: d.version, segmentId: d.segmentId, start: d.start, end: d.end, status: d.status }));
      view.eligibleForMe = worker.authorizedZoneIds.includes(order.zoneId);
    }
    return view;
  }

  // ---------- 场景准备：把既有两馆比对/复办结果接成维修旧案 ----------
  function prepareScenario({ at = CLOCK.announceV1 } = {}) {
    const S = getState();
    ensureInitialDesk();
    const r = R();
    if (r.prepared) return { alreadyPrepared: true, preparedAt: r.preparedAt };
    r.prepared = true;
    r.preparedAt = CLOCK.seed;

    const hbWo = S.desk.workOrders.find((w) => w.id === 'WO-HB-1212');
    const spWo = S.desk.workOrders.find((w) => w.id === 'WO-SP-1219');
    if (!hbWo || !spWo) throw new RepairError('REPAIR_DESK_WORK_ORDERS_MISSING', '初始排映工单缺失，无法接维修旧案', 500);

    // HB 旧案：初始轮 SCR-B-HB=PAUSE，公开 v1 只承诺较粗后台块 18:00–23:00。
    const hbRound1 = hbWo.rounds[0];
    const hbWindows = windowsFromDecisions(hbRound1.evaluation.screeningDecisions, getScreening, r.policy);
    const hbOrder = findOrder('PUB-MNT-0001');
    const hbCoarse = {
      segmentId: 'SEG-HB-V1-COARSE',
      windowId: 'WIN-COARSE-HB',
      screeningId: 'SCR-B-HB',
      zoneId: 'Z-B-H2',
      granularity: 'COARSE_BLOCK',
      start: '2026-12-12T18:00:00+08:00',
      end: '2026-12-12T23:00:00+08:00',
      areaLabel: zoneOf('Z-B-H2').publicAreaLabel,
      basis: 'COARSE_BACKEND_PROMISE',
      restrictedEquipmentPosition: null,
    };
    const hbAnnV1 = {
      version: 'v1', kind: 'INITIAL', policy: 'COARSE_OLD_ARRANGEMENT',
      policyLabel: '旧安排：粗后台时间（工人已接受）',
      status: 'CURRENT', publishedAt: CLOCK.announceV1, dayKey: dayKeyOf(CLOCK.announceV1),
      actorId: 'DSK-LEAD',
      approvedWindow: { start: hbCoarse.start, end: hbCoarse.end, granularity: 'COARSE_BLOCK' },
      segments: [hbCoarse],
      approvedPublicFields: ['publicNo', 'boardColumn', 'window', 'segments.areaLabel', 'version'],
      signOffIds: [],
    };
    hbAnnV1.signOffIds.push(signRecord({ targetType: 'announcement', targetId: 'PUB-MNT-0001@v1', action: 'APPROVE_PUBLIC_ANNOUNCEMENT', actorId: 'DSK-LEAD', at: CLOCK.announceV1, note: '批准旧公告窗与公开号 PUB-MNT-0001；粗后台块，细时段待批次。' }).signId);
    hbOrder.announcements.push(hbAnnV1);
    hbOrder.currentVersion = 'v1';
    hbOrder.boardColumn = 'COL-ANNOUNCED';

    // HB 初始信号（旧案可追溯到第 1 轮）。
    const hbSig1 = makeSignal({
      signalId: 'MNT-SIG-HB-01', order: hbOrder, wo: hbWo, round: hbRound1, roundNo: 1,
      at: CLOCK.seed, trigger: 'INITIAL_ADJUDICATION_WO-HB-1212', changeKind: 'INITIAL_PAUSE',
      batchId: 'BATCH-HB-CR-2026-011', revisionRefs: ['INITIAL_WITNESS-WIT-0001'],
      signerIds: ['DSK-LEAD'],
      windows: hbWindows.filter((w) => w.screeningId === 'SCR-B-HB'),
      traceRound: 1,
    });
    r.signals.push(hbSig1);
    r.batches['BATCH-HB-CR-2026-011'].signalId = hbSig1.signalId;

    // 工人 W-02 刚接受旧安排（她被授权 Z-B-H2）。
    r.seq.acceptance += 1;
    const acceptance = {
      id: `ACC-${String(r.seq.acceptance).padStart(4, '0')}`,
      publicNo: hbOrder.publicNo, version: 'v1', workerId: 'W-02', contractorId: 'CTR-LZ-01',
      at: CLOCK.accept, result: 'ACCEPTED_OLD_ARRANGEMENT',
      arrangementSummary: '接受 12/12 夜间西潮二厅粗后台块 18:00–23:00。',
    };
    r.acceptances.push(acceptance);
    signRecord({ targetType: 'acceptance', targetId: acceptance.id, action: 'WORKER_ACCEPTED_ARRANGEMENT', actorId: 'W-02', at: CLOCK.accept, note: '工人接受旧粗安排；接受记录属内勤/承包商受权视图。' });

    // 独立可撤提醒：不依附公告版本，可单独撤销。
    r.seq.reminder += 1;
    r.reminders.push({
      id: `REM-${String(r.seq.reminder).padStart(4, '0')}`,
      publicNo: hbOrder.publicNo, version: 'v1',
      kind: 'COARSE_TIME_CONFIRMATION', independent: true, revocable: true,
      text: '【独立提醒】12/12 夜间西潮二厅检修粗时段 18:00–23:00；细时段待两馆批次核齐后另行公告。',
      channel: 'CONTRACTOR_PORTAL', status: 'ACTIVE',
      createdAt: CLOCK.accept, createdBy: 'CTR-DISPATCH',
      acceptedByWorkerId: 'W-02',
      revokedAt: null, revokedBy: null, revokeReason: null,
    });

    // SP 旧案：初始两轮暂停场，公开 v1 直接给两个时窗段（正常可公开一段维修时间）。
    const spRound1 = spWo.rounds[0];
    const spWindows = windowsFromDecisions(spRound1.evaluation.screeningDecisions, getScreening, r.policy)
      .filter((w) => ['SCR-A-SP-PM', 'SCR-A-SP-EVE'].includes(w.screeningId));
    const spOrder = findOrder('PUB-MNT-0002');
    const spSegments = spWindows.map((w) => segmentFromWindow(w, zoneOf('Z-A-H1'), 'SEG-SP-V1'));
    const spAnnV1 = {
      version: 'v1', kind: 'INITIAL', policy: 'SEGMENT_PUBLIC',
      policyLabel: '初始公告：下午/晚场两个暂停时窗段',
      status: 'CURRENT', publishedAt: CLOCK.announceV1, dayKey: dayKeyOf(CLOCK.announceV1),
      actorId: 'DSK-LEAD',
      approvedWindow: { start: spSegments[0].start, end: spSegments.at(-1).end, granularity: 'TIME_SEGMENT' },
      segments: spSegments,
      approvedPublicFields: ['publicNo', 'boardColumn', 'window', 'segments', 'version'],
      signOffIds: [],
    };
    spAnnV1.signOffIds.push(signRecord({ targetType: 'announcement', targetId: 'PUB-MNT-0002@v1', action: 'APPROVE_PUBLIC_ANNOUNCEMENT', actorId: 'DSK-LEAD', at: CLOCK.announceV1, note: '批准 SP 两个暂停时窗段公开。' }).signId);
    spOrder.announcements.push(spAnnV1);
    spOrder.currentVersion = 'v1';
    const spSig1 = makeSignal({
      signalId: 'MNT-SIG-SP-01', order: spOrder, wo: spWo, round: spRound1, roundNo: 1,
      at: CLOCK.seed, trigger: 'INITIAL_ADJUDICATION_WO-SP-1219', changeKind: 'INITIAL_PAUSE',
      batchId: 'BATCH-SP-AMEND-LIC-A-SP-01', revisionRefs: ['INITIAL_WITNESS-WIT-0002'],
      signerIds: ['DSK-LEAD'], windows: spWindows, traceRound: 1,
    });
    r.signals.push(spSig1);
    r.batches['BATCH-SP-AMEND-LIC-A-SP-01'].signalId = spSig1.signalId;

    log('repair', 'REPAIR_SCENARIO_PREPARED', { orders: r.orders.length, signals: r.signals.length });
    return { ok: true, preparedAt: r.preparedAt, publicNos: r.orders.map((o) => o.publicNo) };
  }

  function makeSignal({ signalId, order, wo, round, roundNo, at, trigger, changeKind, batchId, revisionRefs, signerIds, windows, traceRound }) {
    const r = R();
    const signOffs = signerIds.map((actorId) => signRecord({
      targetType: 'availability_signal', targetId: signalId,
      action: actorId === 'DSK-REVIEW' ? 'CO_SIGN_BATCH_RECONCILED' : 'SIGN_AVAILABILITY_SIGNAL',
      actorId, at,
      note: `就 ${order.publicNo} 第 ${roundNo} 轮复办决定签发最小维护信号；可用时窗 ${windows.length} 段。`,
    }));
    return {
      signalId,
      orderPublicNo: order.publicNo,
      internalOrderId: order.id,
      sourceWorkOrderId: wo.id,
      sourceReleaseId: wo.releaseId,
      sourceRound: roundNo,
      traceFromCase: {
        workOrderId: wo.id,
        earlierRound: traceRound ?? Math.max(1, roundNo - 1),
        sameWorkOrderPreserved: true,
        attachedChecks: ['baseline_checks/cut.mjs', 'baseline_checks/window.mjs'],
        note: '两种变化都在原工单上追加轮次，可凭案号从旧案追到本轮。',
      },
      at, trigger, changeKind,
      batchId,
      revisionRefs: [...revisionRefs],
      windows: clone(windows),
      signOffs: clone(signOffs),
      signerIds: [...signerIds],
      status: 'SIGNED',
    };
  }

  // ---------- 批次传导 1：HB 改名/版次订正 → 整单解除 ----------
  function propagateHb({ at = CLOCK.hbBatch, actorIds = ['ARCH-B-OPS', 'ARCH-A-OPS', 'DSK-LEAD'] } = {}) {
    const r = R();
    assertPrepared(r);
    const batch = r.batches['BATCH-HB-CR-2026-011'];
    const batchResult = runHbBatch(); // 既有流程：CR-2026-011 + 新会话 + WO-HB-1212 复办
    const wo = getState().desk.workOrders.find((w) => w.id === 'WO-HB-1212');
    const round = wo.rounds.at(-1);
    const roundNo = wo.rounds.length;
    const windows = windowsFromDecisions(round.evaluation?.screeningDecisions || round.screeningDecisions, getScreening, r.policy)
      .filter((w) => w.screeningId === 'SCR-B-HB');
    const order = findOrder('PUB-MNT-0001');
    const previous = r.signals.filter((s) => s.orderPublicNo === order.publicNo).at(-1).windows;
    const diff = diffWindows(previous, windows);
    const signal = makeSignal({
      signalId: 'MNT-SIG-HB-02', order, wo, round, roundNo, at,
      trigger: 'CORRECTION_CR-2026-011_ORIGINAL_WO_REPLAY',
      changeKind: diff.changeKind === 'INITIAL' ? 'FULL_LIFT' : diff.changeKind,
      batchId: batch.id, revisionRefs: ['CR-2026-011', 'NEW_ONE_TIME_SESSION_NO_EQUAL_WITNESS'],
      signerIds: actorIds, windows, traceRound: 1,
    });
    signal.diff = diff;
    r.signals.push(signal);
    batch.reconciledAt = at;
    batch.reconciledBy = actorIds;
    batch.signalId = signal.signalId;

    // 信号驱动动作 1：旧粗提醒的停场前提已失实（SCR-B-HB 恢复可播），撤销独立提醒。
    const stale = r.reminders.find((m) => m.publicNo === order.publicNo && m.status === 'ACTIVE' && m.independent);
    let revokedReminder = null;
    if (stale) {
      stale.status = 'REVOKED_STALE';
      stale.revokedAt = at;
      stale.revokedBy = 'DSK-LEAD';
      stale.revokeReason = `信号 ${signal.signalId}：WO-HB-1212 第 ${roundNo} 轮 ${wo.status}；SCR-B-HB 19:00–21:05 恢复可播，v1 粗块 18:00–23:00 依赖的“场次暂停”前提失实。`;
      signRecord({ targetType: 'reminder', targetId: stale.id, action: 'REVOKE_STALE_REMINDER', actorId: 'DSK-LEAD', at, note: stale.revokeReason });
      revokedReminder = clone(stale);
    }

    // 信号驱动动作 2：细时段涉及二厅设备位与当班工人，锁定一条内部隐私待复查事项。
    const review = r.reviewItems.find((x) => x.id === 'PRV-0001');
    if (review && review.status === 'OPEN') {
      review.status = 'LOCKED_PENDING_REVIEW';
      review.lockedAt = at;
      review.lockedBy = 'PRIV-OFFICER';
      review.lockReason = `信号 ${signal.signalId} 发布细时段前触发隐私复核范围：${review.privacyFields.join('、')}；锁定为内部待复查，未 clearance 前公开投影剥离设备位/工人指派。`;
      signRecord({ targetType: 'review_item', targetId: review.id, action: 'LOCK_INTERNAL_REVIEW', actorId: 'PRIV-OFFICER', at, note: review.lockReason });
    }

    // 新细时段先进入草稿段（批次未全部核齐前不换公开当前版本）。
    order.draftSegments = windows.map((w) => segmentFromWindow(w, zoneOf(order.zoneId), 'SEG-HB-V2'));
    log('repair', 'HB_BATCH_PROPAGATED_FULL_LIFT', { signalId: signal.signalId, diff: diff.changeKind, revokedReminder: stale?.id, reviewLocked: review?.status });
    return {
      batch: clone(batch), signal: clone(signal), diff,
      workOrderStatus: wo.status, roundNo,
      revokedReminder, lockedReview: review ? clone(review) : null,
      publicCurrentVersion: order.currentVersion,
      note: '方案 B：HB 批次已核齐，但 SP 批次未齐前不发布第二次看板重排；公开当前版本仍为 v1。',
    };
  }

  // ---------- 批次传导 2：SP 独占缩短 → 仅部分时窗解除 ----------
  function propagateSp({ at = CLOCK.spBatch, actorIds = ['ARCH-A-OPS', 'DSK-LEAD'] } = {}) {
    const r = R();
    assertPrepared(r);
    const batch = r.batches['BATCH-SP-AMEND-LIC-A-SP-01'];
    runSpBatch(); // 既有流程：AMEND-LIC-A-SP-01 + WO-SP-1219 复办
    const wo = getState().desk.workOrders.find((w) => w.id === 'WO-SP-1219');
    const round = wo.rounds.at(-1);
    const roundNo = wo.rounds.length;
    const decisions = round.evaluation?.screeningDecisions || [];
    const windows = windowsFromDecisions(decisions, getScreening, r.policy)
      .filter((w) => ['SCR-A-SP-PM', 'SCR-A-SP-EVE'].includes(w.screeningId));
    const order = findOrder('PUB-MNT-0002');
    const previous = r.signals.filter((s) => s.orderPublicNo === order.publicNo).at(-1).windows;
    const diff = diffWindows(previous, windows);
    const signal = makeSignal({
      signalId: 'MNT-SIG-SP-02', order, wo, round, roundNo, at,
      trigger: 'LICENSE_AMENDMENT_AMEND-LIC-A-SP-01_ORIGINAL_WO_REPLAY',
      changeKind: diff.changeKind === 'INITIAL' ? 'PARTIAL_LIFT' : diff.changeKind,
      batchId: batch.id, revisionRefs: ['AMEND-LIC-A-SP-01'],
      signerIds: actorIds, windows, traceRound: 1,
    });
    signal.diff = diff;
    r.signals.push(signal);
    batch.reconciledAt = at;
    batch.reconciledBy = actorIds;
    batch.signalId = signal.signalId;
    order.draftSegments = windows.map((w) => segmentFromWindow(w, zoneOf(order.zoneId), 'SEG-SP-V2'));
    log('repair', 'SP_BATCH_PROPAGATED_PARTIAL_LIFT', { signalId: signal.signalId, lifted: diff.liftedScreeningIds, retained: diff.stillPausedScreeningIds });
    return {
      batch: clone(batch), signal: clone(signal), diff,
      workOrderStatus: wo.status, roundNo,
      publicCurrentVersion: order.currentVersion,
      note: '下午场时窗保留暂停段；晚场转为散场后检修段。两段分别投影，不合并为整单。',
    };
  }

  function assertPrepared(r) {
    if (!r.prepared) throw new RepairError('REPAIR_SCENARIO_NOT_PREPARED', '请先准备维修场景（prepareScenario）', 409);
  }

  function assertBoardDayQuota(dayKey, { policy = 'BATCH_VERIFIED_FINE' } = {}) {
    const r = R();
    const used = r.boardReschedules.some((b) => b.dayKey === dayKey);
    if (used) {
      throw new RepairError('DAYTIME_RESCHEDULE_LIMIT_ONE',
        `对外看板 ${dayKey} 白天只可发布一次重排；当日重排配额已用（${r.boardReschedules.find((b) => b.dayKey === dayKey).id}）。`,
        409, { dayKey, quota: r.policy.daytimeRescheduleLimitPerBoardDay });
    }
    return true;
  }

  // ---------- 选定路线 B：两馆批次核齐后，一次协调发布细时段并真建值班行程 ----------
  function publishFineReschedule({ at = CLOCK.publishFine, actorId = 'DSK-REVIEW', createDuty = true } = {}) {
    const r = R();
    assertPrepared(r);
    const dayKey = dayKeyOf(at);
    const missing = Object.values(r.batches).filter((b) => !b.reconciledAt).map((b) => b.id);
    if (missing.length) {
      throw new RepairError('REPAIR_BATCHES_NOT_RECONCILED',
        `方案 B 要求两馆批次核齐后才发细时段；尚未核齐：${missing.join('、')}`, 409, { missingBatches: missing });
    }
    assertBoardDayQuota(dayKey);

    const rescheduleId = `BR-${String(r.seq.reschedule + 1).padStart(4, '0')}`;
    r.seq.reschedule += 1;
    const publishedVersions = [];
    const createdTrips = [];

    for (const order of r.orders) {
      const signal = r.signals.filter((s) => s.orderPublicNo === order.publicNo).at(-1);
      if (!signal) throw new RepairError('REPAIR_SIGNAL_MISSING', `维修单 ${order.publicNo} 缺少可用信号`, 409);
      const version = nextVersion(order);
      const segments = order.draftSegments.length ? clone(order.draftSegments)
        : signal.windows.map((w) => segmentFromWindow(w, zoneOf(order.zoneId), `SEG-${order.publicNo}-${version}`));
      const start = segments[0]?.start;
      const end = segments.at(-1)?.end;
      const ann = {
        version, kind: 'RESCHEDULE', policy: 'BATCH_VERIFIED_FINE_SEGMENTS',
        policyLabel: '方案 B：两馆批次核齐并签字后发布的可直接出工细时段',
        status: 'CURRENT', publishedAt: at, dayKey, actorId,
        approvedWindow: { start, end, granularity: 'TIME_SEGMENT' },
        segments,
        approvedPublicFields: ['publicNo', 'boardColumn', 'window', 'segments.start/end', 'segments.areaLabel', 'version'],
        rescheduleId,
        basedOnSignalId: signal.signalId,
        signOffIds: signal.signOffs.map((s) => s.signId),
      };
      for (const old of order.announcements) if (old.status === 'CURRENT') { old.status = 'SUPERSEDED'; old.supersededBy = version; }
      order.announcements.push(ann);
      order.currentVersion = version;
      order.boardColumn = 'COL-ANNOUNCED';
      order.publicStatus = 'PUBLISHED';
      publishedVersions.push({ publicNo: order.publicNo, version, signalId: signal.signalId, segmentCount: segments.length });

      if (createDuty) {
        // 用信号真正创建值班行程：逐段指派，且工人必须在该维护区授权名单内。
        for (const seg of segments) {
          const eligible = eligibleWorkers(order, seg);
          if (!eligible.length) {
            throw new RepairError('REPAIR_NO_AUTHORIZED_WORKER', `段 ${seg.segmentId} 所在区 ${seg.zoneId} 没有任何在役授权工人`, 409);
          }
          // HB 焦点单：刚接受 v1 旧安排的 W-02 已授权 Z-B-H2，明确接到 v2 细段。
          let workerIds;
          if (order.publicNo === 'PUB-MNT-0001') {
            const accepted = r.acceptances.find((a) => a.publicNo === order.publicNo && a.workerId === 'W-02');
            workerIds = accepted && eligible.some((w) => w.id === 'W-02') ? ['W-02'] : [eligible[0].id];
          } else {
            workerIds = [eligible[0].id];
          }
          const trip = addDutyTrip({
            order, segment: seg, workerIds, version, signalId: signal.signalId, at,
            id: `DUTY-${order.publicNo.slice(-4)}-${(seg.screeningId || seg.segmentId).replace(/^SCR-/, '')}-${seg.basis === 'PAUSED_SCREENING_SLOT' ? 'PAUSE' : 'NIGHT'}`,
          });
          createdTrips.push(clone(trip));
        }
      }
    }

    const boardEvent = {
      id: rescheduleId, dayKey, at, actorId, kind: 'COORDINATED_FINE_RESCHEDULE',
      publishedVersions, dutyTripIds: createdTrips.map((t) => t.id),
      note: '白天唯一一次重排；公开号与公告窗批准机制不变，旧版仍可按号回查。',
    };
    r.boardReschedules.push(boardEvent);
    signRecord({ targetType: 'board_reschedule', targetId: rescheduleId, action: 'PUBLISH_COORDINATED_FINE_RESCHEDULE', actorId, at, note: boardEvent.note });
    log('repair', 'FINE_RESCHEDULE_PUBLISHED_PATH_B', { rescheduleId, versions: publishedVersions.length, trips: createdTrips.length });
    return { ok: true, boardReschedule: clone(boardEvent), publishedVersions, dutyTrips: createdTrips, publicBoard: publicBoard() };
  }

  function nextVersion(order) {
    const nums = order.announcements.map((a) => Number(String(a.version).replace(/^v/, ''))).filter((n) => Number.isInteger(n));
    return `v${(nums.at(-1) || 0) + 1}`;
  }

  // ---------- 路线 A（备选原语，本样例选定 B，仅在独立自检中验证其机制） ----------
  function publishCoarsePromise(publicNo, { at = CLOCK.coarsePromise, actorId = 'DSK-LEAD', reminderText } = {}) {
    const r = R();
    assertPrepared(r);
    const order = findOrder(publicNo);
    const dayKey = dayKeyOf(at);
    assertBoardDayQuota(dayKey);
    const version = nextVersion(order);
    const coarse = {
      segmentId: `SEG-${publicNo}-${version}-COARSE`,
      zoneId: order.zoneId, granularity: 'COARSE_BLOCK',
      start: '2026-12-12T18:00:00+08:00', end: '2026-12-12T23:00:00+08:00',
      areaLabel: zoneOf(order.zoneId).publicAreaLabel, basis: 'COARSE_BACKEND_PROMISE',
      restrictedEquipmentPosition: null,
    };
    const ann = {
      version, kind: 'RESCHEDULE', policy: 'A_COARSE_PROMISE_REVOCABLE_REMINDER',
      policyLabel: '路线 A：先承诺较粗后台时间，细时段留待批次',
      status: 'CURRENT', publishedAt: at, dayKey, actorId,
      approvedWindow: { start: coarse.start, end: coarse.end, granularity: 'COARSE_BLOCK' },
      segments: [coarse], approvedPublicFields: ['publicNo', 'boardColumn', 'window', 'version'],
      rescheduleId: `BR-${String(r.seq.reschedule + 1).padStart(4, '0')}`,
    };
    r.seq.reschedule += 1;
    for (const old of order.announcements) if (old.status === 'CURRENT') { old.status = 'SUPERSEDED'; old.supersededBy = version; }
    order.announcements.push(ann);
    order.currentVersion = version;
    r.boardReschedules.push({ id: ann.rescheduleId, dayKey, at, actorId, kind: 'COARSE_PROMISE', publicNo, version });
    r.seq.reminder += 1;
    const reminder = {
      id: `REM-${String(r.seq.reminder).padStart(4, '0')}`, publicNo, version,
      kind: 'COARSE_TIME_CONFIRMATION', independent: true, revocable: true,
      text: reminderText || `【独立可撤提醒】${order.publicNo} 粗后台时段 ${coarse.start}–${coarse.end}；细时段核齐后更新或撤销。`,
      channel: 'CONTRACTOR_PORTAL', status: 'ACTIVE', createdAt: at, createdBy: actorId,
      acceptedByWorkerId: null, revokedAt: null, revokedBy: null, revokeReason: null,
    };
    r.reminders.push(reminder);
    signRecord({ targetType: 'announcement', targetId: `${publicNo}@${version}`, action: 'PUBLISH_COARSE_PROMISE', actorId, at, note: '路线 A 粗承诺 + 独立可撤提醒。' });
    return { announcement: clone(ann), reminder: clone(reminder), publicView: publicLookup(publicNo) };
  }

  // ---------- 内勤：只改经办人/细条款等内部字段，公开投影必须不变 ----------
  function updateInternalDetails(publicNo, patch = {}, { at = CLOCK.internalEdit, actorId = 'REP-HANDLER' } = {}) {
    const r = R();
    const order = findOrder(publicNo);
    const allowed = ['handlerId', 'handlerName', 'detailTerms', 'internalNote', 'titleInternal'];
    const changes = {};
    for (const key of allowed) {
      if (patch[key] !== undefined && patch[key] !== order[key]) {
        changes[key] = { before: order[key], after: patch[key] };
        order[key] = patch[key];
      }
    }
    if (!Object.keys(changes).length) return { ok: true, changed: [], order: clone(order) };
    order.internalRevisions.push({
      id: `IR-${String(order.internalRevisions.length + 1).padStart(3, '0')}`,
      at, actorId, actorName: actorName(r, actorId), changes,
      kind: 'INTERNAL_ONLY_AMENDMENT',
      publicNo: order.publicNo,
      publicNoUnchanged: true,
      announcementWindowUnchanged: true,
      currentVersion: order.currentVersion,
      currentVersionUnchanged: true,
      note: '仅内勤可见的经办人/细工单条款变更；不新增公告版本、不改公告窗与公开号。',
    });
    signRecord({ targetType: 'internal_revision', targetId: `${order.publicNo}@IR-${order.internalRevisions.length}`, action: 'UPDATE_INTERNAL_ONLY_DETAILS', actorId, at, note: `内部字段变更：${Object.keys(changes).join('、')}` });
    log('repair', 'INTERNAL_DETAILS_UPDATED_PUBLIC_PROJECTION_UNCHANGED', { publicNo, fields: Object.keys(changes) });
    return { ok: true, changed: Object.keys(changes), revision: clone(order.internalRevisions.at(-1)), publicView: publicLookup(publicNo) };
  }

  // ---------- 承包商公开字段许可：只换许可，不改业务数据 ----------
  function updateFieldGrant(grantId, patch = {}, { at = new Date().toISOString(), actorId = 'DSK-LEAD' } = {}) {
    const r = R();
    const grant = findGrant(grantId);
    const fieldPatch = patch.fields || patch;
    const changes = {};
    for (const key of GRANT_FIELD_KEYS) {
      if (fieldPatch[key] !== undefined && fieldPatch[key] !== grant.fields[key]) {
        changes[key] = { before: grant.fields[key], after: fieldPatch[key] };
        grant.fields[key] = fieldPatch[key];
      }
    }
    grant.updatedAt = at;
    grant.updatedBy = actorId;
    grant.history.push({ at, by: actorId, change: 'FIELD_PERMISSION_UPDATE', patch: clone(fieldPatch), changes });
    signRecord({ targetType: 'field_grant', targetId: grant.id, action: 'UPDATE_CONTRACTOR_PUBLIC_FIELD_GRANT', actorId, at, note: `字段许可变更：${Object.keys(changes).join('、') || '无'}` });
    log('repair', 'CONTRACTOR_FIELD_GRANT_UPDATED', { grantId, fields: Object.keys(changes) });
    return { ok: true, changed: Object.keys(changes), grant: clone(grant) };
  }

  function acceptArrangement(publicNo, { workerId, version = null, at = new Date().toISOString() } = {}) {
    const r = R();
    const order = findOrder(publicNo);
    const worker = findWorker(workerId);
    const ann = version ? order.announcements.find((a) => a.version === version) : currentAnnouncement(order);
    if (!ann) throw new RepairError('REPAIR_ANNOUNCEMENT_NOT_FOUND', `公开号 ${publicNo} 没有可接受的公告版本`, 404);
    if (worker.contractorId !== order.contractorId) throw new RepairError('REPAIR_CONTRACTOR_MISMATCH', '工人不属于该维修单的承包商', 403);
    r.seq.acceptance += 1;
    const acc = {
      id: `ACC-${String(r.seq.acceptance).padStart(4, '0')}`,
      publicNo, version: ann.version, workerId, contractorId: worker.contractorId, at,
      result: 'ACCEPTED_ARRANGEMENT', arrangementSummary: ann.policyLabel || ann.kind,
    };
    r.acceptances.push(acc);
    signRecord({ targetType: 'acceptance', targetId: acc.id, action: 'WORKER_ACCEPTED_ARRANGEMENT', actorId: workerId, at, note: `工人 ${worker.name} 接受 ${ann.version}。` });
    return clone(acc);
  }

  function eligibleWorkers(order, segment) {
    const zoneId = segment?.zoneId || order.zoneId;
    return R().workers.filter((w) => w.status === 'ACTIVE' && w.contractorId === order.contractorId && w.authorizedZoneIds.includes(zoneId));
  }

  function addDutyTrip({ order, segment, workerIds, version, signalId, at, id }) {
    const r = R();
    if (!Array.isArray(workerIds) || !workerIds.length) throw new RepairError('REPAIR_DUTY_NO_WORKER', '值班行程必须至少指派一名工人', 400);
    const eligibleIds = new Set(eligibleWorkers(order, segment).map((w) => w.id));
    const unauthorized = workerIds.filter((wid) => !eligibleIds.has(wid));
    if (unauthorized.length) {
      throw new RepairError('WORKER_ZONE_NOT_AUTHORIZED',
        `工人 ${unauthorized.join('、')} 未被授权维护区 ${segment.zoneId}（${zoneOf(segment.zoneId)?.internalName || segment.zoneId}），不得明确接到该段工单`,
        403, { unauthorizedWorkerIds: unauthorized, zoneId: segment.zoneId, eligibleWorkerIds: [...eligibleIds] });
    }
    r.seq.duty += 1;
    const trip = {
      id: id || `DUTY-${String(r.seq.duty).padStart(4, '0')}`,
      publicNo: order.publicNo, internalOrderId: order.id,
      version, segmentId: segment.segmentId, zoneId: segment.zoneId,
      start: segment.start, end: segment.end,
      workerIds: [...workerIds],
      contractorId: order.contractorId,
      sourceSignalId: signalId || null,
      status: 'SCHEDULED',
      createdAt: at || new Date().toISOString(),
      history: [{ at: at || new Date().toISOString(), action: 'CREATED_FROM_SIGNAL', by: 'DSK-REVIEW' }],
    };
    r.dutyTrips.push(trip);
    signRecord({ targetType: 'duty_trip', targetId: trip.id, action: 'CREATE_DUTY_TRIP_FROM_SIGNAL', actorId: 'DSK-REVIEW', at: trip.createdAt, note: `按信号 ${signalId} 创建值班行程，指派 ${workerIds.join('、')}。` });
    log('repair', 'DUTY_TRIP_CREATED', { dutyId: trip.id, publicNo: order.publicNo, segmentId: segment.segmentId, workerIds });
    return trip;
  }

  function createDutyTrip(input = {}) {
    const order = findOrder(input.publicNo || input.publicNoRef);
    const ann = currentAnnouncement(order);
    const version = input.version || order.currentVersion;
    const annTarget = order.announcements.find((a) => a.version === version) || ann;
    const segment = annTarget?.segments.find((s) => s.segmentId === input.segmentId) || annTarget?.segments[0];
    if (!segment) throw new RepairError('REPAIR_SEGMENT_NOT_FOUND', `公告版本 ${version} 下找不到时窗段 ${input.segmentId || '(首段)'}`, 404);
    const signal = R().signals.filter((s) => s.orderPublicNo === order.publicNo).at(-1);
    const trip = addDutyTrip({
      order, segment, workerIds: input.workerIds || [], version: annTarget.version,
      signalId: input.signalId || signal?.signalId, at: input.at, id: input.id,
    });
    return clone(trip);
  }

  function revokeReminder(reminderId, { reason, actorId = 'DSK-LEAD', at = new Date().toISOString() } = {}) {
    const r = R();
    const reminder = r.reminders.find((m) => m.id === reminderId);
    if (!reminder) throw new RepairError('REPAIR_REMINDER_NOT_FOUND', `未知提醒 ${reminderId}`, 404);
    if (!reminder.independent) throw new RepairError('REPAIR_REMINDER_NOT_REVOCABLE', '该提醒不是独立可撤提醒', 409);
    if (reminder.status !== 'ACTIVE') return clone(reminder);
    reminder.status = 'REVOKED_STALE';
    reminder.revokedAt = at;
    reminder.revokedBy = actorId;
    reminder.revokeReason = reason || '事实变化，提醒已失实。';
    signRecord({ targetType: 'reminder', targetId: reminder.id, action: 'REVOKE_STALE_REMINDER', actorId, at, note: reminder.revokeReason });
    log('repair', 'REMINDER_REVOKED', { reminderId, publicNo: reminder.publicNo });
    return clone(reminder);
  }

  function lockReviewItem(reviewId, { reason, actorId = 'PRIV-OFFICER', at = new Date().toISOString() } = {}) {
    const r = R();
    const item = r.reviewItems.find((x) => x.id === reviewId);
    if (!item) throw new RepairError('REPAIR_REVIEW_NOT_FOUND', `未知隐私复查事项 ${reviewId}`, 404);
    if (item.status === 'LOCKED_PENDING_REVIEW') return clone(item);
    item.status = 'LOCKED_PENDING_REVIEW';
    item.lockedAt = at;
    item.lockedBy = actorId;
    item.lockReason = reason || '信号变化触发隐私复核范围，锁定内部待复查。';
    signRecord({ targetType: 'review_item', targetId: item.id, action: 'LOCK_INTERNAL_REVIEW', actorId, at, note: item.lockReason });
    log('repair', 'INTERNAL_REVIEW_LOCKED', { reviewId });
    return clone(item);
  }

  // ---------- 读模型：三个入口 ----------
  function publicBoard() {
    const r = R();
    const items = r.orders.map((o) => projectPublicOrder(o, currentAnnouncement(o), { includeHistory: true }));
    return {
      entry: 'public',
      granularityAnswer: REPAIR_POLICY.publicGranularity,
      chosenPath: REPAIR_POLICY.chosenPath,
      columns: r.columns.map((c) => ({ ...c, itemPublicNos: items.filter((i) => i.boardColumn === c.id).map((i) => i.publicNo) })),
      items,
      capabilities: entryCapabilities(r, 'public'),
    };
  }

  function publicLookup(publicNo, { version = null } = {}) {
    const r = R();
    const order = findOrder(publicNo);
    let ann = version ? order.announcements.find((a) => a.version === version) : currentAnnouncement(order);
    if (version && !ann) throw new RepairError('REPAIR_ANNOUNCEMENT_VERSION_NOT_FOUND', `公开号 ${publicNo} 没有版本 ${version}（仍可查的版本：${order.announcements.map((a) => a.version).join('、') || '无'}）`, 404);
    if (!ann) {
      return { entry: 'public', publicNo: order.publicNo, order: projectPublicOrder(order, null), history: [] };
    }
    const orderView = projectPublicOrder(order, ann, { includeHistory: false });
    const history = order.announcements
      .filter((a) => a.status !== 'DRAFT')
      .map((a) => projectPublicOrder(order, a, { includeHistory: false }));
    return { entry: 'public', publicNo: order.publicNo, order: orderView, history, currentVersion: order.currentVersion };
  }

  function contractorView({ contractorId = 'CTR-LZ-01', workerId = null } = {}) {
    const r = R();
    const grant = r.fieldGrants.find((g) => g.contractorId === contractorId) || r.fieldGrants[0];
    const worker = workerId ? findWorker(workerId) : null;
    const orders = r.orders.map((o) => contractorOrderView(o, grant, worker));
    return {
      entry: 'contractor',
      contractor: r.contractors.find((c) => c.id === grant.contractorId) || null,
      worker: worker ? { id: worker.id, authorizedZoneIds: [...worker.authorizedZoneIds], status: worker.status } : null,
      grant: clone(grant),
      capabilities: entryCapabilities(r, 'contractor', { contractorId: grant.contractorId, workerId: worker?.id }),
      orders,
      reminders: r.reminders.filter((m) => m.status === 'ACTIVE' && (worker ? m.acceptedByWorkerId === worker.id || !m.acceptedByWorkerId : true)).map((m) => ({ ...m, text: m.text })),
    };
  }

  function backoffice() {
    const r = R();
    return {
      entry: 'internal',
      policy: clone(r.policy),
      columns: clone(r.columns),
      actors: clone(r.actors),
      zones: clone(r.zones),
      contractors: clone(r.contractors),
      workers: clone(r.workers),
      fieldGrants: clone(r.fieldGrants),
      batches: clone(r.batches),
      orders: clone(r.orders),
      signals: clone(r.signals),
      signLedger: clone(r.signLedger),
      acceptances: clone(r.acceptances),
      reminders: clone(r.reminders),
      dutyTrips: clone(r.dutyTrips),
      reviewItems: clone(r.reviewItems),
      boardReschedules: clone(r.boardReschedules),
      capabilities: entryCapabilities(r, 'internal'),
      capabilityMatrix: {
        public: entryCapabilities(r, 'public'),
        contractor: entryCapabilities(r, 'contractor', { contractorId: 'CTR-LZ-01', workerId: 'W-02' }),
        internal: entryCapabilities(r, 'internal'),
      },
    };
  }

  function overview() {
    const r = R();
    return {
      prepared: r.prepared,
      chosenPath: REPAIR_POLICY.chosenPath,
      counts: {
        orders: r.orders.length,
        signals: r.signals.length,
        announcements: r.orders.reduce((n, o) => n + o.announcements.length, 0),
        dutyTrips: r.dutyTrips.length,
        activeReminders: r.reminders.filter((m) => m.status === 'ACTIVE').length,
        revokedReminders: r.reminders.filter((m) => m.status === 'REVOKED_STALE').length,
        lockedReviews: r.reviewItems.filter((x) => x.status === 'LOCKED_PENDING_REVIEW').length,
        batchesReconciled: Object.values(r.batches).filter((b) => b.reconciledAt).length,
        boardReschedules: r.boardReschedules.length,
      },
    };
  }

  return {
    // 读
    publicBoard, publicLookup, contractorView, backoffice, overview,
    capabilities: (entry, opts) => entryCapabilities(R(), entry, opts),
    eligibleWorkers: (publicNo, segmentId) => {
      const order = findOrder(publicNo);
      const ann = currentAnnouncement(order);
      const seg = ann?.segments.find((s) => s.segmentId === segmentId) || order.draftSegments.find((s) => s.segmentId === segmentId);
      return clone(eligibleWorkers(order, seg));
    },
    // 场景编排
    prepareScenario, propagateHb, propagateSp, publishFineReschedule, publishCoarsePromise,
    // 动作
    updateInternalDetails, updateFieldGrant, acceptArrangement, createDutyTrip,
    revokeReminder, lockReviewItem,
    // 测试/调试
    _state: () => R(),
    _signChain: (targetId) => clone(signChainFor(targetId)),
  };
}
