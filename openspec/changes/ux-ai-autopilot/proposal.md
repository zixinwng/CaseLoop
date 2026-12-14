# Proposal

## Why

CaseLoop 已完成多源入池与问题簇聚合，但当前体验仍以「明细台账 + 手工复制」为中心：簇级 AI 产出的修复建议与建议合并只写入 `audit_logs`，前端拿不到；Demo 的 LLM fixture 不识别簇级归因提示词，端到端归因必然失败；已关闭问题再次命中时会新建重复 Case，而不是复发重开；工作台仍是旧蓝色零圆角视觉，与 QueryJudge 不一致；中文文案混用 bad case / Case / 台账、裸字段与内部架构词。结果是「AI 自动驾驶」无法闭环，人工复核成本高。本变更把 CaseLoop 收口为 **AI 问题簇优先、人工确认兜底** 的治理工作台。

## What Changes

### 1. AI 问题簇主流程（Backend）

- L3 簇级归因产出的 `recommendation` 与 `suggested_merge_cluster_ids` 结构化写入 `problem_clusters`，并通过簇列表/详情 DTO 输出；`audit_logs` 仅保留为追溯。
- 新增「待确认归因 / AI 建议合并 / 已推送」注意力查询与治理总览计数，簇列表支持对应筛选。
- 新增人工强制重跑簇级归因的动作/接口，不再依赖 `recluster` 的阈值副作用。
- 新增一键推送问题簇至 RulePilot 的 handoff 接口/动作：签名请求、投递记录、失败语义与 Standalone 降级，替代手动复制 JSON。
- 修复 L1 去重对已关闭问题的处理：同租户同 `query_hash` 且无未关闭 Case 时，将最近关闭的 Case 置为 `reopened` 并合并本次观察，覆盖 Ingest / Import / QJ 同步 / `case.create` 全部入口。

### 2. Demo 端到端

- 修复 `packages/core/src/demo/llm-fixture.ts`：识别簇级归因系统提示词并返回通过严格 Schema 的确定性 JSON（含修复建议与建议合并）。
- 扩充 Demo 种子：待确认归因簇、可强制重跑的未归因簇、有效的建议合并对、演示 RulePilot 链接与 handoff 回执，使 Demo 无需外部服务即可走通「归因 → 确认/合并 → 推送」。

### 3. UI 样式与工作台壳层

- `tokens.css` 升级为 QueryJudge 圆角体系（`4/6/8px`）与青蓝主题 `#0E7490`（Light）/ `#22D3EE`（Dark），冷灰画布 `#F7F8FA` / `#0B0D11`，明暗双主题满足 WCAG AA。
- 对齐 56px 顶栏（`BrandLockup` + 主操作 + 主题切换 + 令牌入口 + 用户菜单）、220px 分组侧边栏（运行 / 资产 / AI / 设置 + `inset 2px` 激活线）与移动端抽屉。
- 引入共享 `PageHeader`、`FilterBar`、`DataTable`（加载/空状态互斥、手机端卡片化）、`AppButton`（含 `danger-ghost`）、`EmptyState` / `ErrorState` / `AppSkeleton`。
- 导航与工作台以「AI 智能问题簇（待确认归因 / AI 建议合并 / 一键推送生成规则）」为主视角，明细问题退居次位。
- 补齐 `CaseDetailPage.vue` 的 AI 归因操作（运行、确认、驳回、历史）与归因结果/快照对比面板。
- `/` 落地页对齐 QueryJudge 的排版、留白与交互节奏。

### 4. 文案收口与守卫

- 统一中文术语：问题 / 问题簇 / 查询指纹 / 实验分组 / 待归因 / 复发 / 自动聚合 / 向量聚类 / 外部系统。
- 清理 `locales/zh-CN.ts` 与 `.vue` 中的「姊妹系统/姊妹项目」、混用词、裸字段与内部架构词。
- 新增 `packages/web/src/locales/terminology.test.ts` 自动化守卫，阻止回归。

## Capabilities

### New Capabilities

- `ai-cluster-autopilot`: 簇级修复建议与建议合并的结构化存储/读取、AI 注意力队列、强制归因、RulePilot 一键 handoff。
- `case-recurrence-reopen`: 已关闭问题再次命中时的复发重开与观察合并，覆盖全部入池入口。
- `workbench-experience`: QueryJudge 对齐的令牌/壳层/共享组件、AI 优先信息架构、Case 详情 AI 面板与落地页、术语守卫。
- `demo-experience`: Demo LLM fixture 与种子数据的簇级归因端到端体验。

### Modified Capabilities

无。基线 `openspec/specs/` 为叙述式文档，本变更以新增能力表达增量；归档时再与既有叙述合并。

## Impact

- **Database**: `problem_clusters` 新增 `recommendation`、`suggested_merge_cluster_ids_json`；新增 `cluster_handoffs` 投递记录表；新增显式 Drizzle 迁移（编号以当前 journal 下一可用为准）。
- **Core / Runtimes**: `cluster/attribution`、`attribution/consumer`、`cluster/read`、`actions/cluster`、`routes/clusters`、`ingest/core`、`actions/case`、`demo/llm-fixture`、`demo/seed-*`、`routes/demo`；Worker / Server 队列消费者复用现有 `CASE_ATTRIBUTION`。
- **API / Clients**: 新增 `POST /v1/clusters/:id/attribution`、`POST /v1/clusters/:id/push`、`PATCH` 新字段与列表 `attention` 过滤；`@caseloop/api-client`、`cl` CLI、`caseloop-mcp` 同步。
- **Web**: `tokens.css`、`base.css`、`compat.css`、`AppLayout.vue`、`LandingPage.vue`、`DashboardPage.vue`、`ClustersPage.vue`、`ClusterDetailPage.vue`、`CasesPage.vue`、`CaseDetailPage.vue`、`locales/zh-CN.ts`、`ui/*`、`utils/*`、`router.test.ts`。
- **Cross-project**: 新增 CaseLoop → RulePilot 的 `cluster.handoff` 出站契约；需主控同步更新 `CONTRACTS.md` §3.3 并派发 RulePilot 接收端。未配置链接时 CaseLoop 保持 Standalone 可用。
- **Docs / Tests**: 更新 README、AGENTS.md 与相关测试；本阶段仅交付 OpenSpec 文档，不修改业务源码、迁移或测试。
