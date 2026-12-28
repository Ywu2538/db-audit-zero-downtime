-- TODO (Module 4 · Step 1): 为 payment_ledger 增加哈希链/红冲列并挂载 BEFORE UPDATE OR DELETE 阻断触发器
-- 要求触发器遇到物理 DELETE 或对已密封记录的 UPDATE 直接 RAISE EXCEPTION 'IMMUTABLE_AUDIT_VIOLATION: ...' USING ERRCODE = 'P0001'
SELECT 'TODO: implement sql/03-immutable-ledger.sql' AS status;
