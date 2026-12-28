/**
 * Module 6 · Step 2 TODO:
 * 实现剥离 SQL 注释后静态检查 4 条高危 DDL 规则的迁移 Linter：
 *   - REQUIRE_CONCURRENT_INDEX
 *   - FORBID_DESTRUCTIVE_DDL
 *   - FORBID_EXCESSIVE_PRIVILEGE
 *   - FORBID_TX_WITH_CONCURRENTLY
 */
export function lintSqlText() {
  throw new Error('TODO: implement lintSqlText in scripts/migration-linter.mjs');
}

export function lintSqlDir() {
  throw new Error('TODO: implement lintSqlDir in scripts/migration-linter.mjs');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const res = lintSqlDir('sql');
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.ok ? 0 : 1);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
