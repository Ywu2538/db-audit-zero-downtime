-- Module 3 · Zero-Lock Concurrent Indexes (MUST run outside any explicit transaction block)
-- Ensures phone_hash exists if this parallel module runs before Module 2.

ALTER TABLE customers ADD COLUMN IF NOT EXISTS phone_hash CHAR(64);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_orders_tenant_status_created
  ON orders (tenant_id, status, created_at DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_orders_customer_created
  ON orders (customer_id, created_at DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_customers_phone_hash
  ON customers (phone_hash);

ANALYZE orders;
ANALYZE customers;
