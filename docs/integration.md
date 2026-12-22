# 接入与集成指南

本文档覆盖 CaseLoop 的 API、鉴权、多源入池、导入格式、QueryJudge 同步、簇 / Case 接口、Webhook、CLI 与 MCP。产品介绍见 [README](../README.md)；部署与运行见 [部署与运行指南](quickstart.md)；架构与已知限制见 [架构与实现说明](architecture.md)。

## API 版本与错误包络

- `/v1`：**正式接口**。新代码、CLI、MCP 与 `@caseloop/api-client` 默认使用它。
- `/api`：**冻结别名**。与 `/v1` 由同一套 Hono 路由双挂载，路径、响应形状、状态码、认证与错误语义完全一致；Web 前端通过 `/api` 访问。
- `GET /api/health` 与 `GET /v1/health` 均返回 `{"ok":true}`。未知 API 路径返回 JSON 404，不会落到前端 SPA。
- 错误统一为 `{ "error": "<code>", "issues"?: [...] }`；校验失败多为 `400 invalid_params` 或 `422 invalid_params`，权限 / 信任 / 凭据相关错误见各节。

## 认证、成员与令牌

### 会话与初始化

- `GET /api/setup/status`：返回 `{ "needsSetup": boolean }`。
- `POST /api/auth/register`：**仅实例尚未初始化时可用**；提交 `email`、`name`、`password`，首个注册用户成为第一个租户的 `tenant_admin`，之后公开注册关闭。
- `POST /api/auth/login` / `POST /api/auth/logout` / `GET /api/auth/me`：邮箱密码登录、登出与当前身份。
- 角色：`tenant_admin`（管理员）、`member`（成员）、`viewer`（只读成员，可查看，写操作返回 403 且 Web 隐藏写入口）。
- 成员管理动作仅管理员可调用：`member.invite`、`member.list`、`member.update`、`member.resetPassword`、`member.disable`；邀请时分配 `member` / `viewer`。
- 会话 Cookie 默认带 `Secure`；纯 HTTP 远程部署需反向代理 TLS 或参见 [部署与运行指南](quickstart.md#环境变量) 的 `COOKIE_SECURE` 说明。

### 访问令牌

- 动作：`token.create`、`token.list`、`token.revoke`（**仅浏览器会话可调用**，Token 调用返回 `403 session_required`）。
- 明文格式 `cl_` + 64 位小写 hex，**只在创建响应返回一次**；数据库只存哈希与前缀，最多 20 个有效 Token，超限返回 `429 token_limit`。
- Scope 语法：
  - `*`：全部动作
  - `case.*`：命名空间前缀（任意动作族，如 `cluster.*`、`llmProvider.*`）
  - `case.list`：精确动作名
  - `cases:ingest`：入池契约 scope，等价于 `case.ingest` 与 `case.import`
- 无 scope 或 scope 不匹配返回 `403 token_scope_denied`；Token 完全继承所属用户角色与租户范围。

### 信任策略

- `trust.list`：列出每个动作的默认值与当前租户有效值；`trust.set`：覆盖某个动作的信任策略（`auto` / `confirm`，管理员）。
- 动作默认 `trustDefault` 为 `confirm` 的包括 `case.confirmAttribution`、`case.rejectAttribution`、`member.*` 写动作、`token.create/revoke` 等。
- `actor.type === "token"` 调用有效策略为 `confirm` 的动作时返回 `403 trust_requires_human`；浏览器会话可人工确认。首次调用 Token 之前，先给 Agent 建专用角色账号并按最小权限发 Token。

## 多源入池

### `POST /v1/ingest/badcases`

鉴权二选一：

1. `Authorization: Bearer <token>`，Token scope 需包含 `cases:ingest`、`case.*` 或 `*`；
2. 任一启用 `sister_links` 的 HMAC 签名：`x-searchlab-signature: sha256=<hex(HMAC_SHA256(secret, raw_body))>`（也兼容裸 hex）。签名基于原始请求字节与常量时间比较；多条链接同时匹配返回 `409 ambiguous_link`。

请求约束：

- 原始 body ≤ 5 MiB，单批 `items` 1–200 条；`x-searchlab-trace-id` 会写入 `trace_id`。
- `source`：`manual` / `queryjudge` / `online_signal` / `feedback` / `csv_import`（批量级默认或项级覆盖）。
- 项字段：`query`（≤500 字符，必填）、`signal_type`（`zero_result` / `low_relevance` / `low_ctr` / `feedback` / `other`，默认 `low_relevance`）、`severity`（`low` / `medium` / `high` / `critical`，默认 `medium`）、`affected_pv`（非负整数，≤ 1e9）、`title`、`description`（≤10000 字符）、`symptom_tags` / `reasons`（各 ≤50 项、每项 ≤200 字符）、`experiment_id`、`variant_key`、`ruleset_version`（≤64 字符）、`round_id`、`snapshot_items`（≤100 条，用于构造入池快照）、`metadata`（JSON 对象，序列化后 ≤32 KiB）。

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
      "metadata": { "device": "ios", "locale": "zh-CN" }
    }
  ]
}
```

响应：

```json
{
  "ingested": 1,
  "deduplicated": 0,
  "cluster_ids": ["clu_01"],
  "batch_id": "ing_20261213_01",
  "reopened": 0
}
```

- 查询指纹统一为 `sha256(lowercase(collapseWhitespace(trim(NFKC(raw_query)))))`，由 `packages/core/src/domain/query-hash.ts` 计算。
- 项级幂等账本键为 `(tenant_id, provider="ingest", delivery_id="<batch_id>:<query_hash>")`；重复项不重复累加 PV，响应可带 `duplicate`。
- 同租户同 `query_hash` 存在未关闭 Case 时合并：新增影响 PV、`occurrence_count + 1`、严重度取最大、标签 / 理由并集并写证据事件；若仅有已关闭 Case，则最近一条置为 `reopened`、`recurrence_count + 1` 并合并观察；响应以 `reopened` 报告数量。
- 合并后自动执行 L2 归簇；达到新簇 / 阈值条件时投递 `CASE_ATTRIBUTION` 进行 L3 归因。

### `POST /v1/cases/import`

```json
{
  "format": "csv",
  "content": "query,signal_type,severity,affected_pv\n无线蓝牙耳机,zero_result,high,340\n",
  "dry_run": true,
  "skip_invalid": false
}
```

- `format`：`csv` 或 `jsonl`；`content` 必填；`dry_run`、`skip_invalid` 默认 `false`；可选 `import_batch_id`。
- 上限：内容 ≤ 5 MiB、数据行 ≤ 5000；CSV 支持 BOM、CRLF、引号内逗号与换行。
- CSV 必填列 `query`；可选列：`signal_type`、`severity`、`affected_pv`、`title`、`description`、`symptom_tags`、`reasons`、`experiment_id`、`variant_key`、`ruleset_version`、`round_id`。`symptom_tags` / `reasons` 接受 JSON 字符串数组或 `|` 分隔字符串。导入项固定 `source="csv_import"`。
- `dry_run=true` 返回 `total` / `valid` / `invalid` / `issues[]`（含 `line`、`field`、`message`）与前 5 条 `preview`，不写库。
- 非 dry-run 且存在非法行、`skip_invalid=false` 时返回 `422 invalid_params`；`skip_invalid=true` 跳过非法行。返回 `created`、`deduplicated`、`reopened`、`batch_id` 等；重复提交按项级幂等账本去重。

## QueryJudge 集成

### 拉取同步 `POST /v1/integrations/queryjudge/sync`

- 请求体：`{ "round_id": "rnd_01", "max_score"?: 1.5, "project_id"?: "proj_..." }`。
- 从当前租户启用的 `queryjudge` 链接读取配置，分页调用 `GET <endpoint>/v1/rounds/:round_id/low-score-queries`（最多 100 页、每页 100 条），复用统一入池逻辑，`source="queryjudge"`、`round_id` 写入观察上下文。
- 未配置 QJ 链接或 `project_id` 不匹配返回 `409 integration_not_configured`；上游失败返回 `503 ingest_unavailable`（已入池分页保留，重试由项级幂等跳过）。
- 响应：`round_id`、`ingested`、`deduplicated`、可选 `reopened`、`cluster_ids`。
- `query_hash` 始终由 CaseLoop 复算，不信任上游值；不一致时写入 `query_hash_mismatch` 证据。

### 通知 `POST /v1/webhooks/queryjudge`

- 由 QueryJudge 在轮次完成时调用；请求体至少包含：

```json
{
  "event": "round.completed",
  "project_id": "proj_...",
  "round_id": "rnd_01",
  "completed_at": "2026-12-13T08:00:00Z",
  "low_score_max_score": 1.5,
  "low_score_query_count": 12
}
```

- Header：签名 `x-qj-signature` 或 `x-searchlab-signature`；投递 ID `x-qj-delivery-id` 或 `x-searchlab-delivery-id`；事件可用 `x-qj-event`。`project_id` 会优先用于唯一确定 QJ 链接。
- 验签使用原始 body；缺 `delivery_id` 返回 `400 missing_delivery_id`；签名不匹配 `401 invalid_signature`；重复投递同 payload 返回 `200 { "duplicate": true }`，同 ID 不同 payload 返回 `409 payload_mismatch`。
- 存在 `CASE_INGEST` 队列时异步入池并返回 `202 { "accepted": true }`；队列缺失时同步分页拉取，失败返回 `503 ingest_unavailable` 且不记录 delivery，允许重试。

## Case 与问题簇接口

### Case

- `GET /v1/cases/:id`：返回 Case 详情、时间线、当前 / 待确认归因、最近归因运行、快照与 `allowed_transitions[]`。
- `PATCH /v1/cases/:id`：REST 字段为 `assignee_id`、`severity`、`cluster_id`、`linked_ruleset_version`、`linked_experiment_id`；显式 `null` 表示解除关联 / 移出簇 / 取消负责人。
- 状态机：`new → triaged → attributed → fixing → verified → closed`，以及 `closed → reopened → triaged`。`GET` 返回服务端允许的下一步，Web 不手写状态迁移表。
- `source`：`manual / queryjudge / online_signal / feedback / csv_import`；`signal_type`：`zero_result / low_relevance / low_ctr / feedback / other`。
- 观察上下文（`experiment_id` / `variant_key` / `source_round_id`）与修复关联（`linked_experiment_id` / `linked_ruleset_version`）分离；`verified` 由人工确认或 TrafficLab 结论回写。
- 归因动作：`case.submitAttribution`、`case.confirmAttribution`、`case.rejectAttribution`、`case.runAttribution`、`attribution.list`。
- 报表与导出动作：`case.summary`、`case.export`（CSV）、`case.statsByVariant`。

### 问题簇

| 方法与路径 | 作用 |
| --- | --- |
| `GET /v1/clusters` | 列表，默认 `affected_pv DESC`；查询参数 `status`（CSV）、`root_cause_category`、`signal_bucket`、`source`、`assignee_id`、`q`、`attention`（CSV：`pending_attribution` / `merge_suggestion` / `handoff_sent`）、`limit`（1–100）、`cursor` |
| `GET /v1/clusters/:cluster_id` | 详情：代表 Query Top-5、`events[]`、`allowed_transitions[]`、建议合并簇与最近 handoff |
| `PATCH /v1/clusters/:cluster_id` | 更新标题、负责人、关联、根因、置信度、修复建议、建议合并、状态；驳回 AI 时传 `status: "open"` 清空整套建议 |
| `POST /v1/clusters/merge` | 合并多个簇（`cluster_ids`，可选 `target_cluster_id`；默认目标为 `affected_pv` 最大者），源簇关闭并迁移成员 |
| `POST /v1/clusters/:cluster_id/split` | 将指定 `case_ids` 拆到新簇或 `target_cluster_id` |
| `POST /v1/clusters/:cluster_id/recluster` | 重算质心并重跑 L2 / 入簇，不代替 AI 归因 |
| `POST /v1/clusters/:cluster_id/attribution` | 强制触发一次 L3；入队返回 `202 { "enqueued": true }`，队列缺失返回 `200 { "enqueued": false }`，`closed` 拒绝 |
| `POST /v1/clusters/:cluster_id/push` | 一键推送 RulePilot handoff；支持 `Idempotency-Key` |
| `GET /v1/dashboard` | 治理总览：`open_clusters`、`total_affected_pv`、状态 / 根因 / 来源分布、`pending_verification` 与三个注意力计数 |

簇列表 / 详情核心字段：

```json
{
  "cluster_id": "clu_01",
  "title": "品牌英文缩写与中文型号未互通",
  "status": "attributed",
  "signal_bucket": "low_relevance",
  "root_cause_category": "synonym",
  "root_cause_summary": "用户搜英文缩写时主词未扩展至中文型号",
  "confidence": 86,
  "recommendation": "为英文缩写与中文型号建立双向同义词扩展",
  "suggested_merge_cluster_ids": ["clu_02"],
  "suggested_merge_clusters": [
    { "cluster_id": "clu_02", "title": "相似簇", "status": "open", "affected_pv": 620, "case_count": 2 }
  ],
  "last_handoff": null,
  "affected_pv": 1820,
  "case_count": 14,
  "representative_queries": [
    { "case_id": "cas_01", "query": "iphone16pro", "query_hash": "e3b0c442...", "affected_pv": 620, "symptom_tags": ["category_mismatch"] }
  ],
  "linked_ruleset_version": null,
  "linked_experiment_id": null,
  "assignee_id": null,
  "created_at": "2026-12-13T08:00:00Z",
  "updated_at": "2026-12-13T08:00:00Z"
}
```

- 簇状态：`open → attributed → fixing → verified → closed`，允许 `attributed → open`、`verified → fixing`、`closed → attributed`。
- 7 类根因：`tokenization` / `synonym` / `recall` / `ranking` / `data` / `frontend` / `other`。
- 建议合并在读取时惰性过滤失效、已关闭、跨租户或自身 ID，永不自动执行；合并 / 关闭簇会清理其他簇中的失效引用。

## 动作目录、CLI 与 MCP

### 动作目录（54 个）

所有领域动作经统一命令层分发；`GET /v1/actions/meta`（已登录）返回动作名、描述、输入 JSON Schema、权限与默认信任策略；`POST /v1/actions/:name` 执行动作。

| 分组 | 动作 |
| --- | --- |
| Token / 成员 | `token.create` `token.list` `token.revoke`；`member.invite` `member.list` `member.update` `member.resetPassword` `member.disable` |
| Case / 入池 | `case.create` `case.list` `case.get` `case.update` `case.transition` `case.ingest` `case.import` `case.summary` `case.export` `case.statsByVariant` |
| 归因 | `case.submitAttribution` `case.confirmAttribution` `case.rejectAttribution` `case.runAttribution` `attribution.list` |
| 问题簇 / 总览 | `cluster.list` `cluster.get` `cluster.update` `cluster.merge` `cluster.split` `cluster.recluster` `cluster.runAttribution` `cluster.pushToRulePilot`；`dashboard.summary` |
| 集成 / AI | `qj.sync`；`connector.create` `connector.list` `connector.update` `connector.delete` `connector.test`；`llmProvider.create` `llmProvider.list` `llmProvider.update` `llmProvider.delete` `llmProvider.test`；`sisterLink.list` `sisterLink.create` `sisterLink.update` `sisterLink.delete` |
| 快照 / 治理 | `snapshot.capture` `snapshot.list` `snapshot.get`；`trust.list` `trust.set`；`playbook.get` `playbook.update` |

- 每次动作先做输入校验、角色权限、scope、信任策略检查，再执行；成功或失败的关键动作写入 `audit_logs`，敏感字段（password / token / secret / auth_config / apiKey 等）递归脱敏。
- 动作输入沿用 `camelCase` / 各动作原生 schema；REST 的簇 / 仪表盘 / Case PATCH 契约映射为 `snake_case`。

### CLI（`cl`）

构建：`pnpm --filter @caseloop/cli build`（会先构建 `@caseloop/api-client`）。配置优先级：命令行参数 > 环境变量 > 配置文件（默认 `~/.config/caseloop/config.json`，权限 0600）。

环境变量：`CASELOOP_BASE_URL`、`CASELOOP_API_TOKEN`、`CASELOOP_API_PREFIX`（默认 `/v1`）、`CASELOOP_TIMEOUT_MS`（默认 10000）。

```bash
cl config set --base-url https://cases.example.com --token "$CASELOOP_API_TOKEN"
cl config show
cl config path

