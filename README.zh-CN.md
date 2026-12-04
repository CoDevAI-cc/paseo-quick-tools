[English](./README.md) | [简体中文](./README.zh-CN.md)

<p align="center">
  <img src="assets/logo.svg" width="120" height="120" alt="Quick Tools logo">
</p>

<h1 align="center">Quick Tools</h1>

<p align="center">
  <strong>面向 <a href="https://paseo.sh">Paseo</a> 的一键快捷提示词、斜杠快捷指令、多 Provider Skills 浏览与调用，以及自动 <code>Local</code> / <code>WT</code> 标签。</strong>
</p>

<p align="center">
  <a href="https://github.com/CoDevAI-cc/paseo-quick-tools/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/CoDevAI-cc/paseo-quick-tools/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Paseo 0.17.3 or later" src="https://img.shields.io/badge/Paseo-0.17.3%2B-8b5cf6">
  <img alt="Node 22.13 or later" src="https://img.shields.io/badge/Node-22.13%2B-339933">
  <img alt="Desktop, web and mobile" src="https://img.shields.io/badge/runs%20on-desktop%20%C2%B7%20web%20%C2%B7%20mobile-0ea5e9">
  <img alt="Version 0.3.0" src="https://img.shields.io/badge/version-0.3.1-10b981">
  <img alt="Apache-2.0 License" src="https://img.shields.io/badge/license-Apache--2.0-blue">
  <a href="https://codevai-cc.github.io/paseo-quick-tools/"><img alt="Live Demo" src="https://img.shields.io/badge/demo-%E5%9C%A8%E7%BA%BF%E9%A2%84%E8%A7%88-6c9ef8"></a>
</p>

## 界面预览

