# 部署与运行指南

本文档覆盖 CaseLoop 的部署、运行、环境变量、迁移与 Demo 运维细节。产品介绍见 [README](../README.md)；API、CLI、MCP 与 Webhook 接入见 [接入与集成指南](integration.md)；架构与已知限制见 [架构与实现说明](architecture.md)。

## 快速开始（Docker 源码构建）

当前仓库不发布预构建镜像，使用仓库内 `Dockerfile` 从源码构建。

```bash
git clone https://github.com/zixinwng/CaseLoop.git
cd CaseLoop

docker build -t caseloop .
docker run -d --name caseloop -p 3000:3000 \
  -v caseloop-data:/data \
  -e CREDENTIAL_KEY="$(openssl rand -hex 32)" \
  caseloop
```

打开 <http://localhost:3000>，**首个注册用户自动成为租户管理员**；此后公开注册关闭，改为管理员在「成员管理」中邀请。

- `/data` 是持久化卷，SQLite 文件默认位于 `/data/caseloop.db`，容器重建不丢失数据。
- `CREDENTIAL_KEY` 用于 AES-256-GCM 加密外部链接、连接器与模型凭证；支持 64 位 hex 或 44 位 base64。**未设置或非法时，带凭证的写入返回 `503 encryption_not_configured`（fail-closed）**；轮换密钥会使存量密文不可解密，需要重新录入凭证。
- 停止并删除容器：`docker rm -f caseloop`（数据仍在卷中；要连同数据删除使用 `docker volume rm caseloop-data`）。

## Node 22 自部署

`packages/server` 是 Node 22 运行时：默认 `better-sqlite3` + 进程内持久化队列 + 进程内调度器，并静态托管 `packages/web/dist`。与 Cloudflare Worker 共用 `packages/core` 的领域逻辑、路由与迁移。

### 从源码运行

前置：Node.js >= 22（见 `.nvmrc`）、pnpm 10.30.3（`corepack enable`）。

```bash
pnpm install
pnpm --filter web build
pnpm --filter @caseloop/server build

CREDENTIAL_KEY="$(openssl rand -hex 32)" \
pnpm --filter @caseloop/server start
```

开发模式（`tsx watch`）：

```bash
pnpm --filter @caseloop/server dev   # http://localhost:3000，直接托管 packages/web/dist
```

Node 运行时会直接托管 `packages/web/dist`；修改前端后重新 `pnpm --filter web build` 即可。前端开发服务器（Vite）的 `/api` 代理指向 `http://localhost:8787`，因此配合 Worker 本地运行时使用，见下一节。

> 注意：Node 运行时默认路径相对于 `packages/server` 工作目录（`../core/drizzle`、`../web/dist`）。通过 `pnpm --filter @caseloop/server ...` 启动时会自动处于该目录；如果直接从仓库根目录执行 `node packages/server/dist/index.js`，请显式传入绝对路径的 `MIGRATIONS_DIR`、`STATIC_DIR`、`DATABASE_PATH`。

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | HTTP 监听端口；`0` 表示由系统分配临时端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DATABASE_PATH` | `./data/caseloop.db` | SQLite 文件路径，父目录自动创建，WAL 模式 |
| `MIGRATIONS_DIR` | `../core/drizzle` | Drizzle 迁移目录；启动时自动、幂等应用 |
| `STATIC_DIR` | `../web/dist` | 前端静态资源目录 |
| `CREDENTIAL_KEY` | 无 | 32 字节凭证加密主密钥（64 hex 或 44 base64）；缺失时凭据读写 fail-closed |
| `COOKIE_SECURE` | `true` | 会话 Cookie 是否带 `Secure`；仅字面 `false` 关闭，仅供可信内网纯 HTTP 部署 |
| `QUEUE_CONCURRENCY` | `2` | `case-enrich` / `case-ingest` / `case-attribution` 三个进程内队列**共享**的并发上限 |

> **纯 HTTP 远程访问无法保持登录**：会话 Cookie 默认带 `Secure`，浏览器只在 HTTPS 或 `localhost` 下保存它。从其他机器用 `http://<host>:3000` 访问时，请前置 TLS 反向代理；只有完全可信的内网才可设 `COOKIE_SECURE=false`。

