# CaseLoop 外部指标拉取（QJ / TL）设计

- 日期：2026-12-08
- 目标仓库：CaseLoop
- 状态：设计稿，供后续在 CaseLoop 新开对话实施
- 适用范围：把 QueryJudge（离线相关性）和 TrafficLab（在线实验）的指标**拉取并快照**到 CaseLoop，用于 case 分析、结单和 Agent 汇总
- 明确不做：共享包、共享用户体系、共享数据库、CL 本地重算 QJ/TL 指标

---

## 0. 开始前先看

当前 CaseLoop 工作区可能仍有上一轮「本地 UI/security 去共享包」的未提交改动（`packages/web/src/ui/tokens.css`、`packages/web/src/ui/theme/`、`packages/core/src/security/` 等）。

**开始本设计前先：**

1. `git status` 确认这些改动；
2. 提交或 stash，保证有一个干净的基线；
3. 再基于干净基线做本文的 schema / action / UI 改动。

不要重新引入 `@searchlab/*`、共享 repo 或 monorepo。三个产品保持独立部署、独立用户、独立数据库；跨产品只通过只读 API + service token 交互。

---

## 1. 背景与目标

三个产品的边界：

| 产品 | 负责 | 不负责 |
|---|---|---|
| QueryJudge | query library、query set、离线 round、NDCG/P@k/MRR、LLM/人工判定 | badcase 生命周期 |
| TrafficLab | 实验、分桶、在线指标、SRM、护栏、实验结论 | 离线相关性判定 |
| CaseLoop | badcase 生命周期、归因、修复、回归、复发 | 计算离线/在线指标 |

用户的核心诉求：

1. **CL 不计算指标**，只拉取 QJ/TL 已经算好的结果；
2. **CL 主动拉**，QJ/TL 不需要知道 CL 的存在；
3. **存快照**，不是只存外链；否则源数据变化后历史 case 的结单依据会丢失；
4. QJ/TL 可以互相拉数据做分析，也可以由一个外部 Agent 同时拉两边；都不需要共享运行时；
5. 三个产品私有化部署，**不做共享用户/租户/SSO**。

本设计只覆盖 CL 侧：

- 新增 TL 集成配置；
- 新增通用的「case ↔ 外部评估」关联表；
- 新增指标快照表；
- 新增手动/自动同步；
- 新增 case 详情展示和设置页；
- 保持现有 QJ 回归集成（`regressionRuns` / `qjIntegrations`）继续工作。

---

## 2. 现状（基于当前 main）

CaseLoop 当前已经包含 M6 回归/QJ 集成，相关代码：

| 能力 | 位置 |
|---|---|
| case 表/时间线 | `packages/core/src/db/schema.ts`（`cases`、`case_events`） |
| 回归执行记录 | `packages/core/src/db/schema.ts`（`regressionRuns`） |
| QJ 集成配置 | `packages/core/src/db/schema.ts`（`qjIntegrations`） |
| QJ 配置读写 | `packages/core/src/actions/qj-integration.ts` |
| QJ HTTP client | `packages/core/src/qj/client.ts` |
| 回归 consumer / QJ 轮询 | `packages/core/src/regression/consumer.ts` |
| 回归动作 | `packages/core/src/actions/regression.ts` |
| case 详情 QJ 回归卡 | `packages/web/src/pages/CaseDetailPage.vue` |
| QJ 设置页 | `packages/web/src/pages/admin/QjIntegrationPage.vue` |
| QJ 回归队列 | `packages/core/src/queues.ts`、`packages/worker/wrangler.toml` |

现状约束：

- `qjIntegrations` 存的是**回归用**配置：`baseUrl`、`projectId`、`token`、`judgingMode`、`llmConfigIds`，token 用 `CREDENTIAL_KEY` 加密。
- `regressionRuns.qjRoundId/qjStatus/qjMetrics` 只服务「回归验证」这一条流程，不适合当通用外部指标存储。
- 没有 TL 集成配置，没有通用 `case_external_refs` / `case_metric_snapshots`。
- `case.get` 返回 `latestRegressionRun`，case 详情已有回归卡；新的外部指标卡应作为独立区块，不替换回归卡。

