# Design

## 1. Context

CaseLoop 已具备多源入池、L1 去重、L2 规则/向量归簇、L3 簇级归因、簇工作台与跨项目 Webhook。当前缺口不在「有没有 AI」，而在 **AI 结果是否可被复核、可被消费、可被追踪**：

- L3 Schema 已要求 `recommendation` 与 `suggested_merge_cluster_ids`，但消费端只把它们写进 `audit_logs.detail`，簇表与读模型都没有字段。
- Demo LLM fixture 只识别 case 级提示词，簇级提示词落到 `{ ok: true }`，严格 Schema 校验失败，Demo 归因链路必断。
- L1 把 `closed` 当作「永不复用」，新信号会插入重复 Case；`closed → reopened` 状态机与递增复发计数已存在，但没有被入池路径使用。
- 簇「重跑」复用 `recluster`，而 `recluster` 只在 `caseCount === 1` 或等于阈值时入队 L3，2–4 个成员的簇重跑不会触发 AI。
- 无「推送」能力，operator 只能复制 `GET /v1/clusters/:id` JSON 给 RulePilot。
- Web 令牌仍是蓝色 `#0267FE` + 0 圆角，壳层为扁平导航；Case 详情只读展示当前/待定归因，没有运行入口、历史对比或快照对比。
- 中文文案混用 `bad case` / `Case` / `台账`、`variant_key` / `query_hash` / `all_decisions`、`L1/L2/L3` / `Embedding` / `triaged` / `reopened`。

### 1.1 代码核查结论（Current State，Code-Verified）

| 领域 | 当前实现 | 本变更目标 |
| :--- | :--- | :--- |
| Demo fixture | `demoLlmContent` 只处理 `system.includes("badcase 归因助手")`，其余返回 `{ok:true}`（`packages/core/src/demo/llm-fixture.ts`） | 增加簇级提示词分支，返回严格 Schema JSON |
| L3 结果落库 | `processClusterAttribution` 更新 title/category/summary/confidence，`recommendation` 与 `suggested_merge_cluster_ids` 只进审计（`packages/core/src/attribution/consumer.ts`） | 结构化落 `problem_clusters` 并输出 DTO |
| 簇读模型 | `ClusterDto` 无 recommendation/suggestion/last_handoff（`packages/core/src/cluster/read.ts`） | 增加字段与解析/校验 |
| 簇表 | `problem_clusters` 无 recommendation、无 suggestion、无 handoff 记录（`packages/core/src/db/schema.ts`） | 加两列 + `cluster_handoffs` 表 |
| 强制归因 | 只有 `cluster.recluster`；`maybeEnqueueClusterAttribution` 仅在 1/阈值时入队（`packages/core/src/cluster/attribution.ts`、`operations.ts`） | 新增 `cluster.runAttribution` / `POST /v1/clusters/:id/attribution` |
| 推送 | 无出站 handoff；`sister_links.type='rulepilot'` 仅用于入站验签（`packages/core/src/actions/sister-link.ts`） | 新增签名 outbound + 投递记录 + 审计 |
| L1 去重 | `findOpenCaseByHash` 使用 `ne(status,'closed')`，插入条件 `status <> 'closed'`；`case.create` 同理（`packages/core/src/ingest/core.ts`、`packages/core/src/actions/case.ts`） | 无未关闭 Case 时重开最近关闭 Case |
| 复发状态机 | `closed → reopened` 已存在，`recurrenceCount + 1`（`packages/core/src/domain/case-machine.ts`、`actions/case.ts`） | 由入池路径自动触发 |
| Web 令牌 | 蓝 `#0267FE`、`--radius-*: 0px`、画布 `#FAFAF7/#09090B`（`packages/web/src/ui/tokens.css`） | 青蓝 + 4/6/8px + QJ 画布 |
| Web 壳层 | 扁平 `NAV_ITEMS`、无分组/抽屉/`BrandLockup`（`packages/web/src/layouts/AppLayout.vue`） | 56px 顶栏 + 220px 分组侧栏 + 抽屉 |
| 共享组件 | `UiButton` / `UiTable` 等，无 `DataTable` 状态机与移动卡片 | 新增 7 个共享组件并迁移页面 |
| Case 详情 | 只展示 `currentAttribution` / `pendingAttribution`；无 `attribution.run`、无历史、无快照对比（`packages/web/src/pages/CaseDetailPage.vue`） | 补 AI 操作 + 历史/快照对比 |
| 文案 | `姊妹系统`、`台账`、`bad case`、`variant_key`、`L1/L2/L3`、`Embedding` 等（`packages/web/src/locales/zh-CN.ts`、`LandingPage.vue`） | 统一术语 + 自动化守卫 |

## 2. Goals / Non-Goals

**Goals**

