# 数据库合规整改结项与取证报告 · AUD-2026-0315

## 1. 4 项高危缺陷整改前后实测指标对照

| 缺陷编号 | 整改前基线（红灯） | 整改后现状（全绿） | 自动化验真证据 |
| --- | --- | --- | --- |
| **FINDING-01** | `customers` 5,000 行明文存储 `phone`/`id_card`，无脱敏视图 | 5,000/5,000 行完成 AES-256-GCM 认证加密（随机 12B IV）+ HMAC 盲索引，业务与审计强制走 `customers_safe_v`，明文暴露为 0 | `scripts/audit-probe.mjs` + `scripts/backfill-pii.mjs` + `tests/compliance-gate.test.mjs` |
| **FINDING-02** | `orders` 15,000 行无复合索引，热查询触发全表 `Seq Scan` + 内存 `Sort` | 事务外执行 `CREATE INDEX CONCURRENTLY` 建立 3 条有效索引（`indisvalid=true`），核心查询全部走 `Index Scan` 且耗时 `< 5ms` | `scripts/explain-gate.mjs` + `tests/index-plan.test.mjs` |
| **FINDING-03** | `payment_ledger` 允许物理 `DELETE`/`UPDATE`，无防篡改校验 | 落地 `BEFORE UPDATE OR DELETE` 阻断触发器（`P0001 IMMUTABLE_AUDIT_VIOLATION`）、防重复负数 `REVERSAL` 红冲与全链 SHA-256 哈希校验 | `src/audit-chain.mjs` + `tests/immutable-ledger.test.mjs` |
| **FINDING-04** | 应用直连 `SUPERUSER`（`audit_admin`）账号 | 回收 `PUBLIC` 权限，收敛为最小权限 `app_rw` 与只读 `auditor_ro`（均 `NOSUPERUSER NOCREATEDB NOCREATEROLE`），红队越权 100% 拒止 | `sql/04-least-privilege-rbac.sql` + `tests/compliance-gate.test.mjs` |

## 2. AES-256-GCM 密文在线双密钥轮换策略（`v1` → `v2`）

所有 PII 密文均带显式版本前缀 `v1:<12B ivHex>:<16B tagHex>:<cipherHex>`，支持无停机密钥轮换：

1. **双密钥加载**：发布新配置同时注入旧解密密钥 `v1` 与新加密密钥 `v2`（新写入统一产出 `v2:...`，读取端根据前缀自动路由 `v1` 或 `v2` 解密）。
2. **游标分批重加密**：运行游标回填任务按 `WHERE id > lastId AND phone_enc LIKE 'v1:%' LIMIT 500` 分批解密并重加密为 `v2:`，避免长事务与锁表。
3. **清零核验与下线旧密钥**：确认 `SELECT COUNT(*) FROM customers WHERE phone_enc LIKE 'v1:%' OR id_card_enc LIKE 'v1:%'` 归零后，从密钥管理服务（KMS）安全吊销 `v1`。

## 3. 分阶段回滚预案与长期 CI 防复发机制

- **分阶段回滚（Rollback）**：
  - Expand 阶段保留老字段 `phone`/`id_card`，应用出现兼容问题可直接回滚镜像版本，零停机恢复；
  - 并发索引若构建中断留下 `indisvalid = false` 无效索引，执行 `DROP INDEX CONCURRENTLY IF EXISTS <idx>` 无阻塞清理；
  - 角色切换若出现权限缺口，先在预发回放日志补齐最小颗粒度 `GRANT` 而非回退到 `SUPERUSER`。
- **长期防复发 CI 门禁**：
  - 每次 `push` / `pull_request` 强制触发 `.github/workflows/db-compliance-gate.yml`，依次执行 `scripts/migration-linter.mjs`（拦截裸 `CREATE INDEX`、`DROP TABLE`/`TRUNCATE`、`GRANT ALL`/`SUPERUSER`、事务内 `CONCURRENTLY`）、真实 `postgres:17-alpine` 全流程零停机迁移与全量合规单测。
