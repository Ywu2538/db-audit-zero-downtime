import test from 'node:test';
import assert from 'node:assert/strict';
import { execSql, queryJson, queryScalar } from '../src/pg-client.mjs';
import {
  appendLedgerEntry,
  createReversalEntry,
  sealLegacyLedger,
  verifyHashChain,
} from '../src/audit-chain.mjs';

test('sealed payment_ledger passes SHA-256 hash chain verification and rejects physical mutations', () => {
  sealLegacyLedger();
  const res = verifyHashChain();
  assert.equal(res.valid, true);
  assert.ok(res.checked >= 300);
  assert.equal(res.brokenAtId, null);

  assert.throws(
    () => execSql('DELETE FROM payment_ledger WHERE id = 1;'),
    /IMMUTABLE_AUDIT_VIOLATION/,
  );
  assert.throws(
    () => execSql('UPDATE payment_ledger SET amount_cents = 1 WHERE id = 1;'),
    /IMMUTABLE_AUDIT_VIOLATION/,
  );
});

test('reversal entry nets out to zero, blocks duplicate reversal, and tamper check catches 1-cent edit', () => {
  const sampleOrderId = Number(queryScalar('SELECT id FROM orders ORDER BY id ASC LIMIT 1'));
  const beforeNet = Number(
    queryScalar(`SELECT COALESCE(SUM(amount_cents), 0) FROM payment_ledger WHERE order_id = ${sampleOrderId}`),
  );

  const credit = appendLedgerEntry({
    orderId: sampleOrderId,
    entryType: 'CREDIT',
    amountCents: 6800,
    reason: 'unit-test-credit',
  });
  const rev = createReversalEntry(credit.id, 'unit-test-reversal');
  assert.equal(rev.entry_type, 'REVERSAL');
  assert.equal(Number(rev.amount_cents), -6800);

  const afterNet = Number(
    queryScalar(`SELECT COALESCE(SUM(amount_cents), 0) FROM payment_ledger WHERE order_id = ${sampleOrderId}`),
  );
  assert.equal(afterNet, beforeNet);

  assert.throws(() => createReversalEntry(credit.id, 'duplicate'), /ALREADY_REVERSED/);
  assert.equal(verifyHashChain().valid, true);

  const slice = queryJson(
    'SELECT id, order_id, entry_type, amount_cents, ref_entry_id, prev_hash, row_hash FROM payment_ledger ORDER BY id ASC LIMIT 8',
  );
  const tampered = slice.map((r, idx) => (idx === 4 ? { ...r, amount_cents: Number(r.amount_cents) + 1 } : r));
  const check = verifyHashChain(tampered);
  assert.equal(check.valid, false);
  assert.equal(Number(check.brokenAtId), Number(slice[4].id));
});