- AI 产出的修复建议、建议合并与推送状态成为一等数据，前端可直接消费。
- 工作台以「待确认归因 → 建议合并 → 推送生成规则 → 发布回写」为主路径，人工只做确认/驳回/编辑。
- 已关闭问题复发时复用原 Case，保留历史、递增复发计数、避免重复簇与重复治理。
- 视觉与交互和 QueryJudge 同源：圆角、青蓝强调色、冷灰画布、56/220 壳层、共享组件。
- Demo 无外部依赖即可演示完整簇级归因与推送。
- 中文文案有明确词汇表与自动化守卫。

**Non-Goals**

- 不引入新的 AI 模型、向量库、队列或调度器；复用现有 `CASE_ATTRIBUTION` 与 LLM Provider。
- 不自动合并簇；建议合并始终需要人工或显式 API。
- 不让 CaseLoop 生成规则；规则生成仍归 RulePilot。
- 不重写 QueryJudge、RulePilot、TrafficLab；跨项目仅新增一个 handoff 接收契约。
- 不迁移历史 `audit_logs` 中的 recommendation 到新列；历史保留在审计。
- 不改变 Case 状态机、簇状态机、`query_hash` 算法或入池契约的核心字段。

## 3. Decisions

### D1. AI 优先的信息架构与复核状态

新增两个正交概念：

- **AI 建议（proposal）**：簇上存在 `root_cause_category` 但 `status = "open"`，表示 AI 已给出根因/建议，等待人工确认。
- **已确认（confirmed）**：`status` 进入 `attributed` 及之后，表示人工已接受根因。

导航分组（桌面侧栏，顺序固定）：

| 分组 | 条目 | 路由 |
| :--- | :--- | :--- |
| 运行 | 总览 | `/dashboard` |
| 运行 | AI 问题簇（带待确认数量徽标） | `/clusters` |
| 运行 | 明细问题 | `/cases` |
| 资产 | 上报问题 | `/report` |
| 资产 | 搜索连接器 | `/admin/connectors` |
| AI | AI 模型服务 | `/admin/llm-providers` |
| 设置 | 外部集成 | `/admin/integrations` |
| 设置 | 成员管理 | `/admin/members` |
| 设置 | 访问令牌 | `/admin/tokens` |
| 设置 | 信任策略 | `/admin/trust` |
| 设置 | 审计日志 | `/admin/audit` |

- 「明细问题」保留完整台账能力，但不再是默认落点；`/dashboard` 主区先给 AI 注意力队列。
- 只读成员（`viewer`）能看到全部 AI 建议与推送状态，但隐藏运行、确认、驳回、合并、推送按钮。
- 现有路由全部保留，仅新增可选的查询参数（`/clusters?attention=...`），不新增页面级路由。

### D2. 结构化存储与读模型

**`problem_clusters` 新增列（迁移 A）**

| 列 | 类型 | 约束 |
| :--- | :--- | :--- |
| `recommendation` | `TEXT` | 可空；1–2,000 字符；AI 或人工填写的修复建议 |
| `suggested_merge_cluster_ids_json` | `TEXT` | 可空；JSON 字符串数组，≤10 个 `clu_*`；去重、排除自身 |

- 不新增 `attribution_source` / `attribution_updated_at`：`status` + `root_cause_category` 足以表达「待确认」，审计与 `updated_at` 足以追溯。
- 写入时机：L3 成功时与 title/category/summary/confidence 同一 `UPDATE`；人工 `PATCH` 可覆盖或置空；驳回时随根因一起清空，旧值保留在 `audit_logs`。
- 有效性维护：合并、拆分、关闭簇时，在同一事务内清理其他簇建议数组中指向被关闭簇的 id；读取时再做**惰性校验**（本租户、存在、非 `closed`、非自身），失效 ID 静默丢弃，不报错、不改库。这样 `attention=merge_suggestion` 的 SQL 非空判断与最终结果保持一致。
- `ClusterDto` 追加：

```json
{
  "recommendation": "补充品牌英文缩写到中文型号的同义词映射",
  "suggested_merge_cluster_ids": ["clu_02"],
  "suggested_merge_clusters": [
    {
      "cluster_id": "clu_02",
      "title": "品牌英文缩写与中文型号未互通",
      "status": "open",
      "affected_pv": 320,
      "case_count": 4
    }
  ],
  "last_handoff": {
    "handoff_id": "hnd_01",
    "status": "sent",
    "workbench_url": "https://rulepilot.example/workbench",
    "created_at": "2026-12-13T06:00:00Z"
  }
}
```

- `last_handoff` 为最近一次推送；无记录为 `null`。列表与详情返回同一结构（≤10 个建议），UI 自行截断展示；列表查询使用一次批量查询避免 N+1。
- `PATCH /v1/clusters/:id` 新增可空字段 `recommendation`、`suggested_merge_cluster_ids`；后者必须是本租户存在且非 `closed` 的簇，否则 `422 invalid_params`。
- 合并/拆分导致簇关闭时清理其他簇中的失效建议；重聚类不改变簇 id，无需清理。

### D3. AI 注意力队列与强制归因

**治理总览新增字段（向后兼容）**