Node 运行时启动时会自动执行远程/本地 SQLite 迁移、创建会话表、恢复中断的队列任务并启动调度器，无需单独 migrate 步骤。生产部署建议将数据库放在持久卷上并定期备份。

## Cloudflare Workers

### 资源与绑定

`packages/worker/wrangler.toml` 声明了以下绑定：

| 资源 | 绑定 / 名称 | 用途 |
| --- | --- | --- |
| D1 | `DB` / `caseloop-db` | 主存储与迁移 |
| KV | `SESSIONS` | 会话存储 |
| Static Assets | `ASSETS` | 托管 `packages/web/dist` |
| Queue | `case-enrich` | Case 创建后的被动补全与快照抓取 |
| Queue | `case-ingest` | 多源入池与 QueryJudge 通知异步拉取 |
| Queue | `case-attribution` | Case 级与簇级 AI 归因 |
| Workers AI（可选） | `AI` | `workers_ai` 类型的模型服务 |
| Cron | `23 * * * *` | 快照保留与过期 Webhook delivery 清理 |
| Cron（仅 Demo） | `47 3 * * *` | 每日 Demo 数据重建 |

Worker 环境变量 / Secret：

| 名称 | 必需性 | 说明 |
| --- | --- | --- |
| `CREDENTIAL_KEY` | 使用凭证时必需 | 32 字节 hex 或 base64，AES-256-GCM 加密连接器 / 外部链接 / 模型凭证 |
| `COOKIE_SECURE` | 可选 | 仅字面 `false` 关闭会话 Cookie 的 `Secure` 标记 |
| `DEMO_MODE` | 仅 Demo | 字面 `true` 启用公开 Demo 端点、确定性 fixture 与写保护；默认部署与自部署保持关闭 |
| `DEMO_RESET_TOKEN` | 仅 Demo 手动重置 | `POST /api/demo/reset` 的 Bearer 令牌 |
| `DEMO_BASE_URL` | 仅 Demo | 种子数据的连接器 / 模型 / RulePilot mock 指回的公开地址 |

### 本地开发

```bash
pnpm --filter worker exec wrangler d1 migrations apply DB --local
pnpm --filter web build
pnpm --filter worker dev              # http://localhost:8787
```

本地凭证放到 `packages/worker/.dev.vars`（模板见 `.dev.vars.example`），禁止提交到仓库。队列在本地由 Wrangler 模拟；部署到 Cloudflare 前仍需按下一节创建远程队列。

### 生产部署

```bash
# 1. 创建 D1 与 KV，并把输出中的 id 回填到 packages/worker/wrangler.toml
pnpm --filter worker exec wrangler d1 create caseloop-db
pnpm --filter worker exec wrangler kv namespace create SESSIONS

# 2. 创建三个队列（wrangler.toml 的 producer / consumer 指向它们）
pnpm --filter worker exec wrangler queues create case-enrich
pnpm --filter worker exec wrangler queues create case-ingest
pnpm --filter worker exec wrangler queues create case-attribution

# 3. 配置凭证加密主密钥
pnpm --filter worker exec wrangler secret put CREDENTIAL_KEY

# 4. 应用远程迁移、构建前端并部署
bash packages/worker/scripts/deploy.sh
```

`deploy.sh` 会先通过 `packages/worker/scripts/migrate-d1.mjs` 按治理迁移顺序应用远程 D1 迁移（`0008a` → 回填 `query_hash` / 迁移旧 QJ 配置 → `0008b` → 后续迁移如 `0010`），再构建前端并执行 `wrangler deploy`，确保 schema 与代码一起上线。

### 官方 Demo 部署

CI 在推送 `v*` tag 且配置了 `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID` 时调用 `packages/worker/scripts/deploy-demo.sh`：

