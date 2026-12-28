# 合规审计整改方案与零停机路线图 · AUD-2026-0315

## 1. 4 项高危缺陷定级与影响面（FINDING-01 ~ FINDING-04）

| 缺陷编号 | 风险等级 | 涉及对象 | 现网违规现象 | 整改目标与验收标准 |
| --- | --- | --- | --- | --- |
| **FINDING-01** | P0（等保红线） | `customers` | 5,000 行客户记录以明文存储 `phone` 与 `id_card`，且无脱敏安全视图 | 按 Expand-Contract 新增 `phone_enc`/`phone_hash`/`phone_masked`/`id_card_enc`/`id_card_hash`/`id_card_masked` 与 `customers_safe_v`；采用 AES-256-GCM 随机 12B IV + HMAC-SHA256 盲索引，按 500 行游标分批幂等回填，业务切流后 0 明文暴露 |
| **FINDING-02** | P1（性能红线） | `orders` | 15,000 行订单表缺少复合排序索引，多租户订单分页查询触发全表 `Seq Scan` + 内存 `Sort` | 在显式事务块外使用 `CREATE INDEX CONCURRENTLY` 建立 `(tenant_id, status, created_at DESC)`、`(customer_id, created_at DESC)` 与 `customers(phone_hash)`，并通过真实 `EXPLAIN (ANALYZE, FORMAT JSON)` 断言 0 `Seq Scan` 且耗时 `< 25ms` |
| **FINDING-03** | P0（财务红线） | `payment_ledger` | 财务流水表允许物理 `DELETE` / `UPDATE`，且缺少密码学完整性校验 | 扩充 `entry_type`、`ref_entry_id`、`prev_hash`、`row_hash`、`reason`；挂载 `BEFORE UPDATE OR DELETE` 触发器抛 `P0001 IMMUTABLE_AUDIT_VIOLATION`；纠错仅允许追加负数 `REVERSAL` 红冲流水并维护全链 SHA-256 哈希指针 |
| **FINDING-04** | P0（安全红线） | `audit_admin` 角色 | 应用与审计共用 `SUPERUSER` 账号直连数据库，可绕过一切权限控制与触发器策略 | 彻底回收 `PUBLIC` 权限，创建 `NOSUPERUSER NOCREATEDB NOCREATEROLE` 的最小权限角色 `app_rw`（仅可读写订单/追加账本/查 `customers_safe_v`）与只读角色 `auditor_ro` |

## 2. Expand-Contract 零停机迁移顺序与 PostgreSQL 锁级别分析

生产环境严禁停服维护窗口，也严禁在业务高峰执行会阻塞 DQL/DML 的重锁 DDL，本整改严格按以下 4 阶段推进：

1. **阶段 1 · Expand 零锁扩列（`sql/01-expand-pii.sql`）**：PostgreSQL 11+ 对新增无 volatile 默认值的可空列仅更新元数据，几乎瞬间完成；同步创建 `customers_safe_v` 脱敏视图。**严禁**在本阶段执行 `DROP COLUMN phone` 或 `DROP COLUMN id_card`，避免老版本应用读写直接报错。
2. **阶段 2 · 游标分批幂等回填（`scripts/backfill-pii.mjs`）**：按 `WHERE id > lastId AND phone_enc IS NULL ORDER BY id ASC LIMIT 500` 短事务分批更新，杜绝长事务造成表膨胀、WAL 突增与行锁堆积。
3. **阶段 3 · 无阻塞建索引（`sql/02-concurrent-indexes.sql`）**：普通 `CREATE INDEX` 会持有 `SHARE` 锁阻塞整表全部写入；改用 `CREATE INDEX CONCURRENTLY` 仅持有 `SHARE UPDATE EXCLUSIVE` 锁，线上 `INSERT/UPDATE/DELETE` 全程无阻塞。注意 PostgreSQL 禁止在显式 `BEGIN ... COMMIT` 事务块内执行 `CONCURRENTLY`，必须自动提交模式执行并核验 `pg_index.indisvalid = true`。
4. **阶段 4 · 防篡改触发器与 RBAC 切流（`sql/03-immutable-ledger.sql` + `sql/04-least-privilege-rbac.sql`）**：在触发器内仅允许存量未密封行（`OLD.row_hash IS NULL`）一次性写入哈希指针，随后所有已密封记录永久只读；最后切换应用连接至 `app_rw`，确认红队越权测试全拦、业务接口零回归后再进入未来 Contract 下线窗口。

## 3. 在线回滚与零业务回归保障

- **Expand / Backfill 可随时回滚**：老字段 `phone` / `id_card` 在整轮切流期完整保留，若新版本出现异常可秒级切回旧应用，零数据损失。
- **索引异常回滚**：若 `CONCURRENTLY` 中断留下 `indisvalid = false` 无效索引，直接执行 `DROP INDEX CONCURRENTLY IF EXISTS <idx>` 清理重建，不锁业务表。
- **RBAC 灰度验证**：上线前通过 `tests/compliance-gate.test.mjs` 对 `app_rw`、`auditor_ro` 及实时审计控制台 API 做全量红队越权与正常业务回归校验，确保 0 误杀、0 漏防。
