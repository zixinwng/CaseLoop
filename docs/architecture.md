# 架构与实现说明

本文档记录 CaseLoop 的架构总览、数据模型、关键流程、本地开发与已知限制。产品介绍见 [README](../README.md)；部署与运行见 [部署与运行指南](quickstart.md)；API、CLI、MCP 与 Webhook 契约见 [接入与集成指南](integration.md)。

## 架构总览

CaseLoop 是 pnpm Monorepo，`packages/core` 承载平台无关的领域模型、动作注册表、Drizzle schema / 迁移与 Hono 路由；`worker` 与 `server` 只是两套宿主适配器；Web、CLI 与 MCP 通过共享客户端访问同一套 HTTP API。

```text
packages/core        平台无关领域层：Drizzle schema/迁移、54 个动作、入池与三级聚合、
                     Webhook 验签/幂等、Hono 路由（/v1 与 /api 双挂载）
packages/worker      Cloudflare Workers 适配器：D1、KV、Queues、Workers AI、Cron、静态资源
packages/server      Node 22 运行时：better-sqlite3（WAL）、进程内持久化队列、调度器、静态托管
packages/web         Vue 3 + Pinia + vue-i18n SPA：Landing、治理工作台、管理页
packages/api-client  类型化 HTTP 客户端（CLI / MCP 共用）
packages/cli         `cl` 命令行客户端
packages/mcp         `caseloop-mcp` stdio MCP server（工具由动作元数据动态生成）
```

```text
Cloudflare Workers
  /v1/*, /api/* ── Hono（core）── D1
  ASSETS         ── packages/web/dist
  CASE_ENRICH / CASE_INGEST / CASE_ATTRIBUTION ── Queue consumers
  KV SESSIONS、Workers AI（可选）、Cron 23 * * * *（+ Demo 47 3 * * * *）

Node 22 自部署（packages/server）
  /v1/*, /api/* ── Hono（core）── SQLite WAL
  STATIC_DIR     ── packages/web/dist
  进程内队列（queue_jobs 表，持久化、启动恢复）── 三个 consumer
  进程内调度器（每小时 :23 清理）── 自动迁移
```

- **同源全栈部署**：前端构建产物 `packages/web/dist` 由 Worker 的 `ASSETS` 或 Node server 的 `STATIC_DIR` 托管；API 与页面同源，`/v1` 与 `/api` 不会落到 SPA 兜底。
- **平台无关 core**：`packages/core` 只依赖 Drizzle / zod / WebCrypto / fetch，不引入 Node 专属模块；平台差异由 `worker` / `server` 注入（密码哈希、会话存储、队列、AI 绑定、fetch）。
- **多租户隔离**：所有业务表带 `tenant_id`；请求中间件从会话 / Token / 签名链接解析租户，所有查询与写入按租户过滤。
- **认证**：邮箱 + 密码；首个注册用户初始化租户并成为 `tenant_admin`，此后公开注册关闭；会话 Cookie `cl_session`（HttpOnly / SameSite=Lax / 默认 Secure），Token 为 `cl_` + 64 位十六进制、仅存哈希。
- **技术栈与要求**：Node.js >= 22（`.nvmrc` 为 22）、pnpm 10.30.3；core 使用 Hono + Drizzle + zod；Web 使用 Vue 3 + Vite + Pinia + vue-i18n；Worker 使用 Wrangler + D1 + KV + Queues。

## 数据模型与迁移

核心表（`packages/core/src/db/schema.ts`）：

| 领域 | 表 | 说明 |
| --- | --- | --- |
| 租户与身份 | `tenants`、`users`、`memberships`、`setup_state`、`api_tokens` | 租户隔离、角色（`tenant_admin` / `member` / `viewer`）、首次初始化状态、Token 哈希与 scope |
| 审计 | `audit_logs` | 动作级审计，detail 经递归脱敏 |
| 问题 | `cases`、`case_events`、`attributions`、`attribution_runs` | Case 主表、时间线（transition / attribution / evidence / snapshot / note）、归因提案与运行记录 |
| 快照与连接器 | `snapshots`、`search_connectors` | 结果快照、前后 diff、连接器配置与加密凭证 |
| 问题簇 | `problem_clusters`、`cluster_handoffs` | 簇聚合、结构化 AI 建议、合并建议、RulePilot handoff 记录 |
| 集成 | `sister_links`、`webhook_deliveries` | QueryJudge / RulePilot / TrafficLab 链接与入站幂等账本 |
| AI 与治理配置 | `llm_providers`、`trust_policies`、`playbooks` | 模型服务凭证、动作信任覆盖、归因 Playbook |
| 队列 | `queue_jobs` | Node 运行时持久化队列 |

