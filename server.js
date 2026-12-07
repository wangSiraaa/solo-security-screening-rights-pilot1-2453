import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { createSystem } from './src/system.js';
import { createTicketing, runTwoTreatmentDemo } from './src/ticketing.js';
import { runNarrativeScenario } from './src/ticketing-scenario.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = join(__dirname, 'public');
const system = createSystem();
// 本馆票务与排映台共用同一个核心系统（权利工单链真实互通）；构造时即确保 HB 暂停链已准备。
const ticketing = createTicketing({ system });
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

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function serveStatic(req, res, pathname) {
  let relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/static\//, '');
  const filePath = normalize(join(publicDir, relative));
  if (!filePath.startsWith(publicDir)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  try {
    const content = await readFile(filePath);
    res.writeHead(200, { 'content-type': mime[extname(filePath)] || 'application/octet-stream' });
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

    const roleMatch = pathname.match(/^\/api\/role\/([a-z-]+)$/);
    if (req.method === 'GET' && roleMatch) {
      return sendJson(res, 200, system.roleExport(roleMatch[1]));
    }

    const exportMatch = pathname.match(/^\/api\/export\/([a-z-]+)$/);
    if (req.method === 'GET' && exportMatch) {
      const body = system.roleExport(exportMatch[1]);
      return sendJson(res, 200, body, {
        'content-disposition': `attachment; filename="${exportMatch[1]}-export.json"`,
      });
    }

    if (req.method === 'POST' && pathname === '/api/demo/reset') {
      const reset = system.reset();
      const ticketingReset = ticketing.reset();
      return sendJson(res, 200, { ...reset, ticketing: ticketingReset });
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
      system.reset();
      const prepared = system.prepareInitialCollision();
      ticketing.reset();
      return sendJson(res, 200, prepared);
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

    // —— 本馆票务：停映替代资格 / 无记名补看凭条 / 真实核销 / 按号追查 ——
    if (req.method === 'GET' && pathname === '/api/ticketing/answer') {
      return sendJson(res, 200, { answer: ticketing.ANSWER });
    }

    if (req.method === 'GET' && pathname === '/api/ticketing/desk') {
      return sendJson(res, 200, ticketing.deskView());
    }

    if (req.method === 'GET' && pathname === '/api/ticketing/daily') {
      return sendJson(res, 200, ticketing.dailyEntry());
    }

    if (req.method === 'GET' && pathname === '/api/ticketing/reconcile') {
      return sendJson(res, 200, ticketing.reconcile());
    }

    if (req.method === 'GET' && pathname === '/api/ticketing/export') {
      return sendJson(res, 200, ticketing.deskView(), {
        'content-disposition': 'attachment; filename="ticketing-desk-export.json"',
      });
    }

    const ticketingLedgerMatch = pathname.match(/^\/api\/ticketing\/sessions\/([^/]+)\/ledger$/);
    if (req.method === 'GET' && ticketingLedgerMatch) {
      return sendJson(res, 200, ticketing.sessionLedger(decodeURIComponent(ticketingLedgerMatch[1])));
    }

    const ticketingTraceMatch = pathname.match(/^\/api\/ticketing\/trace\/([^/]+)$/);
    if (req.method === 'GET' && ticketingTraceMatch) {
      return sendJson(res, 200, ticketing.trace(decodeURIComponent(ticketingTraceMatch[1])));
    }

    const ticketingAqMatch = pathname.match(/^\/api\/ticketing\/qualifications\/([^/]+)$/);
    if (req.method === 'GET' && ticketingAqMatch) {
      return sendJson(res, 200, ticketing.verifyQualification(decodeURIComponent(ticketingAqMatch[1])));
    }

    const ticketingVoucherMatch = pathname.match(/^\/api\/ticketing\/vouchers\/([^/]+)$/);
    if (req.method === 'GET' && ticketingVoucherMatch) {
      return sendJson(res, 200, ticketing.voucherView(decodeURIComponent(ticketingVoucherMatch[1])));
    }

    if (req.method === 'POST' && pathname === '/api/ticketing/reset') {
      return sendJson(res, 200, ticketing.reset());
    }

    if (req.method === 'POST' && pathname === '/api/ticketing/qualifications') {
      const body = await readBody(req);
      return sendJson(res, 200, ticketing.createQualification(body));
    }

    if (req.method === 'POST' && pathname === '/api/ticketing/vouchers/issue') {
      const body = await readBody(req);
      return sendJson(res, 200, ticketing.issueVoucher(body));
    }

    const voucherRedeemMatch = pathname.match(/^\/api\/ticketing\/vouchers\/([^/]+)\/redeem$/);
    if (req.method === 'POST' && voucherRedeemMatch) {
      const body = await readBody(req);
      return sendJson(res, 200, ticketing.redeemVoucher(decodeURIComponent(voucherRedeemMatch[1]), body));
    }

    const voucherVoidMatch = pathname.match(/^\/api\/ticketing\/vouchers\/([^/]+)\/void$/);
    if (req.method === 'POST' && voucherVoidMatch) {
      const body = await readBody(req);
      return sendJson(res, 200, ticketing.voidVoucher(decodeURIComponent(voucherVoidMatch[1]), body));
    }

    if (req.method === 'POST' && pathname === '/api/ticketing/partial-accept') {
      const body = await readBody(req);
      return sendJson(res, 200, ticketing.acceptEarlyPartial(body));
    }

    if (req.method === 'POST' && pathname === '/api/ticketing/checkin-commit') {
      const body = await readBody(req);
      return sendJson(res, 200, ticketing.commitAtCheckin(body));
    }

    if (req.method === 'POST' && pathname === '/api/ticketing/latecomers') {
      const body = await readBody(req);
      return sendJson(res, 200, ticketing.registerLatecomer(body));
    }

    if (req.method === 'POST' && pathname === '/api/ticketing/allocate') {
      const body = await readBody(req);
      return sendJson(res, 200, ticketing.allocateSession(body.sessionId, body));
    }

    if (req.method === 'POST' && pathname === '/api/ticketing/allocate-latecomers') {
      const body = await readBody(req);
      return sendJson(res, 200, ticketing.allocateLatecomers(body.sessionId, body));
    }

    const sessionStatusMatch = pathname.match(/^\/api\/ticketing\/sessions\/([^/]+)\/status$/);
    if (req.method === 'POST' && sessionStatusMatch) {
      const body = await readBody(req);
      return sendJson(res, 200, ticketing.setSessionStatus(decodeURIComponent(sessionStatusMatch[1]), body.status, body));
    }

    const sessionSeatsMatch = pathname.match(/^\/api\/ticketing\/sessions\/([^/]+)\/remaining-seats$/);
    if (req.method === 'POST' && sessionSeatsMatch) {
      const body = await readBody(req);
      return sendJson(res, 200, ticketing.setRemainingSeats(decodeURIComponent(sessionSeatsMatch[1]), body.remainingSeats, body));
    }

    if (req.method === 'POST' && pathname === '/api/ticketing/original/resume-replay') {
      const body = await readBody(req);
      return sendJson(res, 200, ticketing.resumeOriginalViaCoreReplay(body));
    }

    if (req.method === 'POST' && pathname === '/api/ticketing/original/admit') {
      const body = await readBody(req);
      return sendJson(res, 200, ticketing.admitOriginalTicket(body.ticketNo, body));
    }

    if (req.method === 'POST' && pathname === '/api/ticketing/demo/two-treatments') {
      return sendJson(res, 200, runTwoTreatmentDemo());
    }

    if (req.method === 'POST' && pathname === '/api/ticketing/demo/narrative') {
      return sendJson(res, 200, runNarrativeScenario());
    }

    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { ok: false, error: 'API not found' });
    }
    return serveStatic(req, res, pathname);
  } catch (error) {
    const status = error.httpStatus || (error.code === 'SESSION_OPEN' ? 409 : 400);
    return sendJson(res, status, {
      ok: false,
      error: error.message,
      code: error.code || 'BAD_REQUEST',
      ...(error.details ? { details: error.details } : {}),
    });
  }
});

server.listen(port, host, () => {
  console.log(`两馆版权比对与联合排映台已启动：http://${host}:${port}`);
  console.log('零外部依赖；数据为内存样例，重启后回到初始种子。');
});