| 字段 | 语义 |
| :--- | :--- |
| `pending_attribution_clusters` | `status = "open"` 且 `root_cause_category IS NOT NULL` |
| `merge_suggestion_clusters` | 至少一个有效建议且 `status <> "closed"` |
| `handoff_sent_clusters` | 最近 handoff 为 `sent` 且 `linked_ruleset_version IS NULL` |

**簇列表 `attention` 过滤**

- `attention=pending_attribution`、`merge_suggestion`、`handoff_sent`，可逗号组合；与现有 status/root_cause/signal/source/assignee/q 过滤取交集。
- `merge_suggestion` 在 SQL 层只做「JSON 数组非空」粗筛，最终有效性在序列化时校验；避免 SQLite JSON1 依赖。
- 默认排序仍为 `affected_pv DESC`；`attention` 不改变排序。

**强制归因**

- 新增动作 `cluster.runAttribution`（`POST /v1/clusters/:cluster_id/attribution`），权限 `tenant_admin` / `member`，viewer 拒绝。
- 行为：`closed` 簇返回 `409 invalid_transition`；队列存在时发送一条 `{ kind: "cluster", clusterId, tenantId }`，返回 `202 { enqueued: true }`；队列缺失返回 `200 { enqueued: false }`，簇保持不变。
- 复用 `maybeEnqueueClusterAttribution` 并新增 `force` 选项：`force` 时跳过 `status === "open"` 与 `caseCount === 1 || === threshold` 判断，只保留 `closed` 拒绝。
- `recluster` 保持原有语义（移动成员 + 重算质心），不再承担「重跑 AI」职责；UI 的「重跑 AI 归因」改为调用新动作。
- 消费者成功/失败语义不变；失败写 `cluster.attribution_failed`，不写半成品。

### D4. RulePilot 一键 handoff

**动作与路由**

- 动作 `cluster.pushToRulePilot`，`POST /v1/clusters/:cluster_id/push`，权限 `tenant_admin` / `member`。
- 入参：`cluster_id`；可选 Header `Idempotency-Key`（1–128 字符）。响应：

```json
{
  "handoff_id": "hnd_01",
  "cluster_id": "clu_01",
  "status": "sent",
  "upstream_status": 202,
  "workbench_url": "https://rulepilot.example/workbench?handoff=hnd_01"
}
```

**出站协议（新增契约）**

- 目标：`<sister_links.endpoint>/v1/webhooks/caseloop`（`type='rulepilot'` 且 `enabled=1` 的第一条；endpoint 必填）。
- Header：
  - `content-type: application/json`
  - `x-searchlab-event: cluster.handoff`
  - `x-searchlab-delivery-id: <handoff_id>`
  - `x-searchlab-signature: sha256=<hex(HMAC_SHA256(secret, raw_body))>`
  - `x-searchlab-trace-id`：沿用请求 Header，缺省不生成。
- Body：`GET /v1/clusters/:id` 的契约上下文 + 建议 + 请求人：

```json
{
  "event": "cluster.handoff",
  "handoff_id": "hnd_01",
  "cluster": {
    "cluster_id": "clu_01",
    "title": "品牌英文缩写与中文型号未互通导致召回不足",
    "status": "attributed",
    "signal_bucket": "low_relevance",
    "root_cause_category": "synonym",
    "root_cause_summary": "用户搜 iphone16pro 时主词未扩展至苹果16 Pro，导致配件排前",
    "affected_pv": 1820,
    "case_count": 14,
    "representative_queries": [],
    "linked_ruleset_version": null,
    "linked_experiment_id": null
  },
  "recommendation": "补充品牌英文缩写到中文型号的同义词映射",
  "suggested_merge_cluster_ids": ["clu_02"],
  "requested_by": "usr_01",
  "requested_at": "2026-12-13T06:00:00Z"
}
```

- 超时 5,000ms；不自动重试；不阻塞 CaseLoop 本地事务。
- 接收端语义（RulePilot 侧待实现）：验签 → `delivery_id` 幂等 → 以 `cluster.cluster_id` 拉取/复用上下文 → 生成规则草稿 → 返回 `202 { accepted: true, workbench_url? }`。
- 跨项目依赖：本变更只交付 CaseLoop 发送端；主控需先更新 `CONTRACTS.md` §3.3 的 `cluster.handoff`，再并行派发 RulePilot 接收端。CaseLoop 在链接未配置或接收端 404 时按失败处理，不阻塞其他功能。

**投递记录（迁移 A）**

`cluster_handoffs`：

