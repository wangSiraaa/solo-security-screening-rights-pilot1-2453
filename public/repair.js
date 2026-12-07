// 馆外维修单工作台：公开看板 / 承包商入口 / 内勤入口 三个读模型 + 场景动作。
const $ = (sel) => document.querySelector(sel);
const entryView = $('#entry-view');
const viewTitle = $('#view-title');
const entryMeta = $('#entry-meta');

let currentEntry = 'public';
let currentWorker = 'W-02';
let lastBoard = null;

const GRANT_LABELS = {
  publicNo: '公开号', boardColumn: '看板栏目', windowDate: '日期粒度', exactWindowTime: '精确起止时段',
  zoneCode: '区域代码', zonePublicLabel: '区域公开概称', sourceCaseRefs: '排映案号/场次追溯',
  signerRole: '签署角色', signerIdentity: '签署人真名', workerIdOnly: '工人编号',
  workerName: '工人姓名', workerPhone: '工人电话', internalHandler: '内勤经办人',
  detailTerms: '细工单条款', privacyReviewScope: '隐私复核范围',
};
const COLUMN_NAMES = {
  'COL-PLAN': '待核排期', 'COL-ANNOUNCED': '已公告维修时段', 'COL-ONGOING': '检修进行中',
  'COL-DONE': '已完工', 'COL-REVOKED': '已撤销/改期',
};
const BASIS_TEXT = {
  PAUSED_SCREENING_SLOT: '暂停场原时窗（可直接检修）',
  POST_SHOW_NIGHT_MAINT_BLOCK: '散场后夜间检修块',
  COARSE_BACKEND_PROMISE: '粗后台承诺块',
};
const STATUS_BADGE = {
  PUBLISHED: ['已公告', 'ok'], DRAFT_AWAITING_BATCH: ['待批次', 'pending'],
  CURRENT: ['当前版本', 'ok'], SUPERSEDED: ['旧版可查', 'neutral'], WITHDRAWN: ['已撤回', 'pause'],
  SCHEDULED: ['已排值班', 'info'], ACTIVE: ['生效中', 'ok'], REVOKED_STALE: ['已撤销（失实）', 'pause'],
  OPEN: ['待复查', 'warn'], LOCKED_PENDING_REVIEW: ['已锁定·内部待复查', 'pause'],
  FULL_LIFT: ['整单解除', 'ok'], PARTIAL_LIFT: ['部分时窗解除', 'warn'], INITIAL_PAUSE: ['初始暂停', 'pause'],
  INITIAL: ['初始', 'neutral'], RESCHEDULE: ['重排', 'info'],
};

function esc(v) {
  return String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}
function dt(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}
function hm(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false });
}
function md(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit' });
}
function badge(status) {
  const [label, cls] = STATUS_BADGE[status] || [status || '—', 'neutral'];
  return `<span class="badge ${cls}">${esc(label)}</span>`;
}
function notice(type, html) {
  $('#action-result').innerHTML = `<div class="notice ${type}">${html}</div>`;
}
function opLog(text, ok = true) {
  const box = $('#op-log');
  const line = document.createElement('div');
  line.className = `op-log-entry ${ok ? 'ok' : 'err'}`;
  line.textContent = `${new Date().toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}  ${text}`;
  box.prepend(line);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error || `请求失败 ${res.status}`);
    err.code = body.code || 'BAD_REQUEST';
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

// ---------- 计数与策略 ----------
async function loadOverview() {
  const o = await api('/api/repair/overview');
  const c = o.counts;
  $('#counts').innerHTML = [
    ['维修单', c.orders], ['最小信号', c.signals], ['公告版本', c.announcements],
    ['值班行程', c.dutyTrips], ['生效提醒', c.activeReminders], ['已撤提醒', c.revokedReminders],
    ['锁定复核', c.lockedReviews], ['批次核齐', `${c.batchesReconciled}/2`], ['看板重排', c.boardReschedules],
  ].map(([label, n]) => `<div class="count"><b>${n}</b><span>${label}</span></div>`).join('');
  $('#policy-box').innerHTML = `
    <b>选定路线：B · 两馆批次核齐后发布可直接出工的细时段</b><br>
    公开粒度：<code>APPROVED_TIME_SEGMENT</code>（已批准时窗段）<br>
    白天看板重排配额：每上海日 1 次；HB/SP 两批次均签字后才允许协调发布。<br>
    <span class="muted">备选路线 A（粗后台块 + 独立可撤提醒）的原语仍保留在自检与接口中，但本场景不采用其抢发方式。</span>`;
}

