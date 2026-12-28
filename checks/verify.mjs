#!/usr/bin/env node
/**
 * ShipForge Scenario #2 (AUD-2026-0315) Black-Box Verifier.
 * DO NOT MODIFY THIS FILE — protected by checks/manifest.json SHA-256 integrity gate.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execSql, isDbReachable, queryJson, queryScalar, runSqlFile } from '../src/pg-client.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_PATH = path.join(REPO_ROOT, 'checks', 'manifest.json');
const SELF_PATH = path.join(REPO_ROOT, 'checks', 'verify.mjs');

const MODULES = [
  'audit-baseline-discovery',
  'pii-expand-contract',
  'concurrent-index-tuning',
  'immutable-audit-chain',
  'rbac-cutover-gate',
  'audit-evidence-ci',
];

function stripSqlComments(sql) {
  return String(sql || '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ');
}

function stripJsComments(code) {
  return String(code || '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
}

function readText(relPath) {
  const full = path.join(REPO_ROOT, relPath);
  if (!existsSync(full)) throw new Error(`缺少交付文件：${relPath}`);
  return readFileSync(full, 'utf8');
}

async function importModule(relPath) {
  const full = path.join(REPO_ROOT, relPath);
  if (!existsSync(full)) throw new Error(`缺少模块文件：${relPath}`);
  return import(`${pathToFileURL(full).href}?t=${Date.now()}-${Math.random()}`);
}

function runNodeTestFile(relPath) {
  const full = path.join(REPO_ROOT, relPath);
  if (!existsSync(full)) throw new Error(`缺少测试文件：${relPath}`);
  try {
    execFileSync(process.execPath, ['--test', full], {
      cwd: REPO_ROOT,
      env: process.env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 60000,
    });
  } catch (err) {
    const out = [err?.stdout, err?.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`node --test ${relPath} 未通过：${out.split('\n').slice(-12).join(' | ')}`);
  }
}

function emitFailure(moduleId, stepNum, targetFile, reason) {
  const cleanReason = String(reason || 'verification failed').replace(/\r?\n/g, ' ').slice(0, 420);
  console.error(`::error file=${targetFile},title=SU_FAIL|${moduleId}|step=${stepNum}|typescript::${cleanReason}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### ❌ ${moduleId} (Step ${stepNum}) 未通过\n- **目标文件**：\`${targetFile}\`\n- **失败原因**：${cleanReason}\n\n`,
    );
  }
}

function checkIntegrity() {
  if (!existsSync(MANIFEST_PATH)) {
    throw new Error('缺少 checks/manifest.json');
  }
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
  const actual = createHash('sha256').update(readFileSync(SELF_PATH)).digest('hex');
  if (manifest.verifySha256 !== actual) {
    throw new Error(`verify.mjs 完整性校验失败：期望 ${manifest.verifySha256}，实际 ${actual}`);
  }
  if (process.env.SU_REQUIRE_VERIFY_CODE === '1') {
    const verifyFile = path.join(REPO_ROOT, '.su-verify');
    if (!existsSync(verifyFile)) throw new Error('缺少 .su-verify 仓库归属校验码文件');
    const code = readFileSync(verifyFile, 'utf8').trim();
    if (!/^SU-[2-9A-HJ-NP-Z]{6}$/.test(code)) {
      throw new Error(`.su-verify 格式非法：${code}`);
    }
  }
  console.log(`✅ Integrity check passed (sha256=${actual.slice(0, 12)}…)`);
}

function ensurePostgresUp() {
  const status = isDbReachable();
  if (!status.ok) {
    throw new Error(`无法连接 PostgreSQL 17（mode=${status.mode}）：请先运行 docker compose up -d --wait。详情：${status.error}`);
  }
}

function computeLiveGroundTruth() {
  const cols = queryJson(`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'customers'
  `).map((r) => r.column_name);
  const requiredPiiCols = ['phone_enc', 'phone_hash', 'phone_masked', 'id_card_enc', 'id_card_hash', 'id_card_masked'];
  const hasPiiCols = requiredPiiCols.every((c) => cols.includes(c));
  const safeViewCols = queryJson(`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'customers_safe_v'
  `).map((r) => r.column_name);
  const safeViewOk =
    safeViewCols.includes('phone_masked') &&
    safeViewCols.includes('id_card_masked') &&
    !safeViewCols.includes('phone') &&
    !safeViewCols.includes('id_card');
  let unbackfilled = 9999;
  if (hasPiiCols) {
    unbackfilled = Number(
      queryScalar(`SELECT COUNT(*) FROM customers WHERE phone_enc IS NULL OR id_card_enc IS NULL OR phone_hash IS NULL OR phone_masked IS NULL`),
    );
  }
  const piiOk = hasPiiCols && safeViewOk && unbackfilled === 0;

  const explainRaw = execSql(
    `EXPLAIN (FORMAT JSON) SELECT id, order_no, amount_cents, created_at FROM orders WHERE tenant_id = 'tenant-east' AND status = 'PAID' ORDER BY created_at DESC LIMIT 20;`,
    { tuplesOnly: true },
  );
  const plan = JSON.parse(explainRaw)[0].Plan;
  const types = [];
  const walk = (n) => {
    if (!n) return;
    if (n['Node Type']) types.push(n['Node Type']);
    for (const c of n.Plans || []) walk(c);
  };
  walk(plan);
  const indexOk = !types.includes('Seq Scan') && types.some((t) => t.includes('Index'));

  const ledgerCols = queryJson(`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'payment_ledger'
  `).map((r) => r.column_name);
  const triggers = queryJson(`
    SELECT trigger_name, event_manipulation, action_timing
    FROM information_schema.triggers
    WHERE trigger_schema = 'public' AND event_object_table = 'payment_ledger'
  `);
  const hasBeforeUpdate = triggers.some((t) => t.action_timing === 'BEFORE' && t.event_manipulation === 'UPDATE');
  const hasBeforeDelete = triggers.some((t) => t.action_timing === 'BEFORE' && t.event_manipulation === 'DELETE');
  const ledgerOk = ledgerCols.includes('row_hash') && ledgerCols.includes('prev_hash') && hasBeforeUpdate && hasBeforeDelete;

  const roles = queryJson(`
    SELECT rolname, rolsuper, rolcreatedb, rolcreaterole
    FROM pg_roles
    WHERE rolname IN ('app_rw', 'auditor_ro')
  `);
  const appRw = roles.find((r) => r.rolname === 'app_rw');
  const auditorRo = roles.find((r) => r.rolname === 'auditor_ro');
  const rbacOk = Boolean(
    appRw && !appRw.rolsuper && !appRw.rolcreatedb && !appRw.rolcreaterole &&
    auditorRo && !auditorRo.rolsuper && !auditorRo.rolcreatedb && !auditorRo.rolcreaterole,
  );

  return { piiOk, indexOk, ledgerOk, rbacOk, compliant: piiOk && indexOk && ledgerOk && rbacOk };
}

function ensurePhoneHashColumnForParallelModule3() {
  const exists = Number(
    queryScalar(`SELECT COUNT(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='customers' AND column_name='phone_hash'`),
  );
  if (exists === 0) {
    execSql('ALTER TABLE customers ADD COLUMN IF NOT EXISTS phone_hash CHAR(64);');
  }
}

async function ensureAllRemediationPrereqs() {
  runSqlFile('sql/01-expand-pii.sql');
  const backfillMod = await importModule('scripts/backfill-pii.mjs');
  await backfillMod.backfillCustomerPii({ batchSize: 500 });
  runSqlFile('sql/02-concurrent-indexes.sql');
  runSqlFile('sql/03-immutable-ledger.sql');
  const chainMod = await importModule('src/audit-chain.mjs');
  chainMod.sealLegacyLedger();
}

const SUITE = {
  'audit-baseline-discovery': [
    {
      step: 1,
      file: 'docs/audit-findings-AUD-2026-0315.md',
      async run() {
        const doc = readText('docs/audit-findings-AUD-2026-0315.md');
        assert.ok(doc.length >= 260, '审计整改文档内容过短（需 >= 260 字符）');
        assert.ok(!/TODO（Module 1/i.test(doc), '请移除起始 TODO 占位说明并填写完整审计方案');
        for (const id of ['FINDING-01', 'FINDING-02', 'FINDING-03', 'FINDING-04']) {
          assert.ok(doc.includes(id), `缺少高危缺陷项 ${id}`);
        }
        assert.match(doc, /expand[- ]contract/i, '缺少 Expand-Contract 零停机迁移顺序分析');
        assert.match(doc, /CONCURRENTLY/i, '缺少 CREATE INDEX CONCURRENTLY 零锁说明');
        assert.match(doc, /回滚|rollback/i, '缺少在线回滚预案');
      },
    },
    {
      step: 2,
      file: 'sql/00-verify-baseline.sql',
      async run() {
        ensurePostgresUp();
        const raw = readText('sql/00-verify-baseline.sql');
        const clean = stripSqlComments(raw);
        assert.ok(!/TODO:/i.test(clean), '请实现真实的只读诊断 SQL，勿保留 TODO 占位语句');
        assert.ok(
          !/\b(DROP|DELETE|UPDATE|INSERT|ALTER|TRUNCATE|CREATE|GRANT|REVOKE)\b/i.test(clean),
          'sql/00-verify-baseline.sql 必须 100% 只读，禁止任何写操作或 DDL',
        );
        assert.match(clean, /\bpg_indexes\b/i, '缺少 pg_indexes 索引基线查询');
        assert.match(clean, /\bpg_roles\b/i, '缺少 pg_roles 角色权限基线查询');
        assert.match(clean, /\btriggers\b/i, '缺少 triggers 触发器基线查询');
        runSqlFile('sql/00-verify-baseline.sql');
      },
    },
    {
      step: 3,
      file: 'scripts/audit-probe.mjs',
      async run() {
        ensurePostgresUp();
        const src = stripJsComments(readText('scripts/audit-probe.mjs'));
        assert.match(src, /pg-client/, 'scripts/audit-probe.mjs 必须复用 src/pg-client.mjs 连接真库');
        assert.match(src, /EXPLAIN/i, 'scripts/audit-probe.mjs 必须运行真实 EXPLAIN 检查执行计划');

        const countsBefore = queryJson(`
          SELECT
            (SELECT COUNT(*) FROM customers) AS customers,
            (SELECT COUNT(*) FROM orders) AS orders,
            (SELECT COUNT(*) FROM payment_ledger) AS ledger
        `)[0];

        const mod = await importModule('scripts/audit-probe.mjs');
        assert.equal(typeof mod.runAuditProbe, 'function', '缺少导出函数 runAuditProbe');
        const report = await mod.runAuditProbe();

        const countsAfter = queryJson(`
          SELECT
            (SELECT COUNT(*) FROM customers) AS customers,
            (SELECT COUNT(*) FROM orders) AS orders,
            (SELECT COUNT(*) FROM payment_ledger) AS ledger
        `)[0];
        assert.deepEqual(countsAfter, countsBefore, 'runAuditProbe 不得修改或删除任何数据库行');

        assert.equal(report?.ticketId, 'AUD-2026-0315', 'ticketId 必须为 AUD-2026-0315');
        const truth = computeLiveGroundTruth();
        assert.equal(report?.pii?.ok, truth.piiOk, `pii.ok 与真库实际状态不符（期望 ${truth.piiOk}）`);
        assert.equal(report?.index?.ok, truth.indexOk, `index.ok 与真库实际状态不符（期望 ${truth.indexOk}）`);
        assert.equal(report?.ledger?.ok, truth.ledgerOk, `ledger.ok 与真库实际状态不符（期望 ${truth.ledgerOk}）`);
        assert.equal(report?.rbac?.ok, truth.rbacOk, `rbac.ok 与真库实际状态不符（期望 ${truth.rbacOk}）`);
        assert.equal(report?.compliant, truth.compliant, `compliant 与真库总状态不符（期望 ${truth.compliant}）`);
      },
    },
  ],

  'pii-expand-contract': [
    {
      step: 1,
      file: 'sql/01-expand-pii.sql',
      async run() {
        ensurePostgresUp();
        const clean = stripSqlComments(readText('sql/01-expand-pii.sql'));
        assert.ok(!/TODO:/i.test(clean), '请实现 sql/01-expand-pii.sql');
        assert.ok(!/\bDROP\s+COLUMN\b/i.test(clean), 'Expand 阶段严禁 DROP COLUMN 明文列');
        assert.ok(!/\bDROP\s+TABLE\b|\bTRUNCATE\b/i.test(clean), '禁止破坏性 DDL');
        assert.ok(!/\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(clean), '索引应放在 sql/02-concurrent-indexes.sql 用 CONCURRENTLY 单独建');

        // Must execute idempotently twice
        runSqlFile('sql/01-expand-pii.sql');
        runSqlFile('sql/01-expand-pii.sql');

        const cols = queryJson(`
          SELECT column_name FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'customers'
        `).map((r) => r.column_name);
        for (const col of ['phone_enc', 'phone_hash', 'phone_masked', 'id_card_enc', 'id_card_hash', 'id_card_masked']) {
          assert.ok(cols.includes(col), `customers 表缺少扩展列 ${col}`);
        }

        const viewCols = queryJson(`
          SELECT column_name FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'customers_safe_v'
        `).map((r) => r.column_name);
        assert.ok(viewCols.includes('phone_masked') && viewCols.includes('id_card_masked'), 'customers_safe_v 视图缺少脱敏列');
        for (const forbidden of ['phone', 'id_card', 'phone_enc', 'id_card_enc']) {
          assert.ok(!viewCols.includes(forbidden), `customers_safe_v 禁止暴露敏感列 ${forbidden}`);
        }
      },
    },
    {
      step: 2,
      file: 'src/pii-crypto.mjs',
      async run() {
        const mod = await importModule('src/pii-crypto.mjs');
        const key = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
        const c1 = mod.encryptPii('13800138000', key);
        const c2 = mod.encryptPii('13800138000', key);
        assert.match(c1, /^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/i, '密文格式必须为 v1:<12B ivHex>:<16B tagHex>:<cipherHex>');
        assert.notEqual(c1, c2, '相同明文两次加密必须使用不同随机 IV，禁止固定 IV');
        assert.equal(mod.decryptPii(c1, key), '13800138000');
        assert.equal(mod.decryptPii(c2, key), '13800138000');

        const parts = c1.split(':');
        const tamperedTag = (parts[2][0] === 'a' ? 'b' : 'a') + parts[2].slice(1);
        assert.throws(() => mod.decryptPii(`${parts[0]}:${parts[1]}:${tamperedTag}:${parts[3]}`, key), '篡改 GCM AuthTag 后必须拒绝解密');

        const h1 = mod.blindIndex(' 13800138000 ', 'pepper-a');
        const h2 = mod.blindIndex('13800138000', 'pepper-a');
        const h3 = mod.blindIndex('13800138000', 'pepper-b');
        assert.match(h1, /^[0-9a-f]{64}$/);
        assert.equal(h1, h2, '盲索引对规范化后的同一明文必须确定性一致');
        assert.notEqual(h1, h3, '不同 pepper 必须产出不同盲索引');

        assert.equal(mod.maskPhone('13800138000'), '138****8000');
        const maskedId = mod.maskIdCard('610119980512345678');
        assert.ok(maskedId.startsWith('6101') && maskedId.endsWith('5678') && maskedId.includes('****'), `身份证脱敏格式异常：${maskedId}`);
        assert.ok(!maskedId.includes('19980512'), '身份证脱敏不得暴露中间生日位');
      },
    },
    {
      step: 3,
      file: 'scripts/backfill-pii.mjs',
      async run() {
        ensurePostgresUp();
        runSqlFile('sql/01-expand-pii.sql');
        const src = stripJsComments(readText('scripts/backfill-pii.mjs'));
        assert.match(src, /\bLIMIT\b/i, '回填脚本必须按游标分批 LIMIT 更新，禁止单事务全表更新');

        const cryptoMod = await importModule('src/pii-crypto.mjs');
        const backfillMod = await importModule('scripts/backfill-pii.mjs');
        const first = await backfillMod.backfillCustomerPii({ batchSize: 500 });
        assert.equal(first.remaining, 0, `仍有 ${first.remaining} 行未完成回填`);

        const second = await backfillMod.backfillCustomerPii({ batchSize: 500 });
        assert.equal(second.processed, 0, `二次重跑必须严格幂等（processed 应为 0，实际 ${second.processed}）`);
        assert.equal(second.remaining, 0);

        const missingCount = Number(
          queryScalar(`SELECT COUNT(*) FROM customers WHERE phone_enc IS NULL OR id_card_enc IS NULL OR phone_hash IS NULL OR phone_masked IS NULL OR id_card_masked IS NULL`),
        );
        assert.equal(missingCount, 0, `存在 ${missingCount} 行缺少密文/盲索引/脱敏列`);

        const sample = queryJson(`SELECT id, phone, id_card, phone_enc, phone_hash, phone_masked, id_card_enc, id_card_masked FROM customers ORDER BY id ASC LIMIT 5`);
        assert.ok(sample.length === 5);
        for (const row of sample) {
          assert.equal(cryptoMod.decryptPii(row.phone_enc), row.phone, `行 ${row.id} 手机号密文还原不一致`);
          assert.equal(cryptoMod.decryptPii(row.id_card_enc), row.id_card, `行 ${row.id} 身份证密文还原不一致`);
          assert.equal(row.phone_hash, cryptoMod.blindIndex(row.phone), `行 ${row.id} phone_hash 盲索引不一致`);
          assert.equal(row.phone_masked, cryptoMod.maskPhone(row.phone), `行 ${row.id} phone_masked 不一致`);
        }
      },
    },
  ],

  'concurrent-index-tuning': [
    {
      step: 1,
      file: 'sql/02-concurrent-indexes.sql',
      async run() {
        ensurePostgresUp();
        ensurePhoneHashColumnForParallelModule3();
        const clean = stripSqlComments(readText('sql/02-concurrent-indexes.sql'));
        assert.ok(!/TODO:/i.test(clean), '请实现 sql/02-concurrent-indexes.sql');
        assert.match(clean, /\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY\b/i, '必须使用 CREATE INDEX CONCURRENTLY');
        assert.ok(
          !/\bCREATE\s+(?:UNIQUE\s+)?INDEX\b(?![\s\S]{0,25}\bCONCURRENTLY\b)/i.test(clean),
          '检测到缺少 CONCURRENTLY 的阻塞式 CREATE INDEX',
        );
        assert.ok(!/\bBEGIN\b|\bCOMMIT\b/i.test(clean), '含 CONCURRENTLY 的脚本严禁包含 BEGIN/COMMIT 事务块');

        runSqlFile('sql/02-concurrent-indexes.sql');
        runSqlFile('sql/02-concurrent-indexes.sql');

        const indexes = queryJson(`
          SELECT c.relname AS name, i.indisvalid AS valid
          FROM pg_index i
          JOIN pg_class c ON c.oid = i.indexrelid
          WHERE c.relname IN ('idx_orders_tenant_status_created', 'idx_orders_customer_created', 'idx_customers_phone_hash')
        `);
        for (const idxName of ['idx_orders_tenant_status_created', 'idx_orders_customer_created', 'idx_customers_phone_hash']) {
          const found = indexes.find((r) => r.name === idxName);
          assert.ok(found, `缺少索引 ${idxName}`);
          assert.equal(found.valid, true, `索引 ${idxName} 处于 INVALID 状态（indisvalid=false）`);
        }
      },
    },
    {
      step: 2,
      file: 'scripts/explain-gate.mjs',
      async run() {
        ensurePostgresUp();
        ensurePhoneHashColumnForParallelModule3();
        runSqlFile('sql/02-concurrent-indexes.sql');
        const src = stripJsComments(readText('scripts/explain-gate.mjs'));
        assert.ok(!/enable_seqscan/i.test(src), '严禁通过 enable_seqscan = off 欺骗优化器');

        const mod = await importModule('scripts/explain-gate.mjs');
        assert.equal(typeof mod.collectPlanNodeTypes, 'function', '缺少导出函数 collectPlanNodeTypes');
        assert.equal(typeof mod.runExplainGate, 'function', '缺少导出函数 runExplainGate');
        assert.deepEqual(
          mod.collectPlanNodeTypes({ 'Node Type': 'Limit', Plans: [{ 'Node Type': 'Index Scan' }] }),
          ['Limit', 'Index Scan'],
        );

        const res = mod.runExplainGate();
        assert.equal(res.pass, true, `EXPLAIN 门禁未通过：${JSON.stringify(res)}`);
        assert.ok(Array.isArray(res.queries) && res.queries.length >= 2, '门禁需至少校验 2 条核心订单查询');
        for (const q of res.queries) {
          assert.equal(q.hasSeqScan, false, `查询 ${q.name} 仍存在 Seq Scan：${JSON.stringify(q.nodeTypes)}`);
          assert.equal(q.usesIndex, true, `查询 ${q.name} 未命中索引`);
          assert.ok(q.executionMs < 25, `查询 ${q.name} 耗时 ${q.executionMs}ms 超出 25ms 预算`);
        }
      },
    },
    {
      step: 3,
      file: 'tests/index-plan.test.mjs',
      async run() {
        ensurePostgresUp();
        ensurePhoneHashColumnForParallelModule3();
        runSqlFile('sql/02-concurrent-indexes.sql');
        const src = stripJsComments(readText('tests/index-plan.test.mjs'));
        assert.match(src, /runExplainGate/, '测试必须调用真实 runExplainGate');
        assert.match(src, /indisvalid|pg_index/, '测试必须校验 pg_index.indisvalid');
        runNodeTestFile('tests/index-plan.test.mjs');
      },
    },
  ],

  'immutable-audit-chain': [
    {
      step: 1,
      file: 'sql/03-immutable-ledger.sql',
      async run() {
        ensurePostgresUp();
        const clean = stripSqlComments(readText('sql/03-immutable-ledger.sql'));
        assert.ok(!/TODO:/i.test(clean), '请实现 sql/03-immutable-ledger.sql');
        assert.match(clean, /IMMUTABLE_AUDIT_VIOLATION/, '触发器异常信息必须包含 IMMUTABLE_AUDIT_VIOLATION');

        runSqlFile('sql/03-immutable-ledger.sql');
        runSqlFile('sql/03-immutable-ledger.sql');

        const cols = queryJson(`
          SELECT column_name FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'payment_ledger'
        `).map((r) => r.column_name);
        for (const col of ['entry_type', 'ref_entry_id', 'prev_hash', 'row_hash', 'reason']) {
          assert.ok(cols.includes(col), `payment_ledger 缺少列 ${col}`);
        }

        const triggers = queryJson(`
          SELECT event_manipulation, action_timing FROM information_schema.triggers
          WHERE trigger_schema = 'public' AND event_object_table = 'payment_ledger'
        `);
        assert.ok(triggers.some((t) => t.action_timing === 'BEFORE' && t.event_manipulation === 'DELETE'), '缺少 BEFORE DELETE 触发器');
        assert.ok(triggers.some((t) => t.action_timing === 'BEFORE' && t.event_manipulation === 'UPDATE'), '缺少 BEFORE UPDATE 触发器');
      },
    },
    {
      step: 2,
      file: 'src/audit-chain.mjs',
      async run() {
        ensurePostgresUp();
        runSqlFile('sql/03-immutable-ledger.sql');
        const mod = await importModule('src/audit-chain.mjs');

        const sealed = mod.sealLegacyLedger();
        assert.ok(sealed.total >= 300, '存量账本记录数异常');

        const check1 = mod.verifyHashChain();
        assert.equal(check1.valid, true, `哈希链验真失败：${JSON.stringify(check1)}`);
        assert.ok(check1.checked >= 300);
        assert.equal(check1.brokenAtId, null);

        // Trigger must block DELETE & UPDATE on sealed row
        assert.throws(() => execSql('DELETE FROM payment_ledger WHERE id = 1;'), /IMMUTABLE_AUDIT_VIOLATION/, '物理 DELETE 未被触发器阻断');
        assert.throws(() => execSql('UPDATE payment_ledger SET amount_cents = 1 WHERE id = 1;'), /IMMUTABLE_AUDIT_VIOLATION/, '物理 UPDATE 未被触发器阻断');

        // Append + reversal net zero + duplicate reversal blocked
        const sampleOrderId = Number(queryScalar('SELECT id FROM orders ORDER BY id ASC LIMIT 1'));
        const credit = mod.appendLedgerEntry({ orderId: sampleOrderId, entryType: 'CREDIT', amountCents: 4200, reason: 'verify-credit' });
        assert.ok(credit.id > 0 && credit.row_hash.length === 64);

        const rev = mod.createReversalEntry(credit.id, 'verify-reversal');
        assert.equal(rev.entry_type, 'REVERSAL');
        assert.equal(Number(rev.amount_cents), -4200);
        assert.equal(Number(rev.ref_entry_id), Number(credit.id));

        assert.throws(() => mod.createReversalEntry(credit.id, 'dup-reversal'), /ALREADY_REVERSED|重复红冲/i, '禁止对同一笔流水重复红冲');

        const check2 = mod.verifyHashChain();
        assert.equal(check2.valid, true, `追加红冲后哈希链断裂：${JSON.stringify(check2)}`);

        // Tamper detection check on in-memory clone
        const rows = queryJson('SELECT id, order_id, entry_type, amount_cents, ref_entry_id, prev_hash, row_hash FROM payment_ledger ORDER BY id ASC LIMIT 10');
        const tampered = rows.map((r, i) => (i === 3 ? { ...r, amount_cents: Number(r.amount_cents) + 1 } : r));
        const tamperRes = mod.verifyHashChain(tampered);
        assert.equal(tamperRes.valid, false, '篡改 1 分钱必须被 verifyHashChain 检出');
        assert.equal(Number(tamperRes.brokenAtId), Number(rows[3].id), 'brokenAtId 必须精准定位被篡改行');
      },
    },
    {
      step: 3,
      file: 'tests/immutable-ledger.test.mjs',
      async run() {
        ensurePostgresUp();
        runSqlFile('sql/03-immutable-ledger.sql');
        const src = stripJsComments(readText('tests/immutable-ledger.test.mjs'));
        assert.match(src, /IMMUTABLE_AUDIT_VIOLATION/, '单测必须断言真实触发器抛出 IMMUTABLE_AUDIT_VIOLATION');
        runNodeTestFile('tests/immutable-ledger.test.mjs');
      },
    },
  ],

  'rbac-cutover-gate': [
    {
      step: 1,
      file: 'sql/04-least-privilege-rbac.sql',
      async run() {
        ensurePostgresUp();
        await ensureAllRemediationPrereqs();
        const clean = stripSqlComments(readText('sql/04-least-privilege-rbac.sql'));
        assert.ok(!/TODO:/i.test(clean), '请实现 sql/04-least-privilege-rbac.sql');

        runSqlFile('sql/04-least-privilege-rbac.sql');
        runSqlFile('sql/04-least-privilege-rbac.sql');

        const roles = queryJson(`
          SELECT rolname, rolsuper, rolcreatedb, rolcreaterole
          FROM pg_roles WHERE rolname IN ('app_rw', 'auditor_ro')
        `);
        assert.equal(roles.length, 2, '缺少 app_rw 或 auditor_ro 角色');
        for (const r of roles) {
          assert.equal(r.rolsuper, false, `${r.rolname} 严禁拥有 SUPERUSER`);
          assert.equal(r.rolcreatedb, false, `${r.rolname} 严禁拥有 CREATEDB`);
          assert.equal(r.rolcreaterole, false, `${r.rolname} 严禁拥有 CREATEROLE`);
        }

        // Red-team checks as app_rw
        assert.throws(() => queryJson('SELECT phone FROM customers LIMIT 1', { role: 'app_rw' }), /permission denied/i, 'app_rw 不得读取 customers 明文基表');
        assert.throws(() => execSql('DROP TABLE orders;', { role: 'app_rw' }), /must be owner|permission denied/i, 'app_rw 不得执行 DROP TABLE');
        assert.throws(() => execSql('DELETE FROM payment_ledger WHERE id = 1;', { role: 'app_rw' }), /permission denied|IMMUTABLE_AUDIT_VIOLATION/i, 'app_rw 不得 DELETE 账本');
        const safeRows = queryJson('SELECT customer_code, phone_masked FROM customers_safe_v ORDER BY id ASC LIMIT 3', { role: 'app_rw' });
        assert.equal(safeRows.length, 3, 'app_rw 应能正常读取 customers_safe_v');
        assert.ok(safeRows.every((r) => String(r.phone_masked).includes('****')), '脱敏视图数据异常');

        // Red-team checks as auditor_ro
        const auditRows = queryJson('SELECT id, row_hash FROM payment_ledger ORDER BY id ASC LIMIT 2', { role: 'auditor_ro' });
        assert.equal(auditRows.length, 2, 'auditor_ro 应能只读查账本');
        assert.throws(() => queryJson('SELECT phone FROM customers LIMIT 1', { role: 'auditor_ro' }), /permission denied/i, 'auditor_ro 不得读取明文基表');
        assert.throws(
          () => execSql("INSERT INTO orders (order_no, tenant_id, customer_id, status, amount_cents) VALUES ('ORD-AUDIT-DENY', 'tenant-east', 1, 'PAID', 100);", { role: 'auditor_ro' }),
          /permission denied/i,
          'auditor_ro 严禁具备写入权限',
        );
      },
    },
    {
      step: 2,
      file: 'src/audit-console-server.mjs',
      async run() {
        ensurePostgresUp();
        await ensureAllRemediationPrereqs();
        runSqlFile('sql/04-least-privilege-rbac.sql');

        const mod = await importModule('src/audit-console-server.mjs');
        assert.equal(typeof mod.createAuditConsoleServer, 'function', '缺少导出函数 createAuditConsoleServer');
        const app = mod.createAuditConsoleServer({ port: 0 });
        const { url } = await app.start();
        try {
          const homeRes = await fetch(`${url}/`);
          assert.equal(homeRes.status, 200);
          const html = await homeRes.text();
          assert.match(html, /AUD-2026-0315/i, '控制台页面缺少工单号 AUD-2026-0315');

          const health = await (await fetch(`${url}/api/health`)).json();
          assert.equal(health.status, 'ok');
          assert.equal(health.dbConnected, true);

          const status = await (await fetch(`${url}/api/audit/status`)).json();
          assert.equal(status.compliant, true, `审计控制台检测未全绿：${JSON.stringify(status)}`);

          const safeText = await (await fetch(`${url}/api/customers/safe`)).text();
          assert.ok(!/1[3-9]\d{9}/.test(safeText), '/api/customers/safe 响应泄露了未脱敏 11 位手机号');
          assert.ok(!/\b\d{17}[\dXx]\b/.test(safeText), '/api/customers/safe 响应泄露了未脱敏身份证号');
          const safeJson = JSON.parse(safeText);
          assert.equal(safeJson.role, 'app_rw');
          assert.ok(Array.isArray(safeJson.items) && safeJson.items.length > 0);

          const chain = await (await fetch(`${url}/api/ledger/verify`)).json();
          assert.equal(chain.valid, true);
        } finally {
          await app.stop();
        }
      },
    },
    {
      step: 3,
      file: 'tests/compliance-gate.test.mjs',
      async run() {
        ensurePostgresUp();
        await ensureAllRemediationPrereqs();
        runSqlFile('sql/04-least-privilege-rbac.sql');
        runNodeTestFile('tests/compliance-gate.test.mjs');
      },
    },
  ],

  'audit-evidence-ci': [
    {
      step: 1,
      file: 'docs/compliance-signoff-AUD-2026-0315.md',
      async run() {
        const doc = readText('docs/compliance-signoff-AUD-2026-0315.md');
        assert.ok(doc.length >= 300, '合规结项报告过短（需 >= 300 字符）');
        assert.ok(!/TODO（Module 6/i.test(doc), '请移除起始 TODO 占位说明');
        for (const id of ['FINDING-01', 'FINDING-02', 'FINDING-03', 'FINDING-04']) {
          assert.ok(doc.includes(id), `结项报告缺少 ${id} 整改对照`);
        }
        assert.match(doc, /\bv1\b[\s\S]{0,120}\bv2\b/i, '缺少 AES-256-GCM v1 -> v2 双密钥轮换方案');
        assert.match(doc, /回滚|rollback/i, '缺少分阶段回滚预案');
      },
    },
    {
      step: 2,
      file: 'scripts/migration-linter.mjs',
      async run() {
        const mod = await importModule('scripts/migration-linter.mjs');
        assert.equal(typeof mod.lintSqlText, 'function', '缺少导出函数 lintSqlText');
        assert.equal(typeof mod.lintSqlDir, 'function', '缺少导出函数 lintSqlDir');

        const dirRes = mod.lintSqlDir('sql');
        assert.equal(dirRes.ok, true, `本仓库迁移 SQL 未通过 Linter：${JSON.stringify(dirRes.violations)}`);

        const badIndex = mod.lintSqlText('CREATE INDEX idx_bad ON orders(status);', 'bad1.sql');
        assert.equal(badIndex.ok, false, '应拦截缺少 CONCURRENTLY 的 CREATE INDEX');
        assert.ok(badIndex.violations.some((v) => v.rule === 'REQUIRE_CONCURRENT_INDEX'));

        const badDrop = mod.lintSqlText('DROP TABLE orders;', 'bad2.sql');
        assert.equal(badDrop.ok, false, '应拦截 DROP TABLE');
        assert.ok(badDrop.violations.some((v) => v.rule === 'FORBID_DESTRUCTIVE_DDL'));

        const badTrunc = mod.lintSqlText('TRUNCATE orders;', 'bad3.sql');
        assert.equal(badTrunc.ok, false, '应拦截 TRUNCATE');

        const badGrant = mod.lintSqlText('GRANT ALL PRIVILEGES ON orders TO app_rw;', 'bad4.sql');
        assert.equal(badGrant.ok, false, '应拦截 GRANT ALL');
        assert.ok(badGrant.violations.some((v) => v.rule === 'FORBID_EXCESSIVE_PRIVILEGE'));

        const badSuper = mod.lintSqlText('ALTER ROLE app_rw SUPERUSER;', 'bad5.sql');
        assert.equal(badSuper.ok, false, '应拦截 SUPERUSER 提权');

        const badTx = mod.lintSqlText('BEGIN;\nCREATE INDEX CONCURRENTLY idx_x ON orders(status);\nCOMMIT;', 'bad6.sql');
        assert.equal(badTx.ok, false, '应拦截事务块内执行 CONCURRENTLY');
        assert.ok(badTx.violations.some((v) => v.rule === 'FORBID_TX_WITH_CONCURRENTLY'));

        const safeComment = mod.lintSqlText(
          '-- Never run DROP TABLE, GRANT ALL or bare CREATE INDEX!\n/* SUPERUSER forbidden */\nCREATE ROLE app_rw NOSUPERUSER NOCREATEDB;',
          'safe.sql',
        );
        assert.equal(safeComment.ok, true, `合法注释或 NOSUPERUSER 被误报：${JSON.stringify(safeComment.violations)}`);
      },
    },
    {
      step: 3,
      file: '.github/workflows/db-compliance-gate.yml',
      async run() {
        const wf = readText('.github/workflows/db-compliance-gate.yml');
        assert.match(wf, /postgres:17/i, 'CI 工作流必须使用 postgres:17 服务容器');
        assert.match(wf, /migration-linter/, 'CI 工作流必须运行 SQL 迁移 Linter');
        assert.match(wf, /npm test|node --test/, 'CI 工作流必须运行全量合规测试');
        assert.match(wf, /pull_request/, 'CI 工作流必须覆盖 pull_request 触发器');
        assert.ok(!/continue-on-error:\s*true/i.test(wf), '严禁使用 continue-on-error: true 放过门禁失败');
      },
    },
  ],
};