1. 应用 `--env demo` 的远程 D1 迁移；
2. 构建前端；
3. `wrangler deploy --env demo`；
4. 若设置了 `DEMO_RESET_TOKEN`，部署成功后调用 `POST /api/demo/reset` 重建演示数据。

`[env.demo]` 单独声明 `DEMO_MODE=true`、`DEMO_BASE_URL` 及全部绑定；Demo 每日 03:47 UTC 由 Cron 自动重建。

## 数据库迁移

SQLite / Node 启动时自动应用 `packages/core/drizzle` 下的迁移；远程 D1 使用 `migrate-d1.mjs`。

治理清理迁移必须保持三阶段顺序：

| 阶段 | 文件 / 操作 | 作用 |
| --- | --- | --- |
| 1 | `0008a_governance_cleanup.sql` | 添加可空 `query_hash`、保留旧表以便回填与导出 |
| 2 | `backfill-query-hash.mjs` / `migrate-qj-integrations.mjs` | 回填 `query_hash`，把旧 `qj_integrations` 迁移为 `sister_links` |
| 3 | `0008b_governance_constraints.sql` | 重建 `cases`（`query_hash NOT NULL`）并删除旧巡检 / 回归表 |
| 后续 | `0010_cold_guardian.sql` 等 | 簇建议字段与 `cluster_handoffs` 等增量迁移 |

SQLite 手动回填示例：

```bash
node packages/core/scripts/backfill-query-hash.mjs --db ./data/caseloop.db [--dry-run]
CREDENTIAL_KEY="<key>" node packages/core/scripts/migrate-qj-integrations.mjs --db ./data/caseloop.db
```

如果旧库中仍有巡检 / 回归数据，建议在 `0008b` 删除前先只读导出：

```bash
node packages/core/scripts/export-legacy-governance.mjs --db ./data/caseloop.db --out ./legacy-export --format json
```

## Demo 模式与重置

`DEMO_MODE=true` 只在官方 `[env.demo]` 中开启，默认部署与 Node 自部署保持惰性：

- 公开端点：`GET /api/demo/status`（是否 Demo、重置 Cron）、`GET /api/demo/search`、`POST /api/demo/llm/v1/chat/completions`、`POST /api/demo/rulepilot/v1/webhooks/caseloop`。
- 演示账号：`demo-admin@caseloop.dev`（`tenant_admin`）与 `demo-member@caseloop.dev`（`member`），密码 `demo2026`。
- 共享演示账号调用以下动作会返回 `403 demo_guarded`：`member.invite`、`member.update`、`member.resetPassword`、`member.disable`、`token.create`、`token.revoke`、`connector.create`、`connector.update`、`connector.delete`、`llmProvider.create`、`llmProvider.update`、`llmProvider.delete`、`trust.set`、`playbook.update`。其余治理动作保持可用。
- 重置逻辑会清理 Demo 租户全部业务数据（含访客创建的问题与 handoff），保留租户 / 用户 / membership / setup 行，因此不会使在线会话失效，然后按固定顺序重建种子数据；重复执行幂等。
- 手动重置：

```bash
curl -X POST https://caseloop.wangzixin1113.workers.dev/api/demo/reset \
  -H "Authorization: Bearer $DEMO_RESET_TOKEN"
```

需要配置 `DEMO_RESET_TOKEN` 与有效 `CREDENTIAL_KEY`，否则分别返回 `503 demo_reset_not_configured` / `503 demo_seed_not_configured`。

## CI / CD 与发布

- `push` / `pull_request`：运行全量测试、边界与类型检查、客户端构建、前端构建、Worker dry-run、本地迁移清单校验、Docker 构建与健康检查。
- 推送 `v*` tag：在测试与前端构建通过且配置 Cloudflare secrets 时，经 `deploy-demo.sh` 更新官方 Demo 实例；未配置 secrets 自动跳过。
- 当前 CI **不构建推送 GHCR 镜像**，也不发布 npm 包；自部署请按上面的 Docker 源码构建或 Node 运行步骤执行。
- 贡献流程与本地验证命令见 [CONTRIBUTING.md](../CONTRIBUTING.md) 与 [架构与实现说明](architecture.md)。