// ---------- 公开看板 ----------
function segmentHtml(seg, { contractor = false } = {}) {
  const coarse = seg.granularity === 'COARSE_BLOCK';
  const time = seg.start
    ? `<span class="seg-time">${md(seg.start)} ${hm(seg.start)} – ${hm(seg.end)}</span>`
    : `<span class="seg-time">${esc(seg.date || '')}（仅日期粒度）</span>`;
  const ref = contractor && (seg.sourceSegmentId || seg.screeningId)
    ? `<div class="seg-id">源段 <code>${esc(seg.sourceSegmentId || seg.segmentId)}</code>${seg.screeningId ? ` · <code>${esc(seg.screeningId)}</code>` : ''}${seg.zoneCode ? ` · 区 <code>${esc(seg.zoneCode)}</code>` : ''}</div>`
    : `<div class="seg-id">公开段号 <code>${esc(seg.segmentId)}</code>${seg.zoneCode ? ` · 区 <code>${esc(seg.zoneCode)}</code>` : ''}</div>`;
  return `<div class="seg ${coarse ? 'coarse' : ''}">
    <div>${time} · ${esc(seg.areaLabel || '')}</div>
    <div class="muted">${esc(BASIS_TEXT[seg.basis] || seg.basis || '')}</div>
    ${ref}
  </div>`;
}

function publicCard(item) {
  const segs = (item.segments || []).map((s) => segmentHtml(s)).join('') || '<p class="muted">批次未齐，暂无已批准细时段。</p>';
  const hist = (item.history || []).filter((h) => h.currentVersion !== item.currentVersion);
  return `<article class="repair-card">
    <h5><code>${esc(item.publicNo)}</code> ${badge(item.currentVersion)} ${badge(item.granularity === 'COARSE_BLOCK' ? 'COARSE' : 'TIME_SEGMENT')}
      <span class="badge neutral">${esc(item.boardColumnName)}</span></h5>
    <p class="muted" style="margin:4px 0">${esc(item.notice)}</p>
    <div class="seg-list">${segs}</div>
    <details><summary class="muted" style="cursor:pointer">历史版本（${hist.length}）仍可按号回查</summary>
      <div class="table-wrap" style="margin-top:8px"><table><thead><tr><th>版本</th><th>发布时间</th><th>粒度/窗口</th><th>状态</th></tr></thead>
      <tbody>${(item.history || []).map((h) => `<tr><td><code>${esc(h.currentVersion)}</code></td><td>${dt(h.publishedAt)}</td>
        <td>${esc(h.granularity)}${h.window ? `<br><span class="muted">${md(h.window.start || h.window.date)} ${h.window.start ? `${hm(h.window.start)}–${hm(h.window.end)}` : ''}</span>` : ''}</td>
        <td>${badge(h.status)}</td></tr>`).join('')}</tbody></table></div>
    </details>
  </article>`;
}

async function renderPublic() {
  viewTitle.textContent = '公开入口（匿名）：只读看板 + 公开号按号回查；只见已批准公告的最小时窗段';
  entryMeta.textContent = '无写权限 · 投影经字段白名单';
  const board = await api('/api/public/repair-board');
  lastBoard = board;
  const cols = board.columns.map((col) => {
    const items = board.items.filter((i) => i.boardColumn === col.id);
    return `<div class="board-col"><h4>${esc(col.name)} ${col.public ? '' : ''}</h4><p class="col-desc">${esc(col.desc || '')}</p>
      ${items.map(publicCard).join('') || '<p class="muted">—</p>'}</div>`;
  }).join('');
  entryView.innerHTML = `
    <div class="notice info"><b>粒度结论：</b>${esc(board.granularityAnswer)}。暂停说明更新后，公开侧逐段展示<b>已批准的维修时窗段</b>；部分时窗解除时各段分别投影，不合并成整单。</div>
    <div class="lookup-bar">
      <b>按公开号回查：</b>
      <input id="lookup-no" value="PUB-MNT-0001" placeholder="如 PUB-MNT-0001" />
      <select id="lookup-version"><option value="">当前版本</option></select>
      <button class="small primary" data-action="public-lookup">回查</button>
      <span class="muted">试试 PUB-MNT-0001 / PUB-MNT-0002，或在发布后选 v1 看旧安排。</span>
    </div>
    <div id="lookup-result"></div>
    <h3 class="section-title">公开看板栏目</h3>
    <div class="board-grid">${cols}</div>`;
  // 版本下拉
  const no = $('#lookup-no').value.trim();
  const lookup = await api(`/api/public/repair-orders/${encodeURIComponent(no)}`);
  const sel = $('#lookup-version');
  (lookup.history || []).forEach((h) => {
    const opt = document.createElement('option');
    opt.value = h.currentVersion; opt.textContent = `${h.currentVersion}（${h.status}）`;
    sel.appendChild(opt);
  });
  renderLookupResult(lookup);
}

