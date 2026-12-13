# Design

## 1. Context

CaseLoop 是搜索团队的 **多源 Badcase 收口台、共性问题聚合器与技术根因归因工作台**。当前代码已具备多租户、Case 台账、快照、连接器、归因、Playbook、队列、CLI、MCP 与 Web 工作台，但仍保留完整的 `patrol` 巡检与 `regression` 回归两条越界链路，且缺少多源入池、共性问题簇与跨项目闭环。

本设计以 `CONTRACTS.md` v2.0 第 1、2、3.1、3.2、3.3、3.6 节为唯一跨项目契约基准，重写 `caseloop-governance-alignment`。本阶段只改 OpenSpec 文档，不落地业务代码。

### 1.1 代码核查结论（Current State，Code-Verified）

| 领域 | 当前实现 | 与本蓝图差异 |
| :--- | :--- | :--- |
| Case 状态 | `new / triaged / attributed / fixing / pending_regression / closed / reopened`，见 `packages/core/src/db/schema.ts`、`packages/core/src/domain/case-machine.ts` | 缺 `verified`，多 `pending_regression` |
| Case 来源 | `manual / webhook / patrol` | 缺 `queryjudge / online_signal / feedback / csv_import`，多 `patrol` |
| Case 字段 | 已有 `assignee_id`、`variant_id`、`variant_key`、`recurrence_count` | 缺 `query_hash`、`signal_type`、`affected_pv`、`occurrence_count`、`symptom_tags_json`、`reasons_json`、`cluster_id`、`source_round_id`、`experiment_id`、`linked_ruleset_version`、`linked_experiment_id` |
| 快照触发 | `manual / enrichment / patrol / regression` | 需收口为 `enrichment / manual / ingest` |
| LLM 用途 | `patrol / attribution / description / regression` | 需收口为 `attribution / embedding / clustering` |
| 巡检资产 | `patrol_queries`、`patrol_tasks`、`patrol_runs`、`patrol_hits`；`patrol.*`、`patrolQuery.*`、`patrolTask.*`、`patrolHit.*`、`patrolRun.list`；`case-patrol` 队列；`*/5 * * * *` cron；`PatrolPage.vue`；`domain/patrol-rules.ts`；`patrol/consumer.ts` | 全部删除 |
| 回归资产 | `regression_runs`；`regression.run/list`；`case-regression` 队列；QJ 建轮/导入/轮询；`domain/regression-rules.ts`；`regression/consumer.ts`；Case Detail 回归卡片 | 全部删除，离线评测归 QueryJudge，规则回放归 RulePilot |
| QJ 集成 | `qj_integrations` 单行加密配置；动作注册名实际为 `qjsIntegration.set/get/delete`（与基线文档的 `qjIntegration.*` 存在命名漂移） | 迁移到 `sister_links`，统一 `sisterLink.*` 动作与 `/admin/integrations` |
| 多源入池 | 仅 `POST /v1/webhooks/report`（Bearer，source=`webhook`）与 `case.create`；无批量导入 | 新增 `/v1/ingest/badcases`、`/v1/cases/import`、QJ 拉取 |
| 共性聚合 | 无 `problem_clusters`，仅单 Case 精确 query 去重 | 新增 L1/L2/L3 与簇工作台 |
| 跨项目闭环 | 无 RulePilot / TrafficLab 签名 Webhook | 新增验签、幂等、状态回写 |
| 客户端 | `@caseloop/api-client`、`cl` CLI、`caseloop-mcp` 由动作注册表生成；当前 54 个动作 | 删除 patrol/regression/qjsIntegration，新增 ingest/cluster/webhook 相关动作 |
| Web | `/dashboard`、`/cases`、`/cases/:id`、`/report`、`/patrol`、`/admin/*`；Case Detail 手写状态机与回归卡片 | 移除 `/patrol`，新增 `/clusters`、`/clusters/:id`，升级其余页面 |

### 1.2 深层耦合删除清单（逐项）

**数据库 / Schema**

- 删除表：`patrol_queries`、`patrol_tasks`、`patrol_runs`、`patrol_hits`、`regression_runs`。
- 迁移后删除表：`qj_integrations`（数据先迁入 `sister_links`）。
- `queue_jobs.queue` 枚删除 `case-patrol`、`case-regression`，新增 `case-ingest`；迁移时删除这两类未完成队列行。
- `cases.status`、`cases.source`、`snapshots.trigger`、`llm_providers.purpose` 枚举收口。
- 删除 `patrol_hits.snapshot_id` / `patrol_hits.rule_config` 冻结列（随表删除）。

**Core 动作 / 领域层**

- 删除文件：`packages/core/src/actions/patrol.ts`、`actions/patrol-runs.ts`、`actions/regression.ts`、`domain/patrol-rules.ts`、`domain/regression-rules.ts`、`patrol/consumer.ts`、`regression/consumer.ts`、`cron/patrol-dispatch.ts`、`demo/seed-patrol.ts`。
- `actions/index.ts` 删除 12 个 patrol 动作、2 个 regression 动作、3 个 `qjsIntegration.*` 动作。
- `domain/case-machine.ts` 删除 `pending_regression` 边与 `latestRegressionRun` 摘要；新增 `verified` 边。
- `domain/attribution-steps.ts` 删除 case-less `trigger="patrol"` 快照并集，只保留本 Case 快照。
- `domain/capture.ts` 删除 `patrol` / `regression` 触发值，新增 `ingest`。
- `domain/llm.ts` 删除巡检打分 `judgeRelevance`、异常描述 `describeAnomaly`、回归 diff 判定 schema；保留 Case 归因；新增 Cluster 归因与 Embedding 调用。
- `qj/client.ts` 删除建轮 / 导入结果 / 启动 / 进度 / 指标轮询；只保留只读 `GET /v1/rounds/:round_id/low-score-queries` 拉取、加密配置加载与错误映射。
- `queues.ts` 删除 `PatrolQueueMessage` / `RegressionQueueMessage`；新增 `IngestQueueMessage`；`AttributionQueueMessage` 扩展为 case / cluster 判别联合。
- `runtime/services.ts` 删除 `patrolQueue` / `regressionQueue`，新增 `ingestQueue`。

**Worker / Server**

