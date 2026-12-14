# Tasks

> 实施纪律：每个 Batch 严格按 TDD（Red → Green → Refactor）推进。先写会失败的测试并确认失败原因，再写最小实现，最后局部重构并复跑。任何 Batch 未通过验证命令前不得勾选完成。

## Batch 1 — 基线与失败测试（Red）

### 1.1 基线冻结
- [x] 1.1.1 记录改动前基线：运行 `pnpm -r test`、`openspec validate ux-ai-autopilot --strict`，把文件/用例数与结果写入实施记录。
- [x] 1.1.2 记录 Web 基线：运行 `pnpm --filter web test`、`pnpm build:web`，确认当前令牌、路由与文案状态。

### 1.2 失败测试
- [x] 1.2.1 新增 `packages/core/test/demo-llm-fixture.test.ts`（或扩展 `demo-fixtures.test.ts`），断言簇级提示词返回通过 `clusterAttributionSchema` 的 JSON；确认当前因 `{ok:true}` 失败。
- [x] 1.2.2 扩展 `packages/worker/test/ingest-l1.test.ts` 与 `cases.test.ts`，把「closed 不合并、新建 Case」反转为「重开同一 Case」，断言 `reopened`、复发计数、事件与审计；确认失败。
- [x] 1.2.3 扩展 `packages/worker/test/cluster-attribution-consumer.test.ts`，断言 recommendation 与 suggestions 落库并可读；确认失败。
- [x] 1.2.4 新增 `packages/web/src/locales/terminology.test.ts`，覆盖禁用词与规范词；确认当前 locale/template 失败。
- [x] 1.2.5 新增 `packages/web/src/ui/tokens.test.ts` 与 `utils/ui.test.ts`，断言目标令牌、对比度、表格状态机与移动断点；确认失败。

## Batch 2 — Schema、结构化建议与读模型（Green）

### 2.1 迁移与 Schema
- [x] 2.1.1 在 `packages/core/src/db/schema.ts` 为 `problemClusters` 增加 `recommendation`、`suggestedMergeClusterIdsJson`，新增 `clusterHandoffs` 表与索引。
- [x] 2.1.2 运行 `pnpm --filter @caseloop/core db:generate` 生成迁移（编号以 journal 下一可用为准），补充 `cluster_handoffs` 唯一键 `(tenant_id, idempotency_key)`。
- [x] 2.1.3 扩展 `packages/core/test/migration-governance.test.ts` 或新增迁移测试，断言新列、新表、索引与默认读取 `[]`。

### 2.2 写入与读取
- [x] 2.2.1 更新 `packages/core/src/attribution/consumer.ts`：L3 成功时同事务写入 recommendation 与建议 JSON；失败不写半成品。
- [x] 2.2.2 更新 `packages/core/src/cluster/read.ts`：解析建议、惰性过滤失效/跨租户/关闭簇、解析最近 handoff，扩展 `ClusterDto`/`ClusterDetailDto`。
- [x] 2.2.3 更新 `packages/core/src/actions/cluster.ts`：`PATCH` 接受 `recommendation` 与 `suggested_merge_cluster_ids`（含 `null`），校验本租户、非自身、非关闭。
- [x] 2.2.4 更新驳回路径：清空根因、置信度、recommendation 与建议，审计保留旧值。
- [x] 2.2.5 在合并/拆分关闭簇时清理其他簇中的失效建议，保证 `attention=merge_suggestion` 与最终读取一致。
- [x] 2.2.6 复跑 `pnpm --filter @caseloop/core test && pnpm --filter worker test`。

## Batch 3 — 复发重开（Green）

### 3.1 L1 重开
- [x] 3.1.1 在 `packages/core/src/ingest/core.ts` 抽取 `reopenClosedCaseForHash`：条件 `UPDATE ... WHERE status='closed'`、PV/计数/并集合并、簇解绑、事件与审计。
- [x] 3.1.2 调整 Ingest 主流程：无未关闭 Case 时先尝试重开，失败回退普通合并或插入；响应增加 `reopened` 计数。
- [x] 3.1.3 更新 `packages/core/src/actions/case.ts` 的 `createCaseCore`：同 query 仅存在关闭 Case 时重开并合并，返回原 id + `deduped: true`。
- [x] 3.1.4 确保 Import、QJ sync、`round.completed` 复用 Ingest core；补充统计映射。
- [x] 3.1.5 重开后对关闭簇解绑并调用 L2；对活跃簇 `recomputeCluster`。
- [x] 3.1.6 并发测试：两个 worker 同时重开，只写一条 transition 与一条 evidence，不产生重复 Case。

## Batch 4 — 强制归因、注意力查询与 handoff（Green）

