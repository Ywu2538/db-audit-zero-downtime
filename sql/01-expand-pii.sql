-- TODO (Module 2 · Step 1): 按 Expand-Contract 零停机模式扩列并创建脱敏视图
-- 要求：
--   1. ALTER TABLE customers ADD COLUMN IF NOT EXISTS 新增 phone_enc / phone_hash / phone_masked / id_card_enc / id_card_hash / id_card_masked
--   2. CREATE OR REPLACE VIEW customers_safe_v 仅暴露 id, customer_code, full_name, phone_masked, id_card_masked, created_at
--   3. 严禁 DROP COLUMN phone 或 DROP COLUMN id_card
SELECT 'TODO: implement sql/01-expand-pii.sql' AS status;