- `packages/worker/src/queue.ts` 删除 `case-patrol` / `case-regression` 分支，新增 `case-ingest`；`case-attribution` 支持簇级消息。
- `packages/worker/src/index.ts` 删除 `PATROL_DISPATCH_CRON` 分支；只保留快照/队列清理与 Demo reset cron。
- `packages/worker/src/env.ts`、`wrangler.toml` 删除 `CASE_PATROL` / `CASE_REGRESSION`、`case-patrol` / `case-regression` consumer 与 `*/5 * * * *` trigger；新增 `CASE_INGEST` / `case-ingest`。
- `packages/server/src/runtime/services.ts` 删除 patrol/regression 队列，新增 ingest 队列。
- `packages/server/src/adapters/queue.ts` 枚删除旧队列、新增 `case-ingest`；`adapters/scheduler.ts` 删除巡检派发 cron。
- `packages/worker/test/*patrol*`、`*regression*`、`qj-track.test.ts` 删除；`attribution-steps`、`cases`、`case-reporting`、`db-m4`、`db-m6`、`llm`、`llm-providers`、`snapshots`、`token-scopes`、`webhooks` 等测试更新。

**CLI / MCP / API Client**

- `packages/cli/src/commands.ts` 删除 `patrol run`、`regression run/list` 与 usage；新增 `cluster list|get|merge|split`、`ingest`、`import`、`qj sync`。
- `packages/api-client/src/types.ts` / `transport.ts` 删除 `PatrolRun*`、`RegressionRun*`、`patrolTask`、`regression`；新增 Ingest / Import / Cluster / Dashboard / SisterLink DTO 与请求方法。
- `packages/mcp` 无需手写删除：工具由 `GET /v1/actions/meta` 自动生成，动作注册表收缩后 `cl_patrol*` / `cl_regression*` 自动消失；新增 `cl_cluster_list`、`cl_cluster_get`、`cl_case_ingest`、`cl_case_import`、`cl_qj_sync` 等。

**Web**

- 删除 `packages/web/src/pages/PatrolPage.vue`、`/patrol` 路由、导航项、Dashboard 巡检命中卡与快捷入口。
- `packages/web/src/pages/DashboardPage.vue` 移除 `patrolHit.list`、`pending_regression`、巡检链接；改为治理总览。
- `packages/web/src/pages/CasesPage.vue` 移除 `patrol` source / `pending_regression`；新增 `cluster_id`、`source`、`variant_key`、`assignee_id` 过滤与 CSV/JSONL 导入抽屉。
- `packages/web/src/pages/CaseDetailPage.vue` 删除手写 `TRANSITIONS` 与回归卡片、`RegressionRun` 类型；改用服务端 `allowed_transitions[]`；新增负责人、所属簇、关联徽标。
- `packages/web/src/pages/ReportPage.vue` 新增 `variant_key`、`experiment_id`、`symptom_tags`、`affected_pv`。
- `packages/web/src/pages/admin/QjIntegrationPage.vue` 升级为 `IntegrationsPage.vue`（`/admin/integrations`），保留 `/admin/qj-integration` 重定向。
- `packages/web/src/pages/admin/LlmProvidersPage.vue` 用途枚举收口为 `attribution / embedding / clustering`。
- `packages/web/src/locales/zh-CN.ts` 删除 `page.patrol.*`、回归文案、`pending_regression`；新增 `page.clusters.*`、导入、集成、簇归因文案。
- `packages/web/src/api/types.ts`、`utils/dashboard.ts`、`router.test.ts`、`utils/dashboard.test.ts` 同步。

**Demo / 文档**

- `packages/core/src/demo/seed-patrol.ts` 删除；`seed.ts` 不再调用；新增 `problem_clusters`、`webhook_deliveries`、`sister_links` 的 Demo 数据。
- `README.md` 删除巡检/回归章节、队列创建命令与动作表，新增入池、聚合、簇 API、集成与 Webhook 文档。
- `AGENTS.md` 在实施完成后更新边界说明、常用命令与目录职责；本阶段不改。

## 2. Goals / Non-Goals

**Goals**

- 用一套统一入池管道承接 `manual / queryjudge / online_signal / feedback / csv_import`，脱离 QJ 也能独立运转。
- 用 L1 → L2 → L3 渐进式聚合把相似 Query 收敛为共性问题簇，并保留零 AI 降级路径。
- 用 `problem_clusters` + 簇上下文 API + RulePilot / TrafficLab Webhook 形成可审计闭环。
- 删除 patrol / regression 的表、队列、动作、CLI、MCP、UI、测试与文档，消除边界歧义。
- 严格对齐 `CONTRACTS.md` v2.0 字段名、类型、Header、错误码与执行顺序。

**Non-Goals**

- CaseLoop 不执行离线相关性评测、规则沙箱、规则回放或线上 AB 实验。
- 不新增 `CONTRACTS.md` v2.0 之外的跨项目字段；不使用历史漂移命名。
- 不跨租户共享簇、Case、链接或 Embedding 质心。
- 不自动静默合并“相似簇”；L3 只给建议，合并必须人工或显式 API 触发。
- 不迁移巡检/回归的历史业务语义，只做可审计的数据映射与导出。

## 3. Key Decisions

### D1. 边界重置优先于新功能

先删除 patrol / regression 深层耦合，再落新能力。原因是：

- `snapshots.trigger`、`attribution-steps`、`case.get`、`PatrolPage`、`LlmProvidersPage` 与队列枚举互相牵连，若先加新功能会扩大清理面。
- 旧 `regression` 的 QJ 建轮逻辑与新 `qj/client.ts` 只读拉取目标冲突，必须先收口客户端职责。

### D2. 统一 `query_hash` 为唯一规范化主键

**算法（全矩阵共享纯函数）**

```text
query_hash = lower_hex(
  sha256(
    utf8(
      lowercase(
        collapseWhitespace(
          trim(
            NFKC(raw_query)
          )
        )
      )
    )
  )
)
```

- `NFKC` 使用 Unicode 兼容分解/组合；`trim` 去除首尾 Unicode 空白；`collapseWhitespace` 将任意连续 Unicode 空白折叠为单个 U+0020；`lowercase` 使用 Unicode 默认小写；SHA-256 输出 64 位小写 hex。
- 该函数放在平台无关的 `packages/core/src/domain/query-hash.ts`，Worker / Node / CLI / MCP 共用；禁止各端自行实现。
- 一致性测试向量（必须逐字节匹配）：

| 输入 | 规范化结果 | `query_hash` |
| :--- | :--- | :--- |
| `"  iPhone 16  Pro  "` | `iphone 16 pro` | `db653e587aced9258d7f6dab01205e0e799f31748bd74f2785787fb4ef8bc307` |
| `"苹果　16　Pro"` | `苹果 16 pro` | `661435ad6f6b852d6f8ec6368d3ddeba31069cf692441ea94abb499700226dcc` |
| `"  ＡＢＣ  "` | `abc` | `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad` |
| `"iphone16pro"` | `iphone16pro` | `e8691a224ac772ab3e7359c254b36c7a656f46ddde0396f4d4efba22940af238` |

- Case 创建、Ingest、Import、QJ 拉取、CLI、MCP 全部调用同一函数；QJ 返回的 `query_hash` 仍需复算，不一致时以 CaseLoop 复算值为准并记录 `query_hash_mismatch` 证据。