### 4.1 强制归因与注意力
- [x] 4.1.1 扩展 `maybeEnqueueClusterAttribution` 支持 `force`，跳过状态/阈值判断但拒绝 closed。
- [x] 4.1.2 新增 `cluster.runAttribution` 动作与 `POST /v1/clusters/:cluster_id/attribution`，返回 `{ enqueued }`；viewer 403。
- [x] 4.1.3 扩展 `GET /v1/clusters` 的 `attention` 过滤与 dashboard 三个计数；补 `dashboard.test.ts`、`clusters-api.test.ts`。
- [x] 4.1.4 更新 `packages/core/src/cluster/operations.ts`，确保 `recluster` 不再被 UI 当作「重跑 AI」。

### 4.2 Handoff
- [x] 4.2.1 新增 `packages/core/src/cluster/handoff.ts`：加载 RulePilot 链接、解密 secret、构造 payload、HMAC 签名、5s 超时、错误映射。
- [x] 4.2.2 新增 `cluster.pushToRulePilot` 动作与 `POST /v1/clusters/:cluster_id/push`，写 `cluster_handoffs`，支持 `Idempotency-Key`。
- [x] 4.2.3 失败语义：无链接/端点/密钥 → 409；`CREDENTIAL_KEY` 缺失 → 503；上游失败/超时 → 502 + failed 记录；本地簇不变。
- [x] 4.2.4 权限、审计与脱敏：不记录 secret、完整签名或跨租户数据。
- [x] 4.2.5 扩展 `@caseloop/api-client`、`cl` CLI（`cluster attribute` / `cluster push`）与 MCP 工具断言。
- [x] 4.2.6 复跑 `pnpm --filter worker test && pnpm --filter @caseloop/api-client test && pnpm --filter @caseloop/cli test && pnpm --filter @caseloop/mcp test`。

## Batch 5 — Web 令牌、壳层与共享组件（Green）

### 5.1 令牌与壳层
- [x] 5.1.1 更新 `packages/web/src/ui/tokens.css` 至 4/6/8px 圆角、青蓝 `#0E7490`/`#22D3EE`、画布 `#F7F8FA`/`#0B0D11` 与壳层尺寸。
- [x] 5.1.2 更新 `base.css` 与 `compat.css`：旧别名映射、正文 14px/1.5、选区与焦点环；清除旧蓝色与 0 圆角残留。
- [x] 5.1.3 新增 `BrandLockup.vue` 并重写 `AppLayout.vue`：56px 顶栏、主操作、主题切换、令牌入口、用户菜单、220px 分组侧栏、2px 激活线、移动抽屉。
- [x] 5.1.4 更新 `router.test.ts`/导航测试：分组顺序、AI 问题簇徽标、viewer 隐藏写入口、移动抽屉关闭行为。

### 5.2 共享组件
- [x] 5.2.1 新增 `PageHeader.vue`、`FilterBar.vue`、`AppButton.vue`、`EmptyState.vue`、`ErrorState.vue`、`AppSkeleton.vue`。
- [x] 5.2.2 新增 `DataTable.vue` 与 `utils/ui.ts` 的 `resolveTableState`、移动断点 helper；实现加载/错误/空态互斥与手机卡片。
- [x] 5.2.3 全量页面迁移 `UiButton → AppButton`、`UiTable → DataTable`，删除旧组件；保留 `UiCard`/`UiBadge`/`UiInput`/`UiDiff`/`UiTimeline` 并统一圆角。
- [x] 5.2.4 补纯函数测试：状态机、选择、分页、断点、按钮变体；SFC 结构用文件契约测试守护。
- [x] 5.2.5 复跑 `pnpm --filter web test`。

## Batch 6 — AI 优先页面、Case 详情与落地页（Green）

### 6.1 页面
- [x] 6.1.1 `/dashboard`：注意力条、待确认归因列表、建议合并对、折叠指标与最近问题；空/错/加载/只读状态。
- [x] 6.1.2 `/clusters`：三分段标签、attention 参数、建议合并列、多选合并确认、手机卡片。
- [x] 6.1.3 `/clusters/:id`：recommendation、建议 chips、确认/驳回/重跑/推送、handoff 状态、人工编辑字段。
- [x] 6.1.4 `/cases`：`PageHeader`/`FilterBar`/`DataTable` 迁移，保留导入、筛选与分页，增加返回 AI 问题簇入口。
- [x] 6.1.5 `/cases/:id`：运行 AI 归因、确认/驳回、历史对比、最近两条快照 diff、无 LLM/无连接器/403 状态。
- [x] 6.1.6 `/`：QueryJudge 风格顶栏、AI 问题簇预览、6 步闭环业务文案、`prefers-reduced-motion`、移动单列。
- [x] 6.1.7 管理页（连接器/模型/集成/成员/令牌/信任/审计）统一新令牌与共享组件，不改变业务行为。