本设计**复用**现有的 QJ 配置和 QJ client，不重写回归流程。

---

## 3. 核心决策

1. **Pull，不是 Push**：CL 调 QJ/TL 的只读 API；QJ/TL 不需要回调 CL。
2. **存快照**：每次同步存完整 payload + 归一化 summary；case 详情读本地快照，不在页面请求时实时打外部 API。
3. **只读 token**：QJ/TL 各用独立 service token；CL 不共享用户、不共享 session。
4. **同步 best-effort**：外部 API 失败不能阻塞 case 创建/流转；记录错误、保留旧快照、UI 显示 stale/error。
5. **一个 case 可以有多个外部关联**：多个 QJ round、多个 TL experiment 都允许；不要设计成单值字段。
6. **QJ 回归是特例，不是通用模型**：保留 `regressionRuns`；新的通用关联和快照独立建表，必要时可以把回归 round 挂到通用 ref 上。
7. **不做实时 webhook**：v1 用「手动同步 + 定时刷新 + 结单前同步」；webhook 以后再说。
8. **不改 QJ/TL**：QJ 已有 `/v1/rounds/:id/metrics`、`/progress`；TL 已有 `report.get`、`experiment.get`。若发现字段缺口，先做兼容性归一化，不要求对方改 API。

---

## 4. 数据模型

### 4.1 `tl_integrations`

TL 的 tenant 级只读连接配置，结构对齐 `qjIntegrations`。

```ts
export const tlIntegrations = sqliteTable("tl_integrations", {
  tenantId: text("tenant_id").primaryKey(),
  config: text("config").notNull(), // enc:v1 加密 JSON：{ baseUrl, token }
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
```

- `baseUrl`：TrafficLab 部署根地址，如 `https://tl.example.com`。
- `token`：`tl_` 开头的 read-only token（建议用 `viewer` 角色的 token）。
- 加密复用 `encryptCredential` / `decryptCredential`；缺失 `CREDENTIAL_KEY` 时 fail-closed。
- 读取 helper：`loadTlConfig(db, services, tenantId): Promise<TlConfig | null>`，语义对齐 `loadQjConfig`。

> QJ 继续用现有 `qjIntegrations`。如果后续希望 QJ 只读同步不依赖 `judgingMode/llmConfigIds`，再单独把 QJ 配置拆成 read-only + regression 两段；v1 不做。

### 4.2 `case_external_refs`

一条 case 关联一个外部评估对象。

```ts
export const caseExternalRefs = sqliteTable(
  "case_external_refs",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    caseId: text("case_id")
      .notNull()
      .references(() => cases.id),
    source: text("source", { enum: ["qj", "tl"] }).notNull(),
    kind: text("kind", { enum: ["qj_round", "tl_experiment"] }).notNull(),
    externalId: text("external_id").notNull(),
    label: text("label"), // 人读名称，如 "QJ 2026-12-07 回归轮"
    url: text("url"), // 源站深链，可为空
    metadata: text("metadata"), // JSON，源站 projectId / experiment id 等
    lastSyncedAt: integer("last_synced_at", { mode: "timestamp" }),
    lastSyncStatus: text("last_sync_status", {
      enum: ["never", "ok", "error"],
    })
      .notNull()
      .default("never"),
    lastSyncError: text("last_sync_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("case_external_refs_unique_idx").on(
      t.tenantId,
      t.caseId,
      t.source,
      t.kind,
      t.externalId,
    ),
    index("case_external_refs_sync_idx").on(t.tenantId, t.source, t.lastSyncedAt),
  ],
);
```

