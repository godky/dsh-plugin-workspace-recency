# Changelog

## 0.1.2 - 2026-12-21

- README 移除发布流程说明，改为介绍通过 `dsh plugin add` 命令行与 DSH 插件页「添加插件」安装本插件的方法。

## 0.1.1 - 2026-12-21

- 新增 GitHub Actions CI（Node 20 / 22 测试矩阵）与 npm 发布工作流（推送 `v*` 标签触发，校验版本并执行 `npm publish --provenance`），README 补充 npm 安装与发布流程说明。
- 发布工作流改用 npm Trusted Publishing（GitHub OIDC），移除 `NPM_TOKEN` 依赖，并在工作流内升级 npm 以满足 OIDC 发布要求。
- 移除内部品牌相关描述与禁用词守卫测试，保持为通用 DSH 插件。

## 0.1.0 - 2026-12-21

- 初始发布：通用 DSH Host 插件 `dsh-plugin-workspace-recency`。在用户发送消息或 DSH 启动时，把最近活跃会话所属的工作区移到工作区列表最前面。
