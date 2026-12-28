-- Legacy production database seed for AUD-2026-0315 (deliberately non-compliant baseline)
-- 4 audit findings present in this schema:
--   FINDING-01: Plaintext phone & id_card stored directly in customers (no encryption, no masked view)
--   FINDING-02: 15,000 orders with ZERO composite index -> Seq Scan on hot tenant/status/time pagination
--   FINDING-03: payment_ledger allows physical DELETE/UPDATE with no trigger and no SHA-256 hash chain
--   FINDING-04: Application connects as SUPERUSER (audit_admin) with no app_rw / auditor_ro roles

CREATE TABLE IF NOT EXISTS customers (
  id BIGSERIAL PRIMARY KEY,
  customer_code VARCHAR(32) NOT NULL UNIQUE,
  full_name VARCHAR(64) NOT NULL,
  phone VARCHAR(32) NOT NULL,
  id_card VARCHAR(32) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id BIGSERIAL PRIMARY KEY,
  order_no VARCHAR(40) NOT NULL UNIQUE,
  tenant_id VARCHAR(32) NOT NULL,
  customer_id BIGINT NOT NULL REFERENCES customers(id),
  status VARCHAR(24) NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_ledger (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES orders(id),
  amount_cents INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed 5,000 customers with realistic deterministic plaintext Chinese PII (idempotent if empty)
INSERT INTO customers (customer_code, full_name, phone, id_card, created_at)
SELECT
  'CUST-' || LPAD(g::text, 6, '0'),
  (ARRAY['林星辰','陈一文','周明远','苏清禾','赵知行','许嘉宁','沈知夏','顾言蹊'])[1 + (g % 8)] || '#' || g,
  '1' || (ARRAY['38','39','50','58','86','88'])[1 + (g % 6)] || LPAD(((g * 7919) % 100000000)::text, 8, '0'),
  '6101' || LPAD((1988 + (g % 18))::text, 4, '0') || LPAD((1 + (g % 12))::text, 2, '0') || LPAD((1 + (g % 28))::text, 2, '0') || LPAD(((g * 104729) % 10000)::text, 4, '0'),
  TIMESTAMP '2026-01-01 00:00:00+00' + (g || ' minutes')::interval
FROM generate_series(1, 5000) AS g
WHERE NOT EXISTS (SELECT 1 FROM customers LIMIT 1);

-- Seed 15,000 orders across 3 tenants and 4 statuses with ZERO secondary indexes
INSERT INTO orders (order_no, tenant_id, customer_id, status, amount_cents, created_at)
SELECT
  'ORD-2026-' || LPAD(g::text, 7, '0'),
  (ARRAY['tenant-east','tenant-west','tenant-north'])[1 + (g % 3)],
  1 + ((g * 37) % 5000),
  (ARRAY['PAID','PAID','PENDING','REFUNDED','CANCELLED'])[1 + (g % 5)],
  1900 + ((g * 173) % 98000),
  TIMESTAMP '2026-01-01 00:00:00+00' + ((g * 4) || ' minutes')::interval
FROM generate_series(1, 15000) AS g
WHERE NOT EXISTS (SELECT 1 FROM orders LIMIT 1);

-- Seed 300 legacy payment_ledger rows (mutable, no hash chain)
INSERT INTO payment_ledger (order_id, amount_cents, created_at)
SELECT
  o.id,
  o.amount_cents,
  o.created_at + INTERVAL '15 seconds'
FROM orders o
WHERE o.status = 'PAID'
ORDER BY o.id ASC
LIMIT 300
ON CONFLICT DO NOTHING;

-- Ensure idempotency when payment_ledger already populated (guard above only runs on fresh DB)
DELETE FROM payment_ledger
WHERE id > 300
  AND NOT EXISTS (
    SELECT 1 FROM information_schema.triggers
    WHERE trigger_schema = 'public' AND event_object_table = 'payment_ledger'
  );

ANALYZE customers;
ANALYZE orders;
ANALYZE payment_ledger;
