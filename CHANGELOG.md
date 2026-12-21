# Changelog

## 0.2.0 - 2026-12-22

- 新增工作区置顶功能（Host + Web 客户端）：侧边栏工作区行右键或“…”菜单提供「置顶工作区 / 取消置顶」，复用官方工作区上下文菜单与图钉图标，支持中英文文案、缓存状态立即展示与后台刷新更新。
- 置顶区块排序：已置顶工作区组成顶部区块并按最近置顶在前排列；发消息与启动同步只调整未置顶区，在置顶工作区发消息不改变置顶区顺序，取消置顶后工作区留在原位；启动时即使会话摘要读取失败、超时或返回异常也会恢复置顶区块。
- 置顶状态保存在当前 profile 目录的 `workspace-recency-pins.json`（临时文件加 rename 原子写入，校验 `version === 1`，写入失败清理临时文件），文件损坏或写入失败以 `WORKSPACE_RECENCY_PIN_FAILED` 告警且不阻塞启动；置顶/取消置顶支持请求 `AbortSignal` 取消并明确持久化提交边界。
- 客户端通过仅所有者可用的 `/api/workspace-recency.pins` 路由与宿主通信：菜单使用缓存状态立即返回并后台刷新、`observe` 响应式更新、GET/POST 响应校验与请求序列号防旧响应覆盖、POST 绑定插件生命周期信号；浏览器端产物 `lib/client.js` 为预置 lazy-CJS 包（无需构建步骤），图标为内联 SVG，`dsh.client.inject` 声明 locale、context-menu 与 renderer 包边。
- 置顶功能开发中移除了未发布的斜杠命令入口，最终只保留侧边栏右键/“…”菜单入口，插件不再依赖 `commands` 服务。
- 项目文档开源产品化改造：README 默认英文版（`README.md`），新增中文版 `README.zh.md` 并在顶部提供语言切换；中英文详情页同步重写，补充行为规则、兼容性、数据与隐私、故障排查与验证边界说明，明确基础自动重排已在真实 DSH 宿主实测通过，新增置顶界面、路由与持久化尚待真实宿主验证。
- 失败日志脱敏增强：异常名限制为安全标识符字符集并过滤路径与不透明标识，不合规时退回 `Error`；置顶路由对取消返回 409 并 trim `workspaceId`；包形态测试同步更新。

## 0.1.2 - 2026-12-21

- README 移除发布流程说明，改为介绍通过 `dsh plugin add` 命令行与 DSH 插件页「添加插件」安装本插件的方法。

## 0.1.1 - 2026-12-21

- 新增 GitHub Actions CI（Node 20 / 22 测试矩阵）与 npm 发布工作流（推送 `v*` 标签触发，校验版本并执行 `npm publish --provenance`），README 补充 npm 安装与发布流程说明。
- 发布工作流改用 npm Trusted Publishing（GitHub OIDC），移除 `NPM_TOKEN` 依赖，并在工作流内升级 npm 以满足 OIDC 发布要求。
- 移除内部品牌相关描述与禁用词守卫测试，保持为通用 DSH 插件。

## 0.1.0 - 2026-12-21

- 初始发布：通用 DSH Host 插件 `dsh-plugin-workspace-recency`。在用户发送消息或 DSH 启动时，把最近活跃会话所属的工作区移到工作区列表最前面。
