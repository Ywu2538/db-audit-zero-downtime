/**
 * Module 1 · Step 3 TODO:
 * 实现 runAuditProbe() 连接真实 PostgreSQL 17，非破坏性地检测 4 项高危合规状态：
 *   - pii: customers 密文/盲索引/脱敏列、0 未回填行与 customers_safe_v 安全视图
 *   - index: orders 核心查询 EXPLAIN (FORMAT JSON) 不含 Seq Scan 且使用复合索引
 *   - ledger: payment_ledger 具备 BEFORE UPDATE OR DELETE 触发器且存在 row_hash 列
 *   - rbac: app_rw 与 auditor_ro 存在且均为 NOSUPERUSER
 */
export async function runAuditProbe() {
  throw new Error('TODO: implement runAuditProbe() in scripts/audit-probe.mjs');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runAuditProbe()
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
      process.exit(report.compliant ? 0 : 1);
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