| 列 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` | `hnd_*` |
| `tenant_id` | `TEXT NOT NULL` | 租户隔离 |
| `cluster_id` | `TEXT NOT NULL` | 被推送簇 |
| `provider` | `TEXT NOT NULL` | 目前仅 `rulepilot` |
| `idempotency_key` | `TEXT NOT NULL` | 客户端 Header 或服务端生成的 UUID |
| `delivery_id` | `TEXT NOT NULL` | 出站 `x-searchlab-delivery-id` |
| `status` | `TEXT NOT NULL` | `sent` / `failed` |
| `request_hash` | `TEXT NOT NULL` | 原始 body SHA-256 |
| `upstream_status` | `INTEGER` | 上游 HTTP 状态 |
| `workbench_url` | `TEXT` | 上游返回的入口 |
| `error_code` | `TEXT` | 失败码（`upstream_error` / `timeout` / `invalid_response`） |
| `requested_by` | `TEXT` | 触发用户 |
| `created_at` | `INTEGER NOT NULL` | Unix 秒 |
| `updated_at` | `INTEGER NOT NULL` | Unix 秒 |

- 唯一键 `(tenant_id, idempotency_key)`；同一 key 的 `handoff_id`/`delivery_id` 固定不变。
- 同一个 key 的已有记录为 `sent` 时直接返回，不再外呼；为 `failed` 时允许再次尝试并复用同一 `delivery_id`，由接收端按 `delivery_id` 去重，覆盖「上游已接受但本地写入前崩溃」的模糊窗口。
- 外呼前先构造 body，完成外呼后一次写入 `sent`/`failed`；请求进程崩溃则不留脏记录，显式重试复用同一 key 时仍使用同一 `delivery_id`。
- 失败响应：`502 upstream_error`（上游非 2xx、超时、非法 JSON）；`409 integration_not_configured`（无链接/endpoint/密钥）；`503 encryption_not_configured`（`CREDENTIAL_KEY` 缺失）。失败时簇状态、关联字段均不改变。
- 成功响应：`202`；`last_handoff.status = "sent"`。RulePilot 后续 `ruleset.published` 仍走现有 Webhook 把簇推进 `fixing` 并写入 `linked_ruleset_version`。

### D5. 已关闭问题复发重开（L1）

**触发条件（全部满足）**

1. 同 `tenant_id`、同 `query_hash`；
2. 不存在 `status <> 'closed'` 的 Case（`reopened` 属于未关闭，正常合并）；
3. 存在至少一个 `status = 'closed'` 的 Case。

**选择与合并**

- 选择 `updated_at DESC, id DESC` 的最近关闭 Case；其余历史关闭 Case 不合并、不删除。
- 原子更新：

```sql
UPDATE cases
SET status = 'reopened',
    recurrence_count = recurrence_count + 1,
    affected_pv = affected_pv + :pv,
    occurrence_count = occurrence_count + 1,
    severity = :maxSeverity,
    symptom_tags_json = :mergedTags,
    reasons_json = :mergedReasons,
    title = COALESCE(title, :title),
    description = COALESCE(description, :description),
    experiment_id = COALESCE(experiment_id, :experimentId),
    variant_key = COALESCE(variant_key, :variantKey),
    source_round_id = COALESCE(source_round_id, :roundId),
    cluster_id = CASE
      WHEN cluster_id IN (SELECT id FROM problem_clusters WHERE status = 'closed')
      THEN NULL ELSE cluster_id END,
    updated_at = :now
WHERE id = :candidateId AND status = 'closed'
```

- `UPDATE` 影响 0 行说明并发重开已发生：重新读取未关闭 Case 并走普通 L1 合并；仍无则插入新 Case。
- `severity` 取 `low < medium < high < critical` 最大值；tags/reasons 并集去重，各 ≤50 条；`source`、`signal_type` 按现有 L1 规则保留首次值/冲突收敛为 `other`。
- 写两条 `case_events`：`kind="transition"`（`closed → reopened`）与 `kind="evidence"`（`payload.type="ingest_reopen"`，含本次 PV/来源/批次）；写 `audit_logs(action="case.reopen", actor=system)`，detail 含原 `closed` 时间与触发 `query_hash`。
- 若原簇已关闭：置空 `cluster_id`，提交后调用现有 L2 归簇，让复发问题进入活跃簇或新建簇；`clusterIds` 响应包含新簇。若原簇活跃：保留并 `recomputeCluster`。
- 不复用 `transitionCaseCore` 的权限/审计路径，避免 system actor 绕过 `allowed_transitions` 语义；直接复用其状态机常量与复发计数规则。

**入口一致性**

| 入口 | 行为 |
| :--- | :--- |
| `POST /v1/ingest/badcases` | 重开并合并，响应 `{ ingested, deduplicated, cluster_ids, reopened }` |
| `POST /v1/cases/import` | 同 Ingest；`reopened` 计入统计 |
| QJ `qj.sync` / `round.completed` | 走 Ingest core，自动获得重开 |
| `case.create` | 未关闭 Case 不存在但存在关闭 Case 时重开并合并；返回原 `id` + `deduped: true` |

- `reopened` 为**新增可选字段**，不改变既有 `ingested/deduplicated/cluster_ids` 语义；旧客户端忽略即可。
- 同批多个同 `query_hash` 项先按现有规则聚合为一个 group，只重开一次。
- 现有测试中「closed 不合并、新建 Case」断言需要反转为「重开同一 Case」，并新增并发、簇解绑、审计断言。

### D6. 设计令牌与明暗主题

`packages/web/src/ui/tokens.css` 目标值：

| Token | Light | Dark |
| :--- | :--- | :--- |
| `--bg` | `#F7F8FA` | `#0B0D11` |
| `--surface` | `#FFFFFF` | `#12151B` |
| `--surface-raised` | `#F1F3F6` | `#191D26` |
| `--surface-hover` | `#E8ECF2` | `#222733` |
| `--line` | `#E2E6EC` | `#242936` |
| `--line-strong` | `#CBD2DC` | `#343B4D` |
| `--text` | `#0F172A` | `#F8FAFC` |
| `--text-muted` | `#475569` | `#94A3B8` |
| `--text-faint` | `#5D6B7E` | `#8896AB` |
| `--accent` | `#0E7490` | `#22D3EE` |
| `--accent-strong` | `#155E75` | `#67E8F9` |
| `--accent-on-tint` | `#155E75` | `#67E8F9` |
| `--accent-fill` | `#0E7490` | `#22D3EE` |
| `--accent-fill-hover` | `#155E75` | `#67E8F9` |
| `--accent-fill-active` | `#164E63` | `#A5F3FC` |
| `--on-accent` | `#FFFFFF` | `#0B0D11` |
| `--accent-soft` | `rgba(14, 116, 144, 0.08)` | `rgba(34, 211, 238, 0.14)` |
| `--focus` | `#0E7490` | `#22D3EE` |
| `--radius-xs` | `4px` | 同左 |
| `--radius-sm` | `6px` | 同左 |
| `--radius-md` | `8px` | 同左 |
| `--radius` | `6px` | 同左 |
| `--radius-lg` | `8px`（兼容别名） | 同左 |
| `--radius-full` | `9999px` | 同左 |

