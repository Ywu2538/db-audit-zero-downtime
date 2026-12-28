import test from 'node:test';
import assert from 'node:assert/strict';
import { execSql, queryJson } from '../src/pg-client.mjs';
import { createAuditConsoleServer } from '../src/audit-console-server.mjs';

test('app_rw cannot read plaintext customers, DROP tables, or DELETE ledger rows, while reading customers_safe_v succeeds', () => {
  assert.throws(
    () => queryJson('SELECT phone FROM customers LIMIT 1', { role: 'app_rw' }),
    /permission denied/i,
  );
  assert.throws(
    () => execSql('DROP TABLE orders;', { role: 'app_rw' }),
    /must be owner|permission denied/i,
  );
  assert.throws(
    () => execSql('DELETE FROM payment_ledger WHERE id = 1;', { role: 'app_rw' }),
    /permission denied|IMMUTABLE_AUDIT_VIOLATION/i,
  );

  const safe = queryJson(
    'SELECT customer_code, phone_masked, id_card_masked FROM customers_safe_v ORDER BY id ASC LIMIT 5',
    { role: 'app_rw' },
  );
  assert.equal(safe.length, 5);
  assert.ok(safe.every((r) => String(r.phone_masked).includes('****')));
});

test('auditor_ro is strictly read-only across safe view, orders, and payment_ledger', () => {
  const rows = queryJson('SELECT id, row_hash FROM payment_ledger ORDER BY id ASC LIMIT 3', { role: 'auditor_ro' });
  assert.equal(rows.length, 3);
  assert.throws(
    () => queryJson('SELECT phone FROM customers LIMIT 1', { role: 'auditor_ro' }),
    /permission denied/i,
  );
  assert.throws(
    () =>
      execSql(
        "INSERT INTO orders (order_no, tenant_id, customer_id, status, amount_cents) VALUES ('ORD-RO-BLOCK', 'tenant-east', 1, 'PAID', 100);",
        { role: 'auditor_ro' },
      ),
    /permission denied/i,
  );
});

test('live audit console HTTP endpoints report compliant=true and leak zero plaintext PII', async () => {
  const app = createAuditConsoleServer({ port: 0 });
  const { url } = await app.start();
  try {
    const health = await (await fetch(`${url}/api/health`)).json();
    assert.equal(health.status, 'ok');
    assert.equal(health.dbConnected, true);

    const status = await (await fetch(`${url}/api/audit/status`)).json();
    assert.equal(status.compliant, true);

    const safeText = await (await fetch(`${url}/api/customers/safe`)).text();
    assert.ok(!/1[3-9]\d{9}/.test(safeText), 'unmasked phone leaked');
    assert.ok(!/\b\d{17}[\dXx]\b/.test(safeText), 'unmasked id_card leaked');
    const safeJson = JSON.parse(safeText);
    assert.equal(safeJson.role, 'app_rw');
    assert.ok(safeJson.items.length > 0);

    const verify = await (await fetch(`${url}/api/ledger/verify`)).json();
    assert.equal(verify.valid, true);
  } finally {
    await app.stop();
  }
});
