## 变更说明

<!-- 说明做了什么、为什么做 -->

## 关联 Issue / OpenSpec

<!-- Closes #... · openspec validate <change-name> --strict -->

## 变更类型

- [ ] 缺陷修复
- [ ] 新功能
- [ ] 重构 / 性能
- [ ] 文档 / CI / 构建

## 验证

<!-- 附实际运行的命令与结果 -->

- [ ] `pnpm -r test`
- [ ] 边界门禁（core boundary / client boundary）
- [ ] 类型检查
- [ ] `pnpm build:web`（如涉及前端）

## 检查清单

- [ ] 改动聚焦当前问题，未引入无关重构
- [ ] 遵守 `AGENTS.md` 的契约（如 `query_hash` 统一实现、未重新引入已移除的 `patrol`/`regression`）
- [ ] 涉及行为变更时有新增或更新的测试
- [ ] 未提交密钥、Token、`.dev.vars` 或真实租户数据
- [ ] 文档 / OpenSpec 规格已同步（如需要）