> **在线交互演示（Live Demo，全虚构脱敏数据）**：[浮窗 Popover](https://codevai-cc.github.io/paseo-quick-tools/#popover) · [Skills 面板](https://codevai-cc.github.io/paseo-quick-tools/#skills) · [Agents 协作面板](https://codevai-cc.github.io/paseo-quick-tools/#agents) · [提示词管理](https://codevai-cc.github.io/paseo-quick-tools/#manager) · [插件设置](https://codevai-cc.github.io/paseo-quick-tools/#settings)

![Quick Tools 输入框浮窗：Prompts 与 Skills 分页切换](assets/screenshots/composer-popover.png)

![Quick Tools Agents 协作面板：跨 Agent 审查、Handoff 与工作区派发](assets/screenshots/agents-hub.png)

![快捷提示词管理器：触发规则、斜杠指令、图标与配色徽章](assets/screenshots/quick-prompts-manager.png)

![Quick Tools 插件设置：AI 选项提取、Skills 与 Agents 开关及工作区标签策略](assets/screenshots/plugin-settings.png)

## 核心能力

1. **统一 `Prompts | Skills` 输入框浮窗**：在运行中的 Agent 输入框注册 `Sparkles` 按钮，顶部以分段 Tab 切换 `Prompts`（默认）与 `Skills · N`，打开浮窗时在后台静默预取 Skills。
2. **多 Provider Skills 浏览与全屏面板**：支持扫描 `Claude`、`Codex`、`Hermes`、`Antigravity`、`OpenCode` 与 `Pi`/`OMP` 磁盘 `SKILL.md` 及会话 `agent.commands()` 兜底；支持搜索、来源分组、一键填入（`/{name} `）、带参 `Invoke`、`Pin to Prompts` 及独立全屏 `Skills` 面板（`⌘K` 或 `Open tab`）。
3. **草稿与新建工作区选择器**：在草稿与新建工作区输入框挂载 `Combobox` 控件，支持搜索提示词、按需切换目标模型并一键填入内容。
4. **动态选项提取与规则匹配**：当 Agent 空闲时从最近一条助手回复提取二选一确认（`[y/n]`）或带明确提问锚点的编号/字母选项（自动过滤代码块与总结报告），同时支持关键词、正则、Agent 状态与 Profile 规则触发。
5. **全局与项目提示词管理**：数据持久化在 `<PASEO_HOME>/plugin-data/quick-tools/`，支持启停、排序、自定义图标与配色徽章、斜杠快捷指令以及带二次确认的重置默认。
6. **工作区自动打标**：通过 `workspace.create.after` 与同步 RPC 自动为本地工作区打上 `Local` 标签、为 Git Worktree 打上 `WT` 标签。
7. **跨 Agent 协作（`Agents` 面板与 `Agent` 附件源）**：支持通过 `+ → Agent` 附加其他 Agent 精简快照；在 `Agents` 面板（或 `/agents`、`/review-agent`、`/handoff`、`/dispatch` 与 `⌘K`）中完成同/跨工作区审查、消息传递与智能 Handoff（复用 `/paseo-handoff` 或 8 段模板），以及向已有工作区或新建 Worktree 派发新 Agent。

## 标准版 Paseo vs 修改版 Paseo 兼容性对照

| 能力项                                 | 标准版 Paseo（`>=0.17.3`）                                    | 修改版 Paseo（`custom-features`）                                       |
| :------------------------------------- | :------------------------------------------------------------ | :---------------------------------------------------------------------- |
| 快捷浮窗、草稿选择器、斜杠指令与设置页 | 原生支持                                                      | 原生支持                                                                |
| 动态选项提取与全局/项目提示词持久化    | 原生支持                                                      | 原生支持                                                                |
| 发送前切换 `targetModelId`             | 优先通过 `useComposers({ agentId })` 调用 `composer.setModel` | 支持 `composer.setModel`，并保留 Agent Handle `setModel` 降级           |
| `Local` / `WT` 工作区标签绑定          | 原生支持打标与互斥清理（宿主侧使用默认目录色）                | 原生支持 + 同步写入 `localLabelColor` / `worktreeLabelColor` 宿主目录色 |

## 前置要求与宿主机数据

- **Paseo 版本**：`>= 0.17.3`（见 `paseo-plugin.json`）
- **宿主机数据目录**：`<PASEO_HOME>/plugin-data/quick-tools/`（`quick-prompts.json` 与 `project-quick-prompts.json`，以 `0600` 权限原子写入，首次加载时自动迁移历史 `quick-prompts` 目录数据）。
- **外部 CLI 依赖**：无。插件零第三方运行时依赖。

> **信任边界提示**：Paseo 插件以受信任非沙箱方式运行。服务端代码运行在宿主机 Paseo Daemon 用户权限下，客户端代码运行在 Paseo App 进程内。

## 安装方式

仓库地址：`https://github.com/CoDevAI-cc/paseo-quick-tools`

### 1. 从 GitHub 直接安装

```bash
paseo plugin install git:CoDevAI-cc/paseo-quick-tools
```

指定分支或版本标签安装：

```bash
paseo plugin install git:CoDevAI-cc/paseo-quick-tools --ref main
```

### 2. 本地克隆安装（开发模式）

```bash
git clone https://github.com/CoDevAI-cc/paseo-quick-tools.git
cd paseo-quick-tools
npm install
npm run typecheck && npm test && npm run lint && npm run format:check
paseo plugin install /absolute/path/to/paseo-quick-tools
```

修改本地源码后可执行热重载：

```bash
paseo plugin reload quick-tools
```

### 3. 检查运行状态

确认 `~/.paseo/config.json` 已开启 `"pluginsEnabled": true`，随后执行：

```bash
paseo plugin ls
```

## 入口说明

- **输入框按钮（`Quick Tools`）**：在运行中的 Agent 输入框打开 `Prompts | Skills` 浮窗（右上角 `Open tab` 可展开全屏 Skills 面板）。
- **Skills 与 Agents 面板 / 命令中心**：`Skills`（`quick-tools-skills`）支持阅读完整 `SKILL.md` 与带参调用；`Agents`（`quick-tools-agents` / `/agents`、`/review-agent`、`/handoff`、`/dispatch` / `⌘K`）提供跨 Agent 审查、Handoff 与工作区派发。
- **输入框附件源（`+ → Agent`）**：搜索并附带同工作区或其他工作区 Agent 的紧凑对话快照。
- **插件设置页**：`Settings → Plugins → Quick Tools` — 控制 AI 选项提取、管理快捷提示词、开关 `Enable Skills` / `Show Built-in Commands` / `Enable Cross-Agent Collaboration`、配置工作区自动打标与徽章配色，并手动触发全量标签同步。
- **命令中心（设置）**：`Configure Quick Tools`（`quick-tools-settings`）可直达插件设置页。
- **斜杠指令**：配置了 `shortcut` 且已启用的提示词会在 Agent 输入框自动注册 `/<shortcut>`。

分步操作细节请参阅[用户指南](./docs/guide.zh-CN.md)。

## 致谢与许可证

- Skills 磁盘发现与浏览器交互设计参考自 [@gpambrozio/paseo-skills](https://github.com/gpambrozio/paseo-plugins/tree/main/skills)（MIT License, Gustavo Ambrozio）。
- [Apache-2.0](./LICENSE)
