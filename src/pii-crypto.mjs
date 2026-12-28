import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

export const DEFAULT_PII_KEY_HEX =
  process.env.PII_ENC_KEY_HEX || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
export const DEFAULT_BLIND_PEPPER =
  process.env.PII_BLIND_PEPPER || 'shipforge-aud-2026-0315-blind-pepper';

function parseAes256Key(keyHex) {
  const key = Buffer.from(String(keyHex || ''), 'hex');
  if (key.length !== 32) {
    throw new Error('INVALID_AES256_KEY: expected 64-char hex string (32 bytes)');
  }
  return key;
}

export function encryptPii(plaintext, keyHex = DEFAULT_PII_KEY_HEX) {
  const key = parseAes256Key(keyHex);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plaintext ?? ''), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

export function decryptPii(payload, keyHex = DEFAULT_PII_KEY_HEX) {
  const parts = String(payload || '').split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('INVALID_CIPHERTEXT_FORMAT');
  }
  const key = parseAes256Key(keyHex);
  const iv = Buffer.from(parts[1], 'hex');
  const tag = Buffer.from(parts[2], 'hex');
  const enc = Buffer.from(parts[3], 'hex');
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error('INVALID_GCM_PARAMS');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

export function blindIndex(value, pepper = DEFAULT_BLIND_PEPPER) {
  const normalized = String(value ?? '').trim().toLowerCase();
  return createHmac('sha256', String(pepper)).update(normalized, 'utf8').digest('hex');
}

export function maskPhone(phone) {
  const s = String(phone ?? '').trim();
  if (s.length < 7) return '****';
  return `${s.slice(0, 3)}****${s.slice(-4)}`;
}

export function maskIdCard(idCard) {
  const s = String(idCard ?? '').trim();
  if (s.length < 8) return '********';
  return `${s.slice(0, 4)}${'*'.repeat(Math.max(4, s.length - 8))}${s.slice(-4)}`;
}
