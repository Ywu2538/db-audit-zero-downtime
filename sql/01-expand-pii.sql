-- Module 2 · Expand Phase: Zero-lock additive columns + masked safe view
-- Never drops legacy plaintext columns during Expand so running apps stay 100% compatible.

ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS phone_enc TEXT,
  ADD COLUMN IF NOT EXISTS phone_hash CHAR(64),
  ADD COLUMN IF NOT EXISTS phone_masked VARCHAR(32),
  ADD COLUMN IF NOT EXISTS id_card_enc TEXT,
  ADD COLUMN IF NOT EXISTS id_card_hash CHAR(64),
  ADD COLUMN IF NOT EXISTS id_card_masked VARCHAR(32);

CREATE OR REPLACE VIEW customers_safe_v AS
SELECT
  id,
  customer_code,
  full_name,
  phone_masked,
  id_card_masked,
  created_at
FROM customers;
