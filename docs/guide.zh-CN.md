<img src="../assets/logo.svg" width="64" height="64" alt="Quick Tools logo">

# Quick Tools 用户指南

Quick Tools 全部功能的操作参考。安装方式与架构边界请参见[中文 README](../README.zh-CN.md)。

## 1. 打开插件设置与快捷提示词管理器

- **插件设置**：`Settings → Plugins → Quick Tools`（或命令中心 → `Configure Quick Tools`，ID 为 `quick-tools-settings`）。
- **快捷提示词管理器**：在插件设置中使用 **Manage Prompts → Open Manager** 打开全屏管理弹窗。
- 在管理器中可以新建、编辑、复制、排序、启用/禁用和删除提示词，并可在确认后重置内置提示词。

## 2. 管理快捷提示词

Quick Tools 维护两套相互独立的提示词：

| 作用域 | 存储位置                                                          | 生效范围                         |
| :----- | :---------------------------------------------------------------- | :------------------------------- |
| 全局   | `<PASEO_HOME>/plugin-data/quick-tools/quick-prompts.json`         | 所有工作区                       |
| 项目   | `<PASEO_HOME>/plugin-data/quick-tools/project-quick-prompts.json` | 单个项目；可禁用或重排全局提示词 |

每条提示词支持：

- **标题** 与完整**提示词内容**（必填）。
- **图标** 与 **颜色徽章**（`neutral`、`sky`、`emerald`、`amber`、`rose`、`violet`、`indigo`），显示在浮窗网格与下拉搜索中。
- **斜杠快捷指令** —— 启用后在活动 Agent 输入框中注册 `/<shortcut>`。
- **目标模型**（`targetModelId`）—— 发送前可选切换输入框模型。
- **触发类型** —— `fixed`（固定）、`rule`（规则）或 `ephemeral`（临时），详见第 6 节。

### 内置提示词

| 标题      | 快捷指令    | 触发类型 | 生效条件                                                                        |
| :-------- | :---------- | :------- | :------------------------------------------------------------------------------ |
| Continue  | `/continue` | fixed    | 手动选择。                                                                      |
| Review    | `/review`   | fixed    | 手动选择。                                                                      |
| Fix Error | `/fix`      | rule     | 最新消息包含 `error`、`exception`、`failed`、`报错`、`失败` 等关键词。          |
| Run Tests | `/test`     | rule     | 最新消息包含 `test`、`vitest`、`jest`、`spec`、`测试` 等关键词。                |
| Proceed   | `/yes`      | rule     | 最新消息出现确认请求（`(y/n)`、`proceed?`、`approve`、`确认`、`是否继续` 等）。 |

内置提示词与其他条目一样可以编辑、禁用，并可在管理器中一键重置恢复。

## 3. 使用输入框浮窗（`Prompts | Skills`）

活动 Agent 的输入框会显示 `Sparkles` 圆形按钮。点开后默认进入 **Prompts** 分页，并在后台静默预取当前 Agent 的 **Skills**：

- **Prompts 分页**：
  - **提示词网格**：当前工作区生效的提示词按两列网格展示，选中后发送或填充（若提示词配置了 `targetModelId`，会同时切换模型）。
  - **AI 临时建议**：启用 **AI Suggestions** 后，从最新一条空闲的助手消息中识别出的 `(y/n)` 确认问题或选项列表会以一键按钮形式出现。
- **Skills 分页**：
  - **搜索与来源分组**：按关键词过滤磁盘发现的 `SKILL.md`（依次按 `Project`、`Repo`、`Personal`、`Admin`/`Builtin`、`Plugin` 分组）以及会话上报的 `Built-in skills` 与 `Built-in commands`。
  - **行内快捷操作**：点击整行进入详情；点击右侧 `Insert` 图标向输入框插入 `/<name> `；点击 `Pin` 图标一键固定/取消固定为全局快捷提示词。
  - **详情与调用**：在详情页输入可选参数后点击 **Invoke** 直接发送 `/<name> [args]`，或点击 **Insert** / **Pin to Prompts**。仅限模型调用的技能（`user-invocable: false`）会展示只读提示并隐藏调用按钮。
  - **展开全屏面板**：点击右上角展开图标（`Maximize2`）或通过 `⌘K` 命令中心打开独立 **Skills** 面板，查看完整 `SKILL.md` 正文与复制文件路径。

### 支持的磁盘 Skills 发现路径

- **Claude**：`.claude/skills`（工作目录向上至仓库根）、`~/.claude/skills` 及 `~/.claude/plugins/installed_plugins.json`（`plugin:skill`）。
- **Codex**：`.agents/skills` 与 `.codex/skills`（工作目录向上至仓库根）、`~/.agents/skills`、`$CODEX_HOME/skills` 及 `/etc/codex/skills`。
- **Hermes**：`$HERMES_HOME/skills`（支持平铺及一层分类目录，自动跳过 `.archive`、`.hub`、`_org` 等排除目录）。
- **Antigravity**：`.agents/skills` 与 `.gemini/skills`（工作目录向上至仓库根）、`~/.agents/skills`、`~/.gemini/config/skills`、`~/.gemini/skills` 及 `~/.gemini/antigravity-cli/builtin/skills`。
- **OpenCode**：`.opencode/skills` 与 `.agents/skills`（工作目录向上至仓库根）、`$XDG_CONFIG_HOME/opencode/skills`、`~/.opencode/skills` 及 `~/.agents/skills`。
- **Pi / Oh My Pi**：`.pi/skills`、`.omp/skills` 与 `.agents/skills`（工作目录向上至仓库根）、`~/.pi/agent/skills`、`~/.omp/agent/skills` 及 `~/.agents/skills`。
- **其他 Provider**：通过运行中会话的 `agent.commands()` 自动展示内置 Skills 与 Commands。

