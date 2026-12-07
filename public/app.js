const roleCache = new Map();
let activeTab = 'desk';
let aloneResult = null;

const $ = (selector) => document.querySelector(selector);
const roleView = $('#role-view');
const exportLink = $('#export-link');
const viewTitle = $('#view-title');

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'content-type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok && !body.code) throw new Error(body.error || `请求失败 ${res.status}`);
  return { ok: res.ok, status: res.status, body };
}

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function dt(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
}
function dayTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  const date = d.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit' });
  const time = d.toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false });
  return `${date} ${time}`;
}

const STATUS_META = {
  PAUSED: ['暂停', 'pause'],
  LIFTED: ['已解除', 'ok'],
  LIFTED_DIFFERENT_CUT: ['解除：不同剪辑版', 'ok'],
  NO_PAUSE_REQUIRED: ['无需暂停', 'ok'],
  ACTIVE: ['有效/已送交', 'active'],
  READY_TO_DISPATCH: ['待送交', 'pending'],
  WITHDRAWN_DIFFERENT_CUT: ['已撤回：不同剪辑版', 'neutral'],
  PENDING_CORRECTION_RECHECK: ['待订正复办', 'pending'],
  PLAYABLE: ['可播放', 'play'],
  PROCEED_FIRST_GRANT: ['先授予，继续', 'proceed'],
  PAUSE: ['暂停本场', 'pause'],
  SCHEDULED: ['已排期', 'neutral'],
  AWAIT_SAME_EDITION_WITNESS: ['待同版见证，未送台', 'warn'],
  PLAYABLE_AFTER_RECHECK: ['复办后可播放', 'play'],
  PAUSED_FOR_RIGHTS_COLLISION: ['撞期待暂停', 'pause'],
};

function badge(status) {
  const [label, cls] = STATUS_META[status] || [status || '—', 'neutral'];
  return `<span class="badge ${cls}">${esc(label)}</span>`;
}

const REASON_TEXT = {
  SOLD_SHOW_IN_DOUBLE_EXCLUSIVE_OVERLAP_LATER_GRANT: '已售场落入双重独占交集，且为后授予方',
  IN_OVERLAP_BUT_FIRST_GRANT_PRIORITY: '虽在交集内，但属先授予方，按约定优先继续',
  OUTSIDE_MUTUAL_EXCLUSIVE_OVERLAP: '不在两份独占期交集内',
  TERRITORY_DISJOINT: '使用地域不重合',
  NOT_BOTH_EXCLUSIVE: '并非两份独占许可同时冲突',
  EXCLUSIVE_WINDOWS_DO_NOT_OVERLAP: '独占期不重合',
  OUTSIDE_EXHIBITION_WINDOW: '超出普通放映权期限',
  DIFFERENT_CUT: '回执订正为不同剪辑版，同版基础消灭',
  EXCLUSIVITY_SHORTENED_BEFORE_EVENING: '独占期已缩短到晚场前',
};
const reason = (code) => REASON_TEXT[code] || code || '—';

function setNotice(type, html) {
  $('#action-result').innerHTML = `<div class="notice ${type}">${html}</div>`;
}

async function loadOverview() {
  const { body } = await api('/api/overview');
  $('#counts').innerHTML = `
    <div class="count"><b>${body.counts.catalogA}</b><span>甲馆目录</span></div>
    <div class="count"><b>${body.counts.catalogB}</b><span>乙馆目录</span></div>
    <div class="count"><b>${body.counts.deskReleases}</b><span>排映台发布包</span></div>
    <div class="count"><b>${body.counts.workOrders}</b><span>排映工单</span></div>
    <div class="count"><b>${body.counts.corrections}</b><span>订正/合同修订</span></div>
    <div class="count"><b>${body.counts.activeSessions}</b><span>活动一次性会话</span></div>
  `;
  $('#events').innerHTML = body.events.slice().reverse().map((e) => `
    <div class="event"><time>${dayTime(e.at)}</time><b>${esc(e.scope)}</b> · ${esc(e.action)}${e.detail?.woId ? ` · <code>${esc(e.detail.woId)}</code>` : ''}${e.detail?.pairId ? ` · <code>${esc(e.detail.pairId)}</code>` : ''}</div>
  `).join('');
}

async function loadTab(tab = activeTab) {
  activeTab = tab;
  document.querySelectorAll('.tab').forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === tab));
  exportLink.href = tab === 'ticketing' ? '/api/ticketing/export' : `/api/export/${tab}`;
  const titles = {
    desk: '联合排映台：只见确认同版作品、公开片段、最小放映字段和工单',
    'archive-a': '东屿资料馆：本馆原册、完整合同与电子放映单',
    'archive-b': '西潮影像馆：本馆原册、完整合同与电子放映单',
    trust: '本地卖方回执/一次性会话岗：可见封签与订正，不见两馆放映单',
    governance: '岗位导出矩阵与凭案号单独复查结果',
    ticketing: '本馆票务：停映替代资格、无记名补看凭条与按号核销追查',
  };
  viewTitle.textContent = titles[tab];
  roleView.innerHTML = '<p class="muted">正在读取本岗导出视图…</p>';
  if (tab === 'ticketing') return loadTicketing();
  const { body } = await api(`/api/role/${tab}`);
  roleCache.set(tab, body);
  if (tab === 'desk') roleView.innerHTML = renderDesk(body);
  if (tab === 'archive-a' || tab === 'archive-b') roleView.innerHTML = renderArchive(body);
  if (tab === 'trust') roleView.innerHTML = renderTrust(body);
  if (tab === 'governance') roleView.innerHTML = renderGovernance(body);
  if (tab === 'archive-a' || tab === 'archive-b') bindArchiveImport(tab);
}

