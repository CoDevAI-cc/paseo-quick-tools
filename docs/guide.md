<img src="../assets/logo.svg" width="64" height="64" alt="Quick Tools logo">

# Quick Tools: User Guide

The operational reference for every Quick Tools feature. For installation and architecture boundaries, see the [README](../README.md).

## 1. Opening Plugin Settings and the Quick Prompts Manager

- **Plugin Settings**: `Settings → Plugins → Quick Tools` (or Command Center → `Configure Quick Tools`, id `quick-tools-settings`).
- **Quick Prompts Manager**: Inside plugin settings, use **Manage Prompts → Open Manager** to open the full-screen manager modal.
- From the manager you can create, edit, duplicate, reorder, enable/disable, and delete prompts, and reset the built-in prompt set (with confirmation).

## 2. Managing Quick Prompts

Quick Tools keeps two independent prompt sets:

| Scope   | Storage                                                           | Applies to                                       |
| :------ | :---------------------------------------------------------------- | :----------------------------------------------- |
| Global  | `<PASEO_HOME>/plugin-data/quick-tools/quick-prompts.json`         | All workspaces                                   |
| Project | `<PASEO_HOME>/plugin-data/quick-tools/project-quick-prompts.json` | A single project; can disable or reorder globals |

Each prompt item supports:

- **Label** and full **prompt content** (required fields).
- **Icon** and **color badge** (`neutral`, `sky`, `emerald`, `amber`, `rose`, `violet`, `indigo`) shown in the popover grid and combobox.
- **Slash shortcut** — registers `/<shortcut>` in active agent composers when the prompt is enabled.
- **Target model** (`targetModelId`) — optionally switches the composer model before the prompt is sent.
- **Trigger type** — `fixed`, `rule`, or `ephemeral` (see section 6).

### Built-in Prompts

| Label     | Shortcut    | Trigger | Fires when                                                                                    |
| :-------- | :---------- | :------ | :-------------------------------------------------------------------------------------------- |
| Continue  | `/continue` | fixed   | Manually selected.                                                                            |
| Review    | `/review`   | fixed   | Manually selected.                                                                            |
| Fix Error | `/fix`      | rule    | Latest message contains `error`, `exception`, `failed`, `报错`, `失败`, …                     |
| Run Tests | `/test`     | rule    | Latest message contains `test`, `vitest`, `jest`, `spec`, `测试`, …                           |
| Proceed   | `/yes`      | rule    | Latest message asks for confirmation (`(y/n)`, `proceed?`, `approve`, `确认`, `是否继续`, …). |

Built-in prompts can be edited or disabled like any other item and restored via reset in the manager.

## 3. Using the Composer Popover (`Prompts | Skills`)

An active agent composer shows a `Sparkles` pill. Opening it defaults to the **Prompts** tab and silently prefetches **Skills** in the background:

- **Prompts tab**:
  - **Prompt grid**: a two-column grid of prompts that are currently active for this workspace. Selecting one fills/sends the prompt (and switches the model when the prompt declares `targetModelId`).
  - **AI ephemeral suggestions**: when **AI Suggestions** is enabled, confirmed `[y/n]` questions or choice lists detected in the latest idle assistant message appear as one-tap chips.
- **Skills tab**:
  - **Search & source grouping**: filters discovered `SKILL.md` skills (grouped by `Project`, `Repo`, `Personal`, `Admin`/`Builtin`, `Plugin`) plus session-reported `Built-in skills` and `Built-in commands`.
  - **Row actions**: tap a row to inspect details, click `Insert` (`CornerDownLeft`) to insert `/<name> ` into the active composer, or click `Pin` to toggle a global quick prompt for `/<name>`.
  - **Detail & invoke**: enter optional arguments and click **Invoke** to send `/<name> [args]`, **Insert** to populate the composer, or **Pin to Prompts**. Model-invoked skills (`user-invocable: false`) display a notice instead of invocation buttons.
  - **Open tab**: click the expand icon (`Maximize2`) in the header to open the full-screen **Skills** panel with complete `SKILL.md` instructions and file path copying.

### Supported Skill Discovery Paths

- **Claude**: `.claude/skills` (project up to repo root), `~/.claude/skills`, and `~/.claude/plugins/installed_plugins.json` (`plugin:skill`).
- **Codex**: `.agents/skills` and `.codex/skills` (project up to repo root), `~/.agents/skills`, `$CODEX_HOME/skills`, and `/etc/codex/skills`.
- **Hermes**: `$HERMES_HOME/skills` (flat and one-level category folders, skipping `.archive`, `.hub`, `_org`, etc.).
- **Antigravity**: `.agents/skills` and `.gemini/skills` (project up to repo root), `~/.agents/skills`, `~/.gemini/config/skills`, `~/.gemini/skills`, and `~/.gemini/antigravity-cli/builtin/skills`.
- **OpenCode**: `.opencode/skills` and `.agents/skills` (project up to repo root), `$XDG_CONFIG_HOME/opencode/skills`, `~/.opencode/skills`, and `~/.agents/skills`.
- **Pi / Oh My Pi**: `.pi/skills`, `.omp/skills`, and `.agents/skills` (project up to repo root), `~/.pi/agent/skills`, `~/.omp/agent/skills`, and `~/.agents/skills`.
- **Other providers**: surface live session-reported skills and commands via `agent.commands()`.

