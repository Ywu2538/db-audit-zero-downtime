/**
 * Module 4 · Step 2 TODO:
 * 实现 SHA-256 哈希链计算、存量账本一次性密封、链式追加、防重复红冲与全链篡改检出。
 */
export const GENESIS_HASH = '0'.repeat(64);

export function computeLedgerRowHash() {
  throw new Error('TODO: implement computeLedgerRowHash in src/audit-chain.mjs');
}

export function sealLegacyLedger() {
  throw new Error('TODO: implement sealLegacyLedger in src/audit-chain.mjs');
}

export function appendLedgerEntry() {
  throw new Error('TODO: implement appendLedgerEntry in src/audit-chain.mjs');
}

export function createReversalEntry() {
  throw new Error('TODO: implement createReversalEntry in src/audit-chain.mjs');
}

export function verifyHashChain() {
  throw new Error('TODO: implement verifyHashChain in src/audit-chain.mjs');
}