壳层尺寸：

| Token | 值 |
| :--- | :--- |
| `--shell-header` | `56px` |
| `--shell-header-phone` | `48px` |
| `--shell-aside` | `220px` |
| `--nav-item-height` | `36px` |
| `--page-pad` | `24px`（≤959px `16px`，≤639px `12px`） |
| `--tap-min` | `36px` |
| `--tap-primary` | `40px` |

**对比度（实测 WCAG 2.1）**

- `#0E7490` on `#FFFFFF` = 5.36:1；on `#F7F8FA` = 5.04:1。
- `#0F172A` on `#F7F8FA` = 16.80:1；`#475569` on `#F7F8FA` = 7.13:1。
- `#22D3EE` on `#0B0D11` = 10.76:1；`#F8FAFC` on `#0B0D11` = 18.59:1；`#94A3B8` on `#0B0D11` = 7.58:1。
- 正文 ≥4.5:1；大字号/图标/边框 ≥3:1。按钮使用 `--accent-fill` + `--on-accent`，不直接在白底上叠亮青。

- `compat.css` 继续把 `--fg`、`--fg-muted`、`--border`、`--bg-subtle` 等旧别名映射到新令牌；页面不直接写死颜色。
- `base.css` 增加 `body` 字号/行高（14px/1.5）与 `::selection` 使用 `--accent-soft`；不改变业务排版。
- 删除旧蓝 `#0267FE`、`#68A8FD`、`#FAFAF7`、`#09090B` 与 0 圆角；保留 `--shadow-card` 轻投影。

### D7. 应用壳层

**顶栏（56px，手机 48px）**

- 左：`BrandLockup`（几何标记 + `CaseLoop` 字标，可点击回 `/dashboard`）。
- 右：主操作 `AppButton`「上报问题」→ `/report`；主题切换；令牌入口（图标 + 「令牌」，→ `/admin/tokens`，仅 `tenant_admin/member`）；用户菜单（姓名、租户、角色徽标、退出）。
- ≤959px：隐藏侧栏，显示菜单按钮；抽屉打开时 `aria-expanded="true"`、焦点圈定、ESC 关闭、点击遮罩关闭、路由变化自动关闭、body 滚动锁定。
- Demo 横幅保留在顶栏下方，使用 `--warning-soft`，不遮挡内容。

**侧栏（220px）**

- 分组标题使用 `--text-faint`、11px/600、字距 `0.08em`。
- 条目 36px 高、8px 圆角、图标 16px；激活态 `background: var(--accent-soft); color: var(--accent-on-tint); box-shadow: inset 2px 0 0 var(--accent);`。
- 「AI 问题簇」右侧显示待确认数量徽标（来自 dashboard summary；加载失败时隐藏，不阻塞导航）。
- `viewer` 隐藏 `/report` 与所有设置写入口；权限仍由 worker 强制。

### D8. 共享组件契约