You can toggle **Enable Skills** and **Show Built-in Commands** under **Skills** in plugin settings.

## 4. Draft & New Workspace Selector

Draft and new-workspace composers get a `Combobox` item for Quick Tools. Search prompts by label and pick one to populate the composer input — model switching applies here too. Use it to start a fresh workspace with a favorite prompt pre-filled.

## 5. Slash Shortcuts

Every enabled prompt with a **shortcut** registers `/<shortcut>` in agent composers:

- `/continue` — sends the prompt content as-is.
- `/fix add retry logic` — appends the extra text as an additional line under the prompt content.

Shortcuts run in the current agent context, so they always act on the composer's own conversation. Removing the shortcut from a prompt (or disabling it) unregisters the command on the next sync.

## 6. Trigger Types

| Trigger     | Behavior                                                                                                                                                                                                       |
| :---------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fixed`     | Always shown in the popover grid and combobox.                                                                                                                                                                 |
| `rule`      | Surfaced when the latest assistant message matches the rule condition: **keywords**, a **regex**, **agent statuses** (`idle`, `running`, `error`), or **agent profiles**.                                      |
| `ephemeral` | Extracted from the latest idle assistant message: confirmed `(y/n)` binaries or anchored choice lists. Code blocks and status-report lines are ignored. Requires **AI Suggestions** to be enabled in settings. |

Ephemeral suggestions are transient by design — they are computed from the live conversation and never persisted to the prompt store.

## 7. Cross-Agent Collaboration (`Agents` Hub & `+ → Agent`)

When **Enable Cross-Agent Collaboration** is enabled in plugin settings (`Settings → Plugins → Quick Tools → Agents`, on by default), Quick Tools adds two collaborative workflows across same-workspace and cross-workspace agents:

### Composer Attachment (`+ → Agent`)

- Click **`+` → `Agent`** in any active agent composer (supports `>=0.17.3`).
- Search across active and recent agents by title, workspace name, or ID (results display a compact `★ <workspace>` badge for the current workspace and `[status] <title>`).
- Selecting an agent inserts a compact `@agent` XML reference block with bounded recent conversation context so your current agent can cite or inspect another session without bloated logs.

### `Agents` Panel (`quick-tools-agents`)

Open the panel from **Command Center (`⌘K`)** (`Agents Hub`, `Review Another Agent`, `Handoff to Agent`, `Dispatch Agent in Workspace`) or via slash commands in an active composer:

- `/agents` — opens the `Agents` panel on the default tab.
- `/review-agent` — opens the **Review** tab.
- `/handoff` — opens the **Handoff** tab.
- `/dispatch` — opens the **Dispatch** tab.

> Note: User-enabled quick-prompt shortcuts with the same slash name take precedence automatically over built-in collaboration slash aliases.

#### Three Panel Modes

1. **Review**: Pick any agent in the current or another workspace, inspect its `Live Preview` snapshot across `Brief (2K)` / `Compact (8K)` / `Detailed (20K)` or `Ref Only`, enter an optional review focus, and choose **Insert to Composer** or **Send Now**.
2. **Handoff**: Target an existing agent and pick:
   - **Direct Message** — send plain instructions immediately (`Queue`, `Steer`, or `Interrupt`; on standard hosts lacking turn behavior support, messages fall back to queued delivery cleanly).
   - **Smart Handoff** — runs through `/paseo-handoff` when installed on the host, or uses a structured 8-section fallback template when absent, with optional context snapshot and **Insert to Composer** / **Send Now**.
3. **Dispatch**: Launch a new agent inside an existing workspace or create a fresh Git worktree (`Branch off`, `Checkout branch`, `New branch name`), choose provider/model/mode and initial prompt (fresh task or handoff with current agent snapshot), and optionally append a report-back instruction targeting the originating agent. If worktree creation succeeds while agent creation fails, Quick Tools remembers the created workspace so you can retry directly without creating duplicate worktrees.

## 8. Workspace Labeling (`Local` / `WT`)

- **Auto-labeling**: With **Auto-label Workspaces** enabled (default), every newly created non-background workspace is tagged automatically via the `workspace.create.after` hook.
- **Manual sync**: Use **Sync Now** under **Workspace Labels** in settings to backfill labels on existing workspaces.
- **Colors**: `Local` defaults to `sky` and `WT` to `violet`; both can be changed from settings. Changing a color and syncing updates the host label catalog entry and re-colors existing labels.
- Workspaces that are background or archiving are skipped.

## 9. Host Data Storage and Privacy

- Prompt data lives under `<PASEO_HOME>/plugin-data/quick-tools/` as `quick-prompts.json` (global) and `project-quick-prompts.json` (per project).
- Files are written atomically with `0600` permissions on a shared host; a failed write never truncates existing data.
- Legacy `quick-prompts` data is migrated automatically on first load.
- The plugin has zero third-party runtime dependencies and stores nothing outside the Paseo host data directory.
