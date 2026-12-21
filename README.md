# dsh-plugin-workspace-recency

状态：可用

把最近活跃会话所属的工作区自动移到 DSH 工作区列表最前面。本包是标准的 DSH Host 插件，运行时只依赖宿主提供的 `workspaceRegistry`、`sessionController` 服务与 `session/event` 事件，不引入任何第三方运行时依赖。

它不修改 DSH 本体，不包含浏览器端代码，也不新增、修改或删除工作区、会话与消息数据。

## 插件做什么

- 用户消息驱动：监听宿主 `session/event`，只处理用户本人发送的 `user/message` 事件，把该会话所属的工作区移到工作区列表最前面。忽略 `subagent`、`side` 隐藏会话、已归档会话、不属于任何工作区的会话以及已位于首位的工作区；重排任务真正执行时会再次检查会话是否已归档。
- 启动同步：插件激活时异步读取会话摘要（带 10 秒可中止超时），把最近有用户会话活动的工作区前移一次；读取不占用串行写队列，若期间收到用户消息会取消并放弃尚未完成的启动结果。读取完成后按当前最新的工作区顺序执行，只入队一次；`blank`、已归档以及 `subagent` / `side` 会话不计入，`rewind` 与普通会话一样计入。启动同步只执行一次。
- 只调整工作区列表顺序，不写入工作区标题、会话归属、归档或置顶状态。
- 重排写入在插件内按到达顺序串行执行，快速连续发送消息时最终停留在最后活跃的工作区。

## 运行边界与失败行为

- 能力准入：`workspaceRegistry.list`、`workspaceRegistry.insertBefore`、数组类型的 `workspaceRegistry.archivedSessionIds`、`sessionController.list` 与会话事件监听能力任一缺失时，插件激活失败并抛出错误码为 `WORKSPACE_RECENCY_HOST_CAPABILITY_UNAVAILABLE` 的错误。整个宿主服务缺失时由宿主的依赖注入让插件保持待定，不进入自定义错误分支。
- 失败只告警：单次重排或启动同步失败只通过宿主日志（无日志器时退回控制台）记录固定错误码 `WORKSPACE_RECENCY_REORDER_FAILED`、异常名与脱敏限长后的消息（去除路径、不透明标识与换行），不会抛出到事件分发，也不阻塞宿主与其他会话操作；失败的日志输出本身也不会中断后续重排。
- 停用行为：插件停用或卸载时移除会话事件监听、中止启动同步并丢弃尚未执行的任务。停用后不再自动调整，保留当前工作区顺序，不会恢复此前的历史顺序。
- 手动排序：拖动工作区会直接改写宿主持久化顺序；下一次符合条件的用户消息、重新启用插件或重启 DSH 时，会再次按最近活跃会话把对应工作区前移。

## 安装与启停

### 通过 DSH 命令行安装

```sh
dsh plugin --profile <profile> add dsh-plugin-workspace-recency
```

把 `<profile>` 换成要安装的 profile 名称（例如 Web 界面使用的 `web`）。该命令会在 profile 目录中安装本包并自动加入 `dsh.profile.bundles`；包内自带的 `cordis.patch.yml` 会直接把插件行插入标准 DSH profile。也可以直接从 GitHub 安装最新代码：

```sh
dsh plugin --profile <profile> add github:godky/dsh-plugin-workspace-recency
```

安装完成后重启 DSH 使插件生效。卸载时执行：

```sh
dsh plugin --profile <profile> remove dsh-plugin-workspace-recency
```

### 通过 DSH 界面安装

1. 启动 DSH，打开侧栏的「插件」入口（或「设置 → 插件管理」）。
2. 点击页头的「添加插件」。
3. 输入包名 `dsh-plugin-workspace-recency`，确认安装。

### 启用与停用

- 安装后默认启用；可在「插件」页中启用或停用本插件。
- 如需保留手动拖动的工作区顺序，停用本插件即可；停用后保留当时的顺序，不再自动调整。重新启用后，下一次发送消息或重启 DSH 时会再次按最近活跃会话前置。

## 目录结构

- `src/index.mjs`：Cordis Host 装配入口与能力准入。
- `src/recency.mjs`：事件监听、启动同步（异步读与超时取消）、串行写队列与销毁逻辑。
- `src/plan.mjs`：用户消息事件判定、隐藏会话判定、会话归属与最近活跃工作区计算的纯函数。
- `src/errors.mjs`：插件错误类、固定错误码与失败日志脱敏。
- `locale/zh.json` / `locale/en.json`：插件标题、描述与详情页入口。
- `docs/DETAIL.zh.md` / `docs/DETAIL.md`：面向终端用户的插件详情页。
- `cordis.patch.yml`：通用 DSH bundle 补丁层。
- `icon.svg`：插件图标。
- `test/`：离线用例，覆盖装配准入、事件与启动同步、串行队列、错误脱敏与包形态守卫。

## 测试

```sh
node --test
```

## 验证边界

- `状态：可用` 仅表示已通过包内离线用例（`node --test`）与仓库静态检查（包形态校验、语法检查），不代表已在真实 DSH 宿主或目标终端完成验收。
- 真实 DSH 宿主上的实际装载、启动同步超时/取消、侧边栏即时重排与停用清理尚未实测。