cl case list --status triaged
cl case get cas_01
cl case create --query "无线耳机 降噪" --severity high
cl case transition cas_01 --to attributed

cl cluster list --status open,attributed
cl cluster get clu_01
cl cluster merge clu_01 clu_02 --target clu_01
cl cluster split clu_01 --case cas_01 --title "新簇"
cl cluster attribute clu_01
cl cluster push clu_01 --idempotency-key demo-1

cl ingest --file cases.json --source online_signal
cl import --file cases.csv --dry-run
cl import --file cases.jsonl --format jsonl
cl qj sync --round-id rnd_01 --max-score 1.5
cl export cases --status attributed -o cases.csv
```

### MCP（`caseloop-mcp`）

`packages/mcp` 是 stdio MCP server，读取 `GET /v1/actions/meta` 动态注册全部动作为 `cl_<动作名点号转下划线>` 工具（例如 `cl_cluster_list`、`cl_case_ingest`），不绕过权限、scope 与信任策略。

先构建：

```bash
pnpm --filter @caseloop/api-client build
pnpm --filter ./packages/mcp build
```

必需环境变量：

- `CASELOOP_BASE_URL`：实例根地址（http/https）
- `CASELOOP_API_TOKEN`：`cl_` + 64 位小写 hex Token
- 可选：`CASELOOP_API_PREFIX`（默认 `/v1`）、`CASELOOP_TIMEOUT_MS`（默认 10000）

Claude Code / Cursor 等客户端配置示例：

```json
{
  "mcpServers": {
    "caseloop": {
      "command": "node",
      "args": ["<absolute-path-to-repo>/packages/mcp/dist/index.js"],
      "env": {
        "CASELOOP_BASE_URL": "https://cases.example.com",
        "CASELOOP_API_TOKEN": "cl_<64 lowercase hex characters>"
      }
    }
  }
}
```

## Webhook 与跨项目集成

### 统一协议

- 签名：`x-searchlab-signature: sha256=<hex(HMAC_SHA256(secret, raw_body))>`（也接受裸 hex），基于原始请求字节与常量时间比较。
- 兼容 header 读取：
  - QueryJudge：`x-qj-signature` / `x-qj-delivery-id` / `x-qj-event`，回退 `x-searchlab-*`
  - RulePilot：`x-searchlab-signature` / `x-searchlab-delivery-id` / `x-searchlab-event`
  - TrafficLab：`x-trafficlab-signature` / `x-trafficlab-delivery-id` / `x-trafficlab-event`，回退 `x-searchlab-*`
- 所有入站 Webhook 均要求 `delivery_id`；缺失返回 `400 missing_delivery_id`，签名不匹配 `401 invalid_signature`，多链接匹配 `409 ambiguous_link`。
- 幂等账本 `webhook_deliveries`：`(tenant_id, provider, delivery_id)`；重复同 payload 返回 `200 { "duplicate": true }`；同 ID 不同 payload 返回 `409 payload_mismatch`；保留至少 7 天。
- RulePilot / TrafficLab 的状态回写与 delivery 行在**同一事务**提交；失败不留下半完成状态。

### CaseLoop → RulePilot：`cluster.handoff`

- 请求地址：`POST <rulepilot_endpoint>/v1/webhooks/caseloop`
- Header：`x-caseloop-event: cluster.handoff`、`x-caseloop-delivery-id`、`x-caseloop-signature: sha256=<hmac>`，同时发送同名 `x-searchlab-*` 别名。
- 请求体字段：`event`、`cluster_id`、`title`、`root_cause_category`、`root_cause_summary`、`recommendation`、`suggested_merge_cluster_ids`、`affected_pv`、`case_count`、`representative_queries`、`triggered_by`、`triggered_at`。
- 行为：5 秒超时；成功（2xx）记录 `cluster_handoffs(status="sent")`，可从响应读取 `workbench_url` / `redirect_url`；上游失败或超时返回 `502 upstream_error` 并记录 `failed`，本地簇状态与关联不变。
- 未配置启用的 RulePilot 链接 / endpoint / secret 返回 `409 integration_not_configured`；缺少 `CREDENTIAL_KEY` 或密文无法解密返回 `503 encryption_not_configured`。
- `POST /v1/clusters/:cluster_id/push` 支持 `Idempotency-Key`：同 key 已成功直接返回已有 handoff，不重复外发；同 key 失败记录以同一 `delivery_id` 重试，供接收端幂等去重。

### RulePilot → CaseLoop

`POST /v1/webhooks/rulepilot`

- 事件：`ruleset.published` / `ruleset.rolled_back`（可放在 body `event` 或 `x-searchlab-event`）。
- 请求体字段：`event`、`ruleset_version`（必填）、可选 `ruleset_id`、`target`、`cluster_ids[]`、`case_ids[]`、`published_at`。
- `ruleset.published`：目标簇与 Case 写入 `linked_ruleset_version`；簇 `open` / `attributed` → `fixing`，Case `attributed` → `fixing`。
- `ruleset.rolled_back`：保留 `linked_ruleset_version` 以便追溯；簇 / Case 的 `fixing` 或 `verified` → `attributed`；`closed` 不自动回退。未提供目标 IDs 时按 `ruleset_version` 匹配关联记录。
- 未识别事件记录 delivery 并返回 `200 { "ignored": true }`。

### TrafficLab → CaseLoop

`POST /v1/webhooks/trafficlab`

- 事件：`experiment.concluded`。
- 请求体字段：`event`、`experiment_id`、`decision`（`rollout` / `rollback` / `extend` / `investigate` / `investigate_relevance`）、`human_confirmed`（布尔，必填），可选 `experiment_name`、`status`、`variant_key`、`ruleset_version`、`reason`、`config_version`、`concluded_at`。
- 仅当 `human_confirmed === true` 且 `decision ∈ ["rollout", "rollback"]` 时更新簇 / Case 状态：
  - `rollout`：推进到 `verified`；启用的 TrafficLab 链接配置了 `auto_close_verified: true` 时直接到 `closed`。
  - `rollback`：退回 `attributed`（允许从 `closed` 直接回退并写 `experiment_rollback` 事件）。
- 其他结论不改状态，返回 `200 { "accepted": true, "ignored": true }` 并记录 delivery / 审计。

### 链接与凭据

- `sisterLink.list/create/update/delete` 管理 `queryjudge` / `rulepilot` / `trafficlab` 链接；Token / Secret 以 AES-256-GCM（`enc:v1:<iv>:<ciphertext+tag>`）落库。
- 读取接口只返回 `has_token` 与脱敏配置，不回显明文或密文；缺失 `CREDENTIAL_KEY` 时读写 fail-closed `503 encryption_not_configured`。
- 启用的 QJ 链接中 `config.project_id` 必须唯一；Webhook 优先按 `project_id` 锁定唯一链接。
- 更新链接时省略 token 字段保留旧密文，传 `null` 可解除；读取响应永不返回原始凭证。

## 搜索连接器、模型服务与其他配置

### 搜索连接器与快照

- `connector.create/list/update/delete/test` 管理 `generic` / `elasticsearch` / `solr` 模板型连接器；配置含 `endpoint`、`authConfig`（`none` / `header` / `query`）、`requestTpl`、`responseMap`。
- 模板支持 `{{query}}`、`{{query_json}}`、`{{size}}`、`{{offset}}` 占位符；响应映射支持最小 JSONPath 子集（`$`、`.key`、`[n]`、`[*]`、`['key']`）。
- 凭证使用 `CREDENTIAL_KEY` 加密、读取恒脱敏（`••••`）；`connector.test` 用已存配置真实抓取一次，成功 / 失败均返回 HTTP 200 与结构化结果。
- 快照动作：`snapshot.capture`（真实抓取并保存，带 `diff_summary`）、`snapshot.list`、`snapshot.get`。新 Case 被动补全由 `case-enrich` 队列抓取租户最早创建的连接器；无连接器时写入 `enrichment_failed: no_connector` 证据，不阻塞 Case 创建。

### LLM 模型服务

- `llmProvider.create/list/update/delete/test`；`purpose` 仅支持 `attribution` / `embedding` / `clustering`，`type` 支持 `openai_compat`（需 `baseUrl`，可选 `apiKey`）与 `workers_ai`（走 Worker `AI` 绑定）。
- `apiKey` 加密落库，读取返回 `hasApiKey`；不再使用的配置可 `enabled=false` 停用或删除。
- `purpose=embedding` 用于 L2 向量归簇（相似度阈值默认 0.82）；`purpose=attribution` 同时用于 Case 级与簇级 L3 AI 归因；`purpose=clustering` 当前仅作为可配置用途保留，L3 簇级归因仍读取 `attribution` 配置。
- 无可用模型时自动降级：Embedding 回退规则模式，L3 不执行，簇保持 `open` 等待人工治理。

### Playbook 与审计

- `playbook.get` 读取当前租户归因 Playbook（默认步骤自动初始化）；`playbook.update`（管理员）更新步骤开关，用于 Case 级归因流程。
- `GET /v1/audit-logs`（管理员）支持 `action`、`entity`、`from`、`to`、`cursor` 过滤，每页 50 条；游标格式为 `<unix-seconds>:<row-id>`。审计 detail 永不包含凭据或 Prompt 原文。
- Demo 环境的共享演示账号对部分配置动作有额外写保护，返回 `403 demo_guarded`；完整清单见 [部署与运行指南](quickstart.md#demo-模式与重置)。

## HTTP 状态码速查

| 状态码 | 典型错误码 | 场景 |
| --- | --- | --- |
| `400` | `invalid_params`、`missing_delivery_id` | JSON 解析失败、缺少 Webhook delivery ID |
| `401` | `unauthorized`、`invalid_signature`、`invalid_credentials` | 未登录、签名 / 密码错误 |
| `403` | `forbidden`、`token_scope_denied`、`trust_requires_human`、`session_required`、`demo_guarded` | 角色 / scope / 信任 / 会话限制 / Demo 保护 |
| `404` | `not_found`、`unknown_action` | 资源或动作不存在 |
| `409` | `integration_not_configured`、`invalid_transition`、`payload_mismatch`、`ambiguous_link` | 未配置链接、状态机冲突、幂等冲突、多链接歧义 |
| `413` | `batch_too_large` | 超过入池 / 导入大小或条数限制 |
| `422` | `invalid_params`（含 `issues`） | 字段校验失败、导入非法行 |
| `429` | `token_limit` | Token 超过上限 |
| `502` | `upstream_error` | RulePilot handoff 上游失败或超时 |
| `503` | `encryption_not_configured`、`ingest_unavailable`、`demo_seed_not_configured` | 缺失密钥、上游暂不可用、Demo 种子环境未配置 |