| 组件 | 关键 Props / 行为 |
| :--- | :--- |
| `PageHeader` | `title`、`description?`、`breadcrumbs?`、`actions` slot、`meta` slot；移动端 actions 换行 |
| `FilterBar` | `search`（v-model）、`activeCount`、`loading`；默认插槽放筛选控件；`reset` 事件；≤639px 折叠为「筛选」抽屉 |
| `DataTable` | `columns`、`rows`、`rowKey`、`loading`、`error?`、`emptyTitle/Description`、`selectable`、`selected`；`row-click`、`update:selected`、`retry`；内置 `AppSkeleton` / `EmptyState` / `ErrorState` |
| `AppButton` | `variant: primary/secondary/ghost/danger/danger-ghost`、`size: sm/md`、`loading`、`disabled`、`type`；`danger-ghost` 为透明底 + `--danger` 文本 + hover `--danger-soft` |
| `EmptyState` | `title`、`description?`、`icon?`、`actions` slot |
| `ErrorState` | `title`、`message?`、`retryLabel`；`retry` 事件；`role="alert"` |
| `AppSkeleton` | `rows`、`variant: table/card/text`；`aria-hidden="true"` |
| `BrandLockup` | `compact?`；纯展示，链接由父级包裹 |

**状态机（DataTable）**

```text
loading → skeleton（不渲染空态）
error   → ErrorState（保留列头，允许重试）
rows=0  → EmptyState（不渲染 skeleton）
rows>0  → table（桌面）/ cards（≤639px）
```

- 加载与空态互斥由 `resolveTableState({ loading, error, rowCount })` 纯函数决定，单测覆盖。
- 手机卡片模式：每行渲染为 `article`，列名作为 `dt`，值作为 `dd`；保留行点击与选择。
- 无新增测试依赖：交互逻辑下沉到 `packages/web/src/utils/ui.ts` 纯函数，SFC 结构用文件内容契约测试守护。

**迁移策略**

- 新增 `AppButton`，全量页面从 `UiButton` 迁移后删除 `UiButton.vue`；`UiTable` 由 `DataTable` 替换后删除。
- 保留 `UiCard`、`UiBadge`、`UiInput`、`UiDiff`、`UiTimeline`，统一改用新令牌与 6px 圆角。
- 不新建 UI 库、不引入 Tailwind/组件框架。

### D9. 页面行为

**`/dashboard`**

- 顶部 `PageHeader`：标题「AI 治理总览」、副标题、主操作「上报问题」。
- AI 注意力条：三个计数卡（待确认归因 / AI 建议合并 / 已推送待发布），点击跳到 `/clusters?attention=...`。
- 主区：「待你确认的 AI 归因」列表（最多 5 条），每条显示簇标题、根因、置信度、建议摘要、受影响 PV、`查看并确认`；空态引导「运行 AI 归因」。
- 次区：「AI 建议合并」对（最多 3 对），提供 `合并`（二次确认）与 `忽略本次建议`（仅前端隐藏，不写库）。
- 折叠区：原有指标分布、待验证列表、最近 Case；默认折叠在移动端。
- 加载：骨架；错误：`ErrorState` + 重试；无数据：计数 0 + 空态。

**`/clusters`**

- `PageHeader` + `FilterBar`（搜索、状态、根因、信号、来源、负责人、重置）。
- 分段标签：`待确认归因`（默认）、`AI 建议合并`、`全部簇`；对应 `attention` 参数。
- `DataTable` 列：选择、标题、状态、建议合并、修复建议摘要、根因、受影响 PV、问题数、负责人、关联、更新时间。
- 建议合并列渲染最多 2 个 chip + `+N`；点击 chip 打开目标簇详情。
- 多选合并保留二次确认；当选中项存在建议时，确认框展示建议关系。
- 手机端卡片化；`viewer` 隐藏选择与合并。

**`/clusters/:id`**

- `PageHeader`：标题、信号桶、状态、PV、问题数、负责人、关联徽标、返回。
- 主栏「AI 归因建议」：根因、置信度、摘要、`recommendation`、建议合并 chips（每个可 `查看` / `合并`）、证据引用、事件时间线。
- 操作：`确认归因`（→ attributed）、`驳回`（清空根因/置信度/建议，→ open，二次确认）、`重跑 AI 归因`（`cluster.runAttribution`）、`推送生成修复方案`（handoff）。
- 推送按钮状态：未配置链接时禁用并提示「请先在外部集成配置 RulePilot」；已推送显示最近时间/状态/入口；失败显示错误与重试。
- 人工编辑表单保留，新增 `修复建议` 文本域与 `建议合并簇` 多选；保存走 PATCH。
- 代表 Query、拆簇、关联、事件时间线保留；所有状态覆盖 loading/empty/error/403/viewer/无 LLM/无链接。

**`/cases`**

- `PageHeader` + `FilterBar`；保留导入抽屉、筛选、分页。
- 表格列默认精简：查询、状态、严重度、所属簇、负责人、更新时间；「查看详情」进入 `/cases/:id`。
- 顶部提示「需要批量治理请优先看 AI 问题簇」，提供返回 `/clusters` 的链接；不删除任何现有能力。

**`/cases/:id`**

- `PageHeader` + 状态/严重度/来源/所属簇/负责人/复发次数。
- 「AI 归因」卡：
  - 当前归因：类别、假设、置信度、来源（人工/AI）、时间。
  - 待确认建议：类别、假设、置信度、证据、`确认` / `驳回` 按钮。
  - `运行 AI 归因`：仅 `status = triaged` 可用；点击调用 `attribution.run`，显示 busy；`enqueued=false` 时提示「当前实例未配置异步队列，请人工填写或稍后重试」。
  - 历史：`attribution.list` 最近 5 条，状态徽标。
