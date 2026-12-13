# Tasks

> 实施纪律：每个 Batch 内严格按 TDD（Red → Green → Refactor）推进。先写会失败的契约/单元/迁移测试并确认失败原因，再写最小实现，最后局部重构并复跑。所有任务均为原子可勾选项；未完成前不得跳过验证命令。

## Batch 1 — 深层解耦清理 + Schema 迁移

### 1.1 基线冻结与失败测试（Red）
- [x] 1.1.1 记录当前基线：运行 `pnpm -r test` 与 `openspec validate caseloop-governance-alignment --strict`，把结果写入实施说明，不修改代码。
- [x] 1.1.2 新增/改写 schema 测试，断言不再存在 `patrol_queries`、`patrol_tasks`、`patrol_runs`、`patrol_hits`、`regression_runs`、`qj_integrations`，且 `cases.source` / `cases.status` / `snapshots.trigger` / `llm_providers.purpose` 枚举已收口；确认测试因旧 Schema 失败。
- [x] 1.1.3 新增动作目录测试，断言 `patrol.*`、`patrolQuery.*`、`patrolTask.*`、`patrolHit.*`、`patrolRun.list`、`regression.run/list`、`qjsIntegration.*` 均未注册，且 `case.update`、`case.ingest`、`case.import`、`cluster.*`、`qj.sync`、`sisterLink.*` 已注册；确认失败。
- [x] 1.1.4 新增迁移测试，覆盖 source/status/trigger/purpose 数据映射、`occurrence_count` 回填、`query_hash` 回填与旧表删除；确认失败。

### 1.2 Core 删除与 Schema 收口（Green）
- [x] 1.2.1 删除 `packages/core/src/actions/patrol.ts`、`actions/patrol-runs.ts`、`actions/regression.ts`、`domain/patrol-rules.ts`、`domain/regression-rules.ts`、`patrol/consumer.ts`、`regression/consumer.ts`、`cron/patrol-dispatch.ts`、`demo/seed-patrol.ts`。
- [x] 1.2.2 从 `packages/core/src/actions/index.ts` 移除全部 patrol/regression/qjsIntegration 注册，保留 attribution、playbook、llmProvider、connector、snapshot、case 动作。
- [x] 1.2.3 更新 `packages/core/src/db/schema.ts`：删除旧表定义；新增 `problem_clusters`、`webhook_deliveries`、`sister_links`；扩展 `cases` 新列与索引；收口四个枚举。
- [x] 1.2.4 更新 `packages/core/src/domain/case-machine.ts`：新增 `verified` 边，删除 `pending_regression` 与 `latestRegressionRun` 序列化。
- [x] 1.2.5 更新 `packages/core/src/domain/capture.ts`、`cron/cleanup.ts`、`domain/attribution-steps.ts`：触发值收口为 `enrichment/manual/ingest`，删除 case-less patrol 证据并集与回归引用。
- [x] 1.2.6 更新 `packages/core/src/domain/llm.ts`：删除巡检打分、异常描述、回归 diff 判定；保留 Case 归因；预留 Cluster 归因与 Embedding 调用入口。
- [x] 1.2.7 更新 `packages/core/src/qj/client.ts`：删除建轮/导入/启动/进度/指标逻辑，只保留只读 low-score 拉取、配置加载与错误映射。
- [x] 1.2.8 更新 `packages/core/src/queues.ts`、`runtime/services.ts`、`actions/types.ts`：删除 patrol/regression 队列类型与服务，新增 `CASE_INGEST`，扩展 `CASE_ATTRIBUTION` 为 case/cluster 判别联合。
- [x] 1.2.9 更新 `packages/core/src/actions/case-reporting.ts`：状态/来源枚举收口到新集合，`case.summary.byStatus` 增加 `verified`、移除 `pending_regression`，导出列保持兼容。
- [x] 1.2.10 更新 `packages/core/src/actions/case.ts`：删除 `regressionRuns` / `startRegressionRunCore` 引用与 `pending_regression` 自动触发，补齐 `verified` 迁移边与 `allowed_transitions` 基础函数。