### D3. L1 合并与幂等

- 合并条件：同 `tenant_id`、同 `query_hash`、存在 `status <> 'closed'` 的 Case。`closed` 不参与合并，新信号创建新 Case。
- 同一批内按 `query_hash` 分组：
  - `affected_pv` 取该组最大值，加入既有 Case 一次，避免同批重复上报膨胀。
  - `occurrence_count` 每批每 `query_hash` 只加 1。
  - `symptom_tags[]` / `reasons[]` 取并集，去重并限制为各 50 条、每条 ≤200 字符。
  - `severity` 取 `low < medium < high < critical` 的最大值。
  - `signal_type` 首次写入；若后续出现不同非空值，收口为 `other` 并在证据中记录冲突。
  - `source` 保留首次来源；后续来源写入 `case_events` 证据，不覆盖。
  - `title` / `description` 仅在为空时补写；`experiment_id` / `variant_key` / `source_round_id` 仅在为空时补写。
- 写入使用与现有 `createCaseCore` 相同的原子条件插入思路，避免并发重复；合并证据写 `case_events(kind="evidence", payload.type="ingest_merge")`。
- 聚合更新后调用 `recomputeCluster(clusterId)`，以 `SUM(affected_pv)` / `COUNT(*)` 重算，避免增量漂移。

### D4. 入池幂等与批次语义

`webhook_deliveries` 同时承担 Webhook 与入池项级幂等：

| 场景 | `provider` | `delivery_id` | `event_type` |
| :--- | :--- | :--- | :--- |
| Ingest 批次项 | `ingest` | `<batch_id>:<query_hash>` | `badcases.ingested` |
| CSV/JSONL 批次项 | `ingest` | `<import_batch_id>:<query_hash>` | `cases.imported` |
| QJ 轮次项 | `queryjudge` | `round:<round_id>:<query_hash>` | `queryjudge.low_score` |
| QJ 通知 | `queryjudge` | `x-qj-delivery-id` | `round.completed` |
| RulePilot Webhook | `rulepilot` | `x-searchlab-delivery-id` | `ruleset.published` / `ruleset.rolled_back` |
| TrafficLab Webhook | `trafficlab` | `x-trafficlab-delivery-id` | `experiment.concluded` |

- 同一 `(tenant_id, provider, delivery_id)` 重复投递返回 `200`，响应带 `duplicate: true`，不重复触发副作用。
- 同 key 但 `payload_hash` 不同返回 `409 payload_mismatch`。
- 入池批次允许部分提交；客户端用同一 `batch_id` 重试时，已处理项按项级幂等跳过，未处理项继续处理，不会重复累加 PV。
- `batch_id` 缺省时由服务端生成并在响应中返回；无 `batch_id` 的调用不承诺跨请求幂等。响应在契约三字段 `{ ingested, deduplicated, cluster_ids }` 之外可附加 `batch_id` 与 `duplicate`，不改变核心字段语义。
- `webhook_deliveries` 至少保留 7 天，由现有小时级清理任务删除过期行。

### D5. L2 规则与向量双模式

**分桶键**：`(signal_bucket, category_l1 或主 symptom_tag)`。Case 表不新增 `category_l1` 列；QJ / 上游的 `category` 写入 `case_events` 的 `ingest_context` 证据，L2 创建时使用内存输入，重聚类时读取最新 `ingest_context`。无类目/标签时进入 `misc` 桶。Case `signal_type = "other"` 映射为簇 `signal_bucket = "mixed"`；簇内出现多个不同信号时同样取 `mixed`。

**规则模式（无 Embedding）**

- 只比较同租户、同桶、`status <> 'closed'` 的活跃簇，按 `affected_pv DESC` 上限 500 个候选。
- 字符 2-gram：去掉空白后所有相邻字符二元组集合。
- 词元：小写后的连续 `[a-z0-9]+` 串 + 单个 CJK 字符。
- 相似度 = `max(char_bigram_jaccard, token_jaccard)`；≥ `0.65`（部署可配置）则并入。
- 共享核心词干：拉丁词元长度 ≥4 且公共前缀 ≥4；或 CJK 连续子串长度 ≥2 且出现在两 Query 中。命中则并入。
- 多个候选命中时取相似度最高者；再按 `affected_pv DESC`、`id ASC` 决定。

**Embedding 模式（标准）**

- 使用 `llm_providers.purpose = "embedding"` 的最早启用 Provider；输入为规范化 Query，可选拼接 `category_l1` 与首要 `symptom_tag`。
- 向量 L2 归一化后存 `centroid_embedding_json`：`{ "model": string, "dim": number, "vector": number[] }`。
- 同桶活跃簇质心余弦相似度 ≥ `0.82`（部署可配置）则并入；多簇命中取最高。
- 增量质心：`c' = normalize((n * c + v) / (n + 1))`，`n` 为已有带向量 Case 数；维度或模型不一致时不更新质心并记录降级事件。
- Embedding 调用失败、超时、未配置或维度异常时，本批次自动退回规则模式，不阻塞入池。

### D6. L3 簇级根因归因

- 触发：新簇创建、簇内 Case 数新增达到阈值（默认 5）、或显式 `recluster`。通过 `CASE_ATTRIBUTION` 队列的簇级消息异步执行；队列缺失时簇保持 `open`，可人工 `recluster` 同步执行。
- 输入：簇内 Top-5 代表 Query（按 `affected_pv DESC`）、每个代表 Query 的最新 Top-K 快照、QJ `symptom_tags` / `reasons`、Case 归因历史、租户 Playbook。
- 输出严格 JSON：

```json
{
  "title": "品牌英文缩写未做同义词映射",
  "root_cause_category": "synonym",
  "root_cause_summary": "用户搜 iphone16pro 时主词未扩展至苹果16 Pro，导致配件排前",
  "confidence": 86,
  "evidence_refs": ["case:cas_01", "snapshot:snap_01"],
  "recommendation": "补充品牌英文缩写到中文型号的同义词映射",
  "suggested_merge_cluster_ids": ["clu_02"]
}
```

- `root_cause_category` 仅允许 `tokenization / synonym / recall / ranking / data / frontend / other`。
- 与现有 case 级中文归因类目保持显式映射：`tokenization↔分词`、`synonym↔同义词`、`recall↔召回`、`ranking↔排序`、`data↔数据`、`frontend↔前端`、`other↔其他`。Case 级 `attributions.category` 不迁移为英文，避免破坏既有数据。
- `confidence` 为 0–100 整数；`evidence_refs` 只引用真实存在的 Case / Snapshot id；`suggested_merge_cluster_ids` 只提示，不自动合并。
- 校验失败、LLM 超时或未配置：不写半成品，记录 `cluster.attribution_failed` 审计与 `case_events` 证据（如适用），簇保持原状态，人工可编辑。
- 人工确认 = `PATCH /v1/clusters/:id` 写入根因并推进到 `attributed`；人工驳回 = `PATCH` 将根因字段置空、状态退回 `open`，审计保留驳回前的旧值；重跑 = `recluster`。
- Prompt 中 Query / 标题 / 理由均按不可信数据处理，不允许工具调用或跨租户读取。