- 同一 case 可以有多条 QJ round / TL experiment。
- `metadata` 存归一化需要的上下文，例如 QJ `projectId`、TL `experimentId`/`variantKey`。
- `url` 由服务端拼：QJ `${baseUrl}/projects/${projectId}/rounds/${roundId}`；TL `${baseUrl}/experiments/${experimentId}`。不要信任用户传入的任意 URL。

### 4.3 `case_metric_snapshots`

每次成功/失败同步都留一条记录。

```ts
export const caseMetricSnapshots = sqliteTable(
  "case_metric_snapshots",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    caseId: text("case_id")
      .notNull()
      .references(() => cases.id),
    refId: text("ref_id")
      .notNull()
      .references(() => caseExternalRefs.id),
    source: text("source", { enum: ["qj", "tl"] }).notNull(),
    capturedAt: integer("captured_at", { mode: "timestamp" }).notNull(),
    status: text("status", { enum: ["ok", "error"] }).notNull(),
    dedupeKey: text("dedupe_key"), // 成功快照的去重键
    sourceVersion: text("source_version"), // 源站版本/更新时间，可空
    summary: text("summary"), // JSON，UI 用
    payload: text("payload"), // JSON，完整原始响应；失败时为空
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    summaryVersion: integer("summary_version").notNull().default(1),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("case_metric_snapshots_dedupe_idx").on(t.refId, t.dedupeKey),
    index("case_metric_snapshots_ref_time_idx").on(t.refId, t.capturedAt),
  ],
);
```

- `dedupeKey`：成功快照去重。QJ 用 `round.status + finishedAt/updatedAt`；TL 用 `report.generatedAt/updatedAt`；没有稳定版本时用 payload 的 SHA-256。重复同步只更新 ref 的 `lastSyncedAt`，不重复插入。
- `payload` 存完整响应，便于审计和后续 UI 扩展；D1 单行有大小限制，建议 **> 256 KiB 时只存 summary + 截断标记**，完整数据留在源站。
- 失败快照也插入（`status="error"`），`payload` 为空，只存 sanitized `errorCode/errorMessage`；这样 case 时间线可以解释「同步失败过」。
- 不建议把完整 payload 塞进 `case_events.payload`；事件只记 `{ type: "external_metrics", refId, snapshotId, source, summary }`。

### 4.4 case 时间线

复用现有 `case_events.kind = "evidence"`：

```json
{
  "type": "external_metrics",
  "source": "qj",
  "refId": "ref_...",
  "snapshotId": "snap_...",
  "summary": { "ndcg10": 0.82, "coverage": 0.96 }
}
```

失败时：

```json
{
  "type": "external_metrics_failed",
  "source": "tl",
  "refId": "ref_...",
  "errorCode": "unauthorized"
}
```

不新增 `case_events.kind`，避免迁移枚举。

---

## 5. 外部 API 合同

### 5.1 QueryJudge（只读）

CL 已有 `packages/core/src/qj/client.ts`，复用 `qjRequest` / `qjMetrics` / `qjProgress`，补充：

```ts
export async function qjRound(
  config: QjConfig,
  roundId: string,
  fetchFn: typeof fetch = fetch,
): Promise<unknown> {
  return qjRequest(config, "GET", `/rounds/${encodeURIComponent(roundId)}`, undefined, fetchFn);
}

export async function qjCompare(
  config: QjConfig,
  a: string,
  b: string,
  fetchFn: typeof fetch = fetch,
): Promise<unknown> {
  return qjRequest(config, "GET", `/rounds/${encodeURIComponent(a)}/compare/${encodeURIComponent(b)}`, undefined, fetchFn);
}
```

**v1 同步只用：**

- `GET /v1/rounds/:id/progress` → 状态
- `GET /v1/rounds/:id/metrics` → overall / by_category / by_query_type / coverage
- 可选 `?per_query=1` → per-query 明细；如果响应过大，只保留 bottom-N 低分 query 的摘要

