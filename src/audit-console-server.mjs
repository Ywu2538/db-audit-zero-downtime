import http from 'node:http';
import { isDbReachable, queryJson } from './pg-client.mjs';
import { verifyHashChain } from './audit-chain.mjs';
import { runAuditProbe } from '../scripts/audit-probe.mjs';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sendJson(res, statusCode, body) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function renderConsoleHtml(probe, safeCustomers, chain) {
  const badge = (ok) =>
    ok
      ? '<span style="background:#05966922;color:#34d399;padding:2px 8px;border-radius:999px;font-weight:600">PASS</span>'
      : '<span style="background:#e11d4822;color:#fb7185;padding:2px 8px;border-radius:999px;font-weight:600">FAIL</span>';

  const rowsHtml = safeCustomers
    .map(
      (c) =>
        `<tr><td>${escapeHtml(c.customer_code)}</td><td>${escapeHtml(c.full_name)}</td><td><code>${escapeHtml(c.phone_masked)}</code></td><td><code>${escapeHtml(c.id_card_masked)}</code></td></tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>AUD-2026-0315 · PostgreSQL 17 合规审计控制台</title>
  <style>
    body { margin:0; font-family:ui-sans-serif,system-ui,-apple-system,sans-serif; background:#090d16; color:#e2e8f0; padding:28px; }
    .wrap { max-width:1040px; margin:0 auto; }
    .cards { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; margin:20px 0; }
    .card { background:#111827; border:1px solid #1f2937; border-radius:14px; padding:14px; }
    table { width:100%; border-collapse:collapse; background:#111827; border-radius:12px; overflow:hidden; }
    th, td { text-align:left; padding:10px 12px; border-bottom:1px solid #1f2937; font-size:13px; }
    th { color:#94a3b8; font-weight:600; }
    code { font-family:ui-monospace,SFMono-Regular,monospace; color:#38bdf8; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>AUD-2026-0315 · PostgreSQL 17 实时合规审计控制台 ${badge(probe.compliant)}</h1>
    <p style="color:#94a3b8;font-size:13px">实时连接真库角色 <code>app_rw</code>（脱敏视图）与 <code>auditor_ro</code>（只读链验真）</p>
    <div class="cards">
      <div class="card"><div>FINDING-01 · PII 加密脱敏</div><div style="margin-top:8px">${badge(probe.pii.ok)}</div><div style="color:#94a3b8;font-size:12px;margin-top:6px">未回填：${escapeHtml(probe.pii.unbackfilled)} / ${escapeHtml(probe.pii.totalCustomers)}</div></div>
      <div class="card"><div>FINDING-02 · 零锁索引</div><div style="margin-top:8px">${badge(probe.index.ok)}</div><div style="color:#94a3b8;font-size:12px;margin-top:6px">耗时：${escapeHtml(probe.index.executionMs)} ms</div></div>
      <div class="card"><div>FINDING-03 · 不可变账本</div><div style="margin-top:8px">${badge(probe.ledger.ok && chain.valid)}</div><div style="color:#94a3b8;font-size:12px;margin-top:6px">已验真：${escapeHtml(chain.checked)} 行</div></div>
      <div class="card"><div>FINDING-04 · 最小权限 RBAC</div><div style="margin-top:8px">${badge(probe.rbac.ok)}</div><div style="color:#94a3b8;font-size:12px;margin-top:6px">app_rw + auditor_ro</div></div>
    </div>
    <h2 style="font-size:16px">customers_safe_v 实时脱敏样本（role = app_rw）</h2>
    <table>
      <thead><tr><th>客户编号</th><th>姓名</th><th>脱敏手机号</th><th>脱敏身份证</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  </div>
</body>
</html>`;
}

export function createAuditConsoleServer({ port = Number(process.env.PORT || 3000) } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/api/health') {
        const db = isDbReachable();
        return sendJson(res, db.ok ? 200 : 503, {
          status: db.ok ? 'ok' : 'degraded',
          ticketId: 'AUD-2026-0315',
          dbConnected: db.ok,
          mode: db.mode,
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/audit/status') {
        const report = await runAuditProbe();
        return sendJson(res, 200, report);
      }
      if (req.method === 'GET' && url.pathname === '/api/customers/safe') {
        const items = queryJson(
          'SELECT customer_code, full_name, phone_masked, id_card_masked FROM customers_safe_v ORDER BY id ASC LIMIT 20',
          { role: 'app_rw' },
        );
        return sendJson(res, 200, { role: 'app_rw', count: items.length, items });
      }
      if (req.method === 'GET' && url.pathname === '/api/ledger/verify') {
        const rows = queryJson(
          'SELECT id, order_id, entry_type, amount_cents, ref_entry_id, prev_hash, row_hash FROM payment_ledger ORDER BY id ASC',
          { role: 'auditor_ro' },
        );
        return sendJson(res, 200, { role: 'auditor_ro', ...verifyHashChain(rows) });
      }
      if (req.method === 'GET' && url.pathname === '/') {
        const [probe, safeCustomers] = await Promise.all([
          runAuditProbe(),
          Promise.resolve(
            queryJson(
              'SELECT customer_code, full_name, phone_masked, id_card_masked FROM customers_safe_v ORDER BY id ASC LIMIT 12',
              { role: 'app_rw' },
            ),
          ),
        ]);
        const chain = verifyHashChain(
          queryJson(
            'SELECT id, order_id, entry_type, amount_cents, ref_entry_id, prev_hash, row_hash FROM payment_ledger ORDER BY id ASC',
            { role: 'auditor_ro' },
          ),
        );
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(renderConsoleHtml(probe, safeCustomers, chain));
        return;
      }
      sendJson(res, 404, { error: 'NOT_FOUND' });
    } catch (err) {
      sendJson(res, 500, { error: 'INTERNAL_ERROR', detail: err.message });
    }
  });

  return {
    server,
    start() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => {
          const addr = server.address();
          const boundPort = typeof addr === 'object' && addr ? addr.port : port;
          resolve({ port: boundPort, url: `http://127.0.0.1:${boundPort}` });
        });
      });
    },
    stop() {
      return new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const app = createAuditConsoleServer();
  app.start().then(({ url }) => {
    console.log(`PostgreSQL 17 Compliance Audit Console listening at ${url}`);
  });
}