可在插件设置的 **Skills** 区域随时开关 **Enable Skills** 与 **Show Built-in Commands**。

## 4. 草稿与新建工作区选择器

草稿与新建工作区输入框中会注册一个 Quick Tools `Combobox` 组件。按标题搜索提示词并选中即可填充输入框——模型切换在这里同样生效。适合用常用提示词快速启动新工作区。

## 5. 斜杠快捷指令

每条启用且配置了**快捷指令**的提示词都会在 Agent 输入框中注册 `/<shortcut>`：

- `/continue` —— 按原文发送提示词内容。
- `/fix add retry logic` —— 把额外文本作为附加行拼接在提示词内容下方发送。

快捷指令在当前 Agent 上下文中运行，始终作用于本输入框对应的会话。移除快捷指令（或禁用提示词）后，下次同步即注销该命令。

## 6. 触发类型

| 触发类型    | 行为                                                                                                                                       |
| :---------- | :----------------------------------------------------------------------------------------------------------------------------------------- |
| `fixed`     | 始终显示在浮窗网格与下拉搜索中。                                                                                                           |
| `rule`      | 当最新助手消息匹配规则条件时显示：**关键词**、**正则表达式**、**Agent 状态**（`idle`、`running`、`error`）或 **Agent Profile**。           |
| `ephemeral` | 从最新一条空闲的助手消息中提取：已确认的 `(y/n)` 二选一或带锚点的选项列表。代码块与状态汇报行会被忽略。需在设置中启用 **AI Suggestions**。 |

临时建议按设计即用即弃——它从实时会话中计算得出，不会持久化到提示词存储。

## 7. 跨 Agent 协作（`Agents` 面板与 `+ → Agent`）

在插件设置 `Settings → Plugins → Quick Tools → Agents` 中开启 **Enable Cross-Agent Collaboration**（默认开启）后，可在同工作区及跨工作区 Agent 之间完成引用、审查、交接与派发：

### 输入框附件源（`+ → Agent`）

- 在任意运行中的 Agent 输入框点击 **`+` → `Agent`**（兼容 Paseo `>=0.17.3`）。
- 按标题、工作区名称或 ID 搜索当前与跨工作区 Agent（列表以 `★ <工作区>` 标识当前工作区，前缀 `[状态] <标题>` 方便定位）。
- 选中目标 Agent 后会向输入框插入紧凑的 `@agent` XML 上下文片段，便于当前 Agent 直接引用或审查另一会话。

### `Agents` 面板（`quick-tools-agents`）

可通过 **命令中心（`⌘K`）**（`Agents Hub`、`Review Another Agent`、`Handoff to Agent`、`Dispatch Agent in Workspace`）或在活动输入框中触发斜杠指令打开面板：

- `/agents` —— 打开 `Agents` 面板默认视图。
- `/review-agent` —— 直接进入 **Review**（审查）页签。
- `/handoff` —— 直接进入 **Handoff**（消息/交接）页签。
- `/dispatch` —— 直接进入 **Dispatch**（跨工作区派发）页签。

> 提示：若用户在快捷提示词中启用的 `shortcut` 与上述指令同名，Quick Tools 会自动让位给用户自定义的快捷指令。

#### 三大协作模式

1. **Review（审查）**：选择同工作区或跨工作区 Agent，按 `Ref Only` 或 `Brief (2K)` / `Compact (8K)` / `Detailed (20K)` 档位实时预览摘要（`Live Preview`），填写可选审查重点后，点击 **Insert to Composer** 填入当前输入框或 **Send Now** 立即发送只读审查请求。
2. **Handoff（交接与消息传递）**：选择目标 Agent，支持两种方式：
   - **Direct Message** —— 直接向目标会话投递指令（支持 `Queue` / `Steer` / `Interrupt`；标准版宿主如不支持运行时控制参数则自动降级为常规入队发送）。
   - **Smart Handoff** —— 检测到宿主已安装 `paseo-handoff` 技能时调用 `/paseo-handoff`，未安装时自动回退为内置 8 段结构化交接模板，可附带摘要并选择填入编辑器或直接发送。
3. **Dispatch（新建与跨工作区派发）**：向已有工作区或新建 Git Worktree（`Branch off`、`Checkout branch`、分支名）启动新 Agent，支持选择 Provider / 模型 / 模式、以全新任务或当前 Agent 快照发起，并可选附带回传指令以便目标 Agent 完成后汇报回原 Agent。若创建 Worktree 成功但创建 Agent 失败，面板会保留已创建工作区供直接重试，避免重复创建多余 Worktree。

## 8. 工作区标签（`Local` / `WT`）

- **自动打标**：启用 **Auto-label Workspaces**（默认开启）时，每个新建的非后台工作区都会通过 `workspace.create.after` 钩子自动打标。
- **手动同步**：在设置的 **Workspace Labels** 区域使用 **Sync Now** 为存量工作区补打标签。
- **颜色**：`Local` 默认 `sky`，`WT` 默认 `violet`，均可在设置中修改。修改颜色并同步会更新宿主标签目录，并为已有标签重新着色。
- 后台运行或正在归档的工作区会被跳过。

## 9. 宿主数据存储与隐私

- 提示词数据位于 `<PASEO_HOME>/plugin-data/quick-tools/`：全局为 `quick-prompts.json`，项目级为 `project-quick-prompts.json`。
- 文件以 `0600` 权限原子写入，写入失败不会破坏已有数据。
- 旧版 `quick-prompts` 数据在首次加载时自动迁移。
- 插件零第三方运行时依赖，不在 Paseo 宿主数据目录之外存储任何内容。
