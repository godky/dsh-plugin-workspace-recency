# Changelog

## 0.2.4 - 2026-12-22

- 打包自检兼容 npm 12 的 `npm pack --dry-run --json` 以包名为键的对象输出（同时保留 npm 10/11 数组格式），修复 Release 工作流升级 `npm@latest` 后该测试失败；新增解析器两种格式与异常输入测试。

- 修复 `applyPlannedOrder` 单步重读回退语义：维护最近一次已校验快照与基于成功移动推进的本地预期顺序，每步优先读取 `workspaceRegistry.list()` 最新结果，读取抛错或返回非数组/畸形列表时回退到已校验快照或本地顺序继续完成剩余移动（仅无可用回退时返回失败，不静默 `ok:true`、不误触发启动取消）；pin/unpin 保存后重读持续失败时仍返回 pinned/unpinned 并完成全部置顶归一化，告警仅为预期 `PIN_FAILED`；补充保存后 `list()` 持续失败且需多次移动、apply 首步读取畸形/失败回退已校验快照的回归测试并修正原有测试缺口。
- 发布工作流解耦 npm 发布与 GitHub Release：publish job 在 verify 成功后始终运行，`npm publish` 仅在 `needs.verify.outputs.should_publish == 'true'` 时执行；GitHub Release 步骤通过 `gh release view "$TAG_NAME"` 判断缺失后执行 `gh release create "$TAG_NAME" --verify-tag --generate-notes`（已存在则跳过并成功），使 npm 已发布但 Release 失败重跑时可补建；顶层权限最小化为 `contents: read`，仅在 publish job 声明 `contents: write` 与 `id-token: write`；加强工作流守卫与变异测试。
- `docs/DETAIL.md` 长度守卫改为对 CRLF→LF 规范化后的内容判断（≤1500 字符），并精简英文详情页使 LF 与 CRLF 检出均稳定通过；新增 CRLF 长度检查测试。
- 客户端失败补读单飞修复：失败时若已有在途后台 GET（可能早于 POST 发起），不再直接复用旧请求，改为在其结束后追加一次新的后台 GET（pending flag），确保旧 GET 晚到返回旧状态后仍会触发并应用新读取；保留失败提示节流、请求序列号与 abort 语义，并补充回归测试。
- 二轮复核修复：GitHub Release 步骤条件改为 `success() && (steps.publish.outcome == 'success' || (steps.publish.outcome == 'skipped' && needs.verify.outputs.should_publish == 'false'))`，前序步骤失败或非预期跳过时不再创建 Release，并同步强化守卫与变异测试（`!cancelled() && != 'failure'`、`always()`、仅 `== 'success'` 均被拒绝）；`applyPlannedOrder` 达到步数上限仍未稳定时返回 `ok:false` 附带 `WorkspaceOrderUnsettledError` 脱敏告警（每个失败 pass 仅一次），消息路径不再因此误取消启动同步；发布工作流守卫新增 `on:` 仅允许 `push.tags` 且 verify job 权限缺失或仅块格式 `read` 的结构断言与变异测试；pin/unpin 保存后重读失败测试参数化覆盖 `list()` 抛错、返回 `null` 与畸形行，均完成多步移动且仅产生一条 `WORKSPACE_RECENCY_PIN_FAILED`。