迁移目录 `packages/core/drizzle/`：

- `0000`–`0007`：早期基础表与能力演进。
- `0008a_governance_cleanup.sql` → 回填脚本 → `0008b_governance_constraints.sql`：治理切换三阶段。0008a 增加可空 `query_hash` 并保留旧表；回填 `query_hash` 与旧 QJ 链接；0008b 以 `query_hash NOT NULL` 重建 `cases` 并删除旧 `patrol_*` / `regression_runs` 表。远程 D1 由 `packages/worker/scripts/migrate-d1.mjs` 自动按阶段执行。
- `0010_cold_guardian.sql`：为 `problem_clusters` 增加 `recommendation`、`suggested_merge_cluster_ids_json`，并新增 `cluster_handoffs`（含幂等唯一键与索引）。

SQLite 与 D1 迁移在进程启动 / 部署前自动应用；迁移文件本身幂等可重放。旧巡检 / 回归数据可在 0008b 之前通过 `export-legacy-governance.mjs` 只读导出。

## 命令层、权限与信任

所有领域写操作都经 `dispatchAction`（`packages/core/src/actions/dispatch.ts`）单入口，固定顺序：

```text
解析动作 → Zod 校验输入 → 角色权限 → Token scope → 信任策略 → handler → 审计（脱敏）
```

- **角色权限**：读操作允许 `tenant_admin` / `member` / `viewer`；写操作通常允许 `tenant_admin` / `member`；连接器 / LLM Provider / 成员 / Trust 管理等为管理员专属；Token 管理 `sessionOnly`（Token 调用返回 `session_required`）。
- **Scope**：`*`、命名空间（`case.*`）、精确动作名、契约别名 `cases:ingest`（映射 `case.ingest` / `case.import`）。不匹配返回 `token_scope_denied`。
- **Trust**：动作默认 `auto` 或 `confirm`；租户可通过 `trust.set` 覆盖。`actor.type === "token"` 命中 `confirm` 时返回 `trust_requires_human`，只能由浏览器会话完成确认类动作。
- **审计**：动作执行后写 `audit_logs`（best-effort），对 `password` / `token` / `secret` / `auth_config` / `apiKey` 等键递归替换为 `[redacted]`；凭据与 Prompt 不落日志。
- **54 个动作**由 `packages/core/src/actions/index.ts` 显式注册；`GET /v1/actions/meta` 把 Zod 输入 schema 转为 JSON Schema 供 MCP 动态生成工具。

## Case 与问题簇状态机

### Case 状态机

```text
new → triaged → attributed → fixing → verified → closed → reopened → triaged
                         ↑          │
                         └──────────┘  (attributed → triaged)
```

`GET /v1/cases/:id` 返回 `allowed_transitions[]`（同时提供 `allowedTransitions` 兼容字段）；Web 完全消费服务端状态机，不内置迁移表。

- `source`：`manual` / `queryjudge` / `online_signal` / `feedback` / `csv_import`。
- `signal_type`：`zero_result` / `low_relevance` / `low_ctr` / `feedback` / `other`。
- 观察上下文（`experiment_id` / `variant_key` / `source_round_id`）与修复关联（`linked_experiment_id` / `linked_ruleset_version`）分离。
- 明确不做离线评测、规则回放或 AB 实验；`verified` 由人工确认或 TrafficLab 回写；`closed → reopened` 由新观察触发并保留复发计数。

### 簇状态机

```text
open → attributed → fixing → verified → closed
  │         │          │         │          │
  │         └→ open    └→ attributed       └→ attributed
  └→ closed             verified → fixing
```

簇状态独立于 Case 状态：普通 Case 迁移不自动改变簇；Webhook 可同时推进簇与成员 Case。`cluster.update` 在 `status: "open"` 驳回 AI 归因时清空根因、置信度、修复建议与建议合并（审计保留旧值）。

## 多源入池与 L1