function bindArchiveImport(tab) {
  const side = tab === 'archive-a' ? 'a' : 'b';
  const message = $('#import-message');
  $('#catalog-file')?.addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const catalog = JSON.parse(await file.text());
      const { body } = await api(`/api/archives/${side}/import-catalog`, { method: 'POST', body: { catalog } });
      roleCache.set(tab, body);
      roleView.innerHTML = renderArchive(body);
      bindArchiveImport(tab);
      message.textContent = `已从 ${file.name} 导入 ${body.originalCatalog.length} 行。`;
    } catch (error) {
      if (message) message.textContent = `导入失败：${error.message}`;
    }
  });
  $('#catalog-sample')?.addEventListener('click', async () => {
    const { body } = await api(`/api/archives/${side}/import-sample`, { method: 'POST' });
    roleCache.set(tab, body);
    roleView.innerHTML = renderArchive(body);
    bindArchiveImport(tab);
    const msg = $('#import-message');
    if (msg) msg.textContent = '内置样例目录已重新导入本岗。';
    loadOverview();
  });
}

function decisionTable(decisions) {
  if (!decisions?.length) return '<p class="muted">本轮没有可核查的放映场。</p>';
  return `
    <div class="table-wrap"><table>
      <thead><tr><th>放映场</th><th>馆别</th><th>时间</th><th>已售</th><th>双重独占交集</th><th>顺位</th><th>结论</th><th>规则原因</th></tr></thead>
      <tbody>${decisions.map((d) => `
        <tr>
          <td><code>${esc(d.screeningId)}</code><div class="muted">${esc(d.sheetId || '')}</div></td>
          <td>${d.archive === 'a' ? '东屿' : d.archive === 'b' ? '西潮' : '—'}</td>
          <td>${dayTime(d.start)}–${new Date(d.end).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit' })}</td>
          <td class="num">${d.sold ?? '—'}</td>
          <td>${d.inMutualExclusiveOverlap === true ? badge('PAUSE') : d.inMutualExclusiveOverlap === false ? badge('PLAYABLE') : '—'}</td>
          <td>${d.priority === 'FIRST_GRANT' ? '先授予' : d.priority === 'LATER_GRANT' ? '后授予' : '—'}</td>
          <td>${badge(d.decision)}</td>
          <td>${esc(reason(d.reasonCode))}</td>
        </tr>`).join('')}
      </tbody>
    </table></div>`;
}

function renderDesk(d) {
  const wos = d.workOrders.slice().reverse();
  return `
    <div class="notice info"><b>排映台受案规则：</b>${esc(d.protocol.collisionRule)} ${esc(d.protocol.priorityRule)}</div>

    <h3 class="section-title">必须处理的工单（${wos.length}）</h3>
    ${wos.map((wo) => `
      <section class="wo">
        <div class="wo-head">
          <h4>${esc(wo.id)}</h4>
          ${badge(wo.status)}
          <span class="muted">发布包 <code>${esc(wo.releaseId)}</code> · 复办 ${wo.rounds.length} 轮</span>
        </div>
        <p>${esc(wo.currentSummary || '')}</p>
        <div class="pill-row">${(wo.targetScreeningIds || []).map((id) => `<span class="badge pause">暂停 ${esc(id)}</span>`).join('') || '<span class="badge ok">当前无暂停场次</span>'}</div>
        ${wo.rounds.slice().reverse().map((r) => `
          <div class="round">
            <h5>第 ${r.round} 轮 · ${esc(r.trigger || '核查')} · ${dt(r.at)}</h5>
            ${r.reason ? `<p class="muted">${esc(r.reason)}</p>` : ''}
            ${r.evaluation?.exclusiveOverlap ? `<p class="muted">双重独占交集：${dt(r.evaluation.exclusiveOverlap.start)} 至 ${dt(r.evaluation.exclusiveOverlap.end)}</p>` : ''}
            ${decisionTable(r.evaluation?.screeningDecisions || r.screeningDecisions)}
          </div>`).join('')}
      </section>
    `).join('')}

    <h3 class="section-title">已接收的同版发布包（${d.confirmedReleases.length}）</h3>
    <div class="grid-2">
      ${d.confirmedReleases.map((r) => `
        <article class="item-card">
          <h4>${esc(r.agreedTitle || r.releaseId)}</h4>
          <div class="pill-row">${badge(r.status)}<span class="badge neutral">见证 ${esc(r.witnessId)}</span></div>
          <p class="muted">发布包 <code>${esc(r.releaseId)}</code>；不含未命中的近似名目录。</p>
          <dl class="kv">
            ${r.publicFragments.map((f) => `
              <dt>${f.archive === 'a' ? '甲馆片段' : '乙馆片段'}</dt>
              <dd><code>${esc(f.licenseId)}</code><br>${esc(f.territoryName)}<br>独占：${dt(f.exclusiveStart)} → ${dt(f.exclusiveEnd)}<br><span class="muted">${esc(f.allowedPublicText)}</span></dd>
            `).join('')}
          </dl>
        </article>`).join('')}
    </div>

    <h3 class="section-title">最小放映字段（${d.minimizedScreeningSubmissions.length}）</h3>
    <div class="table-wrap"><table>
      <thead><tr><th>放映场</th><th>发布包</th><th>馆别</th><th>放映单</th><th>开始</th><th>结束</th><th>已售</th></tr></thead>
      <tbody>${d.minimizedScreeningSubmissions.map((s) => `
        <tr><td><code>${esc(s.screeningId)}</code></td><td><code>${esc(s.releaseId)}</code></td><td>${s.archive === 'a' ? '东屿' : '西潮'}</td><td><code>${esc(s.sheetId)}</code></td><td>${dt(s.start)}</td><td>${dt(s.end)}</td><td class="num">${s.sold}</td></tr>
      `).join('')}</tbody>
    </table></div>
  `;
}

function renderArchive(d) {
  const side = d.post === 'archive-a' ? 'a' : 'b';
  return `
    <div class="notice ok"><b>${esc(d.postName)}本地导出：</b>本岗可导出自己的原目录、完整合同和放映单；系统投影不包含对馆目录。</div>
    <div class="import-bar">
      <label class="button small">分别导入：选择本馆目录 JSON
        <input id="catalog-file" type="file" accept="application/json,.json" hidden />
      </label>
      <button class="small" id="catalog-sample">重新导入内置${side === 'a' ? '甲' : '乙'}馆样例目录</button>
      <span id="import-message" class="muted">导入只写入本岗原册，不会发送给排映台。</span>
    </div>

    <h3 class="section-title">原目录与当前回执</h3>
    <div class="table-wrap"><table>
      <thead><tr><th>本馆目录号</th><th>作品</th><th>别名</th><th>当前回执</th></tr></thead>
      <tbody>${d.originalCatalog.map((c) => `
        <tr><td><code>${esc(c.id)}</code></td><td><b>${esc(c.title)}</b></td><td>${(c.aliases || []).map(esc).join('<br>') || '—'}</td><td><code>${esc(c.receiptId)}</code></td></tr>
      `).join('')}</tbody>
    </table></div>

    <h3 class="section-title">本馆回执（持执文本不含内部版次封签）</h3>
    <div class="table-wrap"><table>
      <thead><tr><th>回执号</th><th>别名</th><th>状态</th><th>被哪张订正回执替代</th><th>说明</th></tr></thead>
      <tbody>${d.ownReceipts.map((r) => `
        <tr><td><code>${esc(r.id)}</code></td><td>${esc(r.alias)}</td><td>${badge(r.status)}</td><td>${r.supersededBy ? `<code>${esc(r.supersededBy)}</code>` : '—'}</td><td class="muted">${esc(r.statement)}</td></tr>
      `).join('')}</tbody>
    </table></div>

    <h3 class="section-title">完整许可合同（仅本馆可单独导出）</h3>
    <div class="grid-2">
      ${d.originalLicenses.map((l) => `
        <article class="item-card">
          <h4><code>${esc(l.id)}</code></h4>
          <dl class="kv">
            <dt>地域</dt><dd>${esc(l.territoryName)} (<code>${esc(l.territoryId)}</code>)</dd>
            <dt>放映权</dt><dd>${dt(l.exhibitionStart)} → ${dt(l.exhibitionEnd)}</dd>
            <dt>独占期</dt><dd>${l.exclusive ? `${dt(l.exclusiveStart)} → ${dt(l.exclusiveEnd)}` : '非独占'}</dd>
            <dt>授予时间</dt><dd>${dt(l.grantedAt)}</dd>
            <dt>私有费用</dt><dd><b>${esc(l.feePrivate)}</b></dd>
            <dt>内部备注</dt><dd>${esc(l.internalNote)}</dd>
            <dt>准许公开</dt><dd class="muted">${esc(l.publicText)}</dd>
          </dl>
        </article>`).join('')}
    </div>

    <h3 class="section-title">本地电子放映单</h3>
    <div class="table-wrap"><table>
      <thead><tr><th>放映单号</th><th>场次号</th><th>节目</th><th>影厅</th><th>时间</th><th>售票/容量</th><th>状态</th><th>排映台工单</th></tr></thead>
      <tbody>${d.electronicScreeningSheets.map((s) => `
        <tr>
          <td><code>${esc(s.sheetId)}</code></td>
          <td><code>${esc(s.id)}</code></td>
          <td><code>${esc(s.workKey)}</code></td>
          <td>${esc(s.hall)}</td>
          <td>${dayTime(s.start)}–${new Date(s.end).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit' })}</td>
          <td class="num">${s.sold}/${s.capacity}</td>
          <td>${badge(s.holdStatus)}</td>
          <td>${s.deskWorkOrderId ? `<code>${esc(s.deskWorkOrderId)}</code>` : '—'}</td>
        </tr>`).join('')}
      </tbody>
    </table></div>

    <h3 class="section-title">本馆比对确认记录</h3>
    ${d.ownConfirmations.length ? `<div class="table-wrap"><table><tbody>${d.ownConfirmations.map((c) => `
      <tr><td>${dt(c.confirmedAt || c.acknowledgedAt)}</td><td><code>${esc(c.pairId)}</code></td><td>${esc(c.result)}</td><td class="muted">${esc(c.sessionPurpose || '')}</td></tr>
    `).join('')}</tbody></table></div>` : '<p class="muted">暂无。</p>'}
  `;
}

function renderTrust(d) {
  return `
    <div class="notice ${d.activeOneTimeSessions.length ? 'warn' : 'ok'}">
      ${d.activeOneTimeSessions.length ? '仍有活动会话；散会前可看到一次性句柄。' : '当前无活动会话：一次性 session、提交句柄和目录行映射已删除。'}
    </div>

    <h3 class="section-title">回执台账（受托岗可见内部版次封签；持回执的馆方导出不可见）</h3>
    <div class="table-wrap"><table>
      <thead><tr><th>回执号</th><th>馆别</th><th>别名</th><th>内部封签</th><th>状态</th><th>订正单</th></tr></thead>
      <tbody>${d.receiptLedgerIncludingInternalLock.map((r) => `
        <tr><td><code>${esc(r.id)}</code></td><td>${r.archive === 'a' ? '东屿' : '西潮'}</td><td>${esc(r.alias)}</td><td><code>${esc(r.lock)}</code></td><td>${badge(r.status)}</td><td>${r.correctionOrderId ? `<code>${esc(r.correctionOrderId)}</code>` : '—'}</td></tr>
      `).join('')}</tbody>
    </table></div>

    <h3 class="section-title">同版见证</h3>
    <div class="table-wrap"><table>
      <thead><tr><th>见证号</th><th>节目键</th><th>状态</th><th>签发时间</th><th>说明</th></tr></thead>
      <tbody>${d.issuedWitnesses.map((w) => `
        <tr><td><code>${esc(w.id)}</code></td><td><code>${esc(w.workKey)}</code></td><td>${badge(w.status)}</td><td>${dt(w.issuedAt)}</td><td class="muted">${esc(w.statement)}${w.supersededByCorrection ? ` 已由 <code>${esc(w.supersededByCorrection)}</code> 替代。` : ''}</td></tr>
      `).join('')}</tbody>
    </table></div>

    <h3 class="section-title">改名/合同订正台账</h3>
    ${d.correctionLedger.length ? d.correctionLedger.map((c) => `
      <article class="item-card"><h4><code>${esc(c.id)}</code> · ${esc(c.type)}</h4><p class="muted">${esc(c.reason || c.note || '')}</p><pre class="pre">${esc(JSON.stringify(c, null, 2))}</pre></article>
    `).join('') : '<p class="muted">暂无订正。</p>'}
  `;
}

function renderGovernance(d) {
  return `
    <div class="notice info"><b>${esc(d.choice)}</b><br>${esc(d.rejectedAlternative)}</div>
    ${aloneResult ? `
      <div class="notice ${aloneResult.ok ? 'ok' : 'warn'}">
        <b>凭案号单独复算结果：</b><code>${esc(aloneResult.body.caseNumber)}</code><br>
        ${esc(aloneResult.body.reason)}
      </div>` : ''}
    <h3 class="section-title">各岗位最终可单独导出的资料</h3>
    <div class="matrix">
      ${d.exportMatrix.map((row) => `
        <article class="item-card">
          <h4>${esc(row.postName)} <code>${esc(row.post)}</code></h4>
          <div class="grid-2">
            <div><b>可以单独导出</b><ul>${row.aloneCanExport.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
            <div><b>不能单独还原</b><ul>${row.aloneCannotReconstruct.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
          </div>
        </article>
      `).join('')}
    </div>
    <h3 class="section-title">命令行导出物</h3>
    <p class="muted">运行 <code>npm test</code> 会在 <code>exports/</code> 生成四岗 JSON、放映单 CSV、导出矩阵和三轮排映台快照。</p>
  `;
}

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => loadTab(btn.dataset.tab));
});

$('#btn-refresh').addEventListener('click', async () => {
  roleCache.clear();
  await Promise.all([loadOverview(), loadTab(activeTab)]);
});

$('#btn-prepare').addEventListener('click', async () => {
  try {
    const { body } = await api('/api/demo/reset-and-prepare', { method: 'POST' });
    setNotice('ok', `已重置并完成初始比对：签发见证 ${body.comparison.closeSummary.issuedWitnessIds.join('、')}；排映台生成 ${body.adjudications.length} 份核查结果。`);
    roleCache.clear();
    await Promise.all([loadOverview(), loadTab(activeTab)]);
  } catch (e) {
    setNotice('danger', esc(e.message));
  }
});

$('#btn-cut').addEventListener('click', async () => {
  try {
    const { body } = await api('/api/demo/correct-cut-and-replay', { method: 'POST' });
    setNotice('ok', `订正单 <code>${body.correction.id}</code> 已把回执改为 <code>${body.correction.newLock}</code>；新一次性会话无同版见证，原工单 <code>${body.workOrder.id}</code> 第 ${body.workOrder.rounds.length} 轮复办为 <b>${body.workOrder.status}</b>，原暂停场已解除。`);
    roleCache.clear();
    await Promise.all([loadOverview(), loadTab('desk')]);
    document.querySelector('.tab[data-tab="desk"]').click();
  } catch (e) {
    setNotice('danger', `${esc(e.message)}。请先点击“重置并跑初始比对/排映”。`);
  }
});

$('#btn-shorten').addEventListener('click', async () => {
  try {
    const { body } = await api('/api/demo/shorten-sp-and-replay', { method: 'POST' });
    const decisions = body.workOrder.rounds.at(-1).evaluation.screeningDecisions;
    const pm = decisions.find((d) => d.screeningId === 'SCR-A-SP-PM');
    const eve = decisions.find((d) => d.screeningId === 'SCR-A-SP-EVE');
    setNotice('ok', `合同修订 <code>${body.amendment.id}</code> 后复办 <code>${body.workOrder.id}</code>：下午场 <b>${badge(pm.decision)}</b>，晚场 <b>${badge(eve.decision)}</b>。`);
    roleCache.clear();
    await Promise.all([loadOverview(), loadTab('desk')]);
    document.querySelector('.tab[data-tab="desk"]').click();
  } catch (e) {
    setNotice('danger', `${esc(e.message)}。请先点击“重置并跑初始比对/排映”。`);
  }
});

$('#btn-alone').addEventListener('click', async () => {
  const result = await api('/api/work-orders/WO-HB-1212/recheck-alone', { method: 'POST' });
  aloneResult = result;
  await loadTab('governance');
  setNotice('warn', '接口返回 <code>409 NEEDS_BOTH_PARTIES</code>：可凭案号读旧卷，但不能仅凭案号重算同版；方案 B 必须两馆再次配合。');
});

// —— 补看票务 / 无记名替代凭条 ——
const TK_STATUS_META = {
  STOPPED: ['停映', 'pause'],
  RESUMED: ['原场已恢复', 'ok'],
  CANCELLED: ['已取消', 'pause'],
  OPEN: ['开放', 'play'],
  FULL: ['满员/余位 0', 'pause'],
  CLOSED: ['关闭', 'neutral'],
  ISSUED: ['凭条已签发待核销', 'pending'],
  REDEEMED: ['已核销', 'ok'],
  VOID: ['已作废', 'neutral'],
  ELIGIBLE: ['资格已核验', 'active'],
  ACCEPTED_PARTIAL: ['已早先承兑部分', 'pending'],
  VOUCHER_ISSUED: ['凭条已签发', 'pending'],
  SETTLED: ['已结清', 'ok'],
  ORIGINAL_FULFILLED: ['原场已兑', 'ok'],
  WAITING: ['等候分配', 'warn'],
  ALLOCATED: ['已分配', 'ok'],
};
function tkBadge(status) {
  const [label, cls] = TK_STATUS_META[status] || [status || '—', 'neutral'];
  return `<span class="badge ${cls}">${esc(label)}</span>`;
}

function renderTicketing(d) {
  const o = d.originalSession;
  const sales = o.soldCategories;
  const sessions = d.makeupDesk.sessions;
  const vouchers = d.instruments.vouchers;
  const terms = d.makeupDesk.interchangeTerms;
  const late = d.makeupDesk.latecomerQueue;
  const recOk = d.reconcile.ok;
  return `
    <div class="notice info"><b>${esc(d.answer.question)}</b><br>
      答案：观众凭原场号 <code>${esc(d.answer.originalScreeningId)}</code> 核验“替代资格”后，领取
      <b>《${esc(d.answer.answerLabel)}》</b>（<code>BV-*</code>，无记名、可实际核销的 <code>HX-*</code> 回执）；
      替代权益核销与原票可用份额按票号 <code>T-B-HB-####</code> 双轨追查。</div>

    <div class="tk-action-bar">
      <button class="small primary" id="tk-demo-two">运行两种日常处理（状态-only / 余位-only 隔离演示）</button>
      <button class="small" id="tk-demo-narrative">运行完整叙事场景（两条选择路径+分配）</button>
      <button class="small" id="tk-status-resume">① 仅改原场状态为已恢复</button>
      <button class="small" id="tk-seats-zero">② 仅把紧接新场余位改为 0</button>
      <button class="small" id="tk-reset">重置票务种子</button>
    </div>
    <div id="tk-result"></div>

    <h3 class="section-title">停映原场与本场已售类别（真实票台账）</h3>
    <div class="grid-2">
      <article class="item-card">
        <h4><code>${esc(o.screeningId)}</code> · ${esc(o.hall)}</h4>
        <div class="pill-row">${tkBadge(o.status)}<span class="badge neutral">工单 ${esc(o.workOrderId)}</span>
          <span class="badge ${sales.ledgerMatchesSheetSold ? 'ok' : 'pause'}">台账 ${sales.ledgerTotal}=放映单 ${sales.sheetSold}</span></div>
        <p class="muted">${dayTime(o.start)}–${new Date(o.end).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit' })}；
          通知批次 <code>${esc(o.notifiedBatch?.id || '')}</code> 已通知 ${o.notifiedBatch?.ticketCount ?? '—'} 张（只存票号，不存个人信息）。</p>
        <div class="table-wrap"><table>
          <thead><tr><th>票类</th><th>已售</th><th>停映前真实兑票</th><th>仍有可用份额</th></tr></thead>
          <tbody>
            <tr><td>普通场票 REGULAR</td><td class="num">${sales.REGULAR.sold}</td><td class="num">${sales.REGULAR.originalRedeemed}</td><td class="num">${sales.REGULAR.eligibleTickets}</td></tr>
            <tr><td>陪看场票 COMPANION</td><td class="num">${sales.COMPANION.sold}</td><td class="num">${sales.COMPANION.originalRedeemed}</td><td class="num">${sales.COMPANION.eligibleTickets}</td></tr>
          </tbody>
        </table></div>
        <p class="muted">有效变更链长度 ${o.changeChainLength}（含 WO-HB-1212 真实暂停轮、停映、通知、票务变更）；可在下方按号追查查看全链。</p>
      </article>

      <article class="item-card">
        <h4>补看处三项必备能力</h4>
        <ul class="tk-checklist">
          <li><b>独立陪看接待能力：</b>${d.makeupDesk.independentCompanionReception ? '已具备（MK-CMP-1213 独立接待台/陪看岗，可单独签到核销陪看段）' : '缺失'}</li>
          <li><b>票类互换条款：</b>${terms.length} 个版本条款（同类别改补看、普通↔陪看互换、陪看段单次履行），每条凭条记录条款版本。</li>
          <li><b>真实空位：</b>余位由容量−直售−凭条预留/占用逐笔台账维护，签发预留、核销转占用、作废释放，不超卖。</li>
        </ul>
        <div class="notice ${recOk ? 'ok' : 'danger'}">全局对账：${recOk ? '8 项不变量全部通过' : '存在失败'}（份额守恒/座位台账/陪看段单次/隐私边界等）。</div>
      </article>
    </div>

    <h3 class="section-title">补看场与真实余位</h3>
    <div class="table-wrap"><table>
      <thead><tr><th>补看场</th><th>类别</th><th>时间</th><th>厅/能力</th><th>容量</th><th>直售</th><th>凭条预留</th><th>已核销占用</th><th>真实余位</th><th>状态</th></tr></thead>
      <tbody>${sessions.map((s) => `
        <tr>
          <td><code>${esc(s.id)}</code><div class="muted">${esc(s.name)}</div></td>
          <td>${s.kindLabel}</td>
          <td>${dayTime(s.start)}</td>
          <td>${esc(s.hall)}${s.companionReception ? `<div class="muted">独立陪看接待：${esc(s.companionReception.station)}</div>` : ''}</td>
          <td class="num">${s.capacity}</td>
          <td class="num">${s.directSold}</td>
          <td class="num">${s.reservedVouchers}</td>
          <td class="num">${s.occupiedVouchers}</td>
          <td class="num"><b>${s.remainingSeats}</b></td>
          <td>${tkBadge(s.status)}</td>
        </tr>`).join('')}
      </tbody>
    </table></div>

    <h3 class="section-title">票类互换条款（明确范围）</h3>
    <div class="grid-2">${terms.map((t) => `
      <article class="item-card">
        <h4><code>${esc(t.id)}</code> <span class="muted">${esc(t.version)}</span></h4>
        <p>${esc(t.name)}</p>
        <p class="muted">${esc(t.scopeText)}</p>
        <div class="pill-row">${t.allows.map((a) => `<span class="badge neutral">${esc(a.fromCategory)}/${esc(a.segmentKind)} → ${esc(a.toKind)}</span>`).join('')}</div>
      </article>`).join('')}
    </div>

    <h3 class="section-title">无记名替代凭条与核销（按号追查）</h3>
    <div class="table-wrap"><table>
      <thead><tr><th>凭条号</th><th>状态</th><th>关联原票</th><th>范围</th><th>条款</th><th>核销回执/座位</th></tr></thead>
      <tbody>${vouchers.map((v) => `
        <tr>
          <td><code>${esc(v.voucherNo)}</code><div class="muted">无记名 bearer</div></td>
          <td>${tkBadge(v.status)}</td>
          <td><code>${esc(v.originalTicketNo)}</code></td>
          <td>${esc(v.scope.sessionId)} · ${esc(v.scope.segmentKind)}<div class="muted">${esc(v.scope.explicitScope)}</div></td>
          <td><code>${esc(v.termsId)}</code><div class="muted">${esc(v.termsVersion)}</div></td>
          <td>${v.redemption ? `<code>${esc(v.redemption.receiptNo)}</code><div class="muted">${dayTime(v.redemption.redeemedAt)} · 座 ${esc(v.redemption.seatNo)} · ${esc(v.redemption.gate)}</div>` : '—'}</td>
        </tr>`).join('')}
      </tbody>
    </table></div>

    <h3 class="section-title">后到者队列（已通知者优先，后到 FIFO）</h3>
    <div class="table-wrap"><table>
      <thead><tr><th>请求号</th><th>到场时间</th><th>类别</th><th>原票号</th><th>状态</th><th>分配凭条</th></tr></thead>
      <tbody>${late.map((l) => `
        <tr><td><code>${esc(l.requestNo)}</code></td><td>${dayTime(l.arrivedAt)}</td><td>${l.category === 'COMPANION' ? '陪看' : '普通'}</td>
        <td><code>${esc(l.ticketNo || '无原票')}</code></td><td>${tkBadge(l.status)}</td><td>${l.allocatedVoucherNo ? `<code>${esc(l.allocatedVoucherNo)}</code>` : '—'}</td></tr>`).join('')}
      </tbody>
    </table></div>

    <h3 class="section-title">按号追查（原票 T-* / 资格 AQ-* / 凭条 BV-* / 回执 HX-* / 后到 LC-*）</h3>
    <form id="tk-trace-form" class="tk-trace-bar">
      <input id="tk-trace-input" type="text" placeholder="例如 T-B-HB-0001 或 BV-0001" value="T-B-HB-0001" />
      <button class="small primary" type="submit">追查</button>
      <button class="small" type="button" data-trace="BV-0001">查 BV-0001</button>
      <button class="small" type="button" data-trace="HX-0001">查 HX-0001</button>
      <button class="small" type="button" data-trace="LC-20261212-01">查后到 LC-01</button>
    </form>
    <div id="tk-trace-result"></div>

    <h3 class="section-title">分配政策与两类人如何分配</h3>
    <article class="item-card">
      <ul class="tk-checklist">${d.makeupDesk.allocationPolicy.rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      <p class="muted">优先级：${d.makeupDesk.allocationPolicy.priorityOrder.map(esc).join(' → ')}</p>
    </article>
  `;
}

function renderTrace(t) {
  const head = `<div class="notice info"><b>追查 ${esc(t.query)}</b> · 类型 ${esc(t.kind)} · 答案：${esc(t.answer?.answerLabel || '无记名替代补看凭条')}</div>`;
  let body = '';
  if (t.kind === 'ORIGINAL_TICKET') {
    body = `
      <div class="grid-2">
        <article class="item-card"><h4>原票份额双轨账</h4>
          <dl class="kv">
            <dt>票号/座位/类别</dt><dd><code>${esc(t.ticket.ticketNo)}</code> · ${esc(t.ticket.seatNo)} · ${esc(t.ticket.category)}</dd>
            <dt>原票可用份额</dt><dd>${t.shareAccount.availableOriginalShares}</dd>
            <dt>冻结份额（早先承兑）</dt><dd>${t.shareAccount.frozenShares}</dd>
            <dt>已转化替代份额（凭条已核销）</dt><dd>${t.shareAccount.convertedAlternativeShares}</dd>
            <dt>原服务已兑份额</dt><dd>${t.shareAccount.redeemedOriginalShares}</dd>
          </dl>
          <pre class="pre">${esc(JSON.stringify(t.shareAccount.segments, null, 2))}</pre>
          <p class="${t.reconciliation.ok ? 'muted' : ''}">段-凭条对账：${t.reconciliation.ok ? 'OK' : esc(t.reconciliation.problems.join('；'))}</p>
        </article>
        <article class="item-card"><h4>关联资格与凭条</h4>
          <p>资格：${t.qualifications.map((q) => `<code>${esc(q.qualificationId)}</code> ${tkBadge(q.status)}`).join('；') || '无'}</p>
          <p>凭条：${t.vouchers.map((v) => `<code>${esc(v.voucherNo)}</code> ${tkBadge(v.status)}${v.redemption ? ` → <code>${esc(v.redemption.receiptNo)}</code>` : ''}`).join('；') || '无'}</p>
          <h5>有效变更链（最近 24 步）</h5>
          <pre class="pre">${esc(t.changeChain.map((c) => `${c.at || ''} ${c.kind} ${c.ref || ''} ${c.reasonCode || c.to || ''}`).join('\n'))}</pre>
        </article>
      </div>`;
  } else if (t.kind === 'BEARER_VOUCHER') {
    body = `<article class="item-card"><pre class="pre">${esc(JSON.stringify(t.voucher, null, 2))}</pre>
      <p>可核销状态：${t.voucher.status === 'ISSUED' ? '可在补看场核销（真实座位已预留）' : t.voucher.status}</p>
      ${t.receipt ? `<div class="notice ok">核销回执：<code>${esc(t.receipt.receiptNo)}</code> 座位 ${esc(t.receipt.seatNo)} @ ${esc(t.receipt.sessionId)}</div>` : ''}</article>`;
  } else if (t.kind === 'REDEMPTION_RECEIPT') {
    body = `<article class="item-card"><pre class="pre">${esc(JSON.stringify(t.receipt, null, 2))}</pre></article>`;
  } else if (t.kind === 'LATECOMER_REQUEST') {
    body = `<article class="item-card"><pre class="pre">${esc(JSON.stringify(t.latecomer, null, 2))}</pre></article>`;
  } else {
    body = `<article class="item-card"><pre class="pre">${esc(JSON.stringify(t, null, 2))}</pre></article>`;
  }
  return head + body;
}

async function loadTicketing(noticeHtml = '') {
  const { body } = await api('/api/ticketing/desk');
  roleView.innerHTML = renderTicketing(body);
  bindTicketing();
  const result = $('#tk-result');
  if (result && noticeHtml) result.innerHTML = noticeHtml;
}

function tkNotice(type, html) {
  return `<div class="notice ${type}">${html}</div>`;
}

function bindTicketing() {
  const result = $('#tk-result');
  const show = (type, html) => { if (result) result.innerHTML = tkNotice(type, html); };

  $('#tk-demo-two')?.addEventListener('click', async () => {
    try {
      show('info', '正在用两个隔离实例跑“状态-only / 余位-only”…');
      const { body } = await api('/api/ticketing/demo/two-treatments', { method: 'POST' });
      const s = body.statusOnlyPath;
      const c = body.seatsOnlyPath;
      show(body.distinction.verified ? 'ok' : 'danger', `
        <b>两种日常处理已区分（verified=${body.distinction.verified}）：</b>
        <div class="grid-2" style="margin-top:8px">
          <article class="item-card"><h4>① 仅改状态</h4><p>→ <b>${esc(s.dailyAfter.headline)}</b></p>
            <p class="muted">${esc(s.dailyAfter.primaryTitle)}</p>
            <p class="muted">余位未触碰：MK-IMM-1212 remaining=${s.isolation.mkImmRemainingSeatsAfterStatusOnlyChange}（基线 9）</p></article>
          <article class="item-card"><h4>② 仅改剩余位</h4><p>→ <b>${esc(c.dailyAfter.immediate.code)}</b>（headline=${esc(c.dailyAfter.headline)}）</p>
            <p class="muted">${esc(c.dailyAfter.primaryTitle)}</p>
            <p class="muted">状态未触碰：原场=${esc(c.isolation.originalStatusAfterSeatOnlyChange)}，新场=${esc(c.isolation.immediateSessionStatusAfterSeatOnlyChange)}</p></article>
        </div>`);
    } catch (e) { show('danger', `演示失败：${esc(e.message)}`); }
  });

  $('#tk-demo-narrative')?.addEventListener('click', async () => {
    try {
      show('info', '正在运行完整叙事场景（含断言）…');
      const { body } = await api('/api/ticketing/demo/narrative', { method: 'POST' });
      show('ok', `<b>叙事场景 ${body.timeline.length} 个阶段全部通过。</b><ul>${body.timeline.map((t) => `<li><code>${esc(t.stage)}</code> — ${esc(t.summary)}</li>`).join('')}</ul>`);
    } catch (e) { show('danger', `场景失败：${esc(e.message)}`); }
  });

  $('#tk-status-resume')?.addEventListener('click', async () => {
    try {
      await api('/api/ticketing/sessions/SCR-B-HB/status', { method: 'POST', body: { status: 'RESUMED', reason: '控制台日常操作：先仅改场次状态' } });
      await loadTicketing(tkNotice('ok', '已<b>仅</b>把原场 SCR-B-HB 状态改为 RESUMED（未改任何余位）；日常入口现在产出 <code>ORIGINAL_RESUME_RECALL</code> 召回处理。'));
    } catch (e) { show('danger', `操作失败：${esc(e.message)}`); }
  });

  $('#tk-seats-zero')?.addEventListener('click', async () => {
    try {
      await api('/api/ticketing/sessions/MK-IMM-1212/remaining-seats', { method: 'POST', body: { remainingSeats: 0, reason: '控制台日常操作：再单改紧接新场剩余位为 0' } });
      await loadTicketing(tkNotice('warn', '已<b>仅</b>把 MK-IMM-1212 剩余位改为 0（场次状态仍 OPEN、原场仍 STOPPED）；紧接新场处理变为 <code>IMMEDIATE_SESSION_FULL_LATE_WAITLIST</code>。'));
    } catch (e) { show('danger', `操作失败：${esc(e.message)}`); }
  });

  $('#tk-reset')?.addEventListener('click', async () => {
    try {
      await api('/api/ticketing/reset', { method: 'POST' });
      await loadTicketing(tkNotice('ok', '票务种子已重置：保留 T-B-HB-0001 合法补看链 BV-0001/HX-0001。'));
    } catch (e) { show('danger', `重置失败：${esc(e.message)}`); }
  });

  const traceForm = $('#tk-trace-form');
  const runTrace = async (num) => {
    const box = $('#tk-trace-result');
    if (!num) return;
    box.innerHTML = '<p class="muted">追查中…</p>';
    try {
      const { body } = await api(`/api/ticketing/trace/${encodeURIComponent(num)}`);
      box.innerHTML = renderTrace(body);
    } catch (e) {
      box.innerHTML = `<div class="notice danger">追查失败：${esc(e.message)}</div>`;
    }
  };
  traceForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    runTrace($('#tk-trace-input').value.trim());
  });
  roleView.querySelectorAll('[data-trace]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('#tk-trace-input').value = btn.dataset.trace;
      runTrace(btn.dataset.trace);
    });
  });
  // 默认展示种子合法票追查。
  runTrace('T-B-HB-0001');
}

(async function init() {
  try {
    await api('/api/demo/reset-and-prepare', { method: 'POST' });
    await Promise.all([loadOverview(), loadTab('desk')]);
    setNotice('info', '已自动载入种子并跑通初始流程。可依次点击上方三个订正/复查按钮。');
  } catch (e) {
    setNotice('danger', `初始化失败：${esc(e.message)}`);
  }
})();

// 供无浏览器的渲染冒烟测试复用（浏览器 <script type="module"> 中导出无害）。
export { renderTicketing, renderTrace };