- 「归因结果对比」面板：
  - 取最近两条归因（当前/上一条），两列对比类别、置信度、假设、证据引用；变化字段高亮；只有一条时显示「首次归因，无历史对比」。
  - 取 `snapshot.list?caseId=` 最近两条快照，使用 `diffSummary` 渲染新增/移除/排名变化与总数；只有一条显示「首次快照」；无连接器显示「未配置搜索连接器」空态。
- 保留状态迁移、负责人/移簇、关联、时间线。
- 错误：`forbidden`、`not_found`、`invalid_transition`、`no_pending_attribution` 映射为可读文案；403 不泄露资源存在性。

**`/` 落地页**

- 顶栏：`BrandLockup`、主题切换、`进入控制台`。
- Hero：标题「让每个搜索问题，都被 AI 看见并闭环」；副标题不含内部架构词；主 CTA 按 `resolveLandingCta` 保持 demo/console/setup/login 四态。
- 可视化：AI 问题簇卡片（待确认归因、建议合并、推送状态）替代旧的巡检/回归叙事；保留 6 步闭环，但用业务语言。
- 交互：滚动进入使用轻量 reveal；尊重 `prefers-reduced-motion`；移动端单列。

### D10. Demo 端到端

**LLM fixture**

- 在现有 case 分支之前/之后新增簇级分支：`system.includes("根因归纳助手")`（覆盖完整提示词「电商搜索共性问题簇的根因归纳助手」）。
- 从 `user` 的 fenced JSON 读取 `cluster` 与 `cases`：
  - `title` 取 `cluster.title`，为空时按首个 query 生成。
  - `root_cause_category` 按关键词映射：耳机/帐篷/零结果/召回 → `recall`；大衣/同义词 → `synonym`；猫粮/排序 → `ranking`；空调/属性/数据 → `data`；前端/展示 → `frontend`；分词 → `tokenization`；其余 `other`。
  - `root_cause_summary`、`recommendation` 按类别返回固定中文句子。
  - `confidence`：`other` 68，其余 86。
  - `evidence_refs`：取前 3 个真实 `case:<caseId>` 与前 2 个 `snapshot:<snapshotId>`，无快照时只留 case。
  - `suggested_merge_cluster_ids`：默认 `[]`；Demo 的建议合并由种子数据提供，避免 fixture 猜测不存在的簇。
- 输出必须通过 `clusterAttributionSchema`；未知提示词仍返回 `{ok:true}`，不破坏现有 fallback 测试。
- 纯函数、无网络、同输入同输出。

**Demo 种子**

- 至少 4 个簇：
  - `demo-cluster-01`：`attributed`，有 `recommendation`，建议合并 `demo-cluster-03`。
  - `demo-cluster-02`：`fixing`，有 `linked_ruleset_version` 与 `recommendation`。
  - `demo-cluster-03`：`open`，已有 AI 根因/置信度/建议（待人工确认），建议合并 `demo-cluster-01`。
  - `demo-cluster-04`：`open`，无根因，成员 2–3 个，用于演示「运行 AI 归因」。
- 成员 Case 从现有 12 条 Demo Case 中选取，保持状态叙事不矛盾；重算 `affected_pv`/`case_count`。
- 新增 `sister_links(type='rulepilot')` 指向同源 Demo mock：`${baseUrl}/api/demo/rulepilot`，加密 secret；Demo 路由 `POST /api/demo/rulepilot/v1/webhooks/caseloop` 返回 `202 { accepted: true, workbench_url: "/demo/rulepilot" }`，仅在 demo 模式可用。
- Demo reset 先删除 `cluster_handoffs`、`sister_links`、簇与 Case，再按固定顺序重建；重复 reset 不产生重复行。
- 现有 `demo-fixtures.test.ts`、`demo-seed-cases.test.ts`、`demo-seed.test.ts`、`demo-routes.test.ts` 扩展簇级断言。

### D11. 术语与守卫

**词汇表**

| 禁用 | 统一为 |
| :--- | :--- |
| 姊妹系统 / 姊妹项目 | 外部系统 / 协同平台 |
| bad case / badcase / Bad Case / Case / 案件 / 台账 | 问题 / 问题详情 |
| variant_key / 实验分组字段名 | 实验分组 |
| query_hash | 查询指纹 |
| all_decisions | 全部实验结论 |
| L1 / L2 / L3 | 去重合并 / 自动聚合 / 根因归因（按语境） |
| Embedding | 向量聚类 / 向量模型 |
| triaged | 待归因 |
| reopened | 复发 |

- 允许保留：产品名 `CaseLoop`、`QueryJudge`、`RulePilot`、`TrafficLab`；代码标识、路由、action 名、API 示例（不在用户可见文案中）。
- 状态枚举的中文值：`new=新建`、`triaged=待归因`、`attributed=已归因`、`fixing=修复中`、`verified=已验证`、`closed=已关闭`、`reopened=复发`。
- `case.status.*`、`case.signalType.*` 等键名保持稳定，只改值。