- **5 类来源**统一进入 `ingestBadcases`：`manual`、`queryjudge`、`online_signal`、`feedback`、`csv_import`。
- **查询指纹**：`query_hash = sha256(lowercase(collapseWhitespace(trim(NFKC(raw_query)))))`，统一由 `packages/core/src/domain/query-hash.ts` 计算，禁止各端自行实现。
- **批内聚合**：同一批次内相同 `query_hash` 合并为一组观察，影响 PV 取该组最大值，严重度取最大，标签 / 理由并集。合并证据写入 `case_events(kind="evidence")`。
- **跨批合并**：同租户同 `query_hash` 存在未关闭 Case 时，累加 `affected_pv`、`occurrence_count + 1`、严重度取最大、标签 / 理由并集；若信号类型冲突且原类型非 `other`，收敛为 `other` 并记录冲突证据。
- **复发重开**（`ingest/reopen.ts`）：不存在未关闭 Case 但存在 `closed` Case 时，以条件 `UPDATE ... WHERE status='closed'` 将最近一条置为 `reopened`、`recurrence_count + 1`、累加 PV / 次数并合并标签理由；若原簇已关闭则解绑并重新归簇，否则重算原簇聚合；写入 `closed → reopened` 时间线、`ingest_reopen` 证据与系统审计。Ingest、CSV / JSONL 导入、QueryJudge 同步与 `case.create` 共用此行为，并发时只会重开一次。
- **项级幂等**：`webhook_deliveries` 同时承担入池幂等账本（`provider="ingest"`，键 `(tenant_id, provider, delivery_id)`）；重复观察不重复累加 PV，账本保留 7 天。
- **被动补全**：`case.create` 投递 `case-enrich`；消费者按租户最早创建的连接器抓取快照并写补全证据；已有补全证据时幂等跳过；失败写入脱敏错误证据，不阻塞 Case。

## L2：自动归簇

`packages/core/src/cluster/assignment.ts`：

1. 按 Case 的 `signal_type` 计算信号桶（`zero_result` / `low_relevance` / `low_ctr` / `feedback` 或 `mixed`），只在同桶且非 `closed` 的候选簇中匹配（最多 500 个，按 `affected_pv DESC` 排序）。
2. 若租户启用 `embedding` 模型服务，先计算查询向量并在兼容（同 model + dim）的簇质心中找余弦相似度 ≥ **0.82** 的最佳匹配；命中后按 `c' = normalize((n*c + v) / (n+1))` 更新质心。
3. 若 Embedding 不可用、调用失败或质心模型 / 维度不兼容，自动回退规则模式并记录 `embedding_degraded` 证据：以簇代表查询（`affected_pv` 最大者）与当前查询做字符 2-gram / 词元 Jaccard（阈值 **0.65**）或共享词干匹配。
4. 无匹配时创建新簇（`cluster_key` 由信号桶与规范化查询哈希派生，冲突时追加后缀重试）；入簇后始终以 SQL `SUM(affected_pv)` / `COUNT(*)` 重算该簇，不依赖增量累加。
5. 归簇后按 L3 触发条件投递 `CASE_ATTRIBUTION`。

## L3：簇级 AI 归因与建议

`packages/core/src/attribution/consumer.ts` + `packages/core/src/cluster/attribution.ts`：

