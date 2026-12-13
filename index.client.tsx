import { settingsRpc } from "@getpaseo/plugin";
import type { PluginClientContext, PluginButtonRegistration } from "@getpaseo/plugin/client";
import { QuickPromptsSettingsScreen } from "./client/settings-screen.js";
import { QuickToolsPopover } from "./client/popover.js";
import { QuickPromptsComposerItem } from "./client/composer-item.js";
import { SkillsPanel } from "./client/skills-panel.js";
import { AgentsPanel } from "./client/agents-panel.js";
import {
  setPendingAgentsPanelIntent,
  subscribeEnableAgentsSetting,
  type AgentsPanelMode,
  type WorkspaceLayoutLike,
} from "./client/use-agents-hub.js";
import {
  quickPromptsGlobalGetRpc,
  quickPromptsWorkspaceLabelsSyncRpc,
  quickToolsAgentAttachmentSource,
  type QuickPromptItem,
} from "./shared/contracts.js";
import { setCachedGlobalItems, subscribeGlobalQuickPrompts } from "./client/use-quick-prompts.js";

interface CollaborationCommandSpec {
  id: string;
  commandName: string;
  title: string;
  icon: string;
  keywords: readonly string[];
  description: string;
  argumentHint: string;
  mode?: AgentsPanelMode;
}

const COLLABORATION_COMMANDS: readonly CollaborationCommandSpec[] = [
  {
    id: "quick-tools-agents-hub",
    commandName: "agents",
    title: "Agents Hub",
    icon: "Bot",
    keywords: ["agents", "collaboration", "cross-agent", "hub"],
    description: "Open Cross-Agent Collaboration hub",
    argumentHint: "[query]",
  },
  {
    id: "quick-tools-review-agent",
    commandName: "review-agent",
    title: "Review Agent",
    icon: "Eye",
    keywords: ["review", "agent", "snapshot", "context"],
    description: "Review another agent's context snapshot",
    argumentHint: "[agent query]",
    mode: "review",
  },
  {
    id: "quick-tools-handoff-agent",
    commandName: "handoff",
    title: "Handoff to Agent",
    icon: "ArrowRightLeft",
    keywords: ["handoff", "delegate", "agent", "message"],
    description: "Hand off a task to another agent",
    argumentHint: "[agent query]",
    mode: "handoff",
  },
  {
    id: "quick-tools-dispatch-agent",
    commandName: "dispatch",
    title: "Dispatch Across Workspaces",
    icon: "GitBranch",
    keywords: ["dispatch", "worktree", "workspace", "spawn", "agent"],
    description: "Dispatch a new agent across workspaces or worktrees",
    argumentHint: "[workspace or task]",
    mode: "dispatch",
  },
];

function openAgentsPanel(context: {
  openPanel?: (id: string, options?: { location?: "workspace" | "explorer" }) => void;
  workspaceLayout?: WorkspaceLayoutLike;
}): void {
  if (typeof context.workspaceLayout?.open === "function") {
    try {
      context.workspaceLayout.open({ panelId: "quick-tools-agents" });
      return;
    } catch {
      // Fall back to openPanel on hosts where workspaceLayout.open rejects panel targets
    }
  }
  context.openPanel?.("quick-tools-agents");
}

function resolveEnableAgentsSetting(result: unknown): boolean {
  if (!result || typeof result !== "object") return true;
  const record = result as { status?: unknown; values?: unknown };
  if (record.status !== "ready" || !record.values || typeof record.values !== "object") {
    return true;
  }
  const values = record.values as { enableAgents?: unknown };
  return typeof values.enableAgents === "boolean" ? values.enableAgents : true;
}

