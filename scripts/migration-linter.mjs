import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function stripSqlComments(sql) {
  return String(sql || '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ');
}

export function lintSqlText(sqlText, filename = 'inline.sql') {
  const clean = stripSqlComments(sqlText);
  const violations = [];

  if (/\bCREATE\s+(?:UNIQUE\s+)?INDEX\b(?![\s\S]{0,30}\bCONCURRENTLY\b)/i.test(clean)) {
    violations.push({
      rule: 'REQUIRE_CONCURRENT_INDEX',
      filename,
      message: 'CREATE INDEX must include CONCURRENTLY to avoid blocking table writes',
    });
  }

  if (/\bDROP\s+TABLE\b|\bTRUNCATE\b/i.test(clean)) {
    violations.push({
      rule: 'FORBID_DESTRUCTIVE_DDL',
      filename,
      message: 'Destructive DDL (DROP TABLE / TRUNCATE) is forbidden in online migrations',
    });
  }

  if (/\bGRANT\s+ALL\b/i.test(clean) || /(?<!NO)\bSUPERUSER\b/i.test(clean)) {
    violations.push({
      rule: 'FORBID_EXCESSIVE_PRIVILEGE',
      filename,
      message: 'Excessive privileges (GRANT ALL / SUPERUSER) violate least-privilege policy',
    });
  }

  if (/\bCONCURRENTLY\b/i.test(clean) && /\bBEGIN\s*;/i.test(clean)) {
    violations.push({
      rule: 'FORBID_TX_WITH_CONCURRENTLY',
      filename,
      message: 'CREATE INDEX CONCURRENTLY cannot execute inside an explicit BEGIN/COMMIT block',
    });
  }

  return { ok: violations.length === 0, violations };
}

export function lintSqlDir(dirPath = 'sql') {
  const absDir = path.isAbsolute(dirPath) ? dirPath : path.join(REPO_ROOT, dirPath);
  const files = readdirSync(absDir)
    .filter((f) => f.endsWith('.sql') && f !== 'seed-legacy.sql')
    .sort();

  const violations = [];
  for (const file of files) {
    const content = readFileSync(path.join(absDir, file), 'utf8');
    const res = lintSqlText(content, path.join(dirPath, file));
    violations.push(...res.violations);
  }
  return { ok: violations.length === 0, checkedFiles: files, violations };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const res = lintSqlDir('sql');
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.ok ? 0 : 1);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
