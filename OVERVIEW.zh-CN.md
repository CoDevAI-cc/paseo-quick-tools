# Quick Tools

Quick Tools 为 Paseo 提供一键快捷提示词、斜杠快捷指令、多 Provider Skills 浏览与调用、跨 Agent 协作（上下文附件、审查、交接与跨工作区派发），以及 `Local` / `WT` 工作区自动标签管理。

## 核心机制

### 1. 统一浮窗（`Prompts | Skills`）、全屏面板与草稿选择器

- 通过 `addComposerPill` 与 `client.paseo.agents.list({ subscribe: {} })` 为运行中的 Agent 会话挂载 `quick-tools` 浮窗按钮。
- 浮窗顶部以分段 Tab 切换 `Prompts`（默认）与 `Skills · N`：
  - **Prompts 视图**：按两列网格展示当前工作区生效的全局、项目级、规则匹配与临时建议提示词。
  - **Skills 视图**：打开浮窗时在后台静默预取当前 Agent 的 Skills，并与全屏面板按 `(agentId, cwd)` 共享内存缓存；支持关键词搜索、按来源优先级分组、行内一键填入输入框（`/{name} `）、详情查看与带参 `Invoke`（`/{name} [args]`），以及一键 `Pin to Prompts`（将 `/{name}` 收藏至全局快捷提示词）。
- 注册独立的 Agent 面板（`quick-tools-skills`）与 `⌘K` 命令中心入口（`quick-tools-open-skills`），支持全屏阅读完整 `SKILL.md` 正文、复制文件路径、带参调用与固定收藏。
- 通过 `addComposerItem` 为草稿与新建工作区输入框注册 `quick-prompts-draft` 控件，基于 `Combobox` 与 `useComposer()` 搜索提示词、按需切换目标模型并填充输入框内容。

### 2. 多 Provider Skills 发现与安全读取

- 零第三方依赖解析 `SKILL.md` frontmatter 并按名称 first-wins 去重，支持 `claude`、`codex`、`hermes`、`antigravity`、`opencode`、`pi` 与 `omp` 的磁盘目录发现（从 `cwd` 向上遍历至 Git 仓库/Worktree 根目录、个人目录及 Claude 插件清单）。
- 对所有 Provider 结构化探测 `agent.handle.commands()`，补全磁盘未覆盖的会话内置 Skills 与 Commands（受 `showBuiltInCommands` 设置控制）。
- `quick_tools.skills.read.request` 仅接受 `{ agentId, skillId }` 并在服务端重扫匹配，防止越权读取任意路径。

### 3. 全局、项目与上下文提示词解析

- 在 `<PASEO_HOME>/plugin-data/quick-tools/` 下使用原子 `0600` 写入持久化全局提示词（`quick-prompts.json`）与项目覆盖配置（`project-quick-prompts.json`），并自动兼容迁移历史 `quick-prompts` 路径数据。
- 按优先级解析生效提示词：当 Agent 空闲时从最近一条助手回复提取临时选项（严格二选一 `[y/n]` 与带明确提问锚点的编号/字母选项，自动排除代码块与总结报告），随后依次合并项目级与全局提示词。
- 支持 `fixed`、`rule`（关键词、正则、Agent 状态与 Profile 匹配）与 `ephemeral` 触发模式，支持在发送前切换 `targetModelId`（标准版优先使用 `useComposers` 的 `composer.setModel`，兼容修改版 Agent Handle 的 `setModel`），并将配置了 `shortcut` 的启用项注册为客户端斜杠指令（`addSlashCommand`）。

### 4. 工作区自动标签同步

- 监听 `workspace.create.after` 并提供 `quick_tools.workspace_labels.sync.request` RPC，为本地目录工作区自动打上 `Local` 标签、为 Git Worktree 工作区打上 `WT` 标签，并在类型变化时清理互斥标签。
- 从宿主机作用域设置（`defineSettings`，`id: "quick-tools"`）读取 `autoLabelWorkspaces`、`localLabelColor` 与 `worktreeLabelColor`。
- 在支持 `setLabel(..., { assigned, color })` 的修改版 Paseo 上同步自定义标签颜色；在标准版 Paseo 上自动忽略扩展参数，使用宿主默认色完成标签创建与绑定。

### 5. 跨 Agent 协作（`Agents` 面板、`Agent` 附件源与斜杠指令）

- 在开启 `enableAgents` 时注册 Composer 原生 `Agent` 附件源（`quick-tools-agents`），优先排序同工作区 Agent 并以紧凑标签（`★ <工作区名>` + `[状态] <标题>`）展示，配合 10s TTL 快照缓存与并发控制加速检索。
- 注册 `Agents` 协作面板（`quick-tools-agents`）、`⌘K` 命令中心动作及防冲突斜杠指令（`/agents`、`/review-agent`、`/handoff`、`/dispatch`，自动让位于已启用的用户提示词快捷键）：
  - **Review**：按 `Brief 2K` / `Compact 8K` / `Detailed 20K` 快照或 `Ref Only` 元数据引用审查其他 Agent，支持填入草稿或直接发送。
  - **Handoff**：支持定向直发（运行中可选 `queue` / `steer` / `interrupt`，在 `>=0.17.3` 旧宿主自动降级能力标志）及智能交接（优先调用 `/paseo-handoff`，未安装时降级为 8 段结构化简报模板），支持附带源上下文与单轮回执防循环约定。
  - **Dispatch**：支持在已有工作区或从已有 Project 新建 Worktree 工作区中创建 Agent，优先选用宿主 Agent Profile 并支持折叠覆盖 Provider/Model/Mode，在创建 Worktree 前预检可用模型，并在 Worktree 创建成功后若 Agent 启动失败自动切回已有工作区以防重复创建。

## 已知限制

- 携带 `targetModelId` 的提示词依赖标准版 `useComposers` 返回的 Composer 实例或修改版 Agent Handle `setModel`；若当前宿主环境二者均不可用，插件会弹出错误提示并中止发送，避免误用当前模型发送指令。
- 宿主侧工作区标签目录配色同步依赖支持 `color` 选项的 Paseo 宿主；标准版 Paseo 以默认目录色创建和分配 `Local` / `WT` 标签。
- 未定义标准磁盘 Skills 目录的 Provider（如 `glm-acp-agent`、`copilot` 等）仅展示运行中会话通过 `agent.commands()` 上报的 Skills 与 Commands。
- 缺少 `agentMessageProvenance` 或 `nonAgentMessageQueue` 能力标志的旧版 Paseo 宿主（`>=0.17.3`）在跨 Agent 发信时会自动省略对应扩展参数，同时在正文保留来源上下文与回执指引。
