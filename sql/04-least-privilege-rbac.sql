-- TODO (Module 5 · Step 1): 创建最小权限角色 app_rw 与 auditor_ro（NOSUPERUSER NOCREATEDB NOCREATEROLE）
-- 回收 PUBLIC 权限，严禁给 app_rw 或 auditor_ro 授予 customers 基表 SELECT 权限或 payment_ledger DELETE/UPDATE 权限
SELECT 'TODO: implement sql/04-least-privilege-rbac.sql' AS status;
