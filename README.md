<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="packages/web/src/assets/brand/logo-dark.svg" />
    <img src="packages/web/src/assets/brand/logo-light.svg" alt="CaseLoop" width="360" />
  </picture>
</p>

# CaseLoop · AI 问题簇驱动的搜索治理与闭环平台

CaseLoop 把散落在 IM 截图、客服工单、QueryJudge 低分、线上异常信号与运营表格里的搜索问题收进同一套结构化治理流，并用去重合并 → 自动聚合 → 根因归因三级流水线把相似 Query 收敛为可归因、可修复、可验证的共性问题簇。

CaseLoop 只做「搜索问题治理与根因归因」：**离线相关性评测归 QueryJudge，规则沙箱/回放归 RulePilot，线上 AB 验证归 TrafficLab**。三者通过加密的 `sister_links` 与签名回写协作，不共享数据库主键。

[![CI](https://github.com/zixinwng/CaseLoop/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/zixinwng/CaseLoop/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)

- 在线演示：<https://caseloop.wangzixin1113.workers.dev>
- 许可证：AGPL-3.0
- 贡献指南：[CONTRIBUTING.md](CONTRIBUTING.md) · 安全策略：[SECURITY.md](SECURITY.md) · 行为准则：[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)

---

## 1. 能力总览

- **多源入池**：`manual / queryjudge / online_signal / feedback / csv_import` 统一进入 `/v1/ingest/badcases`；支持 CSV/JSONL 批量导入与 `dry_run` 预检。
- **统一 `query_hash`**：全矩阵共享 `sha256(lowercase(collapseWhitespace(trim(NFKC(raw_query)))))`，由 `packages/core/src/domain/query-hash.ts` 计算。
- **L1 合并**：同租户、同 `query_hash`、非 closed 的 Case 原子合并；PV 取批次最大值、`occurrence_count` 每批 +1、标签/理由并集、severity 取最大。
- **L2 归簇**：同信号桶内按字符 2-gram / 词元 Jaccard 规则（阈值 0.65）或 Embedding 质心余弦（阈值 0.82）归簇；无 Embedding 自动回退规则模式。
- **L3 簇级归因**：异步对 Top-5 代表 Query + 快照 + 现象标签做 7 类技术根因归因（`tokenization / synonym / recall / ranking / data / frontend / other`），人工可确认、驳回或重跑。
- **簇治理**：列表默认 `affected_pv DESC`；支持多簇合并、拆分、重聚类、负责人、规则版本/实验关联与审计时间线。
- **跨项目闭环**：RulePilot 发布/回滚与 TrafficLab 实验结论通过 HMAC-SHA256 Webhook 回写簇/Case 状态。
- **零 AI 降级**：无 LLM / Embedding / 连接器 / 队列 / 加密密钥时均可继续人工治理，不阻塞入池。
- **Agent 一等公民**：同一动作注册表生成 REST、MCP 工具与 `cl` CLI；权限、scope、trust 与审计不绕过命令层。

---

## 2. 架构

| 包 | 职责 |
| --- | --- |
| `packages/core` | 平台无关领域层：Drizzle schema/迁移、52 个动作、入池与三级聚合、Webhook 验签/幂等、Hono 路由；只依赖 Drizzle/zod/WebCrypto/fetch |
| `packages/worker` | Cloudflare Workers + D1 + Queue 宿主（`case-enrich` / `case-ingest` / `case-attribution`） |
| `packages/server` | Node.js + better-sqlite3 自托管宿主，含持久化队列、cron 与静态托管 |
| `packages/web` | Vue 3 + Pinia + vue-i18n 工作台 |
| `packages/api-client` | 共享 HTTP 客户端与 DTO |
| `packages/cli` | `cl` 命令行客户端 |
| `packages/mcp` | `caseloop-mcp` stdio MCP server（工具由 `GET /v1/actions/meta` 自动生成） |

目录要点：

```text
packages/core/src/
  ingest/        L1 入池、CSV/JSONL 导入、项级幂等
  cluster/       L2 规则/向量、L3 归因、簇读模型与 merge/split/recluster
  webhooks/      HMAC 验签、delivery 幂等账本、姊妹链接租户解析
  qj/            QueryJudge 只读低分拉取与 qj.sync
  actions/       命令层动作注册表
  routes/        /v1 与 /api REST 路由
  drizzle/       显式迁移链（0008a → 回填脚本 → 0008b）
```

---

## 3. 快速开始

### Docker（推荐）

```bash
docker build -t caseloop .
docker run -p 3000:3000 \
  -e CREDENTIAL_KEY="$(openssl rand -hex 32)" \
  -v caseloop-data:/data \
  caseloop
```

打开 <http://localhost:3000>，首个注册用户成为租户管理员。

### 从源码运行（Node ≥ 22）

```bash
corepack enable
pnpm install
pnpm --filter @caseloop/server dev   # http://localhost:3000
```

前端开发：

```bash
pnpm --filter web dev                # Vite 代理 /api → localhost:8787/3000
```

### Node 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | HTTP 端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DATABASE_PATH` | `./data/caseloop.db` | SQLite 文件 |
| `MIGRATIONS_DIR` | `../core/drizzle` | 迁移目录 |
| `STATIC_DIR` | `../web/dist` | 前端静态资源 |
| `CREDENTIAL_KEY` | 无 | 32 字节 key；缺失时链接/连接器/LLM 凭据读写 fail-closed `503 encryption_not_configured` |
| `COOKIE_SECURE` | 启用 | 仅 `false` 关闭 Secure Cookie |
| `QUEUE_CONCURRENCY` | `2` | 补全 / 入池 / 归因队列共享并发 |

### Cloudflare Worker（可选）

```bash
pnpm --filter worker exec wrangler queues create case-enrich
pnpm --filter worker exec wrangler queues create case-ingest
pnpm --filter worker exec wrangler queues create case-attribution
pnpm --filter web build
pnpm --filter worker exec wrangler dev
```

Worker 只保留快照保留与 Demo reset 两类 cron，不再有巡检 dispatcher。

---

## 4. 明细问题与状态机

状态：`new → triaged → attributed → fixing → verified → closed → reopened`。

- 同租户同 `query_hash` 且已经没有未关闭问题时，最近关闭的问题会被置为 `reopened` 并合并本次观察；Ingest / CSV/JSONL 导入 / QueryJudge 同步 / `case.create` 行为一致，响应新增可选 `reopened` 计数。

- `GET /v1/cases/:id` 返回 `allowed_transitions[]`；Web 详情页完全消费服务端状态机，无前端手写迁移表。
- `PATCH /v1/cases/:id` 支持 `assignee_id`、`severity`、`cluster_id`、`linked_ruleset_version`、`linked_experiment_id`；显式 `null` 表示解除。
- `source` 收口为 `manual / queryjudge / online_signal / feedback / csv_import`；历史 `webhook → feedback`、`patrol → online_signal`。
- `signal_type` 为 `zero_result / low_relevance / low_ctr / feedback / other`。
- 观察上下文（`experiment_id` / `variant_key` / `source_round_id`）与修复关联（`linked_experiment_id` / `linked_ruleset_version`）严格分离。
- `verified` 由人工确认或 TrafficLab `experiment.concluded` 回写；离线评测与回归回放不在本仓库。

---

## 5. 多源入池

### 5.1 `POST /v1/ingest/badcases`

- 鉴权：`Authorization: Bearer <token>`（scope `cases:ingest`）或任一启用 `sister_links` 的 HMAC 签名。
- 单批 ≤ 200 条；支持 `x-searchlab-trace-id` 透传。
- 请求：

```json
{
  "source": "online_signal",
  "batch_id": "ing_20261213_01",
  "items": [
    {
      "query": "iphone16pro",
      "signal_type": "zero_result",
      "severity": "high",
      "affected_pv": 340,
      "description": "线上零结果率连续 1 小时 > 80%",
      "symptom_tags": ["zero_result"],
      "reasons": ["未召回任何商品"],
      "experiment_id": "exp_101",
      "variant_key": "treatment_a",
      "ruleset_version": "rp-main-v12",
      "round_id": null,
      "metadata": { "device": "ios", "locale": "zh-CN" }
    }
  ]
}
```

- 响应：`{ "ingested": 1, "deduplicated": 0, "cluster_ids": ["clu_01"], "batch_id": "...", "reopened": 0 }`。
- 幂等键：`(tenant_id, provider="ingest", delivery_id="<batch_id>:<query_hash>")`；重复返回 `200`，不重复累加 PV。

### 5.2 `POST /v1/cases/import`

- `format`：`csv` 或 `jsonl`；`content`；`dry_run`；`skip_invalid`。
- 限制：≤ 5 MiB、≤ 5000 行；CSV 支持 BOM、CRLF、引号内逗号/换行。
- CSV 必填列 `query`；可选 `signal_type`、`severity`、`affected_pv`、`title`、`description`、`symptom_tags`、`reasons`、`experiment_id`、`variant_key`、`ruleset_version`、`round_id`。
- `symptom_tags` / `reasons` 接受 JSON 数组或 `|` 分隔字符串。
- `dry_run` 返回逐行错误（`line` / `field` / `message`）与前 5 行 `preview`，不写库。

### 5.3 QueryJudge 同步

- `POST /v1/integrations/queryjudge/sync`：按 `round_id` 分页拉取 `GET /v1/rounds/:round_id/low-score-queries`。
- `POST /v1/webhooks/queryjudge`：`round.completed` 通知；队列存在时异步入池，队列缺失时同步拉取。
- `query_hash` 始终由 CaseLoop 复算，不一致时以复算值为准并记录 `query_hash_mismatch` 证据。

---

## 6. 三级聚合与问题簇

- **L1**：见 §5；合并证据写 `case_events(kind="evidence")`。
- **L2**：桶键 `(signal_bucket, category_l1 | primary symptom_tag)`；无类目进 `misc`；规则/向量双模式，失败自动降级。
- **L3**：新簇、簇内问题数达阈值或人工强制运行 `cluster.runAttribution` 时通过 `CASE_ATTRIBUTION` 异步归因；队列缺失返回 `{ enqueued: false }`，簇保持 `open`。
- **结构化建议**：L3 的 `recommendation` 与 `suggested_merge_cluster_ids` 与根因同事务写入 `problem_clusters`，簇列表/详情直接返回；读取时惰性丢弃失效、跨租户或已关闭的目标，建议合并永不自动执行。
- **AI 注意力**：`GET /v1/clusters?attention=pending_attribution|merge_suggestion|handoff_sent`；`GET /v1/dashboard` 返回三个对应计数。
- **簇状态**：`open → attributed → fixing → verified → closed`，允许 `attributed → open`、`verified → fixing`、`closed → attributed`。
- **聚合值**：`recomputeCluster` 始终用 SQL `SUM(affected_pv)` / `COUNT(*)` 重算，不依赖增量漂移。

### 簇 API

| 方法 / 路径 | 作用 |
| --- | --- |
| `GET /v1/clusters` | 列表；`status` CSV、`root_cause_category`、`signal_bucket`、`source`、`assignee_id`、`q`、`limit`、`cursor`，默认 `affected_pv DESC` |
| `GET /v1/clusters/:cluster_id` | 详情：代表 Query Top-5、`events[]`、`allowed_transitions[]` |
| `PATCH /v1/clusters/:cluster_id` | 标题、负责人、关联、根因、置信度、状态 |
| `POST /v1/clusters/merge` | 合并多簇；默认目标为 `affected_pv` 最大者，源簇置 `closed` |
| `POST /v1/clusters/:cluster_id/split` | 拆出 Case 到新簇/目标簇 |
| `POST /v1/clusters/:cluster_id/recluster` | 重算质心并重跑 L2/L3 |
| `GET /v1/dashboard` | 治理总览指标 |

簇详情核心字段：

```json
{
  "cluster_id": "clu_01",
  "title": "品牌英文缩写与中文型号未互通导致召回不足",
  "status": "attributed",
  "signal_bucket": "low_relevance",
  "root_cause_category": "synonym",
  "root_cause_summary": "用户搜 iphone16pro 时主词未扩展至苹果16 Pro",
  "confidence": 86,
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
  "assignee_id": null
}
```

---

## 7. Web 工作台

| 路由 | 内容 |
| --- | --- |
| `/dashboard` | AI 注意力条（待确认归因 / AI 建议合并 / 已推送待发布）、待确认归因列表、建议合并对、折叠指标与最近问题 |
| `/cases` | 明细问题；`PageHeader` + `FilterBar` + `DataTable`；按状态/来源/严重度/信号/所属簇/负责人/实验分组筛选；CSV/JSONL 导入抽屉（dry-run + 逐行校验）；顶部引导回到 AI 问题簇 |
| `/cases/:id` | 仅用服务端 `allowed_transitions[]`；AI 归因运行/确认/驳回、历史对比、最近两条快照对比、负责人/移簇/关联与时间线 |
| `/clusters` | 默认「待确认归因」标签；`attention` 参数；修复建议与建议合并列；多选合并二次确认；手机端卡片 |
| `/clusters/:id` | 根因、置信度、修复建议、建议合并 chips、确认/驳回/重跑 AI/推送 RulePilot、handoff 状态、人工编辑、代表 Query、拆簇与时间线 |
| `/report` | 人工上报；支持 `variant_key`、`experiment_id`、`symptom_tags`、`affected_pv` |
| `/admin/integrations` | QueryJudge / RulePilot / TrafficLab 链接与入池令牌；`has_token` 脱敏；旧 `/admin/qj-integration` 重定向 |
| `/admin/llm-providers` | 用途仅 `attribution / embedding / clustering` |

壳层与 `../QueryJudge/DESIGN.md` 对齐：56px 顶栏（`BrandLockup` + 命令面板入口 + 主操作 + 主题切换 + 令牌入口）、220px 分组侧栏（运行 / 资产 / AI / 设置，2px accent 激活条）与底部账号菜单 / 移动端抽屉；支持 `⌘K` / `Ctrl+K` 命令面板。Landing 使用 1120px framed hero、72px 区块间距、40px CTA，无毛玻璃与卡片投影。共享原语为 `PageHeader`、`FilterBar`、`DataTable`、`AppButton`、`CommandPalette`、`AccountMenu`、`EmptyState`、`ErrorState`、`AppSkeleton`；`designSystemContract.test.ts` 守护令牌与样式规范。

只读成员（viewer）可查看所有治理页面，但所有写操作入口隐藏。

---

## 8. 跨项目 Webhook 与集成

### 统一协议

- 签名：`x-searchlab-signature: sha256=<hex(HMAC_SHA256(secret, raw_body))>`。
- 兼容读取：QJ `x-qj-*`；TrafficLab `x-trafficlab-*`；RulePilot `x-searchlab-delivery-id`（事件取 body `event`）。
- 验签使用原始字节与常量时间比较；缺 `delivery_id` → `400 missing_delivery_id`；签名不匹配 → `401 invalid_signature`。
- 幂等账本 `webhook_deliveries`：`(tenant_id, provider, delivery_id)`；重复 `200 { duplicate: true }`；同 key 不同 payload → `409 payload_mismatch`；保留 ≥ 7 天。
- 失败不回滚本地事务；RulePilot / TrafficLab 的状态回写与交付行在同一事务内提交。

### CaseLoop → RulePilot：`cluster.handoff`

- `POST <rulepilot_endpoint>/v1/webhooks/caseloop`，请求头 `x-caseloop-event: cluster.handoff`、`x-caseloop-delivery-id`、`x-caseloop-signature: sha256=<hmac>`，同时发送标准 `x-searchlab-*` 别名。
- Payload：`event`、`cluster_id`、`title`、`root_cause_category`、`root_cause_summary`、`recommendation`、`affected_pv`、`case_count`、`representative_queries`、`triggered_by`、`triggered_at`。
- `POST /v1/clusters/:cluster_id/push` 支持 `Idempotency-Key`；成功记录 `cluster_handoffs(status=sent)`，失败 `502 upstream_error` 并记录 `failed`，本地簇不变。未配置链接返回 `409 integration_not_configured`，CaseLoop 保持 Standalone。

### RulePilot → CaseLoop

- `POST /v1/webhooks/rulepilot`
- `ruleset.published`：写入 `linked_ruleset_version`，簇/Case 推进到 `fixing`。
- `ruleset.rolled_back`：保留关联用于追溯，`fixing/verified` 退到 `attributed`；`closed` 不自动回退。

### TrafficLab → CaseLoop

- `POST /v1/webhooks/trafficlab`
- 仅 `human_confirmed === true` 且 `decision ∈ ["rollout","rollback"]` 改状态。
- `rollout`：推进到 `verified`；链接配置 `auto_close_verified: true` 时再关单。
- `rollback`：退回 `attributed`（允许从 `closed` 直接退回并写 `experiment_rollback`）。
- `all_decisions` 仅记录事件、不改状态。

### 链接与凭据

- `sister_links` 类型：`queryjudge / rulepilot / trafficlab`。
- Token / Secret 使用 AES-256-GCM（`enc:v1:`）；读取 API 只返回 `has_token`。
- 缺少 `CREDENTIAL_KEY` 时读写 fail-closed `503 encryption_not_configured`。
- QJ 链接 `config.project_id` 在启用链接中必须唯一。

---

## 9. 认证、令牌与信任

- 会话：`/api/auth/*`；首个注册用户为 `tenant_admin`，之后邀请制。
- 访问令牌：`token.create/list/revoke`；scope 支持 `*`、`case.*`、`case.transition`、`cases:ingest`。
- Trust：`trust.list/set`；token actor 调用 `confirm` 级动作需人工确认。
- 417/422/413/503 错误码统一为 `{ error, issues? }`；审计写入 `audit_logs`，凭据与 Prompt 不落日志。

---

## 10. 动作、CLI 与 MCP

54 个动作覆盖：

- 令牌/成员：`token.*`、`member.*`
- Case：`case.create/list/get/update/transition/ingest/import/summary/export/statsByVariant`
- 聚合：`qj.sync`、`cluster.list/get/update/merge/split/recluster/runAttribution/pushToRulePilot`、`dashboard.summary`
- 集成：`sisterLink.list/create/update/delete`
- 归因/快照/连接器/LLM/Trust/Playbook

REST 入口：`POST /v1/actions/:name`（`/api` 冻结别名）。

```bash
cl case list --status triaged
cl case create "无线耳机 降噪" --severity high
cl cluster list --status open,attributed
cl cluster get clu_01
cl cluster merge clu_01 clu_02 --target clu_01
cl cluster split clu_01 --case cas_01 --title "新簇"
cl cluster attribute clu_01
cl cluster push clu_01 --idempotency-key demo-1
cl ingest --file cases.jsonl
cl import --file cases.csv --dry-run
cl qj sync rnd_01
```

MCP 工具名：`cl_` + 动作名点号转下划线（如 `cl_cluster_list`、`cl_case_ingest`）。

---

## 11. Standalone-First 降级矩阵

| 缺失能力 | 行为 |
| --- | --- |
| 无 QJ 链接 | 手动上报、CSV/JSONL 导入、Token 入池完整可用；QJ sync/webhook 返回 `409 integration_not_configured` |
| 无 RulePilot 链接 | 一键推送返回 `409 integration_not_configured`；本地确认/合并/关单完整可用 |
| 无 TrafficLab 链接 | Webhook 返回 `401`/`404`，不阻塞本地操作 |
| 无 LLM Provider | L1/L2 规则分桶 + 人工 7 类根因可用；L3 不执行，簇保持 `open` |
| 无 Embedding Provider | 自动回退规则模式，不报错、不阻塞入池 |
| 无 Search Connector | 不抓取快照，写 `enrichment_skipped:no_connector` 证据；Case/簇照常创建 |
| 无 `CASE_INGEST` 队列 | QJ 通知同步分页拉取；失败 `503` 可重试 |
| 无 `CASE_ATTRIBUTION` 队列 | 强制运行返回 `{ enqueued: false }`；簇保持 `open`，可人工填写根因 |
| 无 `CREDENTIAL_KEY` | 链接/连接器/LLM 凭据读写 `503`；无凭据的入池与簇功能仍可用 |

---

## 12. 开发与验证

```bash
pnpm -r test                                  # 全量测试
pnpm -r typecheck                             # 全部包类型检查
pnpm --filter @caseloop/core typecheck
pnpm --filter @caseloop/server typecheck
pnpm --filter worker typecheck
pnpm --filter @caseloop/cli typecheck
pnpm --filter @caseloop/core check:boundary
pnpm check:client-boundary
pnpm build:web
openspec validate ux-ai-autopilot --strict
```

迁移链：`0008a_governance_cleanup.sql` → `node packages/core/scripts/backfill-query-hash.mjs --db <sqlite>` → `0008b_governance_constraints.sql`；AI 恢复与 handoff 迁移为 `0010_cold_guardian.sql`（`problem_clusters` 新列 + `cluster_handoffs`）。旧巡检/回归数据在删除前可用 `export-legacy-governance.mjs` 导出。`deploy.sh` / `deploy-demo.sh` 通过 `packages/worker/scripts/migrate-d1.mjs` 在远程 D1 上自动执行 0008a → 回填 → 0008b 三阶段。

## 14. Demo 体验

- Demo LLM fixture 同时识别 case 级与簇级提示词；簇级输出通过 `clusterAttributionSchema`，完全离线且确定性。
- Demo 种子含 4 个簇：已归因、修复中、待确认归因、待强制运行；并写入演示 RulePilot 链接与建议合并关系。
- `POST /api/demo/rulepilot/v1/webhooks/caseloop` 是仅 Demo 可用的本地接收端 mock，返回 `202` 与工作台入口；推送无需外部服务。
- Demo reset 会先清理 `cluster_handoffs`、链接、簇与问题，再按固定顺序重建，重复执行不产生重复行。

---

## 13. 与外部系统的关系

- **QueryJudge**：产出离线低分 Query 与业务现象标签（`symptom_tags`），不负责技术根因。
- **RulePilot**：消费问题簇上下文，发布/回滚规则版本后通过 Webhook 回写 CaseLoop。
- **TrafficLab**：线上实验结论通过 `experiment.concluded` 回写验证/回滚。
- **SearchGateway**：线上请求信号入口，可按契约进入多源入池。
- CaseLoop 自身不执行评测、规则回放或 AB 实验；历史 `patrol` / `regression` 模块已物理移除，严禁重新引入。
