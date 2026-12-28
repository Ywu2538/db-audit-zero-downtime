import { execSql, queryJson, queryScalar, sqlLiteral } from '../src/pg-client.mjs';
import {
  blindIndex,
  DEFAULT_BLIND_PEPPER,
  DEFAULT_PII_KEY_HEX,
  encryptPii,
  maskIdCard,
  maskPhone,
} from '../src/pii-crypto.mjs';

export async function backfillCustomerPii({
  batchSize = 500,
  keyHex = DEFAULT_PII_KEY_HEX,
  pepper = DEFAULT_BLIND_PEPPER,
} = {}) {
  const safeBatch = Math.max(1, Math.min(2000, Math.trunc(Number(batchSize) || 500)));
  let lastId = 0;
  let processed = 0;
  let batches = 0;

  while (true) {
    const rows = queryJson(`
      SELECT id, phone, id_card
      FROM customers
      WHERE id > ${lastId}
        AND (
          phone_enc IS NULL OR
          phone_hash IS NULL OR
          phone_masked IS NULL OR
          id_card_enc IS NULL OR
          id_card_hash IS NULL OR
          id_card_masked IS NULL
        )
      ORDER BY id ASC
      LIMIT ${safeBatch}
    `);
    if (!rows.length) break;

    const valuesSql = rows
      .map((row) => {
        const phoneEnc = encryptPii(row.phone, keyHex);
        const phoneHash = blindIndex(row.phone, pepper);
        const phoneMasked = maskPhone(row.phone);
        const idCardEnc = encryptPii(row.id_card, keyHex);
        const idCardHash = blindIndex(row.id_card, pepper);
        const idCardMasked = maskIdCard(row.id_card);
        return `(${Number(row.id)}::bigint, ${sqlLiteral(phoneEnc)}, ${sqlLiteral(phoneHash)}, ${sqlLiteral(phoneMasked)}, ${sqlLiteral(idCardEnc)}, ${sqlLiteral(idCardHash)}, ${sqlLiteral(idCardMasked)})`;
      })
      .join(',\n');

    execSql(`
      UPDATE customers AS c
      SET
        phone_enc = v.phone_enc,
        phone_hash = v.phone_hash,
        phone_masked = v.phone_masked,
        id_card_enc = v.id_card_enc,
        id_card_hash = v.id_card_hash,
        id_card_masked = v.id_card_masked
      FROM (VALUES
        ${valuesSql}
      ) AS v(id, phone_enc, phone_hash, phone_masked, id_card_enc, id_card_hash, id_card_masked)
      WHERE c.id = v.id;
    `);

    processed += rows.length;
    batches += 1;
    lastId = Number(rows[rows.length - 1].id);
  }

  const remaining = Number(
    queryScalar(`
      SELECT COUNT(*) FROM customers
      WHERE phone_enc IS NULL OR phone_hash IS NULL OR phone_masked IS NULL
         OR id_card_enc IS NULL OR id_card_hash IS NULL OR id_card_masked IS NULL
    `),
  );

  return { processed, batches, remaining };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  backfillCustomerPii()
    .then((res) => console.log(JSON.stringify(res, null, 2)))
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