### 1.3 迁移脚本与数据回填（Green）
- [x] 1.3.1 创建 `0008a_governance_cleanup.sql`：新增表/列与索引，`query_hash` 暂可空；保留旧表用于导出。
- [x] 1.3.2 编写 `packages/core/scripts/backfill-query-hash.mjs`：按 D2 算法分批 500 行回填 `query_hash`，幂等且只处理空值；补单元测试与干跑模式。
- [x] 1.3.3 创建 `0008b_governance_constraints.sql`：重建 `cases` / `snapshots` / `llm_providers` / `queue_jobs` 收紧枚举与 NOT NULL，删除旧表与旧索引。
- [x] 1.3.4 迁移 `qj_integrations` 到 `sister_links(type='queryjudge')`，映射 `project_id` 与 `default_max_score=1.5`；迁移测试覆盖空配置与解密失败降级。
- [x] 1.3.5 编写只读导出脚本 `packages/core/scripts/export-legacy-governance.mjs`，在删除旧表前导出 patrol/regression 数据为 CSV/JSON，并在迁移说明中提示备份。
- [x] 1.3.6 运行 `pnpm --filter @caseloop/core db:generate`，确认 Drizzle meta 与迁移一致；补迁移快照测试。

### 1.4 Runtimes / 客户端清理（Green）
- [x] 1.4.1 更新 `packages/worker/src/queue.ts`、`src/index.ts`、`src/env.ts`、`wrangler.toml`：删除旧队列/cron，新增 `CASE_INGEST` 与 `case-ingest`。
- [x] 1.4.2 更新 `packages/server/src/runtime/services.ts`、`adapters/queue.ts`、`adapters/scheduler.ts`：删除 patrol/regression 队列与 cron，新增 ingest 队列。
- [x] 1.4.3 更新 `packages/api-client/src/types.ts`、`transport.ts`：删除 patrol/regression/qjsIntegration DTO 与方法，新增 Ingest/Import/Cluster/Dashboard/SisterLink 类型。
- [x] 1.4.4 更新 `packages/cli/src/commands.ts` 与 usage：删除 `patrol run`、`regression run/list`；保留 `case`/`export`/`config`。
- [x] 1.4.5 更新 `packages/web/src/router.ts`、`layouts/AppLayout.vue`、`pages/PatrolPage.vue`、`pages/CaseDetailPage.vue`：删除 `/patrol`、巡检导航、回归卡片与本地上写状态机；先移除，新页面在 Batch 4 补齐。
- [x] 1.4.6 更新 `packages/web/src/pages/admin/LlmProvidersPage.vue`、`locales/zh-CN.ts`、`api/types.ts`、`utils/dashboard.ts`：用途与状态枚举收口，删除 patrol/regression 文案。
- [x] 1.4.6b 更新 `packages/web/src/pages/CasesPage.vue`、`DashboardPage.vue`、`CaseDetailPage.vue` 中的旧状态/来源常量，先保证类型与构建可编译；新交互在 Batch 4 补齐。
- [x] 1.4.7 删除 `packages/worker/test/*patrol*`、`*regression*`、`qj-track.test.ts`；改写仍引用旧枚举的测试夹具。
- [x] 1.4.8 更新 Demo 种子：删除 `seed-patrol.ts` 调用，新增新表最小种子；确认 `pnpm --filter @caseloop/core test` 与 `pnpm --filter worker test` 通过。
- [x] 1.4.9 更新 `packages/server/test/scheduler.test.ts`、`queue.test.ts`、`pipeline.test.ts` 与 `packages/core/test/queue-jobs.test.ts`，覆盖旧队列移除、`case-ingest` 新增与调度器只剩快照/清理任务。

### 1.5 Batch 1 验证
- [x] 1.5.1 `pnpm --filter @caseloop/core test`
- [x] 1.5.2 `pnpm --filter worker test`
- [x] 1.5.3 `pnpm --filter @caseloop/server test`
- [x] 1.5.4 `pnpm --filter @caseloop/core typecheck && pnpm --filter worker typecheck && pnpm --filter @caseloop/server typecheck`

