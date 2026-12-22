# Changelog

## 0.2.2 - 2026-12-22

- 客户端为已置顶工作区在侧边栏工作区行上新增图钉标识：按官方工作区行 `data-row-key="workspace:<workspaceId>"` 映射与缓存的 `pinnedWorkspaceIds` 做 DOM 增强（`MutationObserver` 监听行变化，通过标题/操作区结构定位并跳过 ungrouped 与无法可靠映射或无标题结构的行），使用内联 SVG 图钉、`pointer-events: none` / `flex-shrink: 0` / `aria-hidden` 且同一行不重复插入；置顶/取消置顶及后台刷新后随状态同步增删，`document` / `MutationObserver` 不可用或侧边栏结构变化时静默降级不显示，插件停用时断开观察并清理全部注入节点，不影响右键菜单与置顶路由请求。
- 新增 fake document / MutationObserver / Element 离线测试，覆盖图钉插入、非置顶/ungrouped/无法映射行不误标、多行与重复 mutation 不重复插入、pin/unpin/后台刷新更新、动态行重渲染、dispose 清理及 DOM/Observer 缺失静默降级；同步更新中英文 README、详情页、包形态守卫与 CHANGELOG。

## 0.2.1 - 2026-12-22

- 修复新增/创建工作区（宿主前插）后新工作区的 blank 会话出现在置顶工作区上方的问题：监听宿主 `domain/changed` 的工作区全局 `workspaceIds` 变化与 `session/created` 兜底；存在置顶工作区且顺序变化时经串行队列调度 reconcile，任务内先让出到 macrotask（官方 Registry 在 `domain/changed` 之后才发布 `state`，`insertBefore` 也在状态发布后才 resolve）再读取 `workspaceRegistry.list()`，只归一化置顶区块（`target` 为 `undefined`），使新工作区立即排到置顶区之后；自身 `insertBefore` 触发的回环最多产生一次空检查，置顶工作区不在已知顺序中时抑制 `session/created` 空读取。
- 置顶不变量覆盖新建工作区、blank 会话、删除工作区、外部顺序改写、手动拖动立即纠偏、置顶/取消置顶与启动摘要失败/超时等路径：置顶区块始终在顶部，未置顶区相对顺序保留，取消置顶后剩余置顶区块仍在顶部，无置顶工作区时不改写宿主顺序；启动单工作区早退后仍可通过事件恢复；用户消息取消启动同步推迟到排队任务确认归属并成功应用重排后，任务执行前归档、脱离工作区或列表读取失败不会丢失启动置顶归一化。
- 置顶/取消置顶保存成功后重读工作区列表失败仍回退保存前快照执行并记录 `WORKSPACE_RECENCY_PIN_FAILED`；补充官方事件时序（过期读取经微任务链/下一 tick 发布、自身写入回环、启动读取挂起与任务执行前归档/脱离工作区）、列表重读失败等离线测试及中英文 README 文档说明。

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
