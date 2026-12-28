import { createHash } from 'node:crypto';
import { execSql, queryJson, sqlLiteral } from './pg-client.mjs';

export const GENESIS_HASH = '0'.repeat(64);

export function computeLedgerRowHash({ prevHash, orderId, entryType, amountCents, refEntryId }) {
  const canonical = [
    String(prevHash || GENESIS_HASH).trim(),
    String(orderId),
    String(entryType || 'CREDIT'),
    String(amountCents),
    refEntryId === null || refEntryId === undefined ? '' : String(refEntryId),
  ].join('|');
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function sealLegacyLedger() {
  const rows = queryJson(`
    SELECT id, order_id, entry_type, amount_cents, ref_entry_id, prev_hash, row_hash
    FROM payment_ledger
    ORDER BY id ASC
  `);

  let prevHash = GENESIS_HASH;
  let sealedNow = 0;
  const statements = [];

  for (const row of rows) {
    if (row.row_hash) {
      prevHash = String(row.row_hash).trim();
      continue;
    }
    const rowHash = computeLedgerRowHash({
      prevHash,
      orderId: row.order_id,
      entryType: row.entry_type,
      amountCents: row.amount_cents,
      refEntryId: row.ref_entry_id,
    });
    statements.push(
      `UPDATE payment_ledger SET prev_hash = ${sqlLiteral(prevHash)}, row_hash = ${sqlLiteral(rowHash)} WHERE id = ${Number(row.id)} AND row_hash IS NULL;`,
    );
    prevHash = rowHash;
    sealedNow += 1;
  }

  if (statements.length > 0) {
    execSql(`BEGIN;\n${statements.join('\n')}\nCOMMIT;`);
  }

  return { total: rows.length, sealedNow };
}

export function appendLedgerEntry({
  orderId,
  entryType = 'CREDIT',
  amountCents,
  refEntryId = null,
  reason = '',
}) {
  const tail = queryJson('SELECT row_hash FROM payment_ledger ORDER BY id DESC LIMIT 1');
  const prevHash = tail.length && tail[0].row_hash ? String(tail[0].row_hash).trim() : GENESIS_HASH;
  const rowHash = computeLedgerRowHash({ prevHash, orderId, entryType, amountCents, refEntryId });

  const inserted = queryJson(`
    INSERT INTO payment_ledger (order_id, entry_type, amount_cents, ref_entry_id, prev_hash, row_hash, reason)
    VALUES (
      ${Number(orderId)},
      ${sqlLiteral(entryType)},
      ${Number(amountCents)},
      ${refEntryId == null ? 'NULL' : Number(refEntryId)},
      ${sqlLiteral(prevHash)},
      ${sqlLiteral(rowHash)},
      ${sqlLiteral(reason)}
    )
    RETURNING id, order_id, entry_type, amount_cents, ref_entry_id, prev_hash, row_hash, reason, created_at
  `);
  return inserted[0];
}

export function createReversalEntry(targetEntryId, reason = 'audit-reversal') {
  const id = Number(targetEntryId);
  const origRows = queryJson(`
    SELECT id, order_id, entry_type, amount_cents
    FROM payment_ledger
    WHERE id = ${id}
  `);
  if (!origRows.length) {
    throw new Error(`LEDGER_ENTRY_NOT_FOUND: ${id}`);
  }
  const orig = origRows[0];
  if (orig.entry_type === 'REVERSAL') {
    throw new Error(`CANNOT_REVERSE_REVERSAL: ${id}`);
  }

  const existingRev = queryJson(`
    SELECT id FROM payment_ledger
    WHERE ref_entry_id = ${id} AND entry_type = 'REVERSAL'
    LIMIT 1
  `);
  if (existingRev.length > 0) {
    throw new Error(`ALREADY_REVERSED: ledger entry ${id} was already reversed by #${existingRev[0].id}`);
  }

  return appendLedgerEntry({
    orderId: orig.order_id,
    entryType: 'REVERSAL',
    amountCents: -Math.abs(Number(orig.amount_cents)),
    refEntryId: orig.id,
    reason,
  });
}

export function verifyHashChain(providedRows = null) {
  const rows =
    providedRows ??
    queryJson(`
      SELECT id, order_id, entry_type, amount_cents, ref_entry_id, prev_hash, row_hash
      FROM payment_ledger
      ORDER BY id ASC
    `);

  let expectedPrev = GENESIS_HASH;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const actualPrev = String(row.prev_hash || '').trim();
    const actualHash = String(row.row_hash || '').trim();
    const expectedHash = computeLedgerRowHash({
      prevHash: expectedPrev,
      orderId: row.order_id,
      entryType: row.entry_type,
      amountCents: row.amount_cents,
      refEntryId: row.ref_entry_id,
    });
    if (actualPrev !== expectedPrev || actualHash !== expectedHash) {
      return {
        valid: false,
        checked: i + 1,
        brokenAtId: Number(row.id),
      };
    }
    expectedPrev = actualHash;
  }

  return { valid: rows.length > 0, checked: rows.length, brokenAtId: null };
}
