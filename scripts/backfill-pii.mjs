/**
 * Module 2 · Step 3 TODO:
 * 实现按主键游标每次 500 行的幂等 PII 加密回填脚本：
 *   export async function backfillCustomerPii({ batchSize = 500, keyHex, pepper } = {})
 * 返回 { processed, batches, remaining }。
 */
export async function backfillCustomerPii() {
  throw new Error('TODO: implement backfillCustomerPii in scripts/backfill-pii.mjs');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  backfillCustomerPii()
    .then((res) => console.log(JSON.stringify(res, null, 2)))
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
