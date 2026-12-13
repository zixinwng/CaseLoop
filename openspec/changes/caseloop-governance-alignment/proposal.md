# Proposal

## Why

CaseLoop 当前仍停留在旧版「单条工单 + `patrol` 巡检 + `regression` 回归」形态，与搜索团队的真实职责边界不一致：

- `patrol` 的周期性搜索评测、规则命中检测与 LLM 相关性打分，重复了 **QueryJudge** 的「度量与发现层」职责。
- `regression` 的规则回放、QJ 建轮/导入/轮询与前后快照 diff，重复了 **RulePilot** 的「策略与干预层」与 **TrafficLab** 的线上验证职责。
- CaseLoop 缺少真正的核心能力：多源 Badcase 统一入池、规范化去重、共性问题簇聚合、簇级技术根因归因、面向 RulePilot 的簇上下文输出，以及 RulePilot / TrafficLab 的签名 Webhook 闭环。
- 现有 `caseloop-governance-alignment` 方案 0% 落地，且使用了已漂移的历史字段命名，必须整体重写，避免后续实施继续引用过时契约。

本变更把 CaseLoop 收口为：**多源 Badcase 收口台、共性问题聚合器、技术根因归因工作台与闭环状态追踪平台**。

## What Changes

### 1. 彻底清退越界模块（Breaking / Removal）

- 删除 `patrol_queries`、`patrol_tasks`、`patrol_runs`、`patrol_hits`、`regression_runs` 表及全部深层耦合：动作、队列、cron、消费者、领域规则、CLI、MCP 工具、Web 页面、测试、Demo 种子。
- 删除 `CASE_PATROL` / `CASE_REGRESSION` 队列与 `*/5 * * * *` 巡检派发 cron。
- 将 `cases.status` 收口为 `new → triaged → attributed → fixing → verified → closed`（另保留 `reopened`），移除 `pending_regression`。
- 将 `cases.source` 收口为 `manual | queryjudge | online_signal | feedback | csv_import`，移除 `patrol` 与旧 `webhook`。
- 将 `snapshots.trigger` 收口为 `enrichment | manual | ingest`，移除 `patrol | regression`。
- 将 `llm_providers.purpose` 收口为 `attribution | embedding | clustering`，移除 `patrol | regression | description`。
- 清理 `attribution-steps.ts` 对 case-less `patrol` 快照的引用、`case.get` 的回归摘要、`PatrolPage.vue`、`/patrol` 路由与导航、前端手写状态机、回归卡片及 QueryJudge 回归建轮逻辑。

### 2. 打通多源 Badcase 入池（Standalone-First）

- 新增 `POST /v1/ingest/badcases`，支持 `manual / queryjudge / online_signal / feedback / csv_import`，单批上限 200 条，支持 Scoped Token（`cases:ingest`）与 HMAC-SHA256。
- 新增 `POST /v1/cases/import`，支持 CSV / JSONL 批量导入、字段预览、逐行校验与 `dry_run` 预检。
- 新增 QueryJudge 低分同步：`POST /v1/integrations/queryjudge/sync` 主动按 `round_id` 拉取 `low-score-queries`；`POST /v1/webhooks/queryjudge` 消费 `round.completed` 通知并异步拉取明细。
- 查询统一规范化算法 `query_hash = sha256(lowercase(collapseWhitespace(trim(NFKC(raw_query)))))`，同租户同 `query_hash` 且存在未关闭 Case 时合并，累加 `affected_pv` / `occurrence_count`，合并 `symptom_tags[]` / `reasons[]` 并记录证据。

### 3. 建立三级渐进式共性问题聚合

- **L1 确定性规范化去重**：零 AI 必执行，`query_hash` 合并与 PV/出现次数幂等累加。
- **L2 规则 + 语义初聚**：无 Embedding 时按 `(signal_bucket, category_l1 或主 symptom_tag)` 分桶，桶内字符 2-gram / 词元 Jaccard ≥ 0.65 或共享核心词干归簇；配置 Embedding 时按余弦相似度 ≥ 0.82（部署可配置）自动归簇并增量更新质心。
- **L3 共性根因模式归纳**：可选 LLM 基于簇内代表 Query、Top-K 快照、QJ `symptom_tags` / `reasons` 与 Playbook，产出簇标题、7 类技术根因、置信度、证据链与干预建议；仅提示相似簇，不静默强合并。
- 新增 `problem_clusters` 表、簇列表/详情 API、人工合簇/拆簇/重聚类、负责人指派、`linked_ruleset_version` / `linked_experiment_id` 关联。
- 无 LLM / Embedding / 队列时，L1 + L2 规则分桶 + 人工归因 + 人工合拆簇全流程可用。