## Batch 2 — 多源入池 + 三级聚合引擎 + QueryJudge 同步

### 2.1 规范化与 L1（Red → Green）
- [x] 2.1.1 Red：新增 `packages/core/test/query-hash.test.ts`，覆盖 D2 四个向量、Unicode 空白、全角字符、大小写与空字符串；确认失败。
- [x] 2.1.2 Green：新增 `packages/core/src/domain/query-hash.ts`，只实现 D2 纯函数并导出规范化中间值；复跑测试。
- [x] 2.1.3 Red：新增 `packages/worker/test/ingest-l1.test.ts`，覆盖同哈希合并、closed 不合并、同批 PV 去重、tags/reasons 并集、severity 升级、occurrence_count、item 级 `batch_id` 幂等；确认失败。
- [x] 2.1.4 Green：新增 `packages/core/src/ingest/core.ts`，实现 L1 原子合并、证据写入、`affected_pv`/`occurrence_count` 更新与 `webhook_deliveries` 项级幂等；复跑测试。

### 2.2 L2 规则与向量（Red → Green）
- [x] 2.2.1 Red：新增 `packages/core/test/cluster-rules.test.ts`，覆盖分桶、字符 2-gram、词元 Jaccard、0.65 阈值、共享词干、closed 排除、500 候选上限；确认失败。
- [x] 2.2.2 Green：新增 `packages/core/src/cluster/rules.ts`，实现规则相似度与候选选择；复跑测试。
- [x] 2.2.3 Red：新增 `packages/worker/test/cluster-embedding.test.ts`，用 stub provider 覆盖 0.82 命中、质心增量、维度/模型不一致、超时降级；确认失败。
- [x] 2.2.4 Green：新增 `packages/core/src/cluster/embedding.ts` 与 Provider 调用，质心 JSON `{model,dim,vector}`；复跑测试。
- [x] 2.2.5 Red：新增 `packages/worker/test/cluster-assignment.test.ts`，覆盖 `cluster_key` 唯一、碰撞后缀、`recomputeCluster` 聚合、closed 簇不复用；确认失败。
- [x] 2.2.6 Green：实现 L2 归簇与 `recomputeCluster`，接入 ingest core；复跑测试。

### 2.3 L3 簇级归因（Red → Green）
- [x] 2.3.1 Red：新增 `packages/worker/test/cluster-attribution.test.ts`，覆盖合法 payload、非法 7 类枚举、confidence 越界、证据引用校验、LLM 超时、无 Provider 降级、建议合并不自动合并；确认失败。
- [x] 2.3.2 Green：新增 `packages/core/src/cluster/attribution.ts` 与严格 Zod schema，复用 `purpose="attribution"` Provider；复跑测试。
- [x] 2.3.3 Red：新增 `packages/worker/test/cluster-attribution-consumer.test.ts`，覆盖 `CASE_ATTRIBUTION` 簇级消息、阈值触发、队列缺失保持 `open`、失败审计；确认失败。
- [x] 2.3.4 Green：扩展 `attribution/consumer.ts` 与 worker 路由支持簇级消息；复跑测试。