注意：QJ 的 `qjMetrics` 当前返回 `unknown`；归一化函数必须对缺失字段容错，不能假定字段一定存在。

### 5.2 TrafficLab（只读）

新增 `packages/core/src/tl/client.ts`：

```ts
export interface TlConfig {
  baseUrl: string;
  token: string;
}

export class TlError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
    this.name = "TlError";
  }
}

export async function tlRequest<T = unknown>(
  config: TlConfig,
  action: string,
  input: unknown,
  fetchFn: typeof fetch = fetch,
): Promise<T> {
  const base = config.baseUrl.replace(/\/+$/, "");
  const response = await fetchFn(`${base}/api/actions/${action}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${config.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(input ?? {}),
    signal: AbortSignal.timeout(10_000),
  });
  // 错误映射同 QJ：读取 { error } / { error: { code } }，否则 http_<status>
  // 成功后解析 JSON；空 body 返回 undefined
}
```

**v1 同步只用：**

- `POST {tl}/api/actions/report.get`，body `{ experiment_id }` → 完整报告（含 `variants`、`srm`、`guardrails`、`conclusion`、`qj` 块）
- `POST {tl}/api/actions/experiment.get`，body `{ id }` → 实验状态/变体/层级元信息

不要调用 `report.refresh`（会触发 TL 写操作）；CL 只读 `report.get` 的 live payload。

### 5.3 认证

- QJ：`Authorization: Bearer qj_...`；建议专用 service 用户，最小读取权限。现有 QJ token 继承用户角色；优先用 `rater`/只读角色，若某些 metrics 路由要求 `project_manager`，再单独确认。
- TL：`Authorization: Bearer tl_...`；建议 `viewer` 角色的 token。`report.get` / `experiment.get` 是读权限，viewer 应可用。
- 两个 token 都只存密文；`get` action 只返回 `••••`。
- 连通性测试：
  - QJ：`GET /v1/auth/me` 或 `GET /v1/projects`
  - TL：`GET /api/auth/me`
  - 只返回 `{ ok, status }`，不回显 token。

### 5.4 超时、重试、SSRF

- 单请求 10s 超时（沿用现有 QJ client）。
- 网络错误/5xx 重试 2 次，指数退避；4xx 不重试。
- `baseUrl` 只允许 `http/https`；私有化部署可能用内网 HTTP，所以不强制 https，但必须：
  - 仅 `tenant_admin` 可配置；
  - 拒绝 `file:`、`ftp:` 等 scheme；
  - 默认不允许 302 跳转（`redirect: "manual"` 或 `follow` 后校验最终 URL）；
  - 可选租户级 allowlist（后续）。
- 错误信息脱敏：不记录 token、Authorization、完整响应体。

---

## 6. 同步流程

### 6.1 手动关联 + 同步

Case 详情页「外部指标」卡：

1. 用户选 source（QJ / TL），填外部 ID（QJ round id / TL experiment id），可选 label；
2. `case.linkExternal` 校验并插入 `case_external_refs`；
3. 立即调用 `case.syncExternal`（或投递 `CASE_SYNC` 队列）；
4. 成功后插 snapshot、更新 ref、追加 evidence；失败则更新 `lastSyncStatus=error`，保留旧快照。

### 6.2 上报 case 时自动同步

`case.create` 增加可选输入：

```ts
externalRefs?: Array<{
  source: "qj" | "tl";
  kind: "qj_round" | "tl_experiment";
  externalId: string;
  label?: string;
}>;
```

- 新 case：插入 case 后，逐个插入 ref，并投递 `CASE_SYNC`（`reason: "create"`）。
- 命中 dedupe 的已有 case：把 ref 挂到已有 case 上（唯一键冲突则跳过），追加 evidence，同样投递 sync。
- `POST /api/webhooks/report` body 透传 `externalRefs`；webhook 仍然只做 `case.create`，不阻塞等待外部 API。
- 没有队列绑定时：只落 ref，不自动同步；UI 显示「待同步」，由人工点同步。

### 6.3 定时刷新

- 新增 cron：`17,47 * * * *`（每 30 分钟）扫描：
  - case 未关闭（`status != 'closed'`）；
  - ref 的 `lastSyncedAt` 为空或早于 30 分钟；
  - 每个 ref 投递一条 `CASE_SYNC`，`reason: "scheduled"`。
- 限制单次扫描条数（如 200），避免一次性打爆外部 API。
- 已关闭 case 不再自动刷新；保留最后一次快照。

### 6.4 结单前同步

- 在 `case.transition` 目标为 `closed` 时，对 case 的所有 ref 投递 `reason: "close"` 的 sync。
- **不阻塞关闭**：外部 API 失败时仍允许关闭，但：
  - 如果当前没有成功快照，UI 在结单确认框提示「该 case 尚未同步到外部指标」；
  - 失败写入 evidence `external_metrics_failed`。
- 如果产品上要求「必须有最新快照才能结单」，再加一个 tenant 级开关；v1 默认 warn-only。

### 6.5 Agent

外部 Agent 不需要 CL 新增服务：

- 用同一套 QJ/TL 只读 API 拉数据；
- 通过现有 `case.create` / `case.transition` / `case.submitAttribution` 或新的 `case.addExternalNote` 写回分析；
- 如果 Agent 需要写外部指标，建议只写 `summary`/note，不伪造 snapshot；snapshot 由 CL 的同步逻辑产生。

---

## 7. 指标归一化（summary）

### 7.1 QJ summary

```ts
interface QjMetricSummary {
  roundStatus: string | null;
  ndcg10: number | null;
  precision10: number | null;
  mrr10: number | null;
  gradedQueries: number | null;
  coverage: {
    human: number | null;
    llm: number | null;
    arbitration: number | null;
  } | null;
  lowQueries: Array<{
    queryId: string;
    queryText: string | null;
    ndcg10: number | null;
  }>;
}
```

- 从 `overall.ndcg["10"]` / `overall.precision["10"]` / `overall.mrr["10"]` 读取；
- `coverage` 读取 QJ 返回的 coverage 字段；
- `lowQueries` 只在 `?per_query=1` 时取 bottom 5，避免 payload 膨胀。

### 7.2 TL summary

```ts
interface TlMetricSummary {
  experimentStatus: string | null;
  experimentName: string | null;
  primaryMetric: string | null;
  controlValue: number | null;
  bestVariant: string | null;
  relativeUplift: number | null;
  pValue: number | null;
  srmBreached: boolean | null;
  guardrailBreaches: Array<{ name: string; variant: string | null }>;
  conclusion: { type: string | null; text: string | null };
  qjBlock: unknown | null;
}
```

- 从 `report.get` 的 `variants` / `srm` / `guardrails` / `conclusion` / `qj` 读取；
- TL 字段是 snake_case；归一化层负责兼容；
- 不要假设 `qj` 块一定存在（TL 可能没配 QJ）。

### 7.3 版本

- `summaryVersion` 随归一化逻辑升级；UI 只读 summary，不直接依赖源站字段。
- 完整 `payload` 保留原始响应，便于以后重算 summary。

---

## 8. Actions 与权限

### 8.1 TL 集成

| Action | 权限 | 说明 |
|---|---|---|
| `tlIntegration.set` | tenant_admin | 保存 baseUrl + token（加密） |
| `tlIntegration.get` | tenant_admin | 返回 baseUrl + `••••` |
| `tlIntegration.delete` | tenant_admin | 删除配置 |
| `tlIntegration.test` | tenant_admin | 调 `/api/auth/me`，只返回 `{ ok, status }` |

### 8.2 外部关联

| Action | 权限 | 说明 |
|---|---|---|
| `case.linkExternal` | member/admin | `{ caseId, source, kind, externalId, label? }` |
| `case.unlinkExternal` | member/admin | `{ caseId, refId }`；是否删历史 snapshot 由产品决定（建议保留） |
| `case.listExternal` | 所有角色 | `{ caseId }` → refs + 最新 snapshot summary |
| `case.syncExternal` | member/admin | `{ caseId, refId? }`；无 refId 同步全部 |
| `case.listExternalSnapshots` | 所有角色 | `{ caseId, refId, cursor? }` 分页历史 |

- 全部走现有 `defineAction` + `registerAction`；`case.*` scope 自然覆盖。
- `case.syncExternal` 的 `trustDefault: "auto"`；它只读外部 API + 写 CL，不产生外部副作用。
- 跨租户统一 404，不泄漏 case/ref 是否存在。
- 建议新增 `case.externalCounts` 或 `case.list` 的轻量 `hasExternalMetrics`，如果列表页要 badge；v1 可以先不做列表 badge，只做详情。

### 8.3 `case.get` DTO

不要把所有 snapshot 塞进 `case.get`，避免详情响应过大。建议：

- `case.get` 增加 `externalRefsCount` / `latestExternalSyncAt` 两个轻量字段；
- 详情页另调 `case.listExternal` 拿完整 refs + latest summary；
- 时间线继续用 `case_events`。

### 8.4 队列

新增：

```ts
export interface CaseSyncQueueMessage {
  tenantId: string;
  caseId: string;
  refId?: string;
  reason: "create" | "manual" | "scheduled" | "close";
}
```

- `CASE_SYNC` producer/consumer；`wrangler.toml` 增加 binding/queue。
- consumer 调 `syncCaseExternalCore`；失败按队列重试策略，最终写 error snapshot + ref error。
- 如果 v1 不想加队列：`case.syncExternal` 同步执行，cron 直接执行；但定时刷新和结单同步会变慢、易超时。推荐一开始就加队列。

---

## 9. 同步核心

建议新增 `packages/core/src/external/sync.ts`：

```ts
export interface SyncDeps {
  db: Database;
  services: ActionServices;
  fetchFn: typeof fetch;
}