- 客户端置顶菜单接入可选的 DSH `remoteAccess` 权限面：每次 `resolve` 通过 `ctx.get?.('remoteAccess')` 查询 `source('workspace', workspaceId, 'workspace/insertBefore')?.getSnapshot?.()`，仅当明确返回 `false` 时隐藏「置顶工作区 / 取消置顶」（返回空数组）；服务缺失、调用抛错或返回形状无法判断时按允许处理。已核对 DSH 0.3.0-rc.2 发布包与 0.3.0-rc.4 源码：`remoteAccess` 服务名、客户端 `source(kind, id, action)`／`getSnapshot()` 布尔快照与 `workspace/insertBefore` 端点动作一致。
- 客户端置顶/取消置顶失败处理加固：`contextMenus.notify` 改为可选调用（缺失或抛错都不打断状态更新与后续流程）；非中止失败 30 秒内最多提示一次，且每次失败后在后台重读置顶列表并复用现有请求序列号、1 秒超时与单飞保护，避免旧响应覆盖更新的 POST 结果。
- 客户端置顶缓存增加页面生命周期刷新：在 `window.focus`、`window` `online` 与 `document.visibilitychange`（仅 `visibilityState === 'visible'`）时后台刷新置顶列表；重叠事件共享同一在途请求，停用时移除监听并中止在途请求，`window`/`document` 或其事件 API 缺失/抛错时静默降级。
- 客户端置顶集合成员无变化（内容相同或仅顺序变化）时不再发布新快照或通知订阅者（菜单不再重复解析、行图钉不重复同步）；成功响应仍推进内部请求序列号，旧 GET 不能覆盖更新的 POST 或 GET 结果。
- 核对 DSH 0.3.0-rc.4 文档与源码：`dsh.client.immediately` 仅用于第一阶段预取基础设施（`ui-react`、`ui-slots`、`ui-primitives`、`ui-dockkit`），本插件保持不声明；现有 `dsh.client.inject` 的 `@deepseek-ai/dsh-client-locale`、`@deepseek-ai/dsh-client-ui-context-menu`、`@deepseek-ai/dsh-client-ui-renderer` 均存在于 0.3.0-rc.2 且分别提供 `locale`、`contextMenus`、`slots` 服务，manifest 未改动。
- 同步更新中英文 README、详情页（权限隐藏、失败节流与补读、页面切换刷新、缓存去重）与包形态守卫测试；新增客户端离线测试覆盖权限拒绝/缺失/畸形形状、失败提示节流与后台补读、旧补读响应保护、`notify` 可选/抛错、页面生命周期刷新/单飞/停用清理、窗口文档 API 缺失降级与集合去重；真实宿主端到端仍待验证。
- 发布工作流加固（`.github/workflows/release.yml`）：仅保留 `v*` 标签触发并移除 `workflow_dispatch`；checkout 使用 `fetch-depth: 0`；发布前校验标签指向提交的 `package.json` 版本等于 `vX.Y.Z`、该提交是 `origin/main` 祖先、`origin/main` 当前版本仍等于标签版本，并通过 `npm view <pkg>@<version> version` 检查已发布版本（已存在则通过 job outputs 跳过发布并保持工作流成功）；校验失败输出明确 `::error::`。保留 npm Trusted Publishing（`id-token: write`）、`environment: CI`、Node 22、`npm@latest` 与 `npm publish --provenance --access public`，新增 `contents: write` 并在实际发布成功后用 `gh release create --generate-notes` 创建 GitHub Release（`GH_TOKEN: ${{ github.token }}`）；已通过本地静态脚本校验工作流结构与脚本语法，未推送标签做真实发布验证。
- 排序写入改为单步重读：`applyPlannedOrder` 每步调用 `workspaceRegistry.list()` 获取最新列表并重新计算下一处单步移动（新增纯函数 `planNextWorkspaceOrderMove`，`planWorkspaceOrderMoves` 保持原导出与行为），每次 `insertBefore` 后继续直到无移动或达到 `max(工作区数量, 2)` 步上限；保留 `knownOrder` 维护、每步 `disposed` 检查、`WorkspaceOrderInvalidError` 静默结束、其他错误脱敏上报以及置顶/取消置顶保存成功后重读失败回退快照的语义，并处理单步后目标或锚点消失、外部并发改动使旧锚点过期的情况；补充并发纠偏、目标消失、步数上限与纯函数测试，并更新现有测试中的 list 调用次数断言。
- 打包与契约防漂移：`test/package-shape.test.mjs` 新增真实执行 `npm pack --dry-run --json --ignore-scripts`（Windows 使用 `npm.cmd` 与 `shell`）核对打包清单与 `package.json` 的 `files`/`exports` 一致且不包含 `test/`、`node_modules/`、`.workbuddy/`、`.github/`、`scripts/`、`src/test/` 等仓库文件；新增 Host `PIN_ROUTE_PATH` 与 `lib/client.js` 中 `PIN_ROUTE`（相对路径去前导 `/`）同步断言，并加入发布工作流关键契约守卫；未引入依赖，`npm test` 仍可直接运行。
- `latestSessionActivity` 拒绝负数 `updatedAt`（保留 `0` 为合法已知活跃并排在未知项之前）；补充负值被忽略、0 保持已知活跃、负数与 0 重复项取 0 等测试；同步将 README、README.zh 与中英文详情页的活跃时间口径改为「非负有限数字」/“non-negative finite number”，并更新包形态守卫与故障排查中的单步重读说明。

## 0.2.3 - 2026-12-22

- 置顶工作区区块从「按置顶先后（最近置顶在前）」改为「按最近会话活跃时间排序（最新在前）」：已置顶工作区内部按各工作区最近一次合格活跃会话（可见、未归档、非 blank、归属该工作区、`updatedAt` 为有限数字，同一工作区取最大值）的 `updatedAt` 降序排列；平局与无活跃信息的置顶项保持存储的置顶顺序（最近置顶在前），已知活跃项始终排在未知项之前。
- 启动同步读取会话摘要后同时重排置顶区与未置顶区（未置顶区仍只把最近活跃的未置顶工作区前移一次）；在置顶工作区发送合格用户消息会将其移到置顶区首位且未置顶区相对顺序不变（已在首位不写入）；按会话维护活跃贡献（启动摘要时间与全局单调递增的实时消息序号），排序时再按当前工作区归属与 `archivedSessionIds` 汇总出每个工作区的最近活跃度，使后续置顶、取消置顶与 reconcile 保持同一排序。
- `domain/changed`、`session/created`、手动拖动、新建/删除工作区与置顶/取消置顶路径均按最近会话活跃时间保持置顶区排序并归位顶部，不再按 `workspace-recency-pins.json` 原始顺序覆盖；持久化格式保持 `version: 1` 的有序 id 数组（文件顺序作为成员与无活动信息时的兜底），读取/校验/原子写与残留失效 id 过滤不变。
- 文档同步更新中英文 README、详情页（效果示例、功能特性、行为规则、排序说明与故障排查）与包形态守卫测试；新增排序、真实消息更新、置顶插入/未知项排后、取消置顶、摘要失败恢复、事件纠偏、过滤隐藏/归档/blank/未归属会话等离线测试；真实宿主端到端仍待验证。
- 修复活跃度维护的两处边界：实时用户消息的活跃度改为独立单调序号并始终优先于任何启动摘要时间（包括摘要稍后完成合并及任意大的 `updatedAt`，且保留多条实时消息之间的先后顺序），启动摘要挂起期间置顶区消息写入失败后不会再被摘要结果覆盖；活跃度改为会话级贡献并在每次规划排序时按当前 `archivedSessionIds` 过滤，会话归档后在下一次 reconcile、置顶/取消置顶或消息路径即不再计入；补充对应回归测试并将启动失败告警断言收紧为按用例校验告警数量、错误码与异常名。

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
