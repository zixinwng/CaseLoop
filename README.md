<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="packages/web/src/assets/brand/logo-dark.svg" />
    <img src="packages/web/src/assets/brand/logo-light.svg" alt="CaseLoop" width="360" />
  </picture>
</p>

# CaseLoop · 搜索问题，从发现到修复，每一步都有下文

**多源搜索问题治理、AI 问题簇归因与跨项目闭环平台。**

[![CI](https://github.com/zixinwng/CaseLoop/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/zixinwng/CaseLoop/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
[![Online Demo](https://img.shields.io/badge/Online%20Demo-Live-2563EB)](https://caseloop.wangzixin1113.workers.dev)

CaseLoop 把散落在人工上报、QueryJudge 低分、线上异常信号、用户反馈与批量导入里的搜索问题收进同一套治理流，自动去重归簇并生成可核对的 AI 归因报告；人工确认后即可推进修复，并持续跟踪规则发布、线上验证与问题复发。

CaseLoop 只做「搜索问题治理、根因归因与闭环追踪」：**离线相关性评测归 QueryJudge，规则沙箱与回放归 RulePilot，线上 AB 验证归 TrafficLab**。跨项目协作通过加密链接与签名 Webhook 完成，不共享数据库主键。

---

## 如何快速开始

### 30 秒在线体验

打开 <https://caseloop.wangzixin1113.workers.dev>，无需注册即可体验完整闭环：

- 点击「免注册体验完整闭环」以管理员视角进入，或点击「以成员视角体验」
- 也可以手动登录：`demo-admin@caseloop.dev`（管理员）、`demo-member@caseloop.dev`（成员），密码均为 `demo2026`
- 演示环境预置了问题、问题簇、AI 模型 fixture 与本地 RulePilot 接收端，无需外部服务即可体验「AI 归因 → 人工确认 / 合并 → 推送」流程
- 演示数据每日重置，部分配置写操作会受到限制

### Docker 一行启动

前置：Docker。无需 Node、pnpm 或 Cloudflare 账号。

```bash
git clone https://github.com/zixinwng/CaseLoop.git && cd CaseLoop && docker build -t caseloop . && docker run -d --name caseloop -p 3000:3000 -v caseloop-data:/data -e CREDENTIAL_KEY="$(openssl rand -hex 32)" caseloop
```

打开 <http://localhost:3000>，**首个注册用户自动成为租户管理员**；此后公开注册关闭，改为管理员在「成员管理」中邀请。

- `/data` 是持久化卷，SQLite 数据库落在 `/data/caseloop.db`，容器重建不丢失数据
- `CREDENTIAL_KEY` 用于加密连接器、外部链接与模型凭证，请妥善保存；缺失时相关凭据写入会 fail-closed 拒绝
- 当前仓库未发布预构建镜像，以上从源码构建；已克隆仓库时可从 `docker build` 开始执行
- 其他部署方式（Node 22、Cloudflare Workers）见 [部署与运行指南](docs/quickstart.md)

### 第一次使用的 5 分钟路径

1. **看总览**：打开 `/dashboard`，先查看 AI 注意力队列——待确认归因、AI 建议合并与已推送待发布。
2. **确认归因**：进入「AI 问题簇」，查看根因分类、置信度、代表查询与修复建议；确认、驳回或重跑 AI。
3. **收敛边界**：处理 AI 建议合并（建议不会自动执行），必要时合并、拆分或重新聚类问题簇。
4. **推送修复**：在问题簇详情一键推送 RulePilot；演示环境会直接由本地 mock 接收并返回工作台入口。
5. **跟踪闭环**：规则发布与实验结论回写后查看验证 / 关闭状态；同一查询再次出现时会自动标记为复发并重开。

自部署实例首次打开会进入初始化页，创建第一个租户管理员账号后即可按以上路径操作。更细的步骤见 [部署与运行指南](docs/quickstart.md)。

---

## 为什么选择我们

### 搜索问题，不该散落在表格和聊天记录里

| 你现在的困境 | CaseLoop 怎么做 | 你会得到 |
| --- | --- | --- |
| **同一问题反复出现**：人工上报、低分结果和线上信号各说各话，重复记录挤占排查时间 | **先合并，再归簇**：同查询自动合并，相似问题按规则或向量归簇 | 一个查询只有一条有效问题记录；复发关联历史并自动重开 |
| **根因靠人逐条排查**：问题越来越多，代表查询、快照和现象分散，经验很难复用 | **一键获取 AI 归因报告**：按问题簇整理根因、置信度和修复建议 | 人工只负责确认、驳回或重跑，排查经验沉淀为可复用证据 |
| **修复之后没有下文**：规则发布、实验结论与原始问题分开记录，效果和复发都难追踪 | **让结果回到同一个问题簇**：推送、发布与验证状态持续回写 | 同一个问题从发现、归因到验证、关闭或复发都有连续记录 |

### 和现有做法相比

| 维度 | 表格 / 群聊 | 普通工单系统 | CaseLoop |
| --- | --- | --- | --- |
| **多源归集** | 手动复制汇总 | 按入口分散记录 | 人工、低分、线上信号、反馈与批量导入统一入池 |
| **重复问题** | 靠人翻记录 | 人工搜索查重 | 同查询自动合并，相似问题自动归簇 |
| **根因归因** | 依赖个人经验 | 逐条人工判断 | AI 报告 + 证据 + 人工确认 |
| **修复协同** | 消息中跟进 | 单系统状态流转 | 推送 RulePilot，发布与验证结果签名回写 |
| **复发追溯** | 难以关联历史 | 容易新建重复工单 | 同查询指纹触发复发并重开 |

CaseLoop 不是多一个工单入口，而是把聚合、归因、修复和验证放回同一条闭环。

### 为什么 AI 归因可以被检验

1. **证据可追溯**：AI 归因基于代表查询、搜索快照、现象标签与理由，结论可以回到问题明细逐条核对。
2. **人工确认**：AI 只提出根因、修复建议与相似簇建议，不直接定稿；根因可以确认、驳回或重跑，AI 建议合并不自动执行。
3. **降级可用**：没有配置 LLM、向量模型或搜索连接器时，问题入池、规则聚合与人工治理仍然可用，不阻塞核心流程。
4. **权限与审计**：写操作受角色、Token scope 与信任策略约束；状态变化、外部回写与关键治理动作全程留痕。

**AI 提建议 → 人做决定 → 全程留痕。** 同时，CaseLoop 保持 Standalone-First：不接 QueryJudge / RulePilot / TrafficLab 也能独立完成本地治理。

### 适用场景

- 搜索、推荐与电商场景的 Badcase 统一治理
- 把 QueryJudge 低分、线上异常、用户反馈和人工上报收敛到同一问题池
- 希望用 AI 加速根因定位，但必须保留人工判断与可追溯证据
- 修复需要跨规则、实验与运营团队协同，并持续跟踪发布与验证结果
- 希望数据自托管、模型服务可配置、平台开源可审计

---

## 产品能力全景

按用户价值组织，而不是按接口或模块罗列。

### 统一收口：让问题只有一个入口

- 支持人工上报、QueryJudge 低分同步、线上异常信号、用户反馈与 CSV / JSONL 批量导入 5 类来源。
- 批量导入支持预检与逐行错误提示，重复提交保持幂等，不重复累加影响面。
- 全平台统一查询指纹；同租户同查询自动合并影响 PV、出现次数、标签与理由。
- 已关闭问题再次命中时自动标记为复发并重开，Ingest、导入、QueryJudge 同步与手动创建行为一致。

### 自动收敛：把重复问题变成共性问题簇

- **L1 确定性去重**：同查询合并，零 AI 即可运行。
- **L2 规则或向量归簇**：按信号桶与类目 / 现象分组，规则相似度或 Embedding 质心自动归簇；无向量模型时自动回退规则模式。
- **L3 簇级 AI 归因**：新簇、达到阈值或人工强制运行，输出根因分类、置信度、修复建议与相似簇建议。
- **AI 注意力队列**：总览集中呈现待确认归因、AI 建议合并与已推送待发布；支持多选合并、拆分、重新聚类与人工调整。

### 证据化归因：一页看清为什么属于同一个根因

- 7 类技术根因：分词、同义词、召回、排序、数据、前端、其他。
- 每个问题簇包含影响 PV、问题数、代表查询、根因摘要、置信度、修复建议与证据引用。
- 支持搜索连接器抓取结果快照，并以最近两次快照对比辅助定位回归。
- 支持 Case 级归因与簇级归因；可配置归因 Playbook、LLM 模型服务（归因 / 向量 / 聚类）与连接器模板（通用 REST / Elasticsearch / Solr）。

### 修复与验证：让结果回到同一个问题簇

- 一键将问题簇上下文推送 RulePilot，投递带签名、幂等键与状态记录，失败不影响本地簇。
- RulePilot 规则发布 / 回滚后回写关联版本与状态；TrafficLab 仅对人工确认的发布或回滚结论更新验证状态。
- 支持负责人、规则版本与实验关联；问题在验证通过后关闭，后续再次命中会复发重开。
- 完整时间线记录状态变化、归因、快照、证据与外部回写。

### 人机分工：AI 处理重复工作，人负责关键决定

| 工作 | 系统先做 | 你来决定 |
| --- | --- | --- |
| 去重与归簇 | 同查询合并、规则或向量归簇 | 查看异常分组并调整 |
| 根因与建议 | 生成根因、置信度与修复建议 | 确认、驳回或重跑 AI |
| 合并与拆分 | 发现可能重复的问题簇 | 决定是否合并、拆分或重聚类 |
| 推送与验证 | 同步推送与外部回写状态 | 跟踪发布、验证与关闭 |

工作台以 AI 问题簇为主视角，支持待确认归因徽标、命令面板（`⌘K` / `Ctrl+K`）、明暗主题、移动端适配与只读成员视图；只读成员隐藏所有写入口。

### 嵌入工具链：不是又一个孤岛

- 同一套动作注册表驱动 Web、开放 API、CLI 与 MCP，权限、scope、信任策略与审计不会绕过命令层。
- Webhook 支持 QueryJudge 事件接入、RulePilot / TrafficLab 状态回写与幂等验签。
- 支持自托管部署，数据保存在自己的数据库中；开放的 REST / 动作 API、命令行 `cl` 与 `caseloop-mcp` 可按需接入现有研发流程。

---

## 如何融入研发流程

```text
QueryJudge 低分 / SearchGateway 线上信号 / 用户反馈 / 人工上报 / CSV·JSONL
                                │
                                ▼
                    CaseLoop 多源入池与 L1 去重
                                │
                                ▼
                  L2 自动归簇 → L3 AI 根因归因
                                │
                                ▼
              人工确认 / 合并 / 拆分 / 一键推送 RulePilot
                                │
                                ▼
             RulePilot 规则发布 → TrafficLab 线上实验验证
                                │
                                ▼
                状态回写 / 关闭 / 再次命中时复发重开
```

| 阶段 | 主责系统 | 与 CaseLoop 的协作 |
| --- | --- | --- |
| 发现与度量 | QueryJudge | 低分查询与现象标签通过同步接口或 `round.completed` Webhook 进入问题池 |
| 线上信号 | SearchGateway | 线上异常按契约进入多源入池 |
| 治理与归因 | CaseLoop | 去重、归簇、AI 归因、人工确认、合并拆分与闭环追踪 |
| 策略与修复 | RulePilot | 接收问题簇 handoff 生成规则；发布 / 回滚结果回写 CaseLoop |
| 线上验证 | TrafficLab | 实验结论回写验证 / 回滚状态，支持验证后自动关闭 |
| 自动化与 Agent | REST / CLI / MCP | 与 Web 共用同一动作层、权限与审计 |

详细的接口、Webhook 契约与 CLI / MCP 用法见 [接入与集成指南](docs/integration.md)。

---

## 部署与数据归属

| 能力 | 说明 |
| --- | --- |
| **部署形态** | Docker、Node 22 自部署（SQLite）、Cloudflare Workers（D1 + KV + Queues + 可选 Workers AI） |
| **数据归属** | 可完全自托管，业务数据保存在自己的 SQLite 或 D1 中；使用哪个模型服务由你配置 |
| **凭证安全** | 外部链接、连接器与模型凭证使用 AES-256-GCM 加密落库，接口响应恒脱敏；缺少 `CREDENTIAL_KEY` 时 fail-closed |
| **权限与审计** | 多租户隔离、管理员 / 成员 / 只读角色、Token scope、信任策略与审计日志 |
| **零 AI 降级** | 无模型、无连接器、无队列或未配置加密密钥时，仍可完成入池、规则聚合与人工治理 |
| **开源许可** | AGPL-3.0，可自托管、审计与二次开发 |

部署步骤、环境变量、队列、迁移与 Demo 运维见 [部署与运行指南](docs/quickstart.md)。架构、降级语义与已知限制见 [架构与实现说明](docs/architecture.md)。

---

## 常见问题

<details>
<summary><strong>没有配置 AI 模型，可以使用吗？</strong></summary>

可以。未配置 LLM 或向量模型时，问题入池、规则聚合和人工治理仍可使用；AI 归因报告需要配置相应模型服务，队列不可用时问题簇会保持待归因。

</details>

<details>
<summary><strong>AI 会自动合并或推送吗？</strong></summary>

不会。AI 只提出根因、修复建议与建议合并；归因需要人工确认或驳回，建议合并不会自动执行，推送也需要人工触发。

</details>

<details>
<summary><strong>与 QueryJudge、RulePilot、TrafficLab 如何分工？</strong></summary>

QueryJudge 负责离线相关性评测，RulePilot 负责规则沙箱与回放，TrafficLab 负责线上实验验证；CaseLoop 负责多来源问题治理、根因归因和状态闭环。CaseLoop 不执行评测、规则回放或 AB 实验。

</details>

<details>
<summary><strong>我的数据会被发送到哪里？</strong></summary>

平台可以完全自托管，业务数据保存在自己的 SQLite 或 Cloudflare D1 中。配置 AI 归因或搜索连接器时，发送给模型服务或搜索服务的内容取决于你的部署与配置。

</details>

<details>
<summary><strong>支持哪些部署方式？</strong></summary>

支持 Docker、Node 22 自托管与 Cloudflare Workers；具体步骤与环境变量见 [部署与运行指南](docs/quickstart.md)。

</details>

<details>
<summary><strong>演示环境的数据会重置吗？</strong></summary>

会。演示数据每日重置，重置后恢复预置问题与问题簇；演示环境中的部分配置写操作会受到限制。

</details>

<details>
<summary><strong>可以只单独使用 CaseLoop 吗？</strong></summary>

可以。手动上报、CSV / JSONL 导入、Token 入池、规则聚合、人工归因与合并拆分均可独立使用；QJ 同步与 RulePilot 推送只在配置对应链接后启用。

</details>

---

## 文档与资源

- [部署与运行指南](docs/quickstart.md)：Docker、Node 自部署、环境变量、Cloudflare Workers、队列、迁移、Demo 运维
- [接入与集成指南](docs/integration.md)：API 版本、鉴权与 Token、多源入池、导入格式、QueryJudge 同步、簇 / Case 接口、Webhook、CLI、MCP
- [架构与实现说明](docs/architecture.md)：架构总览、数据模型、状态机、L1/L2/L3、队列与消费者、Demo 实现、本地开发、已知限制
- [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md) · [行为准则](CODE_OF_CONDUCT.md)
- 基线规格与能力约定：[openspec/specs](openspec/specs)

## License

本项目以 **GNU Affero General Public License v3.0（AGPL-3.0）** 发布，全文见 [LICENSE](LICENSE)。
