# Multi-Stack Reference Notes

本情景实战的核心验收契约建立在 **真实 PostgreSQL 17 数据库状态 + SQL 迁移脚本 + 零依赖 Node 22 工具链** 之上。

如果你希望在真实 Java / Spring Boot / Python / Go 业务项目中对照落地，可以参考以下映射：

- **Java (Flyway + Spring Data JPA)**：
  - `sql/02-concurrent-indexes.sql` 对应 Flyway `V2__concurrent_indexes.sql` + 同名配置 `V2__concurrent_indexes.sql.conf`（`executeInTransaction=false`），否则 Flyway 默认事务包裹会导致 `CREATE INDEX CONCURRENTLY` 报错。
  - `app_rw` 对应业务数据源 `spring.datasource.username=app_rw`，Flyway 迁移单独使用高权限迁移账号 `spring.flyway.user`。
- **Python (Alembic + psycopg3)**：
  - 使用 `with op.get_context().autocommit_block():` 包裹 `CREATE INDEX CONCURRENTLY`。
- **Go (golang-migrate + pgx)**：
  - 使用 `pgxpool` 连接最小权限 `app_rw`，在应用层封装 AES-256-GCM 密文版本前缀 `v1:` 与 HMAC-SHA256 盲索引查询。
