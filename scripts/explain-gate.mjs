import { queryExplainJson } from '../src/pg-client.mjs';

export function collectPlanNodeTypes(planNode, acc = []) {
  if (!planNode) return acc;
  if (planNode['Node Type']) acc.push(planNode['Node Type']);
  for (const child of planNode.Plans || []) collectPlanNodeTypes(child, acc);
  return acc;
}

const TARGET_QUERIES = [
  {
    name: 'orders_by_tenant_status_created',
    sql: `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
          SELECT id, order_no, amount_cents, created_at
          FROM orders
          WHERE tenant_id = 'tenant-east' AND status = 'PAID'
          ORDER BY created_at DESC
          LIMIT 20`,
  },
  {
    name: 'orders_by_customer_created',
    sql: `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
          SELECT id, order_no, status, amount_cents, created_at
          FROM orders
          WHERE customer_id = 42
          ORDER BY created_at DESC
          LIMIT 10`,
  },
];

export function runExplainGate({ maxExecutionMs = 25 } = {}) {
  const queries = TARGET_QUERIES.map((q) => {
    const plan = queryExplainJson(q.sql);
    const nodeTypes = collectPlanNodeTypes(plan?.Plan);
    const hasSeqScan = nodeTypes.includes('Seq Scan');
    const usesIndex = nodeTypes.some((t) => t.includes('Index'));
    const executionMs = Number((plan?.['Execution Time'] ?? 0).toFixed(3));
    return {
      name: q.name,
      hasSeqScan,
      usesIndex,
      executionMs,
      nodeTypes,
      pass: !hasSeqScan && usesIndex && executionMs < maxExecutionMs,
    };
  });

  return {
    pass: queries.every((q) => q.pass),
    maxExecutionMs,
    queries,
  };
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