### 2.4 入池 API / 导入 / QJ（Red → Green）
- [x] 2.4.0a Red：更新 `packages/worker/test/token-scopes.test.ts`，覆盖 `cases:ingest` 语法、`case.ingest`/`case.import` 别名、仅 ingest scope 不能调用 `case.transition`/`cluster.merge`；确认失败。
- [x] 2.4.0b Green：扩展 `packages/core/src/actions/scopes.ts` 的 scope 语法与别名匹配，保持旧 `namespace.*` / `namespace.action` 行为不变；复跑测试。
- [x] 2.4.1 Red：新增 `packages/worker/test/ingest-api.test.ts`，覆盖 `cases:ingest` Token、HMAC、200 上限、413/422、响应 `{ingested,deduplicated,cluster_ids}`、重复 batch、payload mismatch、跨租户、`x-searchlab-trace-id` 记录；确认失败。
- [x] 2.4.2 Green：新增 `packages/core/src/routes/ingest.ts` 与 `case.ingest` 动作，接入 L1/L2 与 `CASE_INGEST` 队列；复跑测试。
- [x] 2.4.3 Red：新增 `packages/core/test/import.test.ts` 与 worker 路由测试，覆盖 CSV/JSONL 解析、BOM/CRLF/引号、dry_run、skip_invalid、行号错误、5 MiB/5000 行限制；确认失败。
- [x] 2.4.4 Green：新增 `case.import` 动作与 `/v1/cases/import` 路由，复用 L1/L2 与项级幂等；复跑测试。
- [x] 2.4.5 Red：新增 `packages/worker/test/qj-low-score.test.ts`，覆盖 `GET /v1/rounds/:id/low-score-queries` 分页、`symptom_tags`/`reasons`/`daily_pv`/`top_k_items` 映射、`query_hash` 复算、链接缺失、503、重复 round 幂等；确认失败。
- [x] 2.4.6 Green：重构 `qj/client.ts` 只读客户端，新增 `qj.sync` 动作与 `/v1/integrations/queryjudge/sync` 路由；复跑测试。
- [x] 2.4.7 Red：新增 `packages/worker/test/qj-webhook.test.ts`，覆盖 `round.completed` 验签、`x-qj-delivery-id` 幂等、payload 阈值、异步入队、队列缺失同步降级、无链接；确认失败。
- [x] 2.4.8 Green：新增 `/v1/webhooks/queryjudge` 与 `CASE_INGEST` 消费者；复跑测试。

### 2.5 Case 创建/查询接入聚合（Red → Green）
- [x] 2.5.1 Red：扩展 `packages/worker/test/cases.test.ts`，覆盖 `case.create` 新字段、`variant_key` 不依赖 `variant_id`、按 `query_hash` 去重、`allowed_transitions`、`case.list` 新过滤；确认失败。
- [x] 2.5.2 Green：更新 `case.create` / `case.list` / `case.get` 与 `CaseDto`，接入 L1/L2，新增 `allowed_transitions`；复跑测试。
- [x] 2.5.3 Red：新增 `packages/worker/test/case-snapshot-ingest.test.ts`，覆盖外部快照伪连接器、`trigger=ingest`、无连接器降级、保留策略；确认失败。
- [x] 2.5.4 Green：更新 `domain/capture.ts` 与快照写入，支持 `queryjudge:<project_id>` / `ingest:<source>` 伪连接器；复跑测试。

### 2.6 Batch 2 验证
- [x] 2.6.1 `pnpm --filter @caseloop/core test`
- [x] 2.6.2 `pnpm --filter worker test`
- [x] 2.6.3 `pnpm --filter @caseloop/server test`
- [x] 2.6.4 `pnpm --filter @caseloop/core typecheck && pnpm --filter worker typecheck`

## Batch 3 — 跨项目闭环 Webhook + Case 更新 + CLI/MCP

### 3.1 Webhook 公共能力（Red → Green）
- [x] 3.1.1 Red：新增 `packages/core/test/webhook-protocol.test.ts`，覆盖原始 body 验签、常量时间比较、`x-searchlab-signature` / `x-qj-signature` / `x-trafficlab-signature`、`missing_delivery_id`、`invalid_signature`、`duplicate`、`payload_mismatch`、7 天保留；确认失败。
- [x] 3.1.2 Green：新增 `packages/core/src/webhooks/verify.ts`、`deliveries.ts`，实现验签、租户解析与幂等记录；复跑测试。
- [x] 3.1.3 Red：新增 `packages/worker/test/webhook-tenant-resolution.test.ts`，覆盖 QJ project_id 唯一匹配、签名扫描、`ambiguous_link`、无链接；确认失败。
- [x] 3.1.4 Green：实现 QJ / RulePilot / TrafficLab 三种租户解析策略；复跑测试。

