# 数据库合规审计与零停机 Schema 改造实战（AUD-2026-0315）

> ShipForge 职场情景实战 #2 · 真 PostgreSQL 17 · Expand-Contract 零停机迁移 · 等保三级 / SOC2 合规整改

## 场景背景

核心交易库在等保三级与财务合规审计中被查出 **4 项高危缺陷**，限期完成零停机整改并通过黑盒自动化验真：

| 缺陷编号 | 问题现象 | 整改目标 |
| --- | --- | --- |
| **FINDING-01 (P0)** | `customers` 表 5,000 行明文存储手机号与身份证号 | Expand 零锁扩列 + AES-256-GCM 加密 + HMAC 盲索引 + 500 行游标分批回填 + `customers_safe_v` |
| **FINDING-02 (P1)** | `orders` 表 15,000 行无复合索引，热查询全表 `Seq Scan` | 事务外 `CREATE INDEX CONCURRENTLY` + 真实 `EXPLAIN (ANALYZE, FORMAT JSON)` 门禁 |
| **FINDING-03 (P0)** | `payment_ledger` 财务账本允许物理 `DELETE`/`UPDATE` | `BEFORE` 阻断触发器（`P0001 IMMUTABLE_AUDIT_VIOLATION`）+ 负数 `REVERSAL` 红冲 + SHA-256 哈希链 |
| **FINDING-04 (P0)** | 业务服务直连 `SUPERUSER` 账号（`audit_admin`） | 收敛至最小权限 `app_rw` + 只读 `auditor_ro`，回收 `PUBLIC` 与明文基表读权 |

## 快速启动（零 `npm install`，零宿主机 `psql` 安装）

```bash
# 1. 启动真实 PostgreSQL 17 容器（自动灌入 5,000 客户 + 15,000 订单 + 300 账本带病数据）
docker compose up -d --wait

# 2. 校验黑盒验真脚本完整性
node checks/verify.mjs --check-integrity

# 3. 按 ShipForge 模块流水线逐步验收（例：第 1 关第 1 步）
node checks/verify.mjs audit-baseline-discovery --step=1

# 4. 全部整改完成后运行全量黑盒验真与实时合规控制台
node checks/verify.mjs --all
npm start   # 打开 http://127.0.0.1:3000/ 查看实时真库审计控制台
```

> 宿主机无需安装 `psql`：`src/pg-client.mjs` 会自动在本地走 `docker compose exec -T postgres psql`，而在 GitHub Actions CI 中自动切换至 `DATABASE_URL` 直连 `services.postgres`！
