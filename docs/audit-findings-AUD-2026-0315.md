# 合规审计整改方案 · AUD-2026-0315

> TODO（Module 1 · Step 1）：请结合 `sql/seed-legacy.sql` 与真实 PostgreSQL 17 摸底结果完善本文档：
> 1. 列出全部 4 项高危缺陷（FINDING-01 ~ FINDING-04）及其影响表/角色；
> 2. 说明 Expand-Contract 零停机迁移顺序与 PostgreSQL 锁级别分析（为何必须用 `CONCURRENTLY` 且脱离事务块）；
> 3. 明确在线回滚预案与零业务回归验收红线。