### 3.2 RulePilot 闭环（Red → Green）
- [x] 3.2.1 Red：新增 `packages/worker/test/webhook-rulepilot.test.ts`，覆盖 `ruleset.published` 关联 Cluster/Case、推进 `fixing`、显式 `case_ids`、重复投递、`ruleset.rolled_back` 退回 `attributed`、closed 不回退、审计；确认失败。
- [x] 3.2.2 Green：新增 `/v1/webhooks/rulepilot` 处理器与状态回写，事务内写交付行与审计；复跑测试。

### 3.3 TrafficLab 闭环（Red → Green）
- [x] 3.3.1 Red：新增 `packages/worker/test/webhook-trafficlab.test.ts`，覆盖 `human_confirmed`、`rollout`/`rollback`、`extend`/`investigate` 忽略、`all_decisions` 只记录、`auto_close_verified`、`linked_experiment_id`/`linked_ruleset_version` 匹配、closed 回滚、重复投递；确认失败。
- [x] 3.3.2 Green：新增 `/v1/webhooks/trafficlab` 处理器与系统状态回写；复跑测试。

### 3.4 Case 更新与簇契约（Red → Green）
- [x] 3.4.1 Red：新增 `packages/worker/test/case-update.test.ts`，覆盖 `PATCH /v1/cases/:id` 字段映射、assignee 校验、null 解除、移簇重算、空更新 422、跨租户 404/422；确认失败。
- [x] 3.4.2 Green：新增 `case.update` 动作与 PATCH 路由，更新 `case.get` 的 `allowed_transitions`；复跑测试。
- [x] 3.4.3 Red：新增 `packages/worker/test/clusters-api.test.ts`，覆盖列表默认排序、status CSV、根因/来源/负责人过滤、游标、详情契约字段、representative_queries Top-5、跨租户 404；确认失败。
- [x] 3.4.4 Green：新增 `cluster.list/get/update` 动作与 `/v1/clusters` 路由；复跑测试。
- [x] 3.4.5 Red：新增 `packages/worker/test/cluster-merge-split.test.ts`，覆盖 merge 目标选择、源簇 closed、split 新簇/目标簇、非法成员、recluster 移动与截断、审计；确认失败。
- [x] 3.4.6 Green：实现 `cluster.merge/split/recluster` 事务与 REST 路由；复跑测试。
- [x] 3.4.7 Red：新增 `packages/worker/test/dashboard.test.ts`，覆盖治理总览指标、空租户、viewer；确认失败。
- [x] 3.4.8 Green：新增 `dashboard.summary` 动作与 `GET /v1/dashboard`；复跑测试。

### 3.5 集成管理与客户端（Red → Green）
- [x] 3.5.1 Red：新增 `packages/worker/test/sister-links.test.ts`，覆盖 CRUD、AES-256-GCM、`has_token`、禁用/删除、QJ project_id 唯一、端点校验、审计、缺 `CREDENTIAL_KEY`；确认失败。
- [x] 3.5.2 Green：新增 `sisterLink.*` 动作与加密/脱敏逻辑；复跑测试。
- [x] 3.5.3 Green：更新 `@caseloop/api-client` 类型与 transport，补齐 Ingest/Import/Cluster/Dashboard/SisterLink 方法。
- [x] 3.5.4 Red：扩展 `packages/cli/test/commands.test.ts`，覆盖 `cluster list|get|merge|split`、`ingest`、`import`、`qj sync`、旧命令移除；确认失败。
- [x] 3.5.5 Green：实现 CLI 命令与参数解析；复跑 `pnpm --filter @caseloop/cli test`。
- [x] 3.5.6 Red：扩展 `packages/mcp/test/server.test.ts`，断言新工具存在、旧 patrol/regression 工具消失、schema 可用；确认失败。
- [x] 3.5.7 Green：确认 MCP 自动目录无需手写逻辑，必要时修正 `convert.ts`；复跑 `pnpm --filter @caseloop/mcp test`。

### 3.6 Batch 3 验证
- [x] 3.6.1 `pnpm --filter @caseloop/core test`
- [x] 3.6.2 `pnpm --filter worker test`
- [x] 3.6.3 `pnpm --filter @caseloop/api-client test && pnpm --filter @caseloop/cli test && pnpm --filter @caseloop/mcp test`
- [x] 3.6.4 `pnpm --filter @caseloop/core typecheck && pnpm --filter worker typecheck && pnpm --filter @caseloop/cli typecheck`

