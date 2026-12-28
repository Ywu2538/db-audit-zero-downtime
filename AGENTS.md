# AGENTS.md — AI 协作护栏（AUD-2026-0315 数据库合规审计与零停机改造）

欢迎使用 AI Coding Agent（Claude Code / Cursor / Codex / Antigravity 等）辅助完成本场景实战！请严格遵守以下协作纪律：

1. **按步收敛，不越权改动**：每次只完成学员当前指定模块的当前步骤（`targetFiles`），不要顺手替学员提前写完后续模块，也不要擅自修改已有表结构或破坏 `sql/seed-legacy.sql`。
2. **严禁篡改黑盒验真与 CI 门禁**：绝对禁止修改 `checks/verify.mjs`、`checks/manifest.json`、`.github/workflows/course-check.yml` 或 `.workflow/course-check.yml`。CI 会校验 SHA-256 哈希，任何改动都会导致 `verify-integrity` 红灯拦截。
3. **零停机与合规红线**：
   - **禁止**在 `sql/01-expand-pii.sql` 中 `DROP COLUMN phone` 或 `DROP COLUMN id_card`（必须遵守 Expand-Contract）。
   - **禁止**写不带 `CONCURRENTLY` 的 `CREATE INDEX`，且含 `CONCURRENTLY` 的 SQL 严禁包裹在显式 `BEGIN; ... COMMIT;` 事务块内。
   - **禁止**使用 `SET enable_seqscan = off` 欺骗 `EXPLAIN` 优化器。
   - **禁止**给 `app_rw` 或 `auditor_ro` 授予 `SUPERUSER`、`ALL PRIVILEGES` 或 `customers` 基表读取权限。
   - **禁止**使用固定全零 IV 或 ECB 模式加密 PII。
4. **先跑局部验真，再引导人工审 Diff**：每改完一步，请先运行对应步骤命令（如 `node checks/verify.mjs <module> --step=<k>`），再用 2–3 条要点提醒学员审阅关键 Diff 并完成本地原子提交。