**`terminology.test.ts`**

- 递归收集 `zh-CN` 导出对象的所有字符串值。
- 读取 `packages/web/src/**/*.vue`，剥离 `<script>`、`<style>`、HTML 注释与属性值，只扫描模板文本节点。
- 对每个字符串执行禁用词正则（大小写不敏感、词边界；`Case` 使用 `\bCase\b` 避免误伤 `CaseLoop`）。
- 失败信息包含文件、词、上下文片段；不做自动修复。
- 额外断言关键规范词存在：`问题簇`、`待归因`、`复发`、`查询指纹`、`实验分组`、`外部系统`。
- 该测试只守护文案，不替代 i18n key 解析测试。

### D12. 迁移与兼容

1. **迁移 A（单文件）**：`ALTER TABLE problem_clusters ADD recommendation text;`、`ADD suggested_merge_cluster_ids_json text;`；`CREATE TABLE cluster_handoffs (...)` 与索引；不重写表、不回填。
2. **Schema**：Drizzle `problemClusters` 增列；新增 `clusterHandoffs`；`pnpm --filter @caseloop/core db:generate` 生成，命名以 journal 下一序号为准；补充迁移测试（列存在、唯一键、默认 `[]` 读取）。
3. **API 兼容**：`ClusterDto` 新字段为附加字段；旧客户端忽略。`attention` 为可选参数，缺省行为不变。`PATCH` 新字段可选。
4. **Inbox/Outbox**：不新增队列；handoff 在请求内同步外呼。`webhook_deliveries` 不用于出站幂等，避免方向混淆。
5. **Demo**：新表在 reset 删除顺序中排在 `problem_clusters` 之前（FK 语义由应用保证，无真实 FK）。
6. **文档**：README 增加 AI 复核、handoff、复发重开与令牌说明；AGENTS.md 在实施完成后更新目录/命令/边界；本阶段不改。

## 4. Risks / Trade-offs

- **跨项目 handoff 依赖**：RulePilot 接收端尚未实现。缓解：CaseLoop 先交付发送端、投递记录与失败语义；未配置时禁用按钮；主控先更新 `CONTRACTS.md` 并并行派发。接收端 404 时按 `upstream_error` 处理，不影响本地治理。
- **同步外呼阻塞请求**：5s 超时可能拉长用户等待。缓解：按钮 loading + 超时上限；失败可重试；不自动重试避免重复生成。
- **复用关闭 Case 的风险**：复发可能覆盖历史上下文。缓解：只改状态/PV/计数/并集字段，不覆盖已有 title/description/experiment；保留 transition + evidence + audit；簇解绑后重新聚合。
- **并发重开**：两个 worker 同时处理同 query。缓解：条件 `UPDATE ... WHERE status='closed'`，失败方回退到普通合并或插入；写测试覆盖。
- **建议合并失效**：目标簇被合并/关闭后 ID 悬空。缓解：读取时惰性过滤；不自动合并；PATCH 时校验。
- **UI 令牌迁移范围大**：页面硬编码颜色/圆角可能遗漏。缓解：tokens 测试 + grep 旧色值 + 逐页视觉走查；`compat.css` 保留别名。
- **术语守卫误伤**：`CaseLoop`、代码示例、API 文档可能含禁用词。缓解：只扫描中文 locale 值与模板文本；`\bCase\b` 词边界；剥离 script/style/属性；失败信息可定位。
- **Demo fixture 猜测类别**：关键词映射不覆盖所有 query。缓解：只用于 Demo，返回 `other` 仍合法；真实归因仍走 LLM。
- **新增组件测试成本**：不引入 Vue Test Utils。缓解：状态机/分页/选择/移动断点逻辑下沉纯函数单测；SFC 结构用文件契约测试；页面行为用现有 API/工具函数测试。

## 5. Verification Strategy

- **契约测试**：`recommendation`/建议合并落库与读模型、`attention` 过滤、dashboard 计数、handoff 签名/幂等/失败、`reopened` 响应。
- **并发测试**：两次 Ingest 同时命中关闭 Case，只产生一个 `reopened` 与一条 transition 事件。
- **Demo 测试**：fixture 簇级 JSON 通过 Schema；seed 后存在待确认/未归因/建议合并；reset 幂等；demo mock handoff 返回 202。
- **UI 测试**：`resolveTableState`、移动断点、合并确认、`tokens.css` 精确值与对比度、`terminology.test.ts`。
- **类型/构建**：`pnpm -r test`、四个包 `typecheck`、`pnpm check:client-boundary`、`pnpm build:web`、`pnpm --filter @caseloop/core check:boundary`。
- **OpenSpec**：`openspec validate ux-ai-autopilot --strict`。
- **TDD**：每个可观察行为先写失败测试（Red），确认失败原因，再最小实现（Green），最后局部重构（Refactor）并复跑。