## Batch 4 — Web UI 升级与全量回归

### 4.1 路由与导航（Red → Green）
- [x] 4.1.1 Red：更新 `packages/web/src/router.test.ts`，断言 `/clusters`、`/clusters/:id`、`/admin/integrations` 存在，`/patrol` 不存在，`/admin/qj-integration` 重定向；确认失败。
- [x] 4.1.2 Green：更新 `router.ts` 与 `AppLayout.vue` 导航；复跑 web 测试。

### 4.2 页面实现（Red → Green）
- [x] 4.2.1 Red：更新 `utils/dashboard.test.ts` 与新增集群工具测试，覆盖排序、过滤、合并选择、指标映射；确认失败。
- [x] 4.2.2 Green：实现 `/dashboard` 治理总览，移除巡检命中卡；复跑测试。
- [x] 4.2.3 Green：实现 `/clusters` 列表、筛选、多选合并与确认；补组件/工具测试。
- [x] 4.2.4 Green：实现 `/clusters/:id` 详情、根因面板、代表 Query、拆簇、关联徽标、负责人、事件时间线；补测试。
- [x] 4.2.5 Green：升级 `/cases`：导入抽屉、dry-run 预览、新过滤、新建字段；补测试。
- [x] 4.2.6 Green：升级 `/cases/:id`：仅用 `allowed_transitions[]`、负责人、所属簇跳转/移簇、关联徽标；删除回归卡片；补测试。
- [x] 4.2.7 Green：升级 `/report`：`variant_key`、`experiment_id`、`symptom_tags`、`affected_pv`；补测试。
- [x] 4.2.8 Green：新增 `/admin/integrations`，保留 `/admin/qj-integration` 重定向；升级 LLM Provider 用途；补测试。
- [x] 4.2.9 Green：更新 `locales/zh-CN.ts` 与所有新页面文案；运行 `pnpm --filter web test`。
- [x] 4.2.10 为关键页面补状态覆盖：loading、empty、error、403、viewer 只读、无 LLM、无 Embedding、无 Connector、导入 dry-run、合并确认、拆簇校验。

### 4.3 文档与边界同步
- [x] 4.3.1 更新 `README.md`：删除巡检/回归章节、队列与 cron 命令、旧动作表；新增入池、L1/L2/L3、簇 API、Webhook、集成与降级说明。
- [x] 4.3.2 更新 `AGENTS.md`：边界改为“离线评测在 QueryJudge、规则回放在 RulePilot、线上验证在 TrafficLab”，补充新目录、常用命令与 OpenSpec/TDD 说明。
- [x] 4.3.3 检查 `packages/core/scripts/check-boundary.mjs` 与 `scripts/check-client-boundary.mjs` 仍覆盖新模块；必要时补测试。
- [x] 4.3.4 更新 OpenSpec 主规格归档计划：确认 `openspec/specs/` 的 `patrol-and-attribution`、`regression-and-integrations`、`cases-and-snapshots`、`auth-and-tenants` 在 archive 时合并本变更增量，不在实施阶段直接覆盖基线。

### 4.4 全量验证（必须全部通过）
- [x] 4.4.1 `openspec validate caseloop-governance-alignment --strict`
- [x] 4.4.2 `pnpm -r test`
- [x] 4.4.3 `pnpm --filter @caseloop/core typecheck`
- [x] 4.4.4 `pnpm --filter @caseloop/server typecheck`
- [x] 4.4.5 `pnpm --filter @caseloop/cli typecheck`
- [x] 4.4.6 `pnpm --filter worker typecheck`
- [x] 4.4.7 `pnpm --filter @caseloop/core check:boundary`
- [x] 4.4.8 `pnpm check:client-boundary`
- [x] 4.4.9 `pnpm build:web`
- [x] 4.4.10 回执显式声明：`契约一致性：已对齐 CONTRACTS.md v2.0.1 第 1、2、3.1、3.2、3.3、3.6 节`。