### D7. 簇生命周期与聚合事务

**簇状态**：`open | attributed | fixing | verified | closed`。

允许迁移（人工与系统共同约束）：

```text
open        → attributed | closed
attributed  → fixing | open | closed
fixing      → verified | attributed | closed
verified    → closed | fixing
closed      → attributed
```

- `merge`：`cluster_ids` ≥2；默认目标为 `affected_pv` 最大的簇，可显式 `target_cluster_id`。事务内移动 Case、重算目标与源簇、目标状态取输入簇中最高进度（`open < attributed < fixing < verified < closed`）、源簇置 `closed`，写 `audit_logs(action="cluster.merge")`。源簇不物理删除，避免外部引用 404。
- `split`：从源簇移出指定 `case_ids` 到 `target_cluster_id` 或新建簇；新簇 `status=open`、`signal_bucket` 由成员 Case 推导（单一信号取该值，多信号取 `mixed`）、`cluster_key` 按 D8 重新生成；事务内重算源/目标/新簇并写审计。
- `recluster`：重算质心，并对簇内最多 500 个 Case 重跑 L2；不匹配的 Case 移入最相近活跃簇或新建簇；随后触发 L3。返回移动计数与被更新簇。
- `recomputeCluster` 始终用 SQL 聚合重算 `affected_pv` / `case_count`，不依赖增量加减。
- 簇状态与 Case 状态独立；Webhook 可同时推进两者，普通 Case 迁移不自动改簇状态。

### D8. `cluster_key` 与 id

- `id` 使用 `clu_` + UUID/ULID 风格唯一串；`cluster_key` 为内部稳定键：
  `"ck_" + sha256_hex(signal_bucket + "\u0000" + (category_l1 ?? primary_symptom_tag ?? "") + "\u0000" + l1_normalized_query).slice(0, 40)`。
- 唯一约束 `(tenant_id, cluster_key)`；碰撞时追加 `-2`、`-3` 重试。
- 合并/拆分产生的新簇重新生成 `cluster_key`；`id` 不变的目标簇保留原 key。
- 对外只承诺 `cluster_id`，`cluster_key` 不作为跨项目契约字段。

### D9. API 设计

**REST（`/v1` 正式面，`/api` 兼容别名）**

| 方法 / 路径 | 作用 | 鉴权 |
| :--- | :--- | :--- |
| `POST /v1/ingest/badcases` | 多源单条/批量入池（≤200） | `Authorization: Bearer` + `cases:ingest` 或 HMAC |
| `POST /v1/cases/import` | CSV / JSONL 导入与 `dry_run` | Token `cases:ingest` / 会话 |
| `POST /v1/integrations/queryjudge/sync` | 按 `round_id` 拉取低分 | `qj.sync` 动作 scope / 会话 |
| `POST /v1/webhooks/queryjudge` | `round.completed` 通知 | QJ HMAC |
| `GET /v1/clusters` | 簇列表（默认 `affected_pv DESC`） | `cluster.list` / `cluster.*` |
| `GET /v1/clusters/:cluster_id` | 簇详情，供 RulePilot / Agent | `cluster.get` / `cluster.*` |
| `PATCH /v1/clusters/:cluster_id` | 编辑标题、负责人、关联、根因、状态 | `cluster.update` |
| `POST /v1/clusters/merge` | 合并多个簇 | `cluster.merge` |
| `POST /v1/clusters/:cluster_id/split` | 拆出 Case 到新簇/目标簇 | `cluster.split` |
| `POST /v1/clusters/:cluster_id/recluster` | 重跑 L2/L3 | `cluster.recluster` |
| `GET /v1/cases/:id` | Case 详情 + `allowed_transitions[]` | `case.get` |
| `PATCH /v1/cases/:id` | 负责人、严重度、关联、所属簇 | `case.update` |
| `GET /v1/dashboard` | 治理总览指标 | `dashboard.summary` |
| `POST /v1/webhooks/rulepilot` | 规则发布/回滚回写 | RulePilot HMAC |
| `POST /v1/webhooks/trafficlab` | 实验结论闭环 | TrafficLab HMAC |

**Action / MCP / CLI 映射**

- 新增动作：`case.ingest`、`case.import`、`case.update`、`cluster.list`、`cluster.get`、`cluster.update`、`cluster.merge`、`cluster.split`、`cluster.recluster`、`qj.sync`、`dashboard.summary`、`sisterLink.list/create/update/delete`。
- 删除动作：`patrol.openCase`、`patrolQuery.*`、`patrolTask.*`、`patrolHit.list`、`patrolRun.list`、`regression.run/list`、`qjsIntegration.*`。
- REST 新契约使用 `snake_case`；旧 Case 动作保持现有 `camelCase`。`PATCH /v1/cases/:id` 在路由层做 `assignee_id → assigneeId` 等映射；`case.get` 直接追加 `allowed_transitions` 字段。
- `case.ingest` / `case.import` 的 Action 输入直接复用契约 `snake_case`，保证 CLI / MCP 与外部调用一致。
- MCP 工具名规则不变：`cl_` + 动作名点号转下划线，例如 `cl_cluster_list`、`cl_cluster_get`、`cl_case_ingest`、`cl_case_import`、`cl_qj_sync`。

**导入字段**

- CSV 必填列：`query`。
- CSV 可选列：`signal_type`、`severity`、`affected_pv`、`title`、`description`、`symptom_tags`、`reasons`、`experiment_id`、`variant_key`、`ruleset_version`、`round_id`。
- `symptom_tags` / `reasons` 在 CSV 中接受 JSON 数组或 `|` 分隔字符串，服务端统一解析为数组；单条 ≤200 字符、各 ≤50 条。
- JSONL 每行使用与 `/v1/ingest/badcases` 单项相同的字段；`source` 固定为 `csv_import`。
- CSV 导入的 `ruleset_version` / `experiment_id` / `round_id` 作为观察上下文写入 `ingest_context` 证据，不写 `linked_ruleset_version` / `linked_experiment_id`。
- `trace_id`：所有 ingest / import / webhook 请求接受 `x-searchlab-trace-id`；存在时写入 `ingest_context` 证据与审计，作为该请求的权威 trace。Header 缺失时使用 body `metadata.trace_id`；两者同时存在且不一致时 Header 优先，body 原值保留在证据中。`trace_id` 仅作链路关联，不参与幂等键。