export default function contribute(client: PluginClientContext) {
  const cleanups: Array<() => void> = [];

  const clientWorkspaceLayout = (client as { workspaceLayout?: WorkspaceLayoutLike })
    .workspaceLayout;
  const hasWorkspaceLayout = typeof clientWorkspaceLayout?.open === "function";
  const hasSkillsPanel =
    (typeof client.addAgentPanel === "function" ||
      typeof client.addWorkspacePanel === "function") &&
    typeof client.openPanel === "function";
  const hasAgentsPanel =
    (typeof client.addAgentPanel === "function" ||
      typeof client.addWorkspacePanel === "function") &&
    (typeof client.openPanel === "function" || hasWorkspaceLayout);

  // 1. Register Composer Pill using native Paseo API
  const pills = new Map<string, { workspaceId: string; registration: PluginButtonRegistration }>();
  let stopped = false;
  const lifetime = new AbortController();

  const removePill = (agentId: string) => {
    pills.get(agentId)?.registration.remove();
    pills.delete(agentId);
  };

  const registerPill = (agent: { id: string; workspaceId?: string | null }) => {
    if (stopped) return;
    if (!agent.workspaceId) {
      removePill(agent.id);
      return;
    }
    const workspaceId = agent.workspaceId;
    const agentId = agent.id;
    const existing = pills.get(agentId);
    if (existing) {
      if (existing.workspaceId === workspaceId) return;
      existing.registration.remove();
      pills.delete(agentId);
    }
    const registration = client.addComposerPill({
      id: "quick-tools",
      workspaceId,
      agentId,
      button: {
        title: "Quick Tools",
        label: "​",
        icon: "Sparkles",
        behavior: {
          kind: "popover",
          Content: (props) => (
            <QuickToolsPopover
              {...props}
              workspaceId={workspaceId}
              agentId={agentId}
              onOpenSettings={() => client.openSettings("quick-tools")}
              onOpenSkillsPanel={
                hasSkillsPanel
                  ? () => client.openPanel("quick-tools-skills", { workspaceId, agentId })
                  : undefined
              }
            />
          ),
        },
      },
    });
    pills.set(agentId, { workspaceId, registration });
  };

  if (client.paseo?.agents) {
    void client.paseo.agents
      .list({ subscribe: {}, signal: lifetime.signal })
      .then(({ subscription }) => {
        subscription.subscribe({
          snapshot: ({ entries }) => {
            for (const { registration } of pills.values()) registration.remove();
            pills.clear();
            for (const { agent } of entries) registerPill(agent);
          },
          update: (message) => {
            if (message.type !== "agent_update") return;
            const update = message.payload;
            if (update.kind === "remove") removePill(update.agentId);
            else registerPill(update.agent);
          },
        });
        return undefined;
      })
      .catch((error) => {
        if (!stopped) console.error("[QuickTools] Agent observation failed", error);
      });
  }

  cleanups.push(() => {
    stopped = true;
    lifetime.abort();
    for (const { registration } of pills.values()) registration.remove();
    pills.clear();
  });

  // 2. Register composer item for Draft and New Workspace composers (non-intrusive SDK seam)
  if (typeof client.addComposerItem === "function") {
    cleanups.push(
      client.addComposerItem({
        id: "quick-prompts-draft",
        Component: QuickPromptsComposerItem,
      }),
    );
  }

  // 3. Register Skills agent panel
  if (typeof client.addAgentPanel === "function") {
    cleanups.push(
      client.addAgentPanel({
        id: "quick-tools-skills",
        title: "Skills",
        icon: "Sparkles",
        Component: SkillsPanel,
      }),
    );
  } else if (typeof client.addWorkspacePanel === "function") {
    cleanups.push(
      client.addWorkspacePanel({
        id: "quick-tools-skills",
        title: "Skills",
        icon: "Sparkles",
        context: "agent",
        Component: SkillsPanel,
      }),
    );
  }

  // 4. Register settings screen
  cleanups.push(
    client.addSettingsScreen({
      id: "quick-tools",
      title: "Quick Tools",
      icon: "Sparkles",
      Component: QuickPromptsSettingsScreen,
    }),
  );

  // 5. Register Command Center items
  cleanups.push(
    client.addCommandCenterItem({
      id: "quick-tools-settings",
      title: "Configure Quick Tools",
      icon: "Sparkles",
      context: "global",
      onSelect({ openSettings }) {
        openSettings("quick-tools");
      },
    }),
  );

  if (hasSkillsPanel) {
    cleanups.push(
      client.addCommandCenterItem({
        id: "quick-tools-open-skills",
        title: "Skills",
        icon: "Sparkles",
        keywords: ["skill", "skills", "agent skills", "quick tools"],
        context: "agent",
        onSelect({ openPanel }) {
          openPanel("quick-tools-skills");
        },
      }),
    );
  }

  // 6. Register Cross-Agent Collaboration features when enableAgents is enabled
  let agentCleanups: Array<() => void> = [];

  function syncAgentsFeatures(enableAgents: boolean) {
    for (const cleanup of agentCleanups) cleanup();
    agentCleanups = [];
    if (!enableAgents) return;

    if (typeof client.addAttachmentSource === "function") {
      agentCleanups.push(client.addAttachmentSource(quickToolsAgentAttachmentSource));
    }

    if (typeof client.addAgentPanel === "function") {
      agentCleanups.push(
        client.addAgentPanel({
          id: "quick-tools-agents",
          title: "Agents",
          icon: "Bot",
          Component: AgentsPanel,
        }),
      );
    } else if (typeof client.addWorkspacePanel === "function") {
      agentCleanups.push(
        client.addWorkspacePanel({
          id: "quick-tools-agents",
          title: "Agents",
          icon: "Bot",
          context: "agent",
          Component: AgentsPanel,
        }),
      );
    }

    if (hasAgentsPanel && typeof client.addCommandCenterItem === "function") {
      for (const spec of COLLABORATION_COMMANDS) {
        agentCleanups.push(
          client.addCommandCenterItem({
            id: spec.id,
            title: spec.title,
            icon: spec.icon,
            keywords: [...spec.keywords],
            context: "agent",
            onSelect(context) {
              setPendingAgentsPanelIntent(context.agent.id, {
                mode: spec.mode,
              });
              openAgentsPanel(context as Parameters<typeof openAgentsPanel>[0]);
            },
          }),
        );
      }
    }
  }

  // 7. Register client slash commands for global prompt shortcuts, followed by collaboration commands
  let slashCleanups: Array<() => void> = [];

  function registerSlashCommands(items: QuickPromptItem[], enableAgents: boolean) {
    for (const cleanup of slashCleanups) cleanup();
    slashCleanups = [];

    if (typeof client.addSlashCommand !== "function") return;

    const usedShortcuts = new Set<string>();
    // Host addSlashCommand validates names against ^[a-z][a-z0-9-]*$ and throws on
    // mismatch, which would abort the whole registration pass. Skip illegal shortcuts
    // instead of letting one bad entry break saving and unregister every command.
    const validShortcut = /^[a-z][a-z0-9-]*$/;

    for (const item of items) {
      if (!item.shortcut || !item.enabled) continue;
      const shortcutName = item.shortcut.trim().toLowerCase().replace(/^\/+/, "");
      if (!validShortcut.test(shortcutName)) continue;
      usedShortcuts.add(shortcutName);
      slashCleanups.push(
        client.addSlashCommand({
          name: shortcutName,
          description: item.content,
          argumentHint: "",
          context: "agent",
          async onSubmit(context) {
            const text = context.args?.trim()
              ? `${item.content}\n${context.args.trim()}`
              : item.content;
            await context.paseo.agents.ref(context.agent.id).send(text);
          },
        }),
      );
    }

    if (!enableAgents) return;

    for (const spec of COLLABORATION_COMMANDS) {
      if (usedShortcuts.has(spec.commandName)) continue;
      slashCleanups.push(
        client.addSlashCommand({
          name: spec.commandName,
          description: spec.description,
          argumentHint: spec.argumentHint,
          context: "agent",
          onSubmit(context) {
            const query = context.args?.trim() ?? "";
            setPendingAgentsPanelIntent(context.agent.id, {
              mode: spec.mode,
              query: query || undefined,
            });
            openAgentsPanel(context as Parameters<typeof openAgentsPanel>[0]);
          },
        }),
      );
    }
  }

  let currentEnableAgents = true;
  let currentGlobalItems: QuickPromptItem[] = [];
  let initialLoadComplete = false;

  // Initial load: read settings (for enableAgents) and global quick prompts
  const settingsPromise = client.rpc(settingsRpc("quick-tools").read, {}).catch(() => null);
  const promptsPromise = client.rpc(quickPromptsGlobalGetRpc, {}).catch(() => null);

  void Promise.all([settingsPromise, promptsPromise]).then(([settingsRes, promptsRes]) => {
    if (stopped) return;
    currentEnableAgents = resolveEnableAgentsSetting(settingsRes);
    syncAgentsFeatures(currentEnableAgents);
    currentGlobalItems = promptsRes?.items ?? [];
    if (promptsRes?.items) {
      setCachedGlobalItems(currentGlobalItems);
    }
    initialLoadComplete = true;
    registerSlashCommands(currentGlobalItems, currentEnableAgents);
  });

  cleanups.push(
    subscribeEnableAgentsSetting((enabled) => {
      if (stopped) return;
      currentEnableAgents = enabled;
      syncAgentsFeatures(currentEnableAgents);
      if (initialLoadComplete) {
        registerSlashCommands(currentGlobalItems, currentEnableAgents);
      }
    }),
  );

  cleanups.push(
    subscribeGlobalQuickPrompts((items) => {
      if (stopped) return;
      currentGlobalItems = items;
      if (initialLoadComplete) {
        registerSlashCommands(currentGlobalItems, currentEnableAgents);
      }
    }),
  );

  // Backfill Local / WT labels for existing workspaces when auto-labeling is enabled
  void client.rpc(quickPromptsWorkspaceLabelsSyncRpc, {}).catch((error) => {
    if (!stopped) {
      console.warn("[QuickTools] Initial workspace label sync failed:", error);
    }
  });

  return () => {
    for (const cleanup of cleanups) {
      cleanup();
    }
    for (const cleanup of agentCleanups) {
      cleanup();
    }
    for (const cleanup of slashCleanups) {
      cleanup();
    }
  };
}
