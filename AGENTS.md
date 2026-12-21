# CaseLoop — AGENTS.md

## 项目概览与技术栈
- **定位**：搜索 Badcase 治理、问题簇聚类去重、根因归因与闭环状态追踪平台（pnpm Monorepo）。
  - **边界说明**：离线相关性评测归 `QueryJudge`，规则沙箱/回放归 `RulePilot`，线上实验验证归 `TrafficLab`。本仓库的 `patrol`（自动巡检）与 `regression`（规则回放/QJ 回归轮询）**已物理移除**（表、队列、动作、CLI、Web 页面），严禁重新引入；跨项目协作统一走 `sister_links`、签名的跨项目 Webhook 与 `problem_clusters`。
- **技术栈**：TypeScript、Hono、Drizzle ORM（SQLite / Cloudflare D1）、Vue 3 + Pinia + Vue I18n、Vitest、Node.js `>=22`。
- **目录结构**：
  - `packages/core`：共享领域模型、Drizzle Schema/Migrations、Action 目录（`packages/core/src/actions/`）与 Hono 路由
  - `packages/core/src/ingest`：L1 多源入池（`ingestBadcases`）、CSV/JSONL 导入、`webhook_deliveries` 项级幂等，以及关闭问题复发重开（`reopen.ts`：条件 `UPDATE ... WHERE status='closed'` + 复发计数/事件/审计）
  - `packages/core/src/cluster`：L2 规则/向量归簇（`assignment.ts`、`rules.ts`、`embedding.ts`）、L3 簇级根因归因与阈值/强制入队（`attribution.ts`）、结构化 AI 建议读写（`suggestions.ts`）、簇读模型（`read.ts`）、merge/split/recluster 事务（`operations.ts`）与 RulePilot 一键 handoff（`handoff.ts`）
  - `packages/core/src/webhooks`：HMAC-SHA256 原始 body 验签与统一 Header 读取（`signature.ts`、`verify.ts`）、`webhook_deliveries` 幂等账本与 7 天保留（`deliveries.ts`）、姐妹链接租户解析（`resolve.ts`）
  - `packages/core/src/qj`：只读 QueryJudge 低分拉取（`client.ts`）与 `qj.sync` 同步（`sync.ts`）
  - `packages/core/drizzle`：显式迁移链；Batch 1 起 `0008a_governance_cleanup` → 回填脚本 → `0008b_governance_constraints` 三阶段执行
  - `packages/core/scripts`：迁移工具（`backfill-query-hash.mjs`、`migrate-qj-integrations.mjs`、`export-legacy-governance.mjs`）与边界检查
  - `packages/worker`：Cloudflare Workers + D1 + Queue 宿主（`case-enrich` / `case-ingest` / `case-attribution`）
  - `packages/server`：Node.js + better-sqlite3 本地/自托管宿主
  - `packages/web`：Vue 3 前端工作台（`/dashboard`、`/cases`、`/cases/:id`、`/clusters`、`/clusters/:id`、`/report`、`/admin/integrations`、`/admin/llm-providers` 等；旧 `/admin/qj-integration` 重定向到 `/admin/integrations`）
  - `packages/web/src/ui`：对齐 `../QueryJudge/DESIGN.md` 的令牌（4/6/8px 圆角、青蓝 `#0E7490`/`#22D3EE`、冷灰画布、语义状态/等级色）与共享原语 `PageHeader` / `FilterBar` / `DataTable` / `AppButton` / `CommandPalette` / `AccountMenu` / `EmptyState` / `ErrorState` / `AppSkeleton` / `BrandLockup`；旧 `UiButton` / `UiTable` 已删除
  - `packages/web/src/ui-kit`：由 `../_shared/ui-kit/` 同步生成（`AppShell` / `DemoStatusChip` / 共享原语与 `tokens.css`、`shell.css`）。**严禁直接编辑该目录**；修改需回到 `_shared/ui-kit/` 后运行 `node ../_shared/sync-ui-kit.mjs --target <worktree-root>`，品牌色只在 `packages/web/src/ui/tokens.css` 覆盖
  - `packages/web/src/utils/ui.ts`：表格状态机（加载/错误/空/行互斥）、移动断点与分页纯函数
  - `packages/web/src/utils`：工作台纯函数（簇排序/筛选/合并选择、Case 更新与导入校验、治理指标映射），组件测试以这些模块为主
  - `packages/api-client` / `packages/cli` / `packages/mcp`：HTTP 客户端、`cl` CLI 与 `caseloop-mcp` 服务
  - `openspec/specs/`：基线规格文档（Living Specs）
