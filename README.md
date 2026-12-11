[English](./README.md) | [简体中文](./README.zh-CN.md)

<p align="center">
  <img src="assets/logo.svg" width="120" height="120" alt="Quick Tools logo">
</p>

<h1 align="center">Quick Tools</h1>

<p align="center">
  <strong>One-click quick prompts, slash shortcuts, multi-provider agent skills browser, and automated <code>Local</code> / <code>WT</code> labeling for <a href="https://paseo.sh">Paseo</a>.</strong>
</p>

<p align="center">
  <a href="https://github.com/CoDevAI-cc/paseo-quick-tools/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/CoDevAI-cc/paseo-quick-tools/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Paseo 0.17.3 or later" src="https://img.shields.io/badge/Paseo-0.17.3%2B-8b5cf6">
  <img alt="Node 22.13 or later" src="https://img.shields.io/badge/Node-22.13%2B-339933">
  <img alt="Desktop, web and mobile" src="https://img.shields.io/badge/runs%20on-desktop%20%C2%B7%20web%20%C2%B7%20mobile-0ea5e9">
  <img alt="Version 0.3.0" src="https://img.shields.io/badge/version-0.3.2-10b981">
  <img alt="Apache-2.0 License" src="https://img.shields.io/badge/license-Apache--2.0-blue">
  <a href="https://codevai-cc.github.io/paseo-quick-tools/"><img alt="Live Demo" src="https://img.shields.io/badge/demo-live%20preview-6c9ef8"></a>
</p>

## Interface Preview