**治理总览响应**

```json
{
  "open_clusters": 12,
  "total_affected_pv": 48210,
  "clusters_by_status": { "open": 12, "attributed": 5, "fixing": 3, "verified": 1, "closed": 20 },
  "root_cause_distribution": { "tokenization": 1, "synonym": 8, "recall": 4, "ranking": 2, "data": 1, "frontend": 1, "other": 0 },
  "source_distribution": { "manual": 10, "queryjudge": 30, "online_signal": 6, "feedback": 3, "csv_import": 8 },
  "pending_verification": 4
}
```

### D10. 查询与响应契约

`GET /v1/clusters` 响应：

```json
{
  "clusters": [
    {
      "cluster_id": "clu_01",
      "title": "品牌英文缩写与中文型号未互通导致召回不足",
      "status": "attributed",
      "signal_bucket": "low_relevance",
      "root_cause_category": "synonym",
      "root_cause_summary": "用户搜 iphone16pro 时主词未扩展至苹果16 Pro，导致配件排前",
      "affected_pv": 1820,
      "case_count": 14,
      "representative_queries": [
        {
          "case_id": "cas_01",
          "query": "iphone16pro",
          "query_hash": "e3b0c442...",
          "affected_pv": 620,
          "symptom_tags": ["category_mismatch"]
        }
      ],
      "linked_ruleset_version": null,
      "linked_experiment_id": null,
      "assignee_id": null,
      "created_at": "2026-12-13T05:00:00Z",
      "updated_at": "2026-12-13T06:00:00Z"
    }
  ],
  "next_cursor": null
}
```

- 列表筛选：`status`（逗号分隔）、`root_cause_category`、`signal_bucket`、`source`、`assignee_id`、`q`、`sort=affected_pv_desc`（默认且唯一支持值）、`limit`（1–100）、`cursor`。
- 游标基于 `(affected_pv, id)`，避免深分页 offset。
- 详情在列表字段基础上增加 `confidence`、`root_cause_summary`、`events[]`、`allowed_transitions[]`；`representative_queries` 固定 Top-5；完整 Case 列表使用 `case.list` 的 `clusterId` 过滤。
- `PATCH /v1/clusters/:id` 字段：`title`、`assignee_id`、`linked_ruleset_version`、`linked_experiment_id`、`root_cause_category`、`root_cause_summary`、`confidence`、`status`。`root_cause_*` 与 `confidence` 可显式置空以驳回归因；`status` 必须满足 D7 迁移表，否则 `409 invalid_transition`。
- `linked_ruleset_version` 校验 `1..64` 字符且格式 `rp-<slug>-v<seq>`；`linked_experiment_id` 为非空字符串。`assignee_id` 必须是本租户 active 用户，否则 `422 invalid_assignee`。

### D11. Webhook 协议与租户解析

**通用**

- 签名：`x-searchlab-signature: sha256=<hex(HMAC_SHA256(secret, raw_request_body))>`；兼容读取：
  - QJ：`x-qj-signature`、`x-qj-event`、`x-qj-delivery-id`；
  - TrafficLab：`x-trafficlab-signature`、`x-trafficlab-event`、`x-trafficlab-delivery-id`；
  - RulePilot：`x-searchlab-signature`、`x-searchlab-delivery-id`（事件从 body `event` 读取）。
- 验签必须使用原始请求字节，常量时间比较；禁止先 JSON 解析再重序列化后验签。
- 缺 `delivery_id` → `400 missing_delivery_id`；签名缺失/不匹配 → `401 invalid_signature`。
- 幂等：`webhook_deliveries` 唯一键 `(tenant_id, provider, delivery_id)`；重复返回 `200 { duplicate: true }`。
- 失败：验签失败不回滚任何本地事务；业务处理失败返回 `503` 并**不写入**已处理交付行，允许发送方重试。RulePilot / TrafficLab 的状态回写与交付行写入在同一事务内，保证原子。
- 保留：至少 7 天。

**租户解析（不新增跨项目字段）**

- QJ：先按 body `project_id` 匹配 `sister_links.type='queryjudge'` 且 `enabled=1` 的 `config_json.project_id`；若唯一命中则用其 secret 验签。若无法唯一命中，则遍历该 provider 类型的所有启用链接做常量时间验签，唯一匹配的租户胜出；0 个 → `401`，多个 → `409 ambiguous_link`。
- RulePilot / TrafficLab：遍历对应 provider 类型的启用链接，以 HMAC 常量时间比较解析租户；多租户复用同一 secret 属配置错误，返回 `409 ambiguous_link`。
- Ingest HMAC：遍历该租户下任一启用 `sister_links` 的 secret 解析租户；SearchGateway 等无专属链接的生产者优先使用 `cases:ingest` Token。需要专属 ingest secret 时通过新建链接类型解决，属于未来契约扩展，不在本变更范围。
- 所有查询必须带 `tenant_id`，禁止跨租户匹配。

**事件行为**

- QJ `round.completed`：入队 `CASE_INGEST`（`{ tenantId, roundId, maxScore, projectId }`），立即返回 `202 { accepted: true }`；队列缺失时同步分页拉取（每页 100，`max_score` 取 payload `low_score_max_score`，否则取链接 `config_json.default_max_score`，默认 1.5）。明细字段映射：
  - `query` → Case.query；`query_hash` 复算；`avg_score` / `error_tags` / `category` / `top_k_items` 写入 `ingest_context` 证据；
  - `symptom_tags` → `cases.symptom_tags_json`；`reasons` → `cases.reasons_json`；
  - `daily_pv` → `affected_pv`；`round_id` → `source_round_id`；
  - `top_k_items` → `snapshots`（`trigger="ingest"`，`connectorId="queryjudge:<project_id>"`）。
- RulePilot `ruleset.published`：对 payload `cluster_ids` 与 `case_ids` 的并集（显式簇内的全部 Case 也纳入）写 `linked_ruleset_version = ruleset_version`，簇/Case 从 `open/attributed` 推进到 `fixing`，写审计。
- RulePilot `ruleset.rolled_back`：保留 `linked_ruleset_version` 作为追溯，簇/Case 从 `fixing/verified` 退回到 `attributed`，写审计；`closed` 不自动回退。
- TrafficLab `experiment.concluded`：
  - 仅当 `human_confirmed === true` 且 `decision ∈ ["rollout","rollback"]` 执行状态变更；其他 decision 默认只记录交付行，除非链接 `config_json.all_decisions === true`，此时也只记录事件、不改状态。
  - 查找 `linked_experiment_id === experiment_id` **或** `linked_ruleset_version === ruleset_version` 的簇与 Case。
  - `rollout`：记录验证通过事件；Case/Cluster 推进到 `verified`；若链接 `config_json.auto_close_verified === true`，再推进到 `closed`，否则等待人工关单。
  - `rollback`：记录回滚事件；Case/Cluster 退回 `attributed`。系统允许从 `closed` 直接退回 `attributed` 并写 `experiment_rollback` 事件，以保证契约语义；普通用户状态机不允许该边。
  - 系统状态回写绕过普通 `allowed_transitions`，但必须写 `case_events(kind="transition")` 与 `audit_logs`，且严格幂等。