function renderLookupResult(lookup) {
  const box = $('#lookup-result');
  if (!box) return;
  const item = lookup.order;
  box.innerHTML = `<div class="notice ok"><b>按号回查 ${esc(lookup.publicNo)}：</b>当前版本 <code>${esc(lookup.currentVersion || item.currentVersion || '—')}</code></div>
    <div class="board-grid"><div>${publicCard(item)}</div>
    <div class="item-card"><h4>该号可查版本</h4>
      <div class="table-wrap"><table><tbody>${(lookup.history || []).map((h) => `<tr><td><code>${esc(h.currentVersion)}</code></td><td>${dt(h.publishedAt)}</td><td>${badge(h.status)}</td>
        <td><button class="button small pill-btn" data-action="lookup-version" data-no="${esc(lookup.publicNo)}" data-version="${esc(h.currentVersion)}">查看此版</button></td></tr>`).join('')}</tbody></table></div>
    </div></div>`;
}

// ---------- 承包商入口 ----------
async function renderContractor() {
  viewTitle.textContent = '承包商入口：字段许可决定可见字段，工人授权维护区决定可接工单';
  entryMeta.textContent = `当前工人 ${currentWorker}`;
  const data = await api(`/api/contractor/repair-board?workerId=${encodeURIComponent(currentWorker)}`);
  const cap = data.capabilities;
  const grantFields = Object.entries(data.grant.fields).filter(([, v]) => v).map(([k]) => GRANT_LABELS[k] || k);
  entryView.innerHTML = `
    <div class="lookup-bar">
      <b>以工人身份进入：</b>
      <select id="worker-select">
        <option value="W-01" ${currentWorker === 'W-01' ? 'selected' : ''}>W-01 高岩（授权 Z-A-H1 / Z-A-EXT）</option>
        <option value="W-02" ${currentWorker === 'W-02' ? 'selected' : ''}>W-02 林岚（授权 Z-B-H2 / Z-B-EXT）</option>
        <option value="W-03" ${currentWorker === 'W-03' ? 'selected' : ''}>W-03 陈炬（授权 Z-A-H1 / Z-B-H2）</option>
      </select>
      <button class="small" data-action="contractor-reload">切换/刷新</button>
      <span class="muted">工人真实姓名/电话是否可见由字段许可控制；此处下拉中的姓名仅为本地模拟选择器。</span>
    </div>
    <div class="notice info"><b>字段许可 ${esc(data.grant.id)}：</b>${grantFields.map(esc).join('、')}</div>
    <div class="cap-grid" style="margin-bottom:14px">
      <div class="cap-card"><h5>该工人授权维护区</h5><ul>${(cap.workerAuthorizedZones || []).map((z) => `<li><code>${esc(z)}</code></li>`).join('') || '<li>无</li>'}</ul></div>
      <div class="cap-card"><h5>入口能力</h5><ul>
        <li>接受安排：${cap.acceptArrangement ? '<span class="cap-yes">可</span>' : '<span class="cap-no">不可</span>'}</li>
        <li>看精确时段：${cap.seeExactTimeOnlyForApproved ? '<span class="cap-yes">可</span>' : '<span class="cap-no">仅日期</span>'}</li>
        <li>看签署人真名：${cap.seeSignerName ? '<span class="cap-yes">可</span>' : '<span class="cap-no">仅角色</span>'}</li>
        <li>派单/撤提醒/锁复核/改条款：<span class="cap-no">不可（内勤）</span></li>
      </ul></div>
    </div>
    ${data.orders.map(contractorOrderCard).join('')}
    <h3 class="section-title">发给承包商的独立提醒</h3>
    <div class="table-wrap"><table><thead><tr><th>提醒号</th><th>公开号</th><th>内容</th><th>状态</th></tr></thead>
    <tbody>${data.reminders.map((m) => `<tr><td><code>${esc(m.id)}</code></td><td><code>${esc(m.publicNo)}</code></td><td>${esc(m.text)}</td><td>${badge(m.status)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">暂无提醒。</td></tr>'}</tbody></table></div>`;
  $('#worker-select')?.addEventListener('change', (e) => { currentWorker = e.target.value; renderContractor(); });
}

function signChainHtml(signOffs, showNames) {
  if (!signOffs?.length) return '<p class="muted">无签署记录。</p>';
  return `<div class="sign-chain">${signOffs.map((s) => `<div class="sign-item">
    <b>${esc(showNames && s.actorName ? s.actorName : s.actorRole)}</b>（${esc(s.actorRole)} · ${esc(s.org || '')}）
    · ${dt(s.at)} · 动作 <code>${esc(s.action)}</code><br>
    <span class="muted">${esc(s.note || '')}</span> <code>${esc(s.signature || s.signId || '')}</code>
  </div>`).join('')}</div>`;
}

function contractorOrderCard(o) {
  const sig = o.availabilitySignal;
  const showNames = o.grant?.fields?.signerIdentity;
  return `<article class="item-card" style="margin-bottom:14px">
    <h4><code>${esc(o.publicNo)}</code> ${badge(o.currentVersion)} <span class="badge neutral">${esc(o.boardColumnName)}</span>
      ${o.eligibleForMe === true ? '<span class="badge ok">我的授权区可接</span>' : o.eligibleForMe === false ? '<span class="badge pause">不在我的授权区</span>' : ''}</h4>
    <div class="seg-list">${(o.segments || []).map((s) => segmentHtml(s, { contractor: true })).join('')}</div>
    ${o.sourceCaseRefs ? `<p class="muted">追溯：内部单 <code>${esc(o.sourceCaseRefs.internalOrderId)}</code> · 排映工单 ${o.sourceCaseRefs.workOrderIds.map(esc).join('、')} · 场次 ${o.sourceCaseRefs.screeningIds.map(esc).join('、')} · 信号 <code>${esc(o.sourceCaseRefs.latestSignalId)}</code></p>` : ''}
    ${sig ? `<h5 style="margin-top:10px">最小维护信号 <code>${esc(sig.signalId)}</code> ${badge(sig.changeKind)} · 第 ${sig.sourceRound} 轮</h5>
      <p class="muted">触发：${esc(sig.trigger)}；修订引用：${sig.revisionRefs.map(esc).join('、')}</p>
      <div class="table-wrap"><table><thead><tr><th>窗口</th><th>场次结论</th><th>可用时段</th><th>推导</th></tr></thead><tbody>
      ${sig.windows.map((w) => `<tr><td><code>${esc(w.windowId)}</code></td><td>${badge(w.decision)}</td><td class="num">${dt(w.start)}<br>→ ${dt(w.end)}</td><td class="muted">${esc(BASIS_TEXT[w.derivation] || w.derivation)}</td></tr>`).join('')}
      </tbody></table></div>
      <h5>谁签过哪一次修改</h5>${signChainHtml(sig.signOffs, true)}` : '<p class="muted">批次信号尚未生成。</p>'}
    ${o.myDutyTrips?.length ? `<h5>我的值班行程</h5><div class="table-wrap"><table><tbody>${o.myDutyTrips.map((t) => `<tr><td><code>${esc(t.dutyId)}</code></td><td>${esc(t.version)} · ${dt(t.start)}→${dt(t.end)}</td><td>${badge(t.status)}</td></tr>`).join('')}</tbody></table></div>` : ''}
  </article>`;
}

// ---------- 内勤入口 ----------
async function renderInternal() {
  viewTitle.textContent = '内勤入口（维修联合台）：全量工单、信号签署链、批次闸门、许可、行程、提醒与隐私复核';
  entryMeta.textContent = '所有写动作仍受批次闸门/白天配额/维护区授权约束';
  const b = await api('/api/repair/backoffice');
  const gates = Object.values(b.batches).map((x) => `<span class="gate-chip ${x.reconciledAt ? 'done' : 'wait'}">${x.id}：${x.reconciledAt ? `已核齐签字 ${dt(x.reconciledAt)}` : '未核齐'}</span>`).join('');
  entryView.innerHTML = `
    <div class="notice info"><b>决策：</b>${esc(b.policy.chosenPath)}；公开粒度 ${esc(b.policy.publicGranularity)}；白天重排配额 ${b.policy.daytimeRescheduleLimitPerBoardDay}/日。<br><span class="muted">${esc(b.policy.ruleNote)}</span></div>
    <h3 class="section-title">两馆批次闸门</h3><div class="gate-row">${gates}</div>

    <h3 class="section-title">维修单（含仅内勤可见字段）</h3>
    <div class="grid-2">${b.orders.map(internalOrderCard).join('')}</div>

    <h3 class="section-title">联合台最小信号与签署链（${b.signals.length}）</h3>
    ${b.signals.map(signalCard).join('')}

    <h3 class="section-title">承包商公开字段许可</h3>
    ${b.fieldGrants.map(grantCard).join('')}

    <h3 class="section-title">工人与授权维护区</h3>
    <div class="table-wrap"><table><thead><tr><th>工人</th><th>承包商</th><th>状态</th><th>授权维护区</th><th>联系方式（仅内勤）</th></tr></thead>
    <tbody>${b.workers.map((w) => `<tr><td><code>${esc(w.id)}</code> ${esc(w.name)}</td><td>${esc(w.contractorId)}</td><td>${badge(w.status)}</td>
      <td>${w.authorizedZoneIds.map((z) => `<code>${esc(z)}</code>`).join(' ')}</td><td class="muted">${esc(w.phonePrivate)}</td></tr>`).join('')}</tbody></table></div>

    <h3 class="section-title">值班行程（信号创建）</h3>
    <div class="table-wrap"><table class="trip-table"><thead><tr><th>行程号</th><th>公开号</th><th>版本/段</th><th>时段</th><th>工人</th><th>来源信号</th><th>状态</th></tr></thead>
    <tbody>${b.dutyTrips.map((t) => `<tr><td><code>${esc(t.id)}</code></td><td><code>${esc(t.publicNo)}</code></td><td>${esc(t.version)}<br><code>${esc(t.segmentId)}</code></td>
      <td>${dt(t.start)}<br>→ ${dt(t.end)}</td><td>${t.workerIds.map(esc).join('、')}</td><td><code>${esc(t.sourceSignalId)}</code></td><td>${badge(t.status)}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">尚未创建；执行 ④ 发布细时段后按段生成。</td></tr>'}</tbody></table></div>

    <h3 class="section-title">独立提醒</h3>
    <div class="table-wrap"><table><thead><tr><th>提醒号</th><th>公开号/版本</th><th>内容</th><th>状态</th><th>操作</th></tr></thead>
    <tbody>${b.reminders.map((m) => `<tr><td><code>${esc(m.id)}</code></td><td><code>${esc(m.publicNo)}</code> ${esc(m.version)}</td><td>${esc(m.text)}${m.revokeReason ? `<br><span class="muted">撤销原因：${esc(m.revokeReason)}</span>` : ''}</td>
      <td>${badge(m.status)}</td><td>${m.status === 'ACTIVE' && m.revocable ? `<button class="button small danger-ghost pill-btn" data-action="revoke-reminder" data-id="${esc(m.id)}">撤销失实提醒</button>` : '—'}</td></tr>`).join('')}</tbody></table></div>

    <h3 class="section-title">隐私复核范围（内部待复查）</h3>
    <div class="grid-2">${b.reviewItems.map((r) => `<article class="item-card"><h4><code>${esc(r.id)}</code> ${badge(r.status)}</h4>
      <p><b>${esc(r.title)}</b></p><p class="muted">范围：${r.privacyFields.map(esc).join('、')}</p>
      <p class="muted">${esc(r.note)}</p>${r.lockReason ? `<p class="notice warn" style="margin:6px 0">锁定原因：${esc(r.lockReason)}<br>锁定人：${esc(r.lockedBy)} · ${dt(r.lockedAt)}</p>` : ''}
      ${r.status === 'OPEN' ? `<button class="button small" data-action="lock-review" data-id="${esc(r.id)}">锁定为内部待复查</button>` : ''}
    </article>`).join('')}</div>

    <h3 class="section-title">看板重排配额记录</h3>
    <div class="table-wrap"><table><thead><tr><th>事件</th><th>上海日</th><th>时间</th><th>类型</th><th>内容</th></tr></thead>
    <tbody>${b.boardReschedules.map((x) => `<tr><td><code>${esc(x.id)}</code></td><td>${esc(x.dayKey)}</td><td>${dt(x.at)}</td><td>${esc(x.kind)}</td>
      <td class="muted">${x.publishedVersions ? x.publishedVersions.map((v) => `${v.publicNo}→${v.version}（${v.segmentCount}段）`).join('；') : `${esc(x.publicNo)}→${esc(x.version)}`}${x.dutyTripIds ? `；行程 ${x.dutyTripIds.length} 条` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">当日尚未发布重排。</td></tr>'}</tbody></table></div>

    <h3 class="section-title">三入口能力矩阵</h3>
    <div class="cap-grid">${capCard('公开入口', b.capabilityMatrix.public)}${capCard('承包商 W-02', b.capabilityMatrix.contractor)}${capCard('内勤入口', b.capabilityMatrix.internal)}</div>
  `;
}

function internalOrderCard(o) {
  const anns = o.announcements.map((a) => `<tr><td><code>${esc(a.version)}</code></td><td>${esc(a.kind)} / ${esc(a.policy)}</td><td>${badge(a.status)}</td><td>${dt(a.publishedAt)}</td><td>${a.segments.length} 段</td></tr>`).join('');
  const irs = o.internalRevisions.map((r) => `<li><code>${esc(r.id)}</code> ${dt(r.at)} · ${esc(r.actorName)} · ${Object.keys(r.changes).join('、')}（公开投影不变）</li>`).join('');
  return `<article class="item-card">
    <h4><code>${esc(o.id)}</code> · 公开号 <code>${esc(o.publicNo)}</code> ${badge(o.publicStatus)} ${badge(o.currentVersion)}</h4>
    <p class="muted">${esc(o.titleInternal)}</p>
    <dl class="detail-grid">
      <dt>维护区</dt><dd><code>${esc(o.zoneId)}</code>（${esc(bZoneName(o.zoneId))}）</dd>
      <dt>来源工单</dt><dd>${o.sourceWorkOrderIds.map(esc).join('、')} / 场次 ${o.sourceScreeningIds.map(esc).join('、')}</dd>
      <dt>看板栏目</dt><dd>${esc(o.boardColumn)} ${esc(COLUMN_NAMES[o.boardColumn] || '')}</dd>
      <dt>经办人（仅内勤）</dt><dd><code>${esc(o.handlerId)}</code> ${esc(o.handlerName)}</dd>
      <dt>细工单条款</dt><dd>${esc(o.detailTerms)}</dd>
      <dt>内部备注</dt><dd class="muted">${esc(o.internalNote)}</dd>
    </dl>
    <form class="inline-form" data-form="internal" data-no="${esc(o.publicNo)}">
      <label>修改经办人姓名（仅内勤可见）<input name="handlerName" value="${esc(o.handlerName)}" /></label>
      <label>修改细工单条款（仅内勤可见）<textarea name="detailTerms">${esc(o.detailTerms)}</textarea></label>
      <button class="button small primary" type="submit">保存内部变更（公开结果应不变）</button>
      <span class="muted form-msg"></span>
    </form>
    <h5 style="margin-top:8px">公告版本链</h5>
    <div class="table-wrap"><table><thead><tr><th>版本</th><th>类型/路线</th><th>状态</th><th>时间</th><th>段数</th></tr></thead><tbody>${anns || '<tr><td colspan="5" class="muted">无公告</td></tr>'}</tbody></table></div>
    ${irs ? `<h5>内勤修订记录</h5><ul class="muted" style="font-size:12.5px">${irs}</ul>` : ''}
  </article>`;
}

let _zoneMap = null;
function bZoneName(id) {
  // 内勤渲染时从最近一次 backoffice 缓存取区域名
  return _zoneMap?.[id] || id;
}

function signalCard(sig) {
  return `<article class="item-card" style="margin-bottom:12px">
    <h4><code>${esc(sig.signalId)}</code> ${badge(sig.changeKind)} · ${esc(sig.orderPublicNo)} · 第 ${sig.sourceRound} 轮
      <span class="badge neutral">${esc(sig.batchId)}</span></h4>
    <p class="muted">${esc(sig.trigger)} · ${dt(sig.at)} · 修订引用 ${sig.revisionRefs.map(esc).join('、')}</p>
    <p class="muted">旧案追溯：<code>${esc(sig.traceFromCase.workOrderId)}</code> 原工单保留（上一轮 ${sig.traceFromCase.earlierRound}）；附小测 ${sig.traceFromCase.attachedChecks.map(esc).join('、')}</p>
    <div class="table-wrap"><table><thead><tr><th>窗口</th><th>场次</th><th>结论</th><th>可用时段</th><th>推导依据</th></tr></thead><tbody>
    ${sig.windows.map((w) => `<tr><td><code>${esc(w.windowId)}</code></td><td><code>${esc(w.screeningId)}</code></td><td>${badge(w.decision)}</td>
      <td class="num">${dt(w.start)}<br>→ ${dt(w.end)}</td><td class="muted">${esc(w.basis)}</td></tr>`).join('')}
    </tbody></table></div>
    <h5>签署链（谁签过哪一次修改）</h5>${signChainHtml(sig.signOffs, true)}
  </article>`;
}

function grantCard(g) {
  const keys = Object.keys(GRANT_LABELS);
  return `<article class="item-card" style="margin-bottom:12px">
    <h4><code>${esc(g.id)}</code> · ${esc(g.contractorId)} · 最近更新 ${dt(g.updatedAt)}（${esc(g.updatedBy)}）</h4>
    <form class="inline-form" data-form="grant" data-grant="${esc(g.id)}">
      <div class="check-grid">${keys.map((k) => `<label><input type="checkbox" name="field_${k}" ${g.fields[k] ? 'checked' : ''} /> <span>${esc(GRANT_LABELS[k])} <code>${esc(k)}</code></span></label>`).join('')}</div>
      <button class="button small primary" type="submit">保存字段许可（只改许可，不动业务数据）</button>
      <span class="muted form-msg"></span>
    </form>
  </article>`;
}

function capCard(title, cap) {
  const rows = [
    ['公开列表/按号回查', cap.readBoard && cap.lookupByPublicNo],
    ['看已批准精确时段', cap.seeApprovedSegmentTime ?? cap.seeExactTimeOnlyForApproved],
    ['看区域代码', cap.seeZoneCode],
    ['看签署角色', cap.seeSignerRole],
    ['看签署人真名', cap.seeSignerName],
    ['看排映案号引用', cap.seeSourceCaseRefs],
    ['看工人/指派', cap.seeWorkers ?? cap.seeWorkerAssignments],
    ['看内勤经办人/细条款', cap.seeInternalHandler ?? cap.seeDetailTerms],
    ['看隐私复核范围', cap.seePrivacyScope],
    ['发布重排', cap.publishReschedule],
    ['派值班行程', cap.dispatchDuty],
    ['撤销提醒/锁定复核', cap.revokeReminder ?? cap.lockReview],
    ['改内勤字段', cap.editInternalDetails],
  ];
  return `<div class="cap-card"><h5>${esc(title)}</h5><ul>${rows.map(([label, yes]) => `<li>${esc(label)}：${yes ? '<span class="cap-yes">允许</span>' : '<span class="cap-no">禁止/不可见</span>'}</li>`).join('')}</ul></div>`;
}

// ---------- 入口切换与事件委托 ----------
document.querySelectorAll('.tab[data-entry]').forEach((btn) => {
  btn.addEventListener('click', () => switchEntry(btn.dataset.entry));
});
async function switchEntry(entry) {
  currentEntry = entry;
  document.querySelectorAll('.tab[data-entry]').forEach((b) => b.classList.toggle('active', b.dataset.entry === entry));
  entryView.innerHTML = '<p class="muted">正在读取入口投影…</p>';
  try {
    if (entry === 'public') await renderPublic();
    if (entry === 'contractor') await renderContractor();
    if (entry === 'internal') {
      const b = await api('/api/repair/backoffice');
      _zoneMap = Object.fromEntries(b.zones.map((z) => [z.id, z.internalName]));
      await renderInternal();
    }
  } catch (e) {
    entryView.innerHTML = `<div class="notice danger">加载失败：${esc(e.message)}${e.code ? `（${esc(e.code)}）` : ''}</div>`;
    opLog(`加载 ${entry} 失败：${e.message}`, false);
  }
}

$('#btn-refresh').addEventListener('click', async () => { await loadOverview(); await switchEntry(currentEntry); });

async function runAction(name, path, body, okHtml, logText) {
  try {
    const res = await api(path, { method: 'POST', body: body || {} });
    notice('ok', okHtml(res));
    opLog(logText || name, true);
    await loadOverview();
    await switchEntry(currentEntry);
    return res;
  } catch (e) {
    notice('danger', `<b>${esc(name)}被拒绝：</b>${esc(e.message)} <code>${esc(e.code || '')}</code>${e.body?.missingBatches ? `<br>未齐批次：${e.body.missingBatches.map(esc).join('、')}` : ''}${e.body?.unauthorizedWorkerIds ? `<br>未授权工人：${e.body.unauthorizedWorkerIds.map(esc).join('、')}；可接：${(e.body.eligibleWorkerIds || []).map(esc).join('、')}` : ''}`);
    opLog(`${name} 失败：${e.code || ''} ${e.message}`, false);
    await loadOverview();
    return null;
  }
}

$('#btn-prepare').addEventListener('click', () => runAction('准备维修旧案', '/api/repair/demo/prepare', {},
  (r) => `维修旧案已就绪：${(r.publicNos || []).map(esc).join('、')}；HB v1 粗安排 + W-02 接受记录 + 独立提醒，SP v1 两段。`,
  '准备维修场景'));
$('#btn-hb').addEventListener('click', () => runAction('HB 批次传导', '/api/repair/demo/propagate-hb', {},
  (r) => `HB 信号 <code>${esc(r.signal.signalId)}</code>：<b>${esc(r.signal.changeKind)}</b>；SCR-B-HB 可用段 ${dt(r.signal.windows[0].start)}–${dt(r.signal.windows[0].end)}；提醒 ${esc(r.revokedReminder?.id || '—')} 已撤销；复核 ${esc(r.lockedReview?.id || '—')} 已锁定。公开当前版本仍为 v1（等 SP 批次）。`,
  'HB 批次 FULL_LIFT 传导'));
$('#btn-sp').addEventListener('click', () => runAction('SP 批次传导', '/api/repair/demo/propagate-sp', {},
  (r) => `SP 信号 <code>${esc(r.signal.signalId)}</code>：<b>${esc(r.signal.changeKind)}</b>；解除 ${r.diff.liftedScreeningIds.map(esc).join('、')}，保留暂停 ${r.diff.stillPausedScreeningIds.map(esc).join('、')}。`,
  'SP 批次 PARTIAL_LIFT 传导'));
$('#btn-publish').addEventListener('click', () => runAction('方案 B 细时段发布', '/api/repair/demo/publish-fine', {},
  (r) => `已发布白天唯一一次重排 <code>${esc(r.boardReschedule.id)}</code>：${r.publishedVersions.map((v) => `${esc(v.publicNo)}→${esc(v.version)}（${v.segmentCount} 段）`).join('；')}；创建值班行程 ${r.dutyTrips.length} 条。`,
  '两馆核齐，发布细时段并创建行程'));

// 事件委托：回查 / 版本查看 / 撤提醒 / 锁复核 / 表单
entryView.addEventListener('click', async (ev) => {
  const btn = ev.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;
  if (action === 'contractor-reload') {
    await renderContractor();
    return;
  }
  if (action === 'public-lookup') {
    const no = $('#lookup-no').value.trim();
    const ver = $('#lookup-version').value;
    try {
      const r = await api(`/api/public/repair-orders/${encodeURIComponent(no)}${ver ? `?version=${encodeURIComponent(ver)}` : ''}`);
      renderLookupResult(r);
    } catch (e) { notice('danger', `回查失败：${esc(e.message)} <code>${esc(e.code)}</code>`); }
  }
  if (action === 'lookup-version') {
    try {
      const r = await api(`/api/public/repair-orders/${encodeURIComponent(btn.dataset.no)}?version=${encodeURIComponent(btn.dataset.version)}`);
      renderLookupResult(r);
    } catch (e) { notice('danger', `版本回查失败：${esc(e.message)}`); }
  }
  if (action === 'revoke-reminder') {
    await runAction('撤销提醒', `/api/repair/reminders/${encodeURIComponent(btn.dataset.id)}/revoke`,
      { reason: '内勤在工作台手动确认：对应安排已被核齐后的细时段取代，提醒失实。' },
      (r) => `提醒 <code>${esc(r.id)}</code> 已置为 <b>${esc(r.status)}</b>。`, `撤销提醒 ${btn.dataset.id}`);
  }
  if (action === 'lock-review') {
    await runAction('锁定复核事项', `/api/repair/reviews/${encodeURIComponent(btn.dataset.id)}/lock`,
      { reason: '工作台手动锁定：信号细时段涉及隐私复核范围，转内部待复查。' },
      (r) => `复核事项 <code>${esc(r.id)}</code> 状态：<b>${esc(r.status)}</b>。`, `锁定复核 ${btn.dataset.id}`);
  }
});

entryView.addEventListener('submit', async (ev) => {
  const form = ev.target.closest('form[data-form]');
  if (!form) return;
  ev.preventDefault();
  const msg = form.querySelector('.form-msg');
  try {
    if (form.dataset.form === 'internal') {
      const body = { handlerName: form.handlerName.value.trim(), detailTerms: form.detailTerms.value };
      const r = await api(`/api/repair/orders/${encodeURIComponent(form.dataset.no)}/internal`, { method: 'POST', body });
      msg.textContent = `已保存（变更字段：${r.changed.join('、') || '无'}）；公开列表与按号回查投影不变。`;
      msg.style.color = 'var(--ok)';
      opLog(`内勤内部字段更新 ${form.dataset.no}：${r.changed.join('、')}`, true);
      await loadOverview();
    }
    if (form.dataset.form === 'grant') {
      const fields = {};
      for (const key of Object.keys(GRANT_LABELS)) fields[key] = form[`field_${key}`].checked;
      const r = await api(`/api/repair/grants/${encodeURIComponent(form.dataset.grant)}`, { method: 'POST', body: { fields } });
      msg.textContent = `许可已更新（变化：${r.changed.join('、') || '无'}）；仅承包商投影逐字段变化。`;
      msg.style.color = 'var(--ok)';
      opLog(`字段许可更新 ${form.dataset.grant}：${r.changed.join('、')}`, true);
      await loadOverview();
    }
  } catch (e) {
    msg.textContent = `保存失败：${e.message}`;
    msg.style.color = 'var(--danger)';
    opLog(`表单保存失败：${e.message}`, false);
  }
});

(async function init() {
  try {
    // 打开页面即就绪一份可点验的场景（幂等；与主控制台共享同一服务进程状态）。
    await api('/api/repair/demo/prepare', { method: 'POST', body: {} });
    await loadOverview();
    await switchEntry('public');
    notice('info', '维修工作台已就绪：可按 ①→②→③→④ 走完整链路；也可直接切换三个入口核对边界。公开看板当前为 v1 旧安排。');
  } catch (e) {
    notice('danger', `初始化失败：${esc(e.message)}`);
  }
})();
