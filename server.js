import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { createSystem } from './src/system.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = join(__dirname, 'public');
const system = createSystem();
const port = Number(process.env.PORT || 4318);
const host = process.env.HOST || '127.0.0.1';

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function sendJson(res, status, body, headers = {}) {
  const data = JSON.stringify(body, null, 2);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(data);
}

function sendHtml(res, status, html, headers = {}) {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(html);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function formatCst(iso) {
  if (!iso) return '—';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date(iso));
  const pick = (type) => parts.find((p) => p.type === type)?.value || '';
  return `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')} CST`;
}

function statusLabel(status) {
  return {
    PAUSED: '暂停',
    PLAYABLE: '可放映',
    RELEASED_FROM_HOLD: '解除暂停，可放映',
  }[status] || status;
}

// 首次打开公众节目表只需这一份 HTML：节目、场次、公开说明都已内联，
// 无需再取 JS/CSS/API，保证首次传输体积不高于旧版基线。
function renderPublicPage(publicWorks) {
  const works = publicWorks.works;
  const worksHtml = works.length
    ? works.map((w) => {
      const notes = w.publicNotes.map((n) => `
        <li><span class="tag">${escapeHtml(n.archiveName)} · ${escapeHtml(n.licenseId)}</span>
          ${escapeHtml(n.territoryName ? `${n.territoryName}；` : '')}${escapeHtml(n.text)}</span></li>`).join('');
      const rows = w.screenings.map((s) => `
        <tr>
          <td>${escapeHtml(s.archiveName)}</td>
          <td><b>${escapeHtml(s.screeningId)}</b><div class="mini">放映单 ${escapeHtml(s.sheetId)}</div></td>
          <td>${escapeHtml(formatCst(s.start))}<br><span class="mini">至 ${escapeHtml(formatCst(s.end))}</span></td>
          <td><span class="pill ${s.status === 'PAUSED' ? 'pill-pause' : 'pill-play'}">${escapeHtml(statusLabel(s.status))}</span></td>
        </tr>`).join('');
      return `
        <article class="work" id="work-${escapeHtml(w.workKey)}" data-release="${escapeHtml(w.releaseId)}" data-witness="${escapeHtml(w.witnessId)}">
          <header>
            <h2>${escapeHtml(w.title)}</h2>
            <div class="meta">
              <span>发布包 <code>${escapeHtml(w.releaseId)}</code></span>
              <span>同版见证 <code>${escapeHtml(w.witnessId)}</code></span>
              <span>确认于 ${escapeHtml(formatCst(w.confirmedAt))}</span>
            </div>
          </header>
          <h3>场次</h3>
          <table><thead><tr><th>馆别</th><th>场次</th><th>时间</th><th>状态</th></tr></thead>
            <tbody>${rows}</tbody></table>
          <h3>公开说明</h3>
          <ul class="notes">${notes}</ul>
        </article>`;
    }).join('')
    : '<p class="empty">当前没有已获准公开的场次。</p>';

  const withdrawn = '<p class="withdrawn">只展示当前有效版本；已撤回的场次与发布包不出现在本页。</p>';

  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>两馆联合公开排映</title>
    <style>
      :root { color-scheme: light; }
      * { box-sizing: border-box; }
      body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; color: #1f2933; background: #f4f1ea; }
      .bar { padding: 22px 30px; background: #fffdf8; border-bottom: 1px solid #ddd6c8; }
      .kicker { margin: 0 0 4px; color: #1f5f5b; font-weight: 800; font-size: 12px; letter-spacing: .08em; }
      h1 { margin: 0; font-size: 26px; }
      .lead { margin: 8px 0 0; color: #667085; font-size: 14px; }
      main { padding: 22px 30px 48px; display: grid; gap: 16px; max-width: 1000px; }
      .work { background: #fffdf8; border: 1px solid #ddd6c8; border-radius: 16px; padding: 18px 20px; box-shadow: 0 12px 30px rgba(60,48,28,.06); }
      .work h2 { margin: 0 0 6px; color: #1f5f5b; }
      .work h3 { margin: 16px 0 8px; font-size: 14px; }
      .meta { display: flex; flex-wrap: wrap; gap: 12px; color: #667085; font-size: 12px; }
      code { font-family: ui-monospace, Menlo, Consolas, monospace; background: #f0ece2; padding: .1rem .3rem; border-radius: 4px; font-size: .92em; }
      table { width: 100%; border-collapse: collapse; font-size: 13px; background: #fff; border: 1px solid #ddd6c8; border-radius: 10px; overflow: hidden; }
      th, td { text-align: left; padding: 9px 11px; border-bottom: 1px solid #eee7da; vertical-align: top; }
      th { background: #f6f2e9; font-size: 12px; color: #475467; }
      tr:last-child td { border-bottom: none; }
      .mini { color: #667085; font-size: 12px; }
      .pill { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 800; }
      .pill-play { background: #dcfae6; color: #067647; }
      .pill-pause { background: #fee4e2; color: #b42318; }
      .notes { margin: 0; padding-left: 18px; display: grid; gap: 7px; font-size: 13px; line-height: 1.55; }
      .tag { color: #1f5f5b; font-weight: 700; }
      .empty, .withdrawn { color: #667085; font-size: 13px; line-height: 1.6; }
    </style>
  </head>
  <body>
    <div class="bar">
      <p class="kicker">公开岗位 · 只读</p>
      <h1>两馆联合公开排映</h1>
      <p class="lead">仅展示已获准公开的同版节目、场次与公开说明；未公开备注和已撤回场次不在本页出现。</p>
    </div>
    <main id="public-board" data-post="public" data-works="${works.length}">
      ${withdrawn}
      ${worksHtml}
    </main>
  </body>
</html>`;
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function serveStatic(req, res, pathname) {
  // 根路径不再默认载入访客不可见的值班面板；公开岗位与值班岗位各自独立入口。
  if (pathname === '/') {
    res.writeHead(302, { location: '/public', 'cache-control': 'no-store' });
    return res.end();
  }
  let relative = pathname.replace(/^\/static\//, '');
  const filePath = normalize(join(publicDir, relative));
  if (!filePath.startsWith(publicDir)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  try {
    const content = await readFile(filePath);
    const headers = { 'content-type': mime[extname(filePath)] || 'application/octet-stream' };
    if (extname(filePath) === '.html') headers['cache-control'] = 'no-store';
    if (pathname === '/desk.html') headers['x-frame-options'] = 'DENY';
    res.writeHead(200, headers);
    return res.end(content);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;

  try {
    if (req.method === 'GET' && pathname === '/api/overview') {
      return sendJson(res, 200, system.overviewForUi());
    }

    // 公开岗位：独立只读投影。访问 /public.json 不会隐式执行任何状态变更。
    if (req.method === 'GET' && pathname === '/public') {
      return sendHtml(res, 200, renderPublicPage(system.publicWorksFor('public')));
    }
    if (req.method === 'GET' && pathname === '/public.json') {
      return sendJson(res, 200, system.publicWorksFor('public'), {
        'cache-control': 'no-store',
        'x-robots-tag': 'noindex',
      });
    }

    const roleMatch = pathname.match(/^\/api\/role\/([a-z-]+)$/);
    if (req.method === 'GET' && roleMatch) {
      return sendJson(res, 200, system.roleExport(roleMatch[1]));
    }

    const publicRoleMatch = pathname.match(/^\/api\/public\/([a-z-]+)$/);
    if (req.method === 'GET' && publicRoleMatch) {
      return sendJson(res, 200, system.publicWorksFor(publicRoleMatch[1]));
    }

    const exportMatch = pathname.match(/^\/api\/export\/([a-z-]+)$/);
    if (req.method === 'GET' && exportMatch) {
      const body = system.roleExport(exportMatch[1]);
      return sendJson(res, 200, body, {
        'content-disposition': `attachment; filename="${exportMatch[1]}-export.json"`,
      });
    }

    // 公开导出：从当前公开投影重新生成，已撤回场次自然不在其中。
    if (req.method === 'GET' && pathname === '/public-export') {
      const body = system.roleExport('public');
      return sendJson(res, 200, body, {
        'cache-control': 'no-store',
        'content-disposition': 'attachment; filename="public-export.json"',
      });
    }

    if (req.method === 'POST' && pathname === '/api/demo/reset') {
      return sendJson(res, 200, system.reset());
    }

    const importCatalogMatch = pathname.match(/^\/api\/archives\/(a|b)\/import-catalog$/);
    if (req.method === 'POST' && importCatalogMatch) {
      const body = await readBody(req);
      return sendJson(res, 200, system.importCatalog(importCatalogMatch[1], body.catalog || body));
    }

    const importSampleMatch = pathname.match(/^\/api\/archives\/(a|b)\/import-sample$/);
    if (req.method === 'POST' && importSampleMatch) {
      const side = importSampleMatch[1];
      const filePath = join(__dirname, 'imports', `archive-${side}-catalog.json`);
      const catalog = JSON.parse(await readFile(filePath, 'utf8'));
      return sendJson(res, 200, system.importCatalog(side, catalog));
    }

    if (req.method === 'POST' && pathname === '/api/demo/reset-and-prepare') {
      // 幂等：已准备则直接返回，重复加载/返回前进不会重跑或叠加场次。
      return sendJson(res, 200, system.prepareInitialCollision());
    }

    if (req.method === 'POST' && pathname === '/api/sessions/open') {
      const body = await readBody(req);
      return sendJson(res, 200, system.openSession(body));
    }

    const submitMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/submit$/);
    if (req.method === 'POST' && submitMatch) {
      const body = await readBody(req);
      return sendJson(res, 200, system.submitSide(submitMatch[1], body.pairId, body.side));
    }

    const confirmMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/confirm$/);
    if (req.method === 'POST' && confirmMatch) {
      const body = await readBody(req);
      return sendJson(res, 200, system.confirmHit(confirmMatch[1], body.pairId, body.side));
    }

    const ackMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/acknowledge$/);
    if (req.method === 'POST' && ackMatch) {
      const body = await readBody(req);
      return sendJson(res, 200, system.acknowledgeMismatch(ackMatch[1], body.pairId, body.side));
    }

    const closeMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/close$/);
    if (req.method === 'POST' && closeMatch) {
      return sendJson(res, 200, system.closeSession(closeMatch[1]));
    }

    if (req.method === 'POST' && pathname === '/api/demo/comparison-round') {
      return sendJson(res, 200, system.runFullComparisonRound());
    }

    if (req.method === 'POST' && pathname === '/api/desk/dispatch') {
      return sendJson(res, 200, system.dispatchToDesk());
    }

    if (req.method === 'POST' && pathname === '/api/desk/adjudicate') {
      return sendJson(res, 200, { results: system.adjudicateAll() });
    }

    if (req.method === 'POST' && pathname === '/api/demo/correct-cut-and-replay') {
      return sendJson(res, 200, system.runCorrectionAndReplayHb());
    }

    if (req.method === 'POST' && pathname === '/api/demo/shorten-sp-and-replay') {
      return sendJson(res, 200, system.shortenSpExclusivityToBeforeEvening());
    }

    const replayMatch = pathname.match(/^\/api\/work-orders\/([^/]+)\/replay$/);
    if (req.method === 'POST' && replayMatch) {
      const body = await readBody(req);
      return sendJson(res, 200, system.replayWorkOrder(decodeURIComponent(replayMatch[1]), body));
    }

    const aloneMatch = pathname.match(/^\/api\/work-orders\/([^/]+)\/recheck-alone$/);
    if (req.method === 'POST' && aloneMatch) {
      try {
        const result = system.attemptCaseNumberOnlyRecheck(decodeURIComponent(aloneMatch[1]));
        return sendJson(res, 409, result);
      } catch (error) {
        return sendJson(res, 404, { ok: false, error: error.message });
      }
    }

    const reviewMatch = pathname.match(/^\/api\/review\/([^/]+)$/);
    if (req.method === 'GET' && reviewMatch) {
      try {
        return sendJson(res, 200, system.reviewPackage(decodeURIComponent(reviewMatch[1])));
      } catch (error) {
        return sendJson(res, 404, { ok: false, error: error.message });
      }
    }

    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { ok: false, error: 'API not found' });
    }
    return serveStatic(req, res, pathname);
  } catch (error) {
    return sendJson(res, error.code === 'SESSION_OPEN' ? 409 : 400, {
      ok: false,
      error: error.message,
      code: error.code || 'BAD_REQUEST',
    });
  }
});

server.listen(port, host, () => {
  // 启动即准备种子排映，让公开节目表可直接在浏览器核对；
  // 幂等实现保证控制台初次加载不会重跑或叠加场次。
  try {
    system.prepareInitialCollision();
  } catch (error) {
    console.error('种子准备失败：', error.message);
  }
  console.log(`两馆版权比对与联合排映台已启动：http://${host}:${port}`);
  console.log(`公众节目表：http://${host}:${port}/public  值班控制台：http://${host}:${port}/desk.html`);
  console.log('零外部依赖；数据为内存样例，重启后回到初始种子。');
});
