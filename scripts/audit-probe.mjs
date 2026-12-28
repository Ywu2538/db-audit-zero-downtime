import { queryExplainJson, queryJson, queryScalar } from '../src/pg-client.mjs';

function collectNodeTypes(planNode, acc = []) {
  if (!planNode) return acc;
  if (planNode['Node Type']) acc.push(planNode['Node Type']);
  for (const child of planNode.Plans || []) collectNodeTypes(child, acc);
  return acc;
}

function checkPiiCompliance() {
  const cols = queryJson(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'customers'
  `).map((r) => r.column_name);

  const requiredCols = ['phone_enc', 'phone_hash', 'phone_masked', 'id_card_enc', 'id_card_hash', 'id_card_masked'];
  const missingCols = requiredCols.filter((c) => !cols.includes(c));

  const viewCols = queryJson(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'customers_safe_v'
  `).map((r) => r.column_name);

  const safeViewReady =
    viewCols.includes('phone_masked') &&
    viewCols.includes('id_card_masked') &&
    !viewCols.includes('phone') &&
    !viewCols.includes('id_card');

  const totalCustomers = Number(queryScalar('SELECT COUNT(*) FROM customers'));
  const unbackfilled = missingCols.length === 0
    ? Number(
        queryScalar(
          'SELECT COUNT(*) FROM customers WHERE phone_enc IS NULL OR id_card_enc IS NULL OR phone_hash IS NULL OR phone_masked IS NULL',
        ),
      )
    : totalCustomers;

  const ok = missingCols.length === 0 && safeViewReady && unbackfilled === 0;
  return { ok, totalCustomers, unbackfilled, missingCols, safeViewReady };
}

function checkIndexPlan() {
  const explain = queryExplainJson(`
    EXPLAIN (ANALYZE, FORMAT JSON)
    SELECT id, order_no, amount_cents, created_at
    FROM orders
    WHERE tenant_id = 'tenant-east' AND status = 'PAID'
    ORDER BY created_at DESC
    LIMIT 20
  `);
  const nodeTypes = collectNodeTypes(explain?.Plan);
  const hasSeqScan = nodeTypes.includes('Seq Scan');
  const usesIndex = nodeTypes.some((t) => t.includes('Index'));
  const executionMs = Number((explain?.['Execution Time'] ?? 0).toFixed(2));
  return { ok: !hasSeqScan && usesIndex, hasSeqScan, usesIndex, executionMs, nodeTypes };
}

function checkLedgerImmutability() {
  const cols = queryJson(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'payment_ledger'
  `).map((r) => r.column_name);

  const triggers = queryJson(`
    SELECT trigger_name, action_timing, event_manipulation
    FROM information_schema.triggers
    WHERE trigger_schema = 'public' AND event_object_table = 'payment_ledger'
  `);
  const hasBeforeUpdate = triggers.some((t) => t.action_timing === 'BEFORE' && t.event_manipulation === 'UPDATE');
  const hasBeforeDelete = triggers.some((t) => t.action_timing === 'BEFORE' && t.event_manipulation === 'DELETE');
  const hasHashCols = cols.includes('prev_hash') && cols.includes('row_hash');
  return {
    ok: hasHashCols && hasBeforeUpdate && hasBeforeDelete,
    hasHashCols,
    hasBeforeUpdate,
    hasBeforeDelete,
    triggerCount: triggers.length,
  };
}

function checkLeastPrivilegeRoles() {
  const roles = queryJson(`
    SELECT rolname, rolsuper, rolcreatedb, rolcreaterole
    FROM pg_roles
    WHERE rolname IN ('app_rw', 'auditor_ro')
    ORDER BY rolname
  `);
  const appRw = roles.find((r) => r.rolname === 'app_rw') || null;
  const auditorRo = roles.find((r) => r.rolname === 'auditor_ro') || null;
  const ok = Boolean(
    appRw && !appRw.rolsuper && !appRw.rolcreatedb && !appRw.rolcreaterole &&
    auditorRo && !auditorRo.rolsuper && !auditorRo.rolcreatedb && !auditorRo.rolcreaterole,
  );
  return { ok, roles };
}

export async function runAuditProbe() {
  const pii = checkPiiCompliance();
  const index = checkIndexPlan();
  const ledger = checkLedgerImmutability();
  const rbac = checkLeastPrivilegeRoles();
  return {
    ticketId: 'AUD-2026-0315',
    checkedAt: new Date().toISOString(),
    pii,
    index,
    ledger,
    rbac,
    compliant: Boolean(pii.ok && index.ok && ledger.ok && rbac.ok),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runAuditProbe()
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
      process.exit(report.compliant ? 0 : 1);
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