### 4. 补齐闭环协作与下游消费

- 新增 `GET /v1/clusters`、`GET /v1/clusters/:cluster_id`，返回 `CONTRACTS.md` §3.3 规定的簇上下文，供 RulePilot / Agent 直接消费。
- 新增 `PATCH /v1/cases/:id` 通用更新动作，支持 `assignee_id`、`severity`、`linked_ruleset_version`、`linked_experiment_id`、`cluster_id`；`GET /v1/cases/:id` 返回服务端 `allowed_transitions[]`。
- 新增 `POST /v1/webhooks/rulepilot`（`ruleset.published` / `ruleset.rolled_back`）与 `POST /v1/webhooks/trafficlab`（`experiment.concluded`），统一 HMAC-SHA256 验签、`delivery_id` 幂等与 `webhook_deliveries` 防重放。
- 统一 `sister_links` 表替代旧 `qj_integrations`，AES-256-GCM 加密 Token / Secret，读取 API 仅返回 `has_token`。
- CLI（`cl`）新增 `cluster list|get|merge|split`、`ingest`、`import`、`qj sync`，移除 `patrol` / `regression`；MCP 由动作注册表自动生成对应工具，新增 `cl_cluster_list` / `cl_cluster_get` 等。

## Capabilities

### New Capabilities

- `badcase-ingestion`: 多源统一入池、`query_hash` 规范化、L1 去重合并、CSV/JSONL 导入、QueryJudge 低分同步与 `round.completed` Webhook。
- `problem-clusters`: L2 规则/向量聚类、L3 LLM 根因归纳、簇生命周期、人工合簇/拆簇/重聚类、面向 RulePilot 的簇上下文 API。
- `cross-project-webhooks`: RulePilot / TrafficLab 出站事件接收、HMAC 验签、`delivery_id` 幂等、状态回写与失败语义。
- `sister-integrations`: 统一姐妹系统链接配置、Token/Secret 静态加密、脱敏读取、`/admin/integrations` 管理面。
- `governance-workbench`: 治理总览、`/clusters` 与 `/clusters/:id` 工作台、Case 导入抽屉、服务端状态机驱动的详情页、上报页与集成管理页。

### Modified Capabilities

- `cases-and-snapshots`: 新增 Case 聚合/关联/来源上下文字段、7 态生命周期、`allowed_transitions[]`、`PATCH /v1/cases/:id`、快照 `ingest` 触发与外部快照伪连接器。
- `patrol-and-attribution`: 移除巡检引擎与巡检快照证据；保留并强化 case 级归因、Playbook 与 `llmProvider.*`。
- `regression-and-integrations`: 移除内置规则回放 / QJ 回归编排与旧 QueryJudge 集成存储；由 `cross-project-webhooks` 与 `sister-integrations` 接管。
- `auth-and-tenants`: 扩展 API Token scope 语法以支持 `cases:ingest`，新增入池凭证与 Webhook 凭证解析约束。

## Impact

- **Database**: 新增 `problem_clusters`、`webhook_deliveries`、`sister_links`；扩展 `cases`；删除 `patrol_*`、`regression_runs`、`qj_integrations`；枚举收口与存量数据映射；新增显式 Drizzle 迁移 `0008_*`。
- **Core / Runtimes**: 删除 patrol/regression actions、consumers、queues、cron、domain rules；新增 ingest、cluster、webhook、sister-link 动作与消费者；新增 `CASE_INGEST` 队列；`CASE_ATTRIBUTION` 扩展簇级归因消息；Worker / Node 调度与 `queue_jobs` 枚举同步。
- **API / Clients**: 新增 REST 端点与动作；`@caseloop/api-client`、`cl` CLI、`caseloop-mcp` 工具目录同步；`/api` 保留兼容别名，`/v1` 为正式契约面。
- **Web**: 移除 `/patrol`；新增 `/clusters`、`/clusters/:id`；升级 Dashboard、Cases、Case Detail、Report、Llm Providers；`/admin/qj-integration` 升级为 `/admin/integrations` 并保留旧路径重定向。
- **Sister Projects**: 消费 QueryJudge `low-score-queries`（含 `symptom_tags`）；向 RulePilot 提供簇上下文；接收 RulePilot / TrafficLab 签名 Webhook；不新增任何 `CONTRACTS.md` v2.0 之外的跨项目字段。
- **Docs / Tests**: 重写本变更文档；实施阶段按 TDD 增删测试、更新 README 与 `AGENTS.md` 边界说明。本阶段仅交付 OpenSpec 文档，不修改业务源码、迁移、配置或测试。
