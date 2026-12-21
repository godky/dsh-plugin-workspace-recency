# Changelog

## Unreleased

- README 按开源产品文档重构：补充产品定位、效果示例、功能特性、行为规则表、兼容性、数据与隐私、故障排查、参与贡献与许可证；将内部实现细节与验证边界下移，保留安装、测试命令与状态声明。
- 中英文插件详情页同步重写，突出用户价值与使用边界。
- 项目状态更新为：基础自动重排已在真实 DSH 宿主实测通过；新增置顶界面、斜杠命令、置顶路由与置顶文件持久化尚待真实宿主验证。包形态测试同步更新。
- README 默认改为英文版（`README.md`），中文版移至 `README.zh.md` 并在顶部提供语言切换；包形态测试同步覆盖中英文 README。
- 新增工作区置顶功能：侧边栏工作区行右键或“…”菜单提供「置顶工作区 / 取消置顶」（复用官方图钉图标与菜单样式），并提供 `/pin-workspace`、`/unpin-workspace`、`/pinned-workspaces` 斜杠命令；已置顶工作区组成顶部区块并按最近置顶在前排列，发消息与启动同步只调整未置顶区，在置顶工作区发消息不改变置顶区顺序，取消置顶后工作区留在原位。
- 置顶状态保存在当前 profile 目录的 `workspace-recency-pins.json`（临时文件加 rename 写入），文件损坏或写入失败以 `WORKSPACE_RECENCY_PIN_FAILED` 告警且不阻塞启动；无置顶时行为与之前版本一致。
- 包形态调整为 host + client：新增预置的 DSH 浏览器端 lazy-CJS 产物 `lib/client.js`（无需构建步骤），通过仅所有者可用的 `/api/workspace-recency.pins` 路由与宿主通信；同步更新包形态测试、中英文 README、详情页、locale 与 package.json（声明 `dsh.client` 与 `./client` 导出）。
- 修复启动恢复：会话摘要读取抛错、超时或返回异常数据时仍排入一次置顶区块归一化任务；只有确认可见、未归档且属于某个工作区的用户消息才取消启动同步。
- 置顶/取消置顶支持可选 `AbortSignal`：斜杠命令传递调用取消信号，排队或持久化写入期间被取消后不再写入置顶文件或调整顺序；路由同步传递请求信号。
- 客户端右键菜单不再等待每次 GET：打开时立即用缓存状态返回菜单项并通过 `observe` 与后台刷新更新，区分菜单关闭中止与超时，超时或非中止失败保留缓存回退；GET 增加请求序列号防止旧响应覆盖新状态，POST 必须返回合法 `pinnedWorkspaceIds` 才更新缓存并绑定插件生命周期信号；移除对 `@deepseek-ai/dsh-client-ui-primitives/client` 的运行时依赖，改为内联 SVG 图钉图标；置顶路由对 `workspaceId` 做 trim。
- 置顶存储校验 `version === 1`，未知版本按损坏文档告警并降级为空置顶；写入失败也清理临时文件，临时文件名加入随机后缀避免同进程并发冲突。
- 失败日志中的异常名限制为安全标识符字符集并过滤路径与不透明标识，不合规时退回 `Error`；移除 `dsh-host-plugin` 关键词，同步中英文 README 与测试用例。
- 明确置顶持久化提交边界：置顶 store 成功提交后无条件更新内存与顺序，提交前取消通过 `AbortError` 中止；文件写入传入 `signal`，临时文件路径使用不可预测随机后缀；置顶路由对 `cancelled` 返回 409。修正 README 中关于并发删除工作区告警与 `WORKSPACE_RECENCY_PIN_FAILED` 日志范围的说明；`dsh.client.inject` 补齐 `@deepseek-ai/dsh-client-ui-renderer`，客户端 GET 校验 `ok: true`、observe 纳入 locale。

## 0.1.2 - 2026-12-21

- README 移除发布流程说明，改为介绍通过 `dsh plugin add` 命令行与 DSH 插件页「添加插件」安装本插件的方法。

## 0.1.1 - 2026-12-21

- 新增 GitHub Actions CI（Node 20 / 22 测试矩阵）与 npm 发布工作流（推送 `v*` 标签触发，校验版本并执行 `npm publish --provenance`），README 补充 npm 安装与发布流程说明。
- 发布工作流改用 npm Trusted Publishing（GitHub OIDC），移除 `NPM_TOKEN` 依赖，并在工作流内升级 npm 以满足 OIDC 发布要求。
- 移除内部品牌相关描述与禁用词守卫测试，保持为通用 DSH 插件。

## 0.1.0 - 2026-12-21

- 初始发布：通用 DSH Host 插件 `dsh-plugin-workspace-recency`。在用户发送消息或 DSH 启动时，把最近活跃会话所属的工作区移到工作区列表最前面。