- **触发条件**：簇为 `open` 且 `case_count` 为 1（新簇）或达到阈值 **5**；或人工调用 `cluster.runAttribution` 强制运行（跳过阈值，但拒绝 `closed` 簇）。
- **输入**：簇标题 / 信号桶 / 问题数 / 影响 PV；成员 Case 中影响 PV 最高的前 5 条（查询、现象标签、理由、影响 PV、最新快照 Top-20 标题 / 类目、已有 Case 归因）。
- **输出契约**（严格 Zod 校验，固定 JSON）：`title`、`root_cause_category`（7 类）、`root_cause_summary`、`confidence`（0–100 整数）、`evidence_refs`（最多 50，仅保留输入中真实存在的 `case:<id>` / `snapshot:<id>`）、`recommendation`、`suggested_merge_cluster_ids`（最多 10）。
- **持久化**：成功后与根因同事务更新簇的标题、根因、置信度、修复建议与建议合并 JSON；审计记录 `cluster.attribution`。失败（无 provider、模型错误、JSON 非法）保持簇与建议不变并审计 `cluster.attribution_failed`；消费消息按业务失败 ack，不无限重试。
- **建议合并**：`cluster/suggestions.ts` 读取时惰性过滤不存在、已关闭、跨租户或自身 ID；合并 / 关闭簇时清理其他簇中的失效引用；**永不自动执行合并**。
- **注意力查询**：`GET /v1/clusters?attention=pending_attribution|merge_suggestion|handoff_sent` 与 `GET /v1/dashboard` 的三个计数同源；`pending_attribution` 为 `open` 且已有根因的簇，`merge_suggestion` 为存在有效建议的未关闭簇，`handoff_sent` 为最近 handoff 成功但尚未关联规则版本的簇。
- **集群归因输入安全**：外部数据放在 ```json 围栏中并声明为不可信数据；模型输出必须是严格 JSON，不合法即失败、不写半成品。

## 跨项目集成与 Webhook

- **统一签名**：HMAC-SHA256 基于原始请求字节，`x-searchlab-signature: sha256=<hex>`（兼容裸 hex），常量时间比较；兼容 QJ `x-qj-*` 与 TrafficLab `x-trafficlab-*` header。
- **租户解析**：`webhooks/resolve.ts` 遍历对应类型启用链接的密文并验签；0 条匹配 `invalid_signature`，多条 `ambiguous_link`；QJ 可先按 `project_id` 锁定唯一链接。
- **幂等**：`webhook_deliveries` 以 `(tenant_id, provider, delivery_id)` 去重，相同 payload 返回 `duplicate: true`，不同 payload 返回 `409 payload_mismatch`；保留 7 天后清理。
- **RulePilot 回写**：`ruleset.published` 写入关联版本并推进簇 / Case 到 `fixing`；`ruleset.rolled_back` 退回 `attributed`（`closed` 不回退）；状态更新与 delivery 行在同一 `unitOfWork` 事务提交。
- **TrafficLab 回写**：仅 `human_confirmed === true` 且 `decision` 为 `rollout` / `rollback` 改状态；`rollout` → `verified`（链接配置 `auto_close_verified: true` 时 `closed`），`rollback` → `attributed`；其他 decision 仅记录并按需审计。
- **Handoff**：`cluster/handoff.ts` 读取启用的 RulePilot 链接、解密 secret、5 秒超时、签名外发 `/v1/webhooks/caseloop`；成功写 `cluster_handoffs(sent)`，失败写 `failed` 并抛 `502 upstream_error` 且不改本地簇；同 `Idempotency-Key` 已成功直接复用，失败以同一 `delivery_id` 重试。
- **凭据加密**：`crypto/credentials.ts` 使用 WebCrypto AES-256-GCM，密文格式 `enc:v1:<iv>:<ciphertext+tag>`；`CREDENTIAL_KEY` 支持 64 hex / 44 base64；缺失或损坏时 fail-closed 返回 `503 encryption_not_configured`。读取接口仅返回 `has_token` / `has_api_key` 或 `••••`。

## 队列、Cron 与运行时语义

### 队列

| 队列 | 生产者 | 消费者 |
| --- | --- | --- |
| `case-enrich` | `case.create` | 抓取连接器快照并写补全证据 |
| `case-ingest` | QueryJudge `round.completed` Webhook | 同步分页拉取 QJ 低分并复用入池 |
| `case-attribution` | L2 达阈值 / 新簇、强制归因、Case 进入 `triaged` | Case 级 Playbook 归因或簇级 L3 归因 |

- **Worker**：使用 Cloudflare Queues（`max_batch_size=10`、`max_retries=3`），consumer 逐消息处理，业务成功 ack、异常 `message.retry()`。
- **Node**：`queue_jobs` 表持久化，状态 `pending → running → done / failed`；乐观条件更新抢占，失败按 1s / 5s 退避重试，最多 3 次；启动时将中断的 `running` 行恢复为 `pending` 并重新启动 drain loop；三个队列共享 `QUEUE_CONCURRENCY` 并发限制（默认 2）；完成的队列行保留 7 天后清理。
- **降级**：队列绑定缺失时，QJ Webhook 退化为同步拉取；簇归因强制运行返回 `{ enqueued: false }` 且不修改簇；需要入队的动作在实现中自行判断是否可用。

### Cron 与保留策略

- Worker / Node 每小时 `23 * * * *`：`runSnapshotRetention`（每个 Case 或每个 `(tenant, connector, query)` 保留最新 **10** 条快照，原始 JSON 单条上限 256 KiB）、`pruneDeliveries`（7 天）、Node 额外清理 7 天前已终结的队列行。
- Demo 环境额外 `47 3 * * *`（03:47 UTC）重建演示数据。
- Node 调度器支持 `M * * * *`、`M H * * *`、`*/N * * * *` 三种 Cron 形态，按 UTC 计算；Worker 只处理已声明的 Cron，忽略未知值。

## Web 工作台与 Landing

- **路由**：`/`（Landing）、`/login`、`/setup`、`/403`；工作台壳层下包含 `/dashboard`、`/clusters`、`/clusters/:id`、`/cases`、`/cases/:id`、`/report`、`/admin/connectors`、`/admin/llm-providers`、`/admin/integrations`（旧 `/admin/qj-integration` 重定向）、`/admin/members`、`/admin/tokens`、`/admin/trust`、`/admin/audit`。
- **Landing**：`packages/web/src/pages/LandingPage.vue` 与 `components/landing/*` 组成 8 个有序叙事区块（problem / how / results / trust / responsibilities / compare / dev / faq），所有文案收口在 `locales/zh-CN.ts`；示例数据均标注「示例数据」，Demo 重置文案只写每日重置、不展示具体时刻。CTA 由 `resolveLandingCta` 根据 `demo / loggedIn / needsSetup` 解析为 demo / console / setup / login。
- **工作台**：侧栏按运行 / 资产 / AI / 设置分组；`/dashboard` 优先展示三个注意力队列与建议合并；`/clusters` 默认「待确认归因」；`/clusters/:id` 支持确认 / 驳回 / 重跑 AI / 推送 RulePilot；`/cases/:id` 支持 Case 级 AI 归因与快照对比；`/admin/integrations` 管理外部链接与入池令牌。
- **壳层与设计契约**：令牌对齐 `../QueryJudge/DESIGN.md`（4/6/8px 圆角、青蓝 `#0E7490` / `#22D3EE`、冷灰画布），56px 顶栏 + 220px 分组侧栏 + 移动抽屉，支持 `⌘K` / `Ctrl+K` 命令面板、明暗主题与账号菜单；共享原语位于 `packages/web/src/ui/`。
- **UI Kit 同步**：`packages/web/src/ui-kit/` 由 `../_shared/ui-kit/` 同步生成，**禁止直接编辑**；修改需回到 `_shared` 执行 `node ../_shared/sync-ui-kit.mjs --target <worktree-root>`，品牌色只在 `packages/web/src/ui/tokens.css` 覆盖。
- **测试守护**：`terminology.test.ts` 守护中文术语与禁用词，`tokens.test.ts` 守护令牌与 WCAG AA 对比度，`designSystemContract.test.ts` 守护样式契约，`landingV3Contract.test.ts` 守护 Landing 区块顺序 / CTA / 响应式 / reduced-motion / 不暴露具体重置时刻，`landing.test.ts` 校验内联 i18n Key。
- **只读成员**：viewer 可以查看治理页面；前端隐藏写入口，后端仍执行真实角色校验。

## Demo 实现

- `DEMO_MODE=true` 仅存在于 `wrangler.toml` 的 `[env.demo]`；默认部署与 Node 自部署不会开启。
- **确定性 fixture**：`GET /api/demo/search` 返回固定商品集合；`POST /api/demo/llm/v1/chat/completions` 同时识别 Case 级与簇级提示词，返回通过严格 Schema 的确定性 JSON（含修复建议）；`POST /api/demo/rulepilot/v1/webhooks/caseloop` 模拟 RulePilot 接收 handoff 并返回 `202` 与工作台入口。
- **种子数据**：一个演示租户、管理员 / 成员 / 只读等角色用户、12 个问题、4 个问题簇（已归因、修复中、待确认归因、待运行 AI 归因）、建议合并关系、演示连接器 / 三个用途 LLM Provider / Playbook / RulePilot 链接 / 审计记录。
- **重置**：`wipeDemoTenant` 清理全部业务行（包含访客创建的问题、handoff、链接、provider 等），保留 `tenants` / `users` / `memberships` / `setup_state` 以避免会话失效，再按固定顺序重建；重复执行幂等。
- **写保护**：`routes/actions.ts` 对共享演示账号拦截 `DEMO_GUARDED_ACTIONS`（成员、Token、连接器、LLM Provider 的写动作以及 `trust.set`、`playbook.update`），返回 `403 demo_guarded`；治理动作仍可体验。

## 本地开发与验证

依赖 Node.js >= 22 与 pnpm 10.30.3：

```bash
# Worker API + 静态托管（需先完成本地 D1 迁移，见部署与运行指南）
pnpm --filter worker dev             # http://localhost:8787

# 前端开发服务器（/api 代理到 http://localhost:8787）
pnpm --filter web dev                # http://localhost:5173

# 或 Node 运行时（http://localhost:3000，直接托管已构建前端）
pnpm --filter web build
pnpm --filter @caseloop/server dev
```

常用验证命令：

```bash
pnpm -r test
pnpm --filter @caseloop/core check:boundary
pnpm --filter @caseloop/core check:boundary:test
pnpm check:client-boundary
pnpm check:client-boundary:test
pnpm --filter @caseloop/core exec tsc --noEmit
pnpm --filter worker exec tsc --noEmit
pnpm --filter @caseloop/server exec tsc --noEmit
pnpm --filter @caseloop/api-client build
pnpm --filter @caseloop/cli build
pnpm --filter ./packages/mcp build
pnpm --filter web build
pnpm --filter worker exec wrangler deploy --dry-run
pnpm --filter worker exec wrangler d1 migrations list DB --local
```

- 边界门禁：`packages/core` 不依赖 Node / Cloudflare 专属模块；`api-client` / `cli` / `mcp` 不依赖 core / server / worker / web / `@cloudflare/*`。
- 测试按包运行（core / server / worker / api-client / cli / mcp / web）；Web 测试基于 happy-dom；CI 命令见 `.github/workflows/ci.yml`，本地贡献规范见 [CONTRIBUTING.md](../CONTRIBUTING.md)。
- OpenSpec 流程与规格校验：`openspec validate <change-name> --strict`；事实来源为 `openspec/specs/` 与当前源码 / 测试。

## 已知限制与边界

- **L3 依赖模型与队列**：未配置 `attribution` 模型或缺少 `CASE_ATTRIBUTION` 队列时，簇保持 `open` 等待人工归因；强制归因在无队列时返回 `{ enqueued: false }`。无模型时不会生成 AI 根因或修复建议。
- **`clustering` 用途**：`llm_providers.purpose` 支持 `attribution` / `embedding` / `clustering`，但当前 Case 级与簇级 L3 归因都读取 `attribution` 配置；`clustering` 尚无独立消费路径。
- **Embedding 降级**：Embedding 调用失败、模型 / 维度不兼容时回退规则归簇并写 `embedding_degraded` 证据，不报错阻塞入池；跨模型切换不会复用旧质心。
- **无搜索连接器**：不抓取快照，被动补全写入 `enrichment_failed: no_connector`；Case 与簇照常创建，归因仍可基于已入池字段与已有快照运行。
- **连接器映射子集**：响应映射支持最小 JSONPath 子集（`$`、`.key`、`[n]`、`[*]`、`['key']`），不支持过滤、递归下降、并集等完整语法；抓取不翻页（`{{offset}}` 恒 0）。
- **Handoff 无自动重试**：RulePilot handoff 超时 5 秒且无后台 outbox / 自动重试；失败记录保留，需以同一 `Idempotency-Key` 人工重试，接收端以 `delivery_id` 去重。未配置链接时返回 `409 integration_not_configured`。
- **Webhook 保留**：`webhook_deliveries` 与 Node `queue_jobs` 的终态记录仅保留 7 天，超期后相同 `delivery_id` 不再去重。
- **快照保留**：每组仅保留最新 10 条快照，原始响应超过 256 KiB 会截断（`truncated: true`）。
- **Node 单进程运行时**：SQLite 与队列 / 调度器均为单进程设计，进程内队列共享 `QUEUE_CONCURRENCY`；不要以多个 Node 实例共享同一个 SQLite 数据库。当前仅提供 SQLite，不含 PostgreSQL 适配；Node 运行时没有 Workers AI 绑定，`workers_ai` 模型服务与 `AI` 绑定仅在 Cloudflare Worker 可用，自部署请使用 `openai_compat`。
- **Cookie 与纯 HTTP**：`COOKIE_SECURE` 默认开启；远程纯 HTTP 访问会导致登录无法保持，必须使用 HTTPS 反向代理或仅在可信内网显式关闭。
- **Demo 限制**：共享演示账号无法执行成员 / Token / 连接器 / LLM Provider / Trust / Playbook 写动作；演示账号与数据每日重置；默认部署与自部署不启用 Demo 端点。
- **预构建分发**：当前 CI 只构建并验证 Docker 镜像，不发布 GHCR 镜像或 npm 包；自部署需从源码构建 Docker 镜像或按 Node 方式运行。
- **明确不在范围内**：`patrol` 与 `regression` 模块已物理移除，不提供离线相关性评测、规则回放 / 沙箱或线上 AB 实验；这些职责分别归 QueryJudge、RulePilot 与 TrafficLab。Landing 上的示例指标与问题簇均为演示数据，不代表真实客户效果。