## 实施记录 — Batch 1 基线（2026-12-13）

- 基线（改动前）：`pnpm -r test` 全部通过（core 19 文件/49 用例、worker 47 文件/419 用例、server 9/38、cli 3/24、mcp 3/11、api-client 2/6、web 9/20）；`openspec validate caseloop-governance-alignment --strict` 通过。
- 变更后：`pnpm -r test` 全部通过（core 23 文件/58 用例、worker 37 文件/276 用例、server 9/38、cli 3/24、mcp 3/11、api-client 2/6、web 9/20）；四个包 `typecheck` 通过；`check:boundary` 与 `check:client-boundary` 通过。
- `pnpm --filter @caseloop/core db:generate` 报告 “No schema changes, nothing to migrate”；迁移链 `0008a_governance_cleanup` → 回填脚本 → `0008b_governance_constraints` 由 `test/migration-governance.test.ts` 覆盖。
- 说明：任务 1.1.3 中新增动作（`case.ingest` / `cluster.*` / `qj.sync` / `sisterLink.*` 等）按 Batch 2/3 任务落地，本批测试仅断言旧动作已全部移除且保留动作完整；新增动作的“已注册”断言随对应 Batch 的 Red 测试补充。

## 实施记录 — Batch 3（2026-12-13）

- 范围：Webhook 公共能力（`webhooks/verify.ts`、`webhooks/deliveries.ts`）、RulePilot / TrafficLab 闭环、`case.update` + `PATCH/GET /v1/cases/:id`、簇 list/get/update/merge/split/recluster 与 `GET /v1/dashboard`、`sisterLink.*` 加密管理、api-client / `cl` CLI / `caseloop-mcp` 同步升级。
- 验证：`pnpm -r test` 全部通过（core 27 文件/83 用例、worker 55/394、server 9/38、api-client 2/7、cli 3/29、mcp 3/11、web 9/20）；core / worker / server / cli `typecheck` 通过；`check:boundary` 与 `check:client-boundary` 通过。
- 说明：`webhook_deliveries` 至少保留 7 天，worker 与 server 的小时级 cron 在快照保留后调用 `pruneDeliveries`；RulePilot / TrafficLab 的状态回写与交付行在同一事务内提交。

## 实施记录 — Batch 4（2026-12-13）

- 范围：移除 `/patrol` 残留与 `QjIntegrationPage`；新增 `/clusters`（默认 `affected_pv DESC`、筛选、多选合并二次确认）与 `/clusters/:id`（7 类根因确认/驳回/重跑、代表 Query、拆簇、负责人、关联徽标、导出、事件时间线）；升级 `/dashboard`、`/cases`（CSV/JSONL 导入抽屉 + `dry_run` + 新筛选/新建字段）、`/cases/:id`（仅消费 `allowed_transitions[]`、负责人/移簇/关联）、`/report`、`/admin/integrations`（三角色链接 + 入池令牌 + `has_token`），旧 `/admin/qj-integration` 重定向。
- 纯函数与测试：新增 `web/src/utils/clusters.ts`、`cases.ts`、`api/governance.ts`，覆盖排序/筛选/合并选择/指标映射/导入限制/拆簇与状态迁移校验；`router.test.ts` 覆盖新路由与旧路径重定向。
- 验证：`pnpm -r test` 全部通过（core 27/83、worker 55/394、server 9/38、api-client 2/7、cli 3/29、mcp 3/11、web 12/47，共 111 文件 / 609 用例）；四包 `typecheck`、`check:boundary`、`check:client-boundary`、`build:web`、`openspec validate --strict` 全部通过。
- 文档：`README.md` 重写为多源入池、L1/L2/L3、簇 API、Webhook、集成与降级矩阵；`AGENTS.md` 补充 Web 路由、REST/动作数据流与验证命令。
- 归档计划：本批未直接覆盖 `openspec/specs/` 基线；`patrol-and-attribution`、`regression-and-integrations`、`cases-and-snapshots`、`auth-and-tenants` 将在 `/opsx:archive` 时按增量合并。
