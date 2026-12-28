/**
 * Zero-dependency PostgreSQL 17 client adapter for AUD-2026-0315.
 *
 * Dual-mode execution:
 *   1) CI / Host psql mode: when DATABASE_URL is set and `psql` is available on PATH.
 *   2) Docker Compose fallback (default on macOS/Windows/Linux): executes `psql` inside
 *      the running `postgres` service container (`docker compose exec -T postgres psql ...`),
 *      requiring ZERO `npm install` and ZERO host `psql` installation.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SAFE_ROLE_RE = /^[a-z_][a-z0-9_]*$/;

let cachedMode = null;

function resolveBinary(name) {
  const extraDirs = [path.join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];
  const pathEnv = process.env.PATH || '';
  const candidates = [
    ...pathEnv.split(path.delimiter).filter(Boolean).map((d) => path.join(d, name)),
    ...extraDirs.map((d) => path.join(d, name)),
  ];
  for (const bin of candidates) {
    if (existsSync(bin)) return bin;
  }
  return name;
}

function hasHostPsql() {
  try {
    execFileSync(resolveBinary('psql'), ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function detectPgMode() {
  if (cachedMode) return cachedMode;
  if (process.env.DATABASE_URL && hasHostPsql()) {
    cachedMode = 'psql-url';
  } else {
    cachedMode = 'docker-compose';
  }
  return cachedMode;
}

export function assertSafeRole(role) {
  if (!SAFE_ROLE_RE.test(String(role || ''))) {
    throw new Error(`UNSAFE_ROLE_NAME: ${role}`);
  }
  return role;
}

export function sqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('NON_FINITE_NUMBER');
    return String(value);
  }
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return `'${String(value).replace(/'/g, "''")}'`;
}

/**
 * Executes arbitrary SQL against PostgreSQL 17.
 * When `role` is specified, wraps execution inside `BEGIN; SET LOCAL ROLE <role>; ...; COMMIT;`
 * so RBAC enforcement is verified cleanly without leaking session role changes.
 * When `role` is omitted, executes raw SQL directly (required for `CREATE INDEX CONCURRENTLY`).
 */
export function execSql(sql, { role = null, tuplesOnly = true, timeoutMs = 30000 } = {}) {
  const body = String(sql || '').trim();
  if (!body) return '';
  const payload = role
    ? `BEGIN;\nSET LOCAL ROLE ${assertSafeRole(role)};\n${body.endsWith(';') ? body : `${body};`}\nCOMMIT;\n`
    : `${body}\n`;

  const mode = detectPgMode();
  const baseFlags = ['-v', 'ON_ERROR_STOP=1', '-X', '-q'];
  if (tuplesOnly) baseFlags.push('-t', '-A');

  try {
    if (mode === 'psql-url') {
      return execFileSync(resolveBinary('psql'), [process.env.DATABASE_URL, ...baseFlags], {
        cwd: REPO_ROOT,
        input: payload,
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 32 * 1024 * 1024,
        stdio: ['pipe', 'pipe', 'pipe'],
      }).trim();
    }

    const pgUser = process.env.PGUSER || 'audit_admin';
    const pgDb = process.env.PGDATABASE || 'audit_prod';
    const dockerBin = resolveBinary('docker');
    const envPath = `${process.env.PATH || ''}:${path.join(homedir(), '.local', 'bin')}:/opt/homebrew/bin:/usr/local/bin`;
    return execFileSync(
      dockerBin,
      ['compose', 'exec', '-T', 'postgres', 'psql', '-U', pgUser, '-d', pgDb, ...baseFlags],
      {
        cwd: REPO_ROOT,
        input: payload,
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 32 * 1024 * 1024,
        env: { ...process.env, PATH: envPath },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    ).trim();
  } catch (err) {
    const stderr = (err?.stderr || err?.message || '').toString().trim();
    const wrapped = new Error(`PG_EXEC_ERROR: ${stderr || 'PostgreSQL command failed'}`);
    wrapped.stderr = stderr;
    wrapped.cause = err;
    throw wrapped;
  }
}

export function runSqlFile(relOrAbsPath, opts = {}) {
  const fullPath = path.isAbsolute(relOrAbsPath) ? relOrAbsPath : path.join(REPO_ROOT, relOrAbsPath);
  const sql = readFileSync(fullPath, 'utf8');
  return execSql(sql, { ...opts, tuplesOnly: false });
}

export function queryJson(selectSql, { role = null } = {}) {
  const clean = String(selectSql || '').trim().replace(/;\s*$/, '');
  const wrapped = `WITH _q AS (${clean}) SELECT COALESCE(jsonb_agg(_q), '[]'::jsonb)::text FROM _q;`;
  const raw = execSql(wrapped, { role, tuplesOnly: true }).trim();
  return JSON.parse(raw || '[]');
}

export function queryScalar(selectSql, { role = null } = {}) {
  const clean = String(selectSql || '').trim().replace(/;\s*$/, '');
  const raw = execSql(`${clean};`, { role, tuplesOnly: true });
  return raw.split(/\r?\n/).filter((l) => l.length > 0).pop() ?? null;
}

export function queryExplainJson(explainSql, { role = null } = {}) {
  const clean = String(explainSql || '').trim().replace(/;\s*$/, '');
  const raw = execSql(`${clean};`, { role, tuplesOnly: true });
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed[0] : parsed;
}

export function isDbReachable() {
  try {
    const version = queryScalar('SELECT version()');
    return { ok: true, mode: detectPgMode(), version };
  } catch (err) {
    return { ok: false, mode: detectPgMode(), error: err.message };
  }
}
