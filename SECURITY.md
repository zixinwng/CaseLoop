# Security Policy

## 支持的版本

当前为最新 `0.1.x` 版本提供安全修复；更早版本请先升级到最新 tag。

## 报告漏洞

**请勿在公开 Issue、PR 或讨论中披露漏洞细节。**

请通过以下方式私下报告：

1. 发送邮件至维护者 `wangzixin1113@gmail.com`，主题以 `[CaseLoop Security]` 开头；
2. 若仓库已启用 GitHub 私密漏洞报告，也可通过仓库 **Security → Report a vulnerability** 提交。

请在报告中尽量包含：

- 受影响的版本 / commit 与运行方式（Node 自托管、Cloudflare Worker、Docker）；
- 漏洞类型、影响范围与复现步骤或 PoC；
- 必要的请求、响应、日志（请先脱敏 Token、Cookie、HMAC Secret、`CREDENTIAL_KEY` 与真实租户数据）；
- 是否已公开或计划公开。

我们会在合理时间内确认收到并评估修复方案；修复发布前，请对细节保密，待协调后再公开披露。本项目不提供漏洞赏金。

## 重点关注范围

- 认证、会话、访问令牌 scope 与 trust 校验绕过；
- 多租户隔离（簇、Case、Webhook delivery、`sister_links` 租户解析）缺陷；
- Webhook 验签绕过、重放或 `delivery_id` 幂等绕过；
- 凭据加密（`sister_links` / LLM Provider）与 `CREDENTIAL_KEY` 泄露、日志或响应中的凭据暴露；
- 通过连接器、Webhook 回调等入口导致的 SSRF、注入或任意文件读写；
- Demo 模式隔离绕过（非官方 Demo 环境暴露 Demo 端点、重置逻辑或写守卫豁免）；
- 前端 XSS / CSRF 及敏感信息泄露。

不属于本仓库范围的问题（如 QueryJudge、RulePilot、TrafficLab 自身）请向对应仓库报告。自托管部署中仅由用户自行配置不当（如公开 Demo 账号密码、暴露队列管理）导致的问题，也请先确认是否符合预期部署模型。
