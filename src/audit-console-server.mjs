/**
 * Module 5 · Step 2 TODO:
 * 实现直连真实 PostgreSQL 17 的实时合规审计控制台服务：
 *   GET /
 *   GET /api/health
 *   GET /api/audit/status
 *   GET /api/customers/safe   (必须以 role: 'app_rw' 查 customers_safe_v，零明文泄露)
 *   GET /api/ledger/verify
 */
export function createAuditConsoleServer() {
  throw new Error('TODO: implement createAuditConsoleServer in src/audit-console-server.mjs');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT || 3000);
  const app = createAuditConsoleServer({ port });
  app.start().then(({ url }) => {
    console.log(`Audit console running at ${url}`);
  });
}