export async function syncExternalRefCore(
  deps: SyncDeps,
  tenantId: string,
  ref: typeof caseExternalRefs.$inferSelect,
): Promise<{ snapshotId: string; deduped: boolean }> { ... }

export async function syncCaseExternalCore(
  deps: SyncDeps,
  tenantId: string,
  caseId: string,
  refId?: string,
): Promise<Array<{ refId: string; snapshotId: string; deduped: boolean }>> { ... }
```

职责：

1. 读取 ref；校验 tenant/case；
2. 根据 source 加载 `qjIntegrations` / `tlIntegrations`（缺失 → error snapshot `integration_not_configured`）；
3. 调 QJ/TL；
4. 归一化 summary；
5. 计算 dedupeKey；
6. 插入/复用 snapshot；
7. 更新 ref 的 `lastSyncedAt/lastSyncStatus/lastSyncError`；
8. 追加 `case_events` evidence；
9. 返回结果，不抛业务错误（由 action 映射 HTTP）。

---

## 10. UI

### 10.1 Case 详情：外部指标卡

位置：`packages/web/src/pages/CaseDetailPage.vue`，放在现有「回归验证」卡之后或旁边。

内容：

- 标题「外部指标」+ source badge（QJ/TL）
- ref 列表：外部 ID、label、最近同步时间、状态（ok/error/stale/never）
- 每个 ref 的「同步」「删除」按钮
- 最新快照 summary tiles：
  - QJ：NDCG@10、P@10、MRR@10、coverage、低分 query 数
  - TL：主指标、best variant、relative uplift、p、SRM、guardrail、conclusion
- 「查看历史快照」展开列表
- 错误时显示 sanitized error code 和「重试」
- 外链：QJ round / TL experiment，`target="_blank" rel="noreferrer"`
- 空态：「尚未关联 QJ/TL 评估」

### 10.2 上报/创建 case

`packages/web/src/pages/ReportPage.vue`：

- 可选折叠区「关联外部评估」
- QJ round ID / TL experiment ID 两个输入（可留空）
- 提示：需要先在设置里配置 QJ/TL 集成
- 创建后跳到 case 详情，显示同步状态

### 10.3 设置页

新增 `packages/web/src/pages/admin/TlIntegrationPage.vue`，镜像 `QjIntegrationPage.vue`：

- baseUrl、token
- 测试连接
- 保存/删除
- token 只显示 `••••`

路由：`/admin/tl-integration`；导航只对 `tenant_admin` 显示；i18n 新增 `page.tlIntegration.*`。

### 10.4 Case 列表

可选：`case.list` 返回 `hasExternalMetrics` / `externalSyncStale`，列表显示 badge。v1 可先不做，避免列表查询变重。

### 10.5 时间线

`case_events` 的 `external_metrics` / `external_metrics_failed` 渲染为 timeline 条目，点击跳到 snapshot 详情或外链。

---

## 11. 安全

- TL token 用 `CREDENTIAL_KEY` 加密；缺失 key 时 `503 encryption_not_configured`。
- `get` / list 永不返回 token；只返回 `••••`。
- `baseUrl` 只允许 http/https；禁止 `file:`、`gopher:` 等；默认不跟随重定向。
- 仅 `tenant_admin` 能配置集成；普通 member 只能用已有配置。
- service token 最小权限：QJ 只读角色、TL `viewer`。
- 外部错误信息脱敏：不记录 Authorization、token、完整响应体；只存 code + 截断 message。
- snapshot payload 可能包含 query/商品信息，按 case 的租户隔离；跨租户 404。
- 如果后续要支持「Agent 写回」，给 Agent 单独 token + 最小 scope，不共享用户密码。

---

## 12. 测试

### 12.1 单元

- `tl/client.ts`：成功、401、404、超时、非 JSON、空 body。
- `external/summary.ts`：QJ/TL 正常、缺字段、null、数组为空。
- dedupeKey：同 payload 不重复插入；不同版本插入。
- URL 拼接：baseUrl 末尾斜杠、非法 scheme、重定向拒绝。

### 12.2 Worker 集成

- 创建 case 带 `externalRefs` → ref 落库 + 队列消息。
- `case.linkExternal` → `case.syncExternal` → snapshot + evidence。
- 重复 sync 同一 payload → 不新增 snapshot。
- 缺 QJ/TL 配置 → error snapshot + ref error；case 仍可用。
- 401/404/timeout → 对应 errorCode；不泄漏 token。
- 跨租户 case/ref → 404。
- 结单 transition → 投递 close sync；失败仍可关闭。
- cron 只选未关闭且 stale 的 ref；不重复投递。
- `case.get` 轻量字段正确；`case.listExternal` 返回 refs + latest summary。

### 12.3 UI

- 外部指标卡：空态、同步中、成功 summary、error、stale。
- 设置页：保存、测试、删除、token 掩码。
- 上报页：可选外部 ref，创建后跳转。
- i18n 键完整，无硬编码中文。

### 12.4 E2E（可选）

- mock QJ/TL HTTP server → 创建 case → sync → 详情展示 → close。
- 与真实 QJ/TL 的联调放在最后，不在 CI 里依赖外部服务。

---

## 13. 实施顺序（建议）

1. **Schema + migration**：`tl_integrations`、`case_external_refs`、`case_metric_snapshots`；DTO 类型；`wrangler` 队列/cron。
2. **TL client + config**：`tl/client.ts`、`tlIntegration.*` actions、设置页。
3. **QJ client 扩展**：`qjRound`、per-query metrics（可选）；复用 `qjMetrics/qjProgress`。
4. **同步核心**：`external/sync.ts`、summary 归一化、dedupe、evidence。
5. **Actions**：`case.linkExternal` / `unlink` / `list` / `sync` / `listExternalSnapshots`；`case.create`/webhook 的 `externalRefs`。
6. **队列 + cron**：`CASE_SYNC`、30 分钟刷新、结单 hook。
7. **UI**：case 详情外部指标卡、上报页可选关联、TL 设置页、时间线。
8. **测试 + 文档**：worker/UI 测试，README/action 文档。

每一步都可以独立 review；1–4 完成前不要动 UI。

---

## 14. 验收标准

- [ ] 可配置 QJ/TL 两个集成；token 加密、掩码、测试连接。
- [ ] case 可关联多个 QJ round / TL experiment。
- [ ] 手动同步、上报自动同步、30 分钟刷新、结单前同步都能工作。
- [ ] 每次同步有 snapshot；重复 payload 不重复插入。
- [ ] case 详情展示最新 summary + 历史，失败显示 error/stale 并可重试。
- [ ] 外部 API 失败不阻塞 case 创建/流转。
- [ ] 跨租户 404；token 不泄漏；URL 只允许 http/https。
- [ ] 现有 QJ 回归流程（`regressionRuns` / `qjIntegrations`）不受影响。
- [ ] 不引入共享包、共享用户、共享数据库。

---

## 15. 开放问题（实施前确认）

1. QJ service token 用哪个角色？`rater` 是否能读 `/v1/rounds/:id/metrics`？若不能，用 `project_manager` 还是新增只读 role？
2. TL `viewer` token 是否能调用 `report.get` / `experiment.get`？（按现有权限应该可以，联调确认。）
3. 结单时外部同步失败：warn-only 还是 tenant 级「必须最新快照」开关？本文默认 warn-only。
4. v1 是否直接上 `CASE_SYNC` 队列，还是先同步执行、后续再加队列？本文推荐队列。
5. snapshot 保留策略：永久保留、保留最近 N 条、还是 90 天？D1 成本与审计需求权衡。
6. 一个 case 是否需要区分「基线」和「验证」ref？QJ 回归已有 baseline/candidate；通用 ref 可加 `role: "baseline"|"candidate"|"related"`，v1 可先不加。
7. TL 多个 variant：v1 只存整体 report；是否需要在 case 详情按 variant 展示？建议后续加。
8. 是否要支持 QJ compare（round A vs round B）作为 case 证据？QJ API 已有，v1 可先不做。
9. 既有 `regression_runs.qj_round_id` 是否回填成 `case_external_refs`？建议做一次性 backfill，但不强制。
10. 外部 URL 是否要允许内网 IP/HTTP？私有化部署通常需要；仅 admin 可配置 + 禁止危险 scheme + 不跟随重定向。

---

## 16. 参考文件

- `packages/core/src/db/schema.ts`
- `packages/core/src/actions/case.ts`
- `packages/core/src/actions/qj-integration.ts`
- `packages/core/src/actions/regression.ts`
- `packages/core/src/qj/client.ts`
- `packages/core/src/regression/consumer.ts`
- `packages/core/src/queues.ts`
- `packages/core/src/runtime/services.ts`
- `packages/worker/src/env.ts`
- `packages/worker/wrangler.toml`
- `packages/web/src/pages/CaseDetailPage.vue`
- `packages/web/src/pages/ReportPage.vue`
- `packages/web/src/pages/admin/QjIntegrationPage.vue`
- `packages/web/src/api/actions.ts`
- `packages/web/src/locales/zh-CN.ts`
- `docs/backlog.md`（variant 标签相关缺口，与本设计独立）

---

## 17. 一句话总结

**CL 不碰指标计算，只做「关联 → 拉取 → 快照 → 展示」；QJ/TL 保持独立，用只读 service token 暴露数据；case 结单依据来自 CL 本地快照，而不是运行时实时请求。**
