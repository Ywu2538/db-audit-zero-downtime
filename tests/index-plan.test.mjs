import test from 'node:test';
import assert from 'node:assert/strict';
import { queryJson } from '../src/pg-client.mjs';
import { runExplainGate } from '../scripts/explain-gate.mjs';

test('core order queries use composite Index Scan with zero Seq Scan', () => {
  const res = runExplainGate();
  assert.equal(res.pass, true, `EXPLAIN gate failed: ${JSON.stringify(res)}`);
  assert.ok(res.queries.length >= 2);
  for (const q of res.queries) {
    assert.equal(q.hasSeqScan, false, `${q.name} used Seq Scan`);
    assert.equal(q.usesIndex, true, `${q.name} did not use an index`);
    assert.ok(q.executionMs < 25, `${q.name} took ${q.executionMs}ms`);
  }
});

test('all concurrent indexes are valid in pg_index (indisvalid = true)', () => {
  const rows = queryJson(`
    SELECT c.relname AS index_name, i.indisvalid
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indexrelid
    WHERE c.relname IN (
      'idx_orders_tenant_status_created',
      'idx_orders_customer_created',
      'idx_customers_phone_hash'
    )
    ORDER BY c.relname
  `);
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.equal(row.indisvalid, true, `Index ${row.index_name} is INVALID`);
  }
});