> **Interactive Live Demo** (fictional sandbox data): [Popover](https://codevai-cc.github.io/paseo-quick-tools/#popover) · [Skills](https://codevai-cc.github.io/paseo-quick-tools/#skills) · [Agents Hub](https://codevai-cc.github.io/paseo-quick-tools/#agents) · [Manager](https://codevai-cc.github.io/paseo-quick-tools/#manager) · [Settings](https://codevai-cc.github.io/paseo-quick-tools/#settings)

![Quick Tools unified composer popover with Prompts and Skills tabs](assets/screenshots/composer-popover.png)

![Quick Tools Agents Hub panel for cross-agent review, handoff, and dispatch](assets/screenshots/agents-hub.png)

![Quick Prompts manager modal with triggers, shortcuts, icons, and color badges](assets/screenshots/quick-prompts-manager.png)

![Quick Tools plugin settings with AI suggestions, Skills, Agents toggles, and workspace label policies](assets/screenshots/plugin-settings.png)

## Core Capabilities

1. **Unified `Prompts | Skills` Composer Popover**: Adds a `Sparkles` pill inside active agent composers with segmented `Prompts` (default) and `Skills` tabs, silently prefetching agent skills when opened.
2. **Multi-Provider Skills Browser & Panel**: Discovers `SKILL.md` files across `Claude`, `Codex`, `Hermes`, `Antigravity`, `OpenCode`, and `Pi`/`OMP` plus live `agent.commands()` fallback; supports search, source grouping, `Insert` (`/{name} `), argument `Invoke`, `Pin to Prompts`, and a full-screen `Skills` panel (`⌘K` or `Open tab`).
3. **Draft & New Workspace Selector**: Registers a `Combobox` composer item in draft and new-workspace composers to search prompts and populate the input with optional model switching.
4. **Ephemeral Option Extraction & Rule Matching**: Extracts confirmed `[y/n]` or anchored choice lists from the latest idle assistant message while ignoring code blocks and status reports, alongside keyword, regex, status, and agent-profile rules.
5. **Global & Project Prompt Manager**: Persists global and per-project prompt configurations under `<PASEO_HOME>/plugin-data/quick-tools/` with enable/disable toggles, ordering, icons, color badges, slash shortcuts, and reset confirmation.
6. **Automated Workspace Labeling**: Tags newly created and existing workspaces as `Local` or `WT` via `workspace.create.after` and manual/settings-triggered sync RPCs.
7. **Cross-Agent Collaboration (`Agents` Hub & `Agent` Attachment Source)**: Attach compact conversation snapshots from other agents via `+ → Agent`, review or hand off tasks across agents (`Direct Message` with `queue`/`steer`/`interrupt` or `Smart Handoff` via `/paseo-handoff` / 8-section fallback), and dispatch new agents into existing workspaces or new Git worktrees.

## Standard Paseo vs Custom-Features Paseo

| Capability                                                      | Standard Paseo (`>=0.17.3`)                                   | Custom-Features Paseo                                                           |
| :-------------------------------------------------------------- | :------------------------------------------------------------ | :------------------------------------------------------------------------------ |
| Composer popover, draft combobox, slash commands, settings UI   | Native                                                        | Native                                                                          |
| Ephemeral option extraction & global/project prompt persistence | Native                                                        | Native                                                                          |
| `targetModelId` switching before sending                        | Uses `useComposers({ agentId })` (`composer.setModel`)        | Uses `composer.setModel`, falling back to `agent.setModel`                      |
| `Local` / `WT` workspace label assignment                       | Native (`setLabel({ assigned })`, host default catalog color) | Native + applies `localLabelColor` / `worktreeLabelColor` to host label catalog |

## Prerequisites and Host Data

- **Paseo**: `>= 0.17.3` (declared in `paseo-plugin.json`)
- **Host Data Directory**: `<PASEO_HOME>/plugin-data/quick-tools/` (`quick-prompts.json` and `project-quick-prompts.json`, written atomically with `0600` permissions; automatically migrates legacy `quick-prompts` data on first load).
- **External CLI Dependencies**: None. Zero third-party runtime dependencies.

> **Trust boundary**: Paseo plugins are unsandboxed, trusted code. Server code runs under the Paseo daemon OS user on the host, and client contributions run inside the Paseo App process.

## Installation

Repository URL: `https://github.com/CoDevAI-cc/paseo-quick-tools`

### 1. Install Directly from GitHub

```bash
paseo plugin install git:CoDevAI-cc/paseo-quick-tools
```

To pin a specific branch or tag:

```bash
paseo plugin install git:CoDevAI-cc/paseo-quick-tools --ref main
```

### 2. Install from a Local Clone (Development)

```bash
git clone https://github.com/CoDevAI-cc/paseo-quick-tools.git
cd paseo-quick-tools
npm install
npm run typecheck && npm test && npm run lint && npm run format:check
paseo plugin install /absolute/path/to/paseo-quick-tools
```

After editing source files locally, reload the plugin instance:

```bash
paseo plugin reload quick-tools
```

### 3. Verify Status

Confirm external plugins are enabled in `~/.paseo/config.json` (`"pluginsEnabled": true`), then run:

```bash
paseo plugin ls
```

## Entry Points

- **Composer Pill (`Quick Tools`)**: Opens the `Prompts | Skills` popover over active agent composers (`Open tab` jumps to the full Skills panel).
- **Skills & Agents Panels / Command Center**: `Skills` (`quick-tools-skills`) displays full `SKILL.md` instructions and invocation controls; `Agents` (`quick-tools-agents` / `/agents`, `/review-agent`, `/handoff`, `/dispatch` / `⌘K`) provides cross-agent review, handoff, and workspace dispatch.
- **Composer Attachment Source (`+ → Agent`)**: Search and attach compact snapshots from other agents in the current or other workspaces.
- **Plugin Settings**: `Settings → Plugins → Quick Tools` — configure AI ephemeral suggestions, open the Quick Prompts Manager modal, toggle `Enable Skills` / `Show Built-in Commands` / `Enable Cross-Agent Collaboration`, toggle auto-labeling, configure `Local` / `WT` badge colors, and trigger workspace label sync.
- **Command Center (Settings)**: `Configure Quick Tools` (`quick-tools-settings`) opens plugin settings directly.
- **Slash Commands**: Enabled prompts with a `shortcut` register `/<shortcut>` in active agent composers.

For step-by-step usage details, see the [User Guide](./docs/guide.md).

## Credits & License

- Skills discovery and browser design inspired by [@gpambrozio/paseo-skills](https://github.com/gpambrozio/paseo-plugins/tree/main/skills) (MIT License, Gustavo Ambrozio).
- [Apache-2.0](./LICENSE)
