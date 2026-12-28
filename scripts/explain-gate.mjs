/**
 * Module 3 · Step 2 TODO:
 * 递归解析真实 PostgreSQL EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) 执行计划树，
 * 校验核心订单分页查询无 Seq Scan、命中索引且耗时 < 25ms。
 */
export function collectPlanNodeTypes(_planNode, acc = []) {
  return acc;
}

export function runExplainGate() {
  throw new Error('TODO: implement runExplainGate in scripts/explain-gate.mjs');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const res = runExplainGate();
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.pass ? 0 : 1);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