### 6.2 页面验证
- [x] 6.2.1 扩展 `utils/dashboard.test.ts`、`utils/clusters.test.ts`、`utils/cases.test.ts` 覆盖注意力、建议合并、推送状态。
- [x] 6.2.2 扩展 `router.test.ts`、`landing-cta.test.ts` 与 locale 测试。
- [x] 6.2.3 运行 `pnpm --filter web test && pnpm build:web`。

## Batch 7 — 文案、Demo、文档与全量验收

### 7.1 文案收口
- [x] 7.1.1 重写 `locales/zh-CN.ts`：问题/问题簇/查询指纹/实验分组/待归因/复发/自动聚合/向量聚类/外部系统；删除禁用词。
- [x] 7.1.2 逐页清理 `.vue` 模板中的裸字段、内部架构词与旧品牌叙事；保留代码标识与产品名。
- [x] 7.1.3 运行 `terminology.test.ts`，确保禁用词为 0、规范词齐全。

### 7.2 Demo
- [x] 7.2.1 扩展 `demoLlmContent` 簇级分支：类别映射、summary、recommendation、真实 evidence refs、确定性输出。
- [x] 7.2.2 扩展 Demo 种子：4 个簇、待确认/未归因/建议合并、recommendation、演示 RulePilot 链接与 `cluster_handoffs` 清理顺序。
- [x] 7.2.3 新增 Demo mock `POST /api/demo/rulepilot/v1/webhooks/caseloop`，仅 demo 模式可用，返回 202 与 workbench URL。
- [x] 7.2.4 扩展 `demo-fixtures.test.ts`、`demo-seed*.test.ts`、`demo-routes.test.ts`、`demo-reset.test.ts`。
- [ ] 7.2.5 手动走查 Demo：待确认归因 → 确认 → 建议合并 → 推送 → 规则发布回写。

### 7.3 文档与全量验证
- [x] 7.3.1 更新 `README.md`：AI 复核流、handoff 契约、复发重开、Demo 与令牌说明。
- [x] 7.3.2 更新 `AGENTS.md`：新增目录/动作/路由/共享组件/命令与边界说明（仅实施阶段）。
- [x] 7.3.3 运行 `pnpm -r test`。
- [x] 7.3.4 运行 `pnpm --filter @caseloop/core typecheck && pnpm --filter worker typecheck && pnpm --filter @caseloop/server typecheck && pnpm --filter @caseloop/cli typecheck`。
- [x] 7.3.5 运行 `pnpm --filter @caseloop/core check:boundary && pnpm check:client-boundary && pnpm build:web`。
- [x] 7.3.6 运行 `openspec validate ux-ai-autopilot --strict`，并把真实日志写入回执。
- [x] 7.3.7 回执确认：`cluster.handoff` 口径已由主控同步至 `CONTRACTS.md` §3.3，RulePilot 接收端由主控并行派发；CaseLoop 发送端在未配置时保持 Standalone。

## 实施记录

### 基线（改动前）
- `pnpm -r test`：worker 55 文件 / 394 用例通过；其余包全部通过；Action 目录 52 个。
- `pnpm --filter web test`：14 文件 / 66 用例通过。
- `pnpm build:web`：通过；旧令牌为蓝色 `#0267FE`、0 圆角、`#FAFAF7`/`#09090B` 画布。
- Demo：2 个簇；LLM fixture 簇级提示词返回 `{ok:true}`；`case.create` 对关闭问题新建重复 Case。

### 实施后（本次交付）
- 数据库：`0010_cold_guardian.sql`，新增 `problem_clusters.recommendation` / `suggested_merge_cluster_ids_json` 与 `cluster_handoffs`（3 索引，唯一键 `(tenant_id, idempotency_key)`）。
- 动作：54 个；新增 `cluster.runAttribution`、`cluster.pushToRulePilot`；REST 新增 `POST /v1/clusters/:id/attribution|push` 与 `attention` 过滤。
- 复发重开：`ingest/reopen.ts` 条件更新；Ingest/Import/QJ sync/`case.create` 复用；响应 `reopened` 可选。
- Demo：4 个簇（待确认/未归因/建议合并/已归因），演示 RulePilot 链接与本地 handoff mock；reset 幂等。
- Web：QJ 令牌（青蓝 + 4/6/8px + 冷灰画布）、56/220 壳层与抽屉、共享原语、AI 优先 dashboard/clusters、Case 详情 AI 与快照对比、术语守卫与对比度测试。
- 验证：`pnpm -r test`、`pnpm -r typecheck`、`pnpm build:web`、`pnpm check:client-boundary`、`openspec validate ux-ai-autopilot --strict` 全部通过（详见回执）。
- 7.2.5 浏览器手动走查未在本环境执行；Demo 归因/种子/reset/mock 已由自动化测试覆盖，建议上线前按清单人工走查一次。
