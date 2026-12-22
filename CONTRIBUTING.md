# Contributing

感谢参与 CaseLoop！本文档说明开发环境、验证命令与协作规范。产品介绍见 [README.md](README.md)，部署与架构细节见 [docs/](docs/)，功能规格以 `openspec/specs/` 为准。

## 开始之前

- 先搜索现有 Issue，避免重复；较大的功能或架构变更建议先开 Issue 对齐场景与边界。
- **安全漏洞请勿公开提交 Issue**，按 [SECURITY.md](SECURITY.md) 私下报告。
- 参与本项目即表示同意遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。

## 环境准备

- Node.js >= 22（见 `.nvmrc`），pnpm 10.30.3（`corepack enable` 即可）
- 可选：Docker；Cloudflare 账号仅部署时需要

```bash
corepack enable
pnpm install
pnpm --filter @caseloop/server dev   # http://localhost:3000
```

Worker 本地开发、Docker 与部署方式见 [部署与运行指南](docs/quickstart.md)；架构、队列与已知限制见 [架构与实现说明](docs/architecture.md)。演示模式相关的 `DEMO_RESET_TOKEN`、`CREDENTIAL_KEY` 等变量只在本地或官方 Demo 配置，禁止提交 `.dev.vars` 或任何真实凭据。

## 包结构

| 包 | 职责 |
| --- | --- |
| `packages/core` | 平台无关领域层：Drizzle schema/迁移、动作注册表、入池/聚合/Webhook 与 Hono 路由 |
| `packages/worker` | Cloudflare Workers + D1 + Queue 宿主 |
| `packages/server` | Node.js + better-sqlite3 自托管宿主 |
| `packages/web` | Vue 3 + Pinia + vue-i18n 工作台 |
| `packages/api-client` | 共享 HTTP 客户端与 DTO |
| `packages/cli` | `cl` 命令行客户端 |
| `packages/mcp` | `caseloop-mcp` stdio MCP server |

## 测试与检查

提交 PR 前请在本地跑通与改动相关的检查；CI 使用与下面相同的命令：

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
```

- 缺陷修复与新功能请先写失败测试（Red），再做最小实现使其通过（Green），最后按需重构。
- PR 描述中附上实际运行的命令与结果；仅改文档时至少说明检查方式。

## 编码与架构约定

- **事实来源**：`openspec/specs/` 与当前源码/测试；`openspec/changes/archive/` 仅作历史追溯，不要作为新实现依据。
- **边界**：离线相关性评测归 QueryJudge，规则沙箱/回放归 RulePilot，线上实验验证归 TrafficLab。本仓库的 `patrol` 与 `regression` 已物理移除，严禁重新引入；跨项目协作走 `sister_links`、签名 Webhook 与 `problem_clusters`。
- **`query_hash`**：统一由 `packages/core/src/domain/query-hash.ts` 计算，禁止各端自行实现。
- **平台无关 core**：`packages/core` 只依赖 Drizzle / zod / WebCrypto / fetch，不引入 Node 专属 API；平台差异放在 `worker` / `server`。
- **契约命名**：簇与仪表盘契约使用 `snake_case`，Case 动作沿用 `camelCase`，由 REST 路由负责映射；Web 端只调用 `/api/*`，不要写死 `/v1`。
- **Web 工作台**：文案收敛在 `packages/web/src/locales/zh-CN.ts`；不要直接编辑由 `_shared/ui-kit/` 同步生成的 `packages/web/src/ui-kit/`。样式与术语受 `terminology.test.ts`、`tokens.test.ts`、`designSystemContract.test.ts` 守护。
- **零 AI 降级**：无 LLM / Embedding / 连接器 / 队列 / 加密密钥时，核心人工治理流程仍须可用。
- **OpenSpec**：较大的需求或架构变更先走提案与增量规格流程，完成后归档；可用 `openspec validate <change-name> --strict` 校验。

## 提交与 PR

- 提交信息沿用 Conventional Commits 前缀（如 `feat:`、`fix:`、`refactor:`、`docs:`、`chore:`、`ci:`），必要时带 scope（如 `feat(web):`）。
- 保持改动聚焦，避免顺手重构无关代码；不要提交密钥、Token、`.dev.vars` 或真实租户数据。
- 按 [.github/pull_request_template.md](.github/pull_request_template.md) 填写变更说明、验证结果与检查清单。

## 许可证

贡献代码即表示同意以 [AGPL-3.0](LICENSE) 许可发布。