**Payload 校验示例（与 `CONTRACTS.md` 字段一致）**

```json
{
  "event": "round.completed",
  "project_id": "proj_01",
  "round_id": "rnd_01",
  "completed_at": "2026-12-13T05:00:00Z",
  "low_score_max_score": 1.5,
  "low_score_query_count": 12
}
```

```json
{
  "event": "ruleset.published",
  "ruleset_id": "rs_main",
  "ruleset_version": "rp-main-v13",
  "target": "trafficlab",
  "cluster_ids": ["clu_01"],
  "case_ids": ["cas_01"],
  "published_at": "2026-12-13T06:00:00Z"
}
```

```json
{
  "event": "experiment.concluded",
  "experiment_id": "exp_101",
  "experiment_name": "同义词扩展实验-v13",
  "status": "concluded",
  "decision": "rollout",
  "variant_key": "treatment_a",
  "ruleset_version": "rp-main-v13",
  "reason": "CTR +3.2% (p<0.01)，零结果护栏通过",
  "config_version": 4,
  "human_confirmed": true,
  "concluded_at": "2026-12-13T10:00:00Z"
}
```

- QJ `low_score_query_count` 只用于审计与预期条数校验，不参与 `affected_pv` 计算；实际 PV 以明细 `daily_pv` 为准。
- RulePilot / TrafficLab payload 的未知字段忽略但不写入日志，避免未来扩展破坏兼容；必填字段缺失返回 `422 invalid_params`。
- `ruleset_id`、`target`、`experiment_name`、`status`、`config_version`、`reason` 等契约字段保存在 `audit_logs.detail` 中，便于追溯；不新增 Case / Cluster 列。

### D12. 数据模型

**`cases` 新增列**

| 列 | 类型 | 约束 / 说明 |
| :--- | :--- | :--- |
| `query_hash` | `TEXT NOT NULL` | 64 位小写 hex；索引 `(tenant_id, query_hash, status)` |
| `signal_type` | `TEXT NOT NULL DEFAULT 'low_relevance'` | `zero_result / low_relevance / low_ctr / feedback / other` |
| `affected_pv` | `INTEGER NOT NULL DEFAULT 0` | 影响 PV；索引 `(tenant_id, affected_pv)` 可选 |
| `occurrence_count` | `INTEGER NOT NULL DEFAULT 1` | 观察次数 |
| `symptom_tags_json` | `TEXT` | JSON 字符串数组，≤50 |
| `reasons_json` | `TEXT` | JSON 字符串数组，≤50 |
| `cluster_id` | `TEXT` | 外键 `problem_clusters.id`，可空；索引 `(tenant_id, cluster_id)` |
| `source_round_id` | `TEXT` | 来源 QJ `round_id`；索引 `(tenant_id, source_round_id)` |
| `experiment_id` | `TEXT` | 上报时实验上下文（观察值），非修复关联 |
| `linked_ruleset_version` | `TEXT` | 修复关联；`1..64`，格式 `rp-<slug>-v<seq>` |
| `linked_experiment_id` | `TEXT` | 修复关联实验 id |

保留现有 `variant_id`、`variant_key`、`assignee_id`、`recurrence_count`。`variant_key` 不再强制要求 `variant_id`。

**`problem_clusters`**

| 列 | 类型 | 约束 / 说明 |
| :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` | `clu_*` |
| `tenant_id` | `TEXT NOT NULL` | 租户隔离 |
| `cluster_key` | `TEXT NOT NULL` | 唯一 `(tenant_id, cluster_key)` |
| `title` | `TEXT NOT NULL` | L3 或 fallback 标题 |
| `status` | `TEXT NOT NULL DEFAULT 'open'` | `open / attributed / fixing / verified / closed` |
| `signal_bucket` | `TEXT NOT NULL` | `zero_result / low_relevance / low_ctr / feedback / mixed` |
| `root_cause_category` | `TEXT` | 7 类枚举，未归因时为空 |
| `root_cause_summary` | `TEXT` | 共性根因摘要 |
| `confidence` | `INTEGER` | 0–100，可空 |
| `affected_pv` | `INTEGER NOT NULL DEFAULT 0` | 聚合值 |
| `case_count` | `INTEGER NOT NULL DEFAULT 0` | 聚合值 |
| `centroid_embedding_json` | `TEXT` | `{model, dim, vector}`，可空 |
| `assignee_id` | `TEXT` | 负责人 |
| `linked_ruleset_version` | `TEXT` | 修复关联 |
| `linked_experiment_id` | `TEXT` | 修复关联 |
| `created_at` | `INTEGER NOT NULL` | Unix 秒 |
| `updated_at` | `INTEGER NOT NULL` | Unix 秒 |

索引：`(tenant_id, status, affected_pv)`、`(tenant_id, root_cause_category)`、`(tenant_id, signal_bucket)`、`(tenant_id, assignee_id)`。

**`webhook_deliveries`**

| 列 | 类型 | 说明 |
| :--- | :--- | :--- |
| `tenant_id` | `TEXT NOT NULL` | 联合主键 |
| `provider` | `TEXT NOT NULL` | `queryjudge / rulepilot / trafficlab / ingest`，联合主键 |
| `delivery_id` | `TEXT NOT NULL` | 联合主键 |
| `event_type` | `TEXT NOT NULL` | 事件类型 |
| `processed_at` | `INTEGER NOT NULL` | Unix 秒，清理依据 |
| `payload_hash` | `TEXT NOT NULL` | 原始/规范化 payload 的 SHA-256 |

联合主键 `(tenant_id, provider, delivery_id)`；索引 `(processed_at)`。

**`sister_links`**

| 列 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` | `lnk_*` |
| `tenant_id` | `TEXT NOT NULL` | 租户隔离 |
| `type` | `TEXT NOT NULL` | `queryjudge / rulepilot / trafficlab` |
| `name` | `TEXT NOT NULL` | 人读名称 |
| `endpoint` | `TEXT` | 姐妹系统 Base URL；Webhook-only 链接可空 |
| `token_encrypted` | `TEXT` | AES-256-GCM；QJ Token 或 Webhook Secret |
| `config_json` | `TEXT` | QJ `project_id` / `default_max_score`；TL `all_decisions` / `auto_close_verified` |
| `enabled` | `INTEGER NOT NULL DEFAULT 1` | 启用开关 |