- **多源入池与聚合入口**（Batch 2 起）：
  - `POST /v1/ingest/badcases`（`cases:ingest` Token 或 HMAC）、`POST /v1/cases/import`（CSV/JSONL + `dry_run`）、`POST /v1/integrations/queryjudge/sync`、`POST /v1/webhooks/queryjudge`
  - `query_hash` 统一由 `packages/core/src/domain/query-hash.ts` 计算，禁止各端自行实现
  - 入池自动执行 L1 合并/复发重开 → L2 归簇 → （达到阈值/新簇）`CASE_ATTRIBUTION` 簇级 L3；无向量模型/LLM 时自动降级为规则模式或保持 `open`
  - 同租户同 `query_hash` 且无未关闭问题时，最近关闭问题置为 `reopened` 并合并；Ingest / Import / QJ sync / `case.create` 全部复用，`reopened` 为新增可选响应字段
  - `case.create` 支持 `signalType`、`affectedPv`、`symptomTags`、`reasons`、`experimentId`、`sourceRoundId`，`variantKey` 不再依赖 `variantId`
- **簇治理与跨项目闭环**（Batch 3 起）：
  - `GET /v1/clusters`（`status` CSV、`root_cause_category`、`signal_bucket`、`source`、`assignee_id`、`q`、`attention`、`limit`、`cursor`，默认 `affected_pv DESC`）、`GET/PATCH /v1/clusters/:cluster_id`、`POST /v1/clusters/merge`、`POST /v1/clusters/:cluster_id/split|recluster|attribution|push`、`GET /v1/dashboard`
  - 簇 DTO 新增 `recommendation`、`suggested_merge_cluster_ids`、`suggested_merge_clusters`、`last_handoff`；`attention=pending_attribution|merge_suggestion|handoff_sent`；dashboard 新增 `pending_attribution_clusters`、`merge_suggestion_clusters`、`handoff_sent_clusters`
  - `cluster.runAttribution`（强制一次 L3，closed 409，队列缺失 `{enqueued:false}`）；`cluster.pushToRulePilot`（`POST /v1/clusters/:id/push`，`Idempotency-Key`，HMAC-SHA256 + `cluster_handoffs`，未配置链接 409、上游失败 502）
  - `GET/PATCH /v1/cases/:id`：`PATCH` 接受 `assignee_id` / `severity` / `cluster_id` / `linked_ruleset_version` / `linked_experiment_id`（`null` 表示解除），`GET` 返回 `allowed_transitions[]`
  - `POST /v1/webhooks/rulepilot`（`ruleset.published` → `fixing`；`ruleset.rolled_back` → `attributed`）与 `POST /v1/webhooks/trafficlab`（仅 `human_confirmed: true` 的 `rollout`/`rollback` 改状态，支持 `all_decisions` / `auto_close_verified`）；两者均验签、`delivery_id` 幂等且状态与交付行同事务
  - `sisterLink.list/create/update/delete` 动作：AES-256-GCM 加密，读取仅返回 `has_token`；`CREDENTIAL_KEY` 缺失时 fail-closed `503 encryption_not_configured`
  - 簇/仪表盘契约使用 `snake_case`，Case 动作沿用 `camelCase`，REST 路由负责映射；`cl` CLI 新增 `cluster list|get|merge|split`、`ingest`、`import`、`qj sync`
- **AI 问题簇工作台**（Batch 5 起）：
  - 信息架构以 AI 问题簇为主：侧栏 运行（总览 / AI 问题簇 / 明细问题）、资产、AI、设置；`/clusters` 默认「待确认归因」，支持 `attention` 参数与建议合并列
  - `/dashboard` 先展示三个注意力队列、待确认归因与建议合并对；`/clusters/:id` 支持确认/驳回/重跑 AI/推送 RulePilot 与 handoff 状态；`/cases/:id` 支持运行 AI 归因、历史对比与快照 diff
  - 文案统一收口在 `packages/web/src/locales/zh-CN.ts`，`terminology.test.ts` 守护禁用词；`tokens.test.ts` 守护 QJ 令牌与 WCAG AA 对比度；`designSystemContract.test.ts` 守护原色/渐变/玻璃/圆角/字重/焦点等样式契约；`landing.test.ts` 校验 Landing 所有内联 i18n Key

