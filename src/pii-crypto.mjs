/**
 * Module 2 · Step 2 TODO:
 * 实现 AES-256-GCM（随机 12B IV，格式 v1:<ivHex>:<tagHex>:<cipherHex>）、
 * 确定性 HMAC-SHA256 盲索引与不可逆掩码脱敏函数。
 */
export const DEFAULT_PII_KEY_HEX =
  process.env.PII_ENC_KEY_HEX || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
export const DEFAULT_BLIND_PEPPER =
  process.env.PII_BLIND_PEPPER || 'shipforge-aud-2026-0315-blind-pepper';

export function encryptPii(_plaintext, _keyHex = DEFAULT_PII_KEY_HEX) {
  throw new Error('TODO: implement encryptPii in src/pii-crypto.mjs');
}

export function decryptPii(_payload, _keyHex = DEFAULT_PII_KEY_HEX) {
  throw new Error('TODO: implement decryptPii in src/pii-crypto.mjs');
}

export function blindIndex(_value, _pepper = DEFAULT_BLIND_PEPPER) {
  throw new Error('TODO: implement blindIndex in src/pii-crypto.mjs');
}

export function maskPhone(_phone) {
  throw new Error('TODO: implement maskPhone in src/pii-crypto.mjs');
}

export function maskIdCard(_idCard) {
  throw new Error('TODO: implement maskIdCard in src/pii-crypto.mjs');
}