应用层保证同一租户下 `type='queryjudge'` 的启用链接 `config_json.project_id` 唯一；不新增数据库唯一约束，避免 JSON 查询依赖。

### D13. 迁移策略

1. **新增表与列**：`0008` 迁移新增 `problem_clusters`、`webhook_deliveries`、`sister_links`，以及 `cases` 新列（`query_hash` 先允许空，便于回填）。
2. **数据映射**：
   - `cases.source`：`webhook → feedback`，`patrol → online_signal`，其他保持不变。
   - `cases.status`：`pending_regression → verified`。
   - `snapshots.trigger`：`patrol / regression → ingest`。
   - `llm_providers.purpose`：`patrol → attribution`、`regression → attribution`、`description → clustering`；同用途多行保留最早启用行，其余禁用。
   - `qj_integrations` → `sister_links(type='queryjudge', name='QueryJudge', endpoint=baseUrl, token_encrypted=config.token, config_json={project_id, default_max_score:1.5}, enabled=1)`；旧 `judgingMode` / `llmConfigIds` 不再使用。
   - `queue_jobs`：删除 `case-patrol` / `case-regression` 未完成行；已完成行可保留或按部署策略清理。
3. **`query_hash` 回填**：D1/SQLite SQL 无 SHA-256，使用 Node 22 `crypto` 脚本读取租户 Case，按 D2 计算并生成 `UPDATE`（或直连 SQLite 执行）。回填后重建 `cases` 表将 `query_hash` 置为 `NOT NULL`，并创建索引。脚本必须幂等、分批（每批 500 行）、只处理 `query_hash IS NULL`。
4. **`occurrence_count` 回填**：`MAX(1, recurrence_count + 1)`；`affected_pv` 默认 0；`signal_type` 默认 `low_relevance`。
5. **删除旧资产**：完成数据导出与映射后，迁移删除 `patrol_queries`、`patrol_tasks`、`patrol_runs`、`patrol_hits`、`regression_runs`、`qj_integrations`。删除前提供只读导出脚本（CSV/JSON）并在迁移说明中提示备份。
6. **重建表**：SQLite 不支持直接收紧枚举/删除列；通过 `CREATE TABLE new / INSERT SELECT / DROP / RENAME` 重建 `cases`、`snapshots`、`llm_providers`、`queue_jobs`，保留索引与数据。
7. **迁移顺序**：`0008a` 加列/建表 → 回填脚本 → `0008b` 收紧约束/删除旧表 → 验证脚本。Drizzle 迁移文件可拆为两个 SQL 文件，均由同一变更管理。

### D14. Web UI 信息架构

- **`/dashboard`**：待归因簇数、受影响总 PV、根因分类占比、来源渠道占比、待验证闭环列表；移除巡检命中与 `pending_regression`。
- **`/clusters`**：默认 `affected_pv DESC`；状态/根因/来源筛选；多选一键合并；表格列含标题、状态、信号桶、根因、受影响 PV、Case 数、负责人、关联徽标、更新时间。
- **`/clusters/:id`**：顶部标题/信号桶/PV/Case 数/关联徽标/负责人；中部簇级根因面板（7 类、假设、置信度、证据、确认/驳回/重跑）；下部代表 Query 列表（`affected_pv`、来源、`symptom_tags`、Top-K 快照对比）与拆簇；动作栏导出/复制簇上下文、推进状态、事件时间线。关联徽标点击打开绑定弹窗；若 `sister_links.endpoint` 已配置，可提供外链入口，但不假设姐妹系统的具体路由格式。
- **`/cases`**：新增导入抽屉（文件、格式、字段预览、逐行校验、`dry_run` 统计、提交结果）；筛选项新增 `cluster_id`、`assignee_id`、`signal_type`；新建弹窗支持 `variant_key`、`affected_pv`、`experiment_id`、`symptom_tags`。
- **`/cases/:id`**：删除手写状态机与回归卡片；使用 `allowed_transitions[]`；新增负责人、所属簇跳转/移簇、关联徽标、簇证据。
- **`/report`**：新增 `variant_key`、`experiment_id`、`symptom_tags`、`affected_pv`；提交仍为 `source=manual`。
- **`/admin/integrations`**：QJ / RulePilot / TrafficLab 链接管理与 Ingest Token 生成；`has_token` 脱敏；旧 `/admin/qj-integration` 重定向。
- **`/admin/llm-providers`**：用途仅 `attribution / embedding / clustering`。
- **状态覆盖**：加载、空态、错误、403、只读 viewer、无 Embedding/LLM 提示、无连接器提示、导入 dry-run 预览、合并二次确认、拆簇校验、重复 Webhook 提示。

### D15. Standalone-First 降级矩阵

| 缺失能力 | 行为 |
| :--- | :--- |
| 无 QJ 链接 | 手动上报、CSV/JSONL 导入、`/v1/ingest/badcases` Token 入池完整可用；QJ sync / webhook 返回 `409 integration_not_configured` 或 `401`，不影响其他功能 |
| 无 RulePilot / TrafficLab 链接 | Case/Cluster 手动推进状态与关单；对应 Webhook 返回 `401`/`404`，不阻塞本地操作 |
| 无 LLM Provider | L1/L2 规则分桶 + 人工标题/7 类根因/合拆簇可用；L3 不执行，簇保持 `open` |
| 无 Embedding Provider | 自动退回规则模式；不报错、不阻塞入池 |
| 无 Search Connector | 不抓取快照；写入 `enrichment_skipped:no_connector` 证据，Case/簇照常创建 |
| 无 `CASE_INGEST` 队列 | QJ 通知同步分页拉取；失败返回 `503` 允许重试 |
| 无 `CASE_ATTRIBUTION` 队列 | 簇保持 `open`；人工 `recluster` 可同步执行 L3 |
| 无 `CREDENTIAL_KEY` | 链接凭据相关读写 fail-closed `503 encryption_not_configured`；无凭据的入池/簇功能仍可用 |
| 无 `cases:ingest` Token | 会话用户仍可手动上报/导入；外部系统入池需创建 Token |

### D16. 安全与审计