- **Web 工作台数据流**（Batch 4 起）：
  - 簇 / 治理总览 / CSV 导入走 REST：`/api/clusters`、`/api/clusters/:id`、`/api/dashboard`、`/api/cases/import`（Vite 只代理 `/api`，不要在 web 内写死 `/v1`）
  - Case 创建/列表/迁移仍走动作桥 `/api/actions/*`；Case 更新、负责人、移簇与关联使用 `PATCH /api/cases/:id`（`snake_case`）
  - 姊妹系统链接与入池令牌走 `sisterLink.*` / `token.create` 动作；读取仅展示 `has_token` 与一次性明文
  - 只读成员（viewer）隐藏所有写入口；Case 详情只消费服务端 `allowed_transitions[]`
- **常用构建与测试命令**：
  - 全量测试：`pnpm -r test`（或 `pnpm test`）
  - 全量类型检查：`pnpm -r typecheck`
  - Web 测试：`pnpm --filter web test`
  - 客户端边界检查：`pnpm check:client-boundary`
  - 构建前端：`pnpm build:web`
  - 单包类型检查：`pnpm --filter @caseloop/core typecheck`（`@caseloop/server` / `@caseloop/cli` / `worker` 同理）
  - Schema 迁移生成：`pnpm --filter @caseloop/core db:generate`
  - `query_hash` 回填：`node packages/core/scripts/backfill-query-hash.mjs --db <sqlite> [--dry-run]`（D2 算法：`sha256(lowercase(collapseWhitespace(trim(NFKC(query)))))`）
  - OpenSpec 校验：`openspec validate <change-name> --strict`
  - Demo reset 需 `DEMO_RESET_TOKEN` 与 `CREDENTIAL_KEY`；Demo LLM/搜索/RulePilot handoff mock 仅在 `DEMO_MODE=true` 可用

---

## 1. 事实来源与上下文边界（Source of Truth）
- 本项目的**唯一事实来源**是 `openspec/specs/` 与当前实际源码及测试用例。
- `openspec/changes/archive/` 及历史归档目录仅供追溯，**严禁作为新功能开发的依据**。

## 2. 知识库检索规范（Codebase Memory MCP First）
- 探索不熟悉的模块、追踪调用链（callers/callees）、分析跨模块影响面时，**必须优先调用 `codebase-memory-mcp`**（`get_architecture`、`search_graph`、`trace_path`、`get_code_snippet`）进行图谱结构化查询，禁止一上来就全仓库盲目 `grep` 或整文件通读以节省上下文配额。
- 得出结论后，再用精确源码片段做最终核验再动手修改。

## 3. 迭代工作流（OpenSpec Workflow）
- 所有新需求与架构变更统一走 OpenSpec 增量流程：
  1. 方案探索（`/opsx:explore` / `openspec-explore`）
  2. 生成提案与增量规格（`/opsx:propose` / `openspec-propose`）
  3. 按任务清单实施（`/opsx:apply` / `openspec-apply-change`）
  4. 验收后合并规格并归档（`/opsx:archive` / `openspec-archive-change`）
- **实施阶段 TDD 纪律（Red-Green-Refactor）**：执行 `apply` 阶段修改代码时，必须先编写失败测试（Red）并确认失败原因，再编写最小实现使测试通过（Green），最后做必要局部重构（Refactor）并复跑测试；遇到复杂 Bug 或高风险模块时，可按需触发独立 TDD / 调试技能。
- **证据优先（Evidence over claims）**：任何改动完成前，必须附上真实跑通的测试、类型检查或构建日志输出作为完成证据。

## 4. Andrej Karpathy LLM 编码行为准则（Karpathy Guidelines）
- **先想后写（Think Before Coding）**：不要默默猜测需求或隐藏假设；遇到需求歧义、多解方案或潜在冲突时，先停下来说明假设与权衡并向用户确认。
- **简洁优先（Simplicity First）**：只写满足当前需求所需的最小代码；绝不过度设计、不提前搞不必要的抽象，不添加未被要求的功能或配置开关。
- **外科手术式修改（Surgical Changes）**：只修改与当前任务直接相关的代码行；不要顺手重构无关代码、不乱改已有风格或注释；仅清理自己本次修改产生的无用导入或死代码。
- **目标驱动验证（Goal-Driven Execution）**：动手改代码前，先把需求转化为可验证的完成标准（如先写复现问题的测试或检查脚本），持续迭代直到全部验证通过。
