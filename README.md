# dsh-plugin-workspace-recency

**最近活跃的工作区，自动排到最前面。**
*Move the workspace of your most recently active session to the top of the DSH workspace list.*

[![CI](https://github.com/godky/dsh-plugin-workspace-recency/actions/workflows/ci.yml/badge.svg)](https://github.com/godky/dsh-plugin-workspace-recency/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-plugin-workspace-recency.svg)](https://www.npmjs.com/package/dsh-plugin-workspace-recency)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

工作区一多，最近在用的那个总是沉到列表底部。这个插件监听你的会话活动：在哪个工作区发了消息，就把哪个工作区自动挪到侧边栏工作区列表第一位；每次启动 DSH 时，也会按最近的用户会话活动整理一次。无需配置，安装即用。

> 只调整工作区列表顺序，不改动你的工作区、会话与消息数据。

## 效果

| 顺序 | 使用前 | 在「最近在用的项目」发消息后 |
| --- | --- | --- |
| 1 | 旧项目 A | **最近在用的项目** |
| 2 | 旧项目 B | 旧项目 A |
| 3 | **最近在用的项目** | 旧项目 B |
| 4 | 旧项目 C | 旧项目 C |

## 功能特性

- **发消息即置顶**：在某个工作区的会话里发送用户消息，该工作区自动移到列表首位。
- **启动自动整理**：每次启动 DSH，按各工作区最近一次用户会话活动时间，把最活跃的工作区排到最前面。
- **快节奏也不乱**：连续快速发送消息时，重排按到达顺序串行执行，最终停留在最后活跃的工作区。
- **只排序，不动数据**：不修改工作区标题、会话归属、归档或置顶状态，也不改变工作区内的会话排序。
- **失败不打扰**：单次重排或启动同步失败只记录脱敏日志，不影响 DSH 与其他会话操作。
- **零依赖，纯宿主插件**：不引入第三方运行时依赖，不包含浏览器端代码，不修改 DSH 本体。

## 安装

### 通过 DSH 命令行（推荐）

```sh
dsh plugin --profile <profile> add dsh-plugin-workspace-recency
```

把 `<profile>` 换成要安装的 profile 名称（例如 Web 界面使用的 `web`）。该命令会在 profile 目录中安装本包并自动加入 `dsh.profile.bundles`；包内自带的 `cordis.patch.yml` 会直接把插件行插入标准 DSH profile。

也可以直接从 GitHub 安装最新代码：

```sh
dsh plugin --profile <profile> add github:godky/dsh-plugin-workspace-recency
```

### 通过 DSH 界面

1. 启动 DSH，打开侧栏的「插件」入口（或「设置 → 插件管理」）。
2. 点击页头的「添加插件」。
3. 输入包名 `dsh-plugin-workspace-recency`，确认安装。

安装完成后重启 DSH 使插件生效。

### 卸载

```sh
dsh plugin --profile <profile> remove dsh-plugin-workspace-recency
```

## 使用方式

安装后默认启用，无需任何配置。

1. 在「设置 → 插件」中确认已启用本插件（安装后默认启用）。
2. 正常在工作区中新建或继续会话并发送消息，该工作区会自动出现在列表最前面。
3. 如需保留手动拖动的工作区顺序，可在「设置 → 插件」中停用本插件：停用后保留当时的顺序，不再自动调整；重新启用后，下一次发送消息或重启 DSH 时会再次按最近活跃会话前置。

## 行为规则

| 场景 | 行为 |
| --- | --- |
| 发送用户消息 | 该会话所属工作区移到列表首位 |
| 连续快速发送多条消息 | 重排串行执行，最终停在最后活跃的工作区 |
| 启动 DSH | 异步读取会话摘要（10 秒可中止超时），把最近活跃的工作区前移一次；期间收到用户消息会取消启动同步 |
| `subagent` / `side` 隐藏会话 | 忽略 |
| 已归档会话 | 忽略 |
| 不属于任何工作区的会话 | 忽略 |
| 工作区已在首位 | 不写入 |
| `blank` 会话（仅启动同步） | 不计入 |
| `rewind` 会话（仅启动同步） | 与普通会话一样计入 |
| 手动拖动工作区 | 直接改写宿主持久化顺序；下一次符合条件的用户消息、重新启用插件或重启 DSH 时会再次自动前置 |
| 停用 / 卸载插件 | 移除事件监听、中止启动同步并丢弃尚未执行的任务；保留当前工作区顺序，不回滚历史顺序 |

## 兼容性

- DSH `>= 0.3.0-rc.2`（声明于 `package.json` 的 `engines.dsh`）
- 仅宿主插件，不包含浏览器端代码
- 零第三方运行时依赖，不需要构建步骤
- 依赖 DSH 宿主提供的 `workspaceRegistry`、`sessionController` 服务与 `session/event` 事件监听

## 数据与隐私

- 只调整工作区列表顺序，不新增、修改或删除工作区、会话与消息。
- 不修改工作区内的会话排序，不写入工作区标题、归档或置顶状态。
- 不读取、不上传消息内容；启动同步只读取会话摘要中用于比较活跃时间的信息（会话标识、更新时间、是否空白会话、来源类型）。
- 失败日志只输出固定错误码、异常名和脱敏后的消息（去除路径、不透明标识与换行，并限制长度）。
- 不发起网络请求，不修改 DSH 本体。

## 故障排查

**插件没有生效？**

- 确认 DSH 版本满足 `>= 0.3.0-rc.2`。
- 确认已在「设置 → 插件」启用本插件，并重启过 DSH。
- 确认触发的是用户本人发送的消息；系统消息、`subagent` / `side` 隐藏会话和已归档会话不会触发重排。

**插件激活失败，报 `WORKSPACE_RECENCY_HOST_CAPABILITY_UNAVAILABLE`？**

当前宿主缺少插件所需的能力之一：`workspaceRegistry.list`、`workspaceRegistry.insertBefore`、数组类型的 `workspaceRegistry.archivedSessionIds`、`sessionController.list` 或会话事件监听。升级 DSH 后重试。若整个宿主服务缺失，DSH 的依赖注入会让插件保持待定，不会进入该错误分支。

**日志里出现 `WORKSPACE_RECENCY_REORDER_FAILED`？**

单次重排或启动同步失败，常见原因是启动同步读取超过 10 秒被中止，或目标工作区在写入前已被删除。插件只告警、不抛出到事件分发，也不阻塞其他会话操作；下一次符合条件的用户消息会再次触发重排。

**停用后为什么没有回到原来的顺序？**

停用只会停止自动调整，保留当时的工作区顺序，不会回滚历史顺序。

**手动拖动后又被顶回去了？**

这是预期行为：下一次符合条件的用户消息、重新启用插件或重启 DSH 时会再次按最近活跃会话前置。想完全手动控制，请停用插件。

## 开发与测试

无需安装依赖，Node.js 20 或更高版本即可（CI 覆盖 Node 20 / 22）。

```sh
node --test
# 或
npm test
```

### 目录结构

- `src/index.mjs`：Cordis Host 装配入口与能力准入。
- `src/recency.mjs`：事件监听、启动同步（异步读与超时取消）、串行写队列与销毁逻辑。
- `src/plan.mjs`：用户消息事件判定、隐藏会话判定、会话归属与最近活跃工作区计算的纯函数。
- `src/errors.mjs`：插件错误类、固定错误码与失败日志脱敏。
- `locale/zh.json` / `locale/en.json`：插件标题、描述与详情页入口。
- `docs/DETAIL.zh.md` / `docs/DETAIL.md`：面向终端用户的插件详情页。
- `cordis.patch.yml`：通用 DSH bundle 补丁层。
- `icon.svg`：插件图标。
- `test/`：离线用例，覆盖装配准入、事件与启动同步、串行队列、错误脱敏与包形态守卫。

## 项目状态

状态：可用

- 已通过：包内离线用例（`node --test`）与仓库静态检查（包形态校验、语法检查）。
- 已在真实 DSH 宿主上实测通过：插件装载、启动同步、侧边栏即时重排与停用清理均正常。

## 参与贡献

- 发现 Bug 或有功能建议：请提交 [Issue](https://github.com/godky/dsh-plugin-workspace-recency/issues)，并附上 DSH 版本、复现步骤与相关日志。
- 提交代码：Fork 仓库 → 新建分支 → 修改后运行 `node --test` 确保全部通过 → 提交 Pull Request。
- 变更记录见 [CHANGELOG.md](CHANGELOG.md)。

## 许可证

[MIT](LICENSE) © godky