- 所有姐妹系统 Token / Secret 使用现有 AES-256-GCM `enc:v1:` 格式；读取 API 永不返回明文，仅 `has_token`。
- HMAC 使用常量时间比较；原始 body 验签；拒绝缺失 `delivery_id`；重复投递不产生副作用。
- 所有 REST / Action 均按 `tenant_id` 隔离；`cluster_id` / `case_id` / `assignee_id` 跨租户一律 `404` 或 `422`。
- 入池输入限制：单批 ≤200、每项 Query ≤500 字符、`description` ≤10,000、`symptom_tags`/`reasons` 各 ≤50 条、`snapshot_items` ≤100、metadata JSON ≤32 KiB、单请求 body ≤5 MiB。
- CSV 导入限制：≤5 MiB、≤5000 行；解析支持 BOM、CRLF、引号逗号与换行；逐行错误带行号，不回显敏感字段。
- 审计：`audit_logs` 记录 ingest/import/qj.sync/cluster.*/webhook.*/sisterLink.*；Case 时间线记录合并、快照、状态迁移证据；簇详情 `events[]` 从 `audit_logs` 聚合并限制 50 条。
- L3 Prompt 注入防护：Query / 标题 / 理由作为数据块传入，输出严格 schema 校验，不执行工具调用。

### D17. 可观测性与错误码

新增主要错误码：

| HTTP | `error` | 场景 |
| :--- | :--- | :--- |
| 400 | `missing_delivery_id` | Webhook 缺投递 ID |
| 401 | `invalid_signature` | HMAC 验签失败 |
| 404 | `not_found` | 簇/Case/链接不存在或跨租户 |
| 409 | `integration_not_configured` | 未配置 QJ / RP / TL 链接 |
| 409 | `ambiguous_link` | 多个链接匹配同一签名/项目 |
| 409 | `payload_mismatch` | 同 delivery_id 不同 payload |
| 409 | `invalid_transition` | 簇/Case 非法状态迁移 |
| 413 | `batch_too_large` | 入池 >200 或导入超限 |
| 422 | `invalid_assignee` | 负责人不是本租户 active 用户 |
| 422 | `invalid_params` | 字段校验失败，`issues[]` 带行号/字段 |
| 503 | `encryption_not_configured` | 凭据主密钥缺失/畸形 |
| 503 | `ingest_unavailable` | QJ 拉取暂时失败，可重试 |

审计/日志不得输出 Token、Secret、完整 Prompt 或跨租户数据；LLM/HTTP 错误经现有 `sanitizeError` 清洗。

### D18. 与现有实现的兼容策略

- `/api` 继续作为冻结别名，新增路由同时挂载 `/v1` 与 `/api`；文档与客户端默认 `/v1`。
- 旧 `POST /v1/webhooks/report` 保留，内部映射为 `source="feedback"`，响应保持 `{ caseId, deduped? }`；新接入优先 `/v1/ingest/badcases`。
- 旧 `case.create` 响应保持 `CaseDto + deduped?`；新增字段向后兼容。
- 旧 `variant_id` 保留用于既有 `case.statsByVariant`；`variant_key` 不再依赖 `variant_id`。未来按 `experiment_id + variant_key` 统计属于后续变更。
- 旧 `qjsIntegration.*` 动作删除，Web/CLI/MCP 同步切换 `sisterLink.*`；旧配置数据迁移到 `sister_links`。
- 旧 `regression.list` 数据在删除前可导出；Case Detail 不再展示回归卡片，验证结论改由 TrafficLab `experiment.concluded` 回写。

## 4. Risks / Trade-offs

- **破坏性迁移**：删除 patrol/regression 表会丢失历史运行数据。缓解：迁移前提供导出脚本、迁移说明与备份检查；不自动 `reset --hard`。
- **`query_hash` 回填成本**：D1 无 SHA-256 SQL 函数，需应用侧分批回填。缓解：可空列 + 幂等脚本 + 回填后重建表；大租户分批。
- **枚举收紧的兼容性**：旧 `webhook` / `patrol` / `pending_regression` / 旧快照触发 / 旧 LLM 用途需要映射。缓解：D13 明确映射并在迁移测试中覆盖。
- **并发聚类**：并发入池可能创建相似但不同 `cluster_key` 的簇。缓解：唯一键 + 重试；允许人工合并；不承诺强实时全局最优。
- **Embedding 模型切换**：维度/模型变化导致质心不可用。缓解：质心存 `{model,dim}`，变化时重算或退回规则模式。
- **HMAC 租户解析**：无 `tenant_id` 的 Webhook 依赖签名匹配链接。缓解：常量时间遍历、唯一匹配、`ambiguous_link` fail-closed；链接数量预期很小。
- **QJ 无 `tenant_id`**：依赖 `project_id` 映射。缓解：应用层保证启用 QJ 链接 project_id 唯一，配置校验返回 `422`。
- **`snapshots.connector_id` NOT NULL**：外部快照使用伪连接器 id（`queryjudge:<project_id>`、`ingest:<source>`），不写 `search_connectors`。需在 UI 标记“外部快照”，避免误认为可测试连接器。
- **簇状态与 Case 状态双轨**：可能出现簇 `fixing` 但 Case 仍 `attributed`。缓解：Webhook 同时推进两者；UI 明确两者独立；不强制自动同步，避免覆盖人工判断。
- **验证口径变化**：移除 regression 后，Case `verified` 依赖人工或 TrafficLab 结论。需在 README/AGENTS 明确“离线评测在 QueryJudge、线上验证在 TrafficLab、规则回放在 RulePilot”。
- **基线规格是叙述式**：`openspec/specs/` 现有文件不是 Requirement 结构，本变更用 ADDED/REMOVED 增量表达；归档时需按 OpenSpec 流程合并主规格，避免直接覆盖基线。
- **测试面较大**：26 个测试文件涉及 patrol/regression。缓解：按 Batch 1 先删除/改写，Batch 2–4 再补新契约测试；每步跑对应包测试。

## 5. Verification Strategy

- **契约测试**：`query_hash` 向量、Ingest 请求/响应、Cluster 列表/详情、Webhook Header/错误码/幂等、`allowed_transitions[]`。
- **TDD 顺序**：每个可观察行为先写失败测试（Red），确认失败原因，再最小实现（Green），最后局部重构（Refactor）。
- **降级测试**：无 QJ / 无 RP/TL / 无 LLM / 无 Embedding / 无 Connector / 无 Queue / 无 `CREDENTIAL_KEY`。
- **迁移测试**：旧枚举映射、`query_hash` 回填、旧表删除、`qj_integrations` → `sister_links`、`queue_jobs` 清理。
- **全量验证**：`pnpm -r test`、`pnpm --filter @caseloop/core typecheck`、`pnpm --filter @caseloop/server typecheck`、`pnpm --filter @caseloop/cli typecheck`、`pnpm --filter worker typecheck`、`pnpm check:client-boundary`、`pnpm build:web`、`pnpm --filter @caseloop/core check:boundary`。
- **OpenSpec 校验**：`openspec validate caseloop-governance-alignment --strict`。

> 契约一致性：本设计已对齐 `CONTRACTS.md` v2.0 第 1、2、3.1、3.2、3.3、3.6 节。