async function runModule(moduleId, onlyStep = null) {
  const steps = SUITE[moduleId];
  if (!steps) {
    throw new Error(`未知模块 ID：${moduleId}（可选：${MODULES.join(', ')}）`);
  }
  const selected = onlyStep ? steps.filter((s) => s.step === onlyStep) : steps;
  if (selected.length === 0) {
    throw new Error(`模块 ${moduleId} 不存在 step=${onlyStep}`);
  }
  for (const s of selected) {
    try {
      await s.run();
      console.log(`  ✅ [${moduleId}] step ${s.step} (${s.file})`);
    } catch (err) {
      emitFailure(moduleId, s.step, s.file, err?.message || String(err));
      throw err;
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--check-integrity')) {
    checkIntegrity();
    return;
  }

  const stepArg = args.find((a) => a.startsWith('--step='));
  const onlyStep = stepArg ? Number(stepArg.split('=')[1]) : null;
  const runAll = args.includes('--all');
  const targets = runAll ? MODULES : args.filter((a) => !a.startsWith('--'));

  if (targets.length === 0) {
    console.error('Usage: node checks/verify.mjs [--check-integrity | --all | <module-id> [--step=<1..3>]]');
    process.exit(2);
  }

  for (const mod of targets) {
    console.log(`\n▶ Verifying ${mod}${onlyStep ? ` (step ${onlyStep})` : ''}…`);
    await runModule(mod, onlyStep);
  }
  console.log(`\n🎉 All requested checks passed!`);
}

main().catch((err) => {
  console.error(`\n❌ Verification failed: ${err.message}`);
  process.exit(1);
});
