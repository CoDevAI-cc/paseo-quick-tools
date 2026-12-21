import { beforeEach, describe, expect, it, vi } from "vitest";
import type React from "react";
import contribute from "../index.client.js";
import {
  clearPendingAgentsPanelIntents,
  consumePendingAgentsPanelIntent,
  notifyEnableAgentsChanged,
} from "../client/use-agents-hub.js";
import { setCachedGlobalItems } from "../client/use-quick-prompts.js";
import { quickToolsAgentAttachmentSource } from "../shared/contracts.js";
import type {
  PluginAgentPanelContribution,
  PluginButtonContentProps,
  PluginButtonRegistration,
  PluginClientContext,
  PluginClientSlashCommandContribution,
  PluginCommandCenterItemContribution,
  PluginComposerItemContribution,
  PluginComposerPillContribution,
  PluginSettingsScreenContribution,
} from "@getpaseo/plugin/client";

describe("Quick Prompts Client Entrypoint", () => {
  beforeEach(() => {
    clearPendingAgentsPanelIntents();
  });

  it("registers composer pill, composer item, panels, attachment source, settings, command center items, and slash commands", async () => {
    const pills: PluginComposerPillContribution[] = [];
    const composerItems: PluginComposerItemContribution[] = [];
    const agentPanels: PluginAgentPanelContribution[] = [];
    const attachmentSources: unknown[] = [];
    const settingsScreens: PluginSettingsScreenContribution[] = [];
    const commandCenterItems: PluginCommandCenterItemContribution[] = [];
    const slashCommands: PluginClientSlashCommandContribution[] = [];
    let onAgentUpdate: ((message: any) => void) | null = null;

    const client: Partial<PluginClientContext> = {
      paseo: {
        agents: {
          list: vi.fn().mockResolvedValue({
            subscription: {
              subscribe: vi.fn(({ snapshot, update }) => {
                onAgentUpdate = update;
                snapshot({
                  entries: [{ agent: { id: "agent-1", workspaceId: "ws-1" } }],
                });
              }),
            },
          }),
        },
      } as any,
      rpc: vi.fn(async (contract: { name: string }) => {
        if (contract.name === "settings.quick-tools.read") {
          return {
            status: "ready",
            revision: "rev-1",
            values: { enableAgents: true },
          };
        }
        if (contract.name === "quick_tools.prompts.global.get.request") {
          return {
            items: [
              { shortcut: "continue", content: "c", enabled: true },
              { shortcut: "review", content: "r", enabled: true },
              { shortcut: "fix", content: "f", enabled: true },
              { shortcut: "test", content: "t", enabled: true },
              { shortcut: "yes", content: "y", enabled: true },
            ],
          };
        }
        return { tagged: 0, skipped: 0 };
      }) as any,
      openPanel: vi.fn(),
      addAttachmentSource: vi.fn((contribution) => {
        attachmentSources.push(contribution);
        return () => {
          const idx = attachmentSources.indexOf(contribution);
          if (idx !== -1) attachmentSources.splice(idx, 1);
        };
      }),
      addComposerPill: vi.fn(
        (contribution: PluginComposerPillContribution): PluginButtonRegistration => {
          pills.push(contribution);
          return {
            update: vi.fn(),
            remove: vi.fn(() => {
              const idx = pills.indexOf(contribution);
              if (idx !== -1) pills.splice(idx, 1);
            }),
          };
        },
      ),
      addComposerItem: vi.fn((contribution: PluginComposerItemContribution) => {
        composerItems.push(contribution);
        return () => {
          const idx = composerItems.indexOf(contribution);
          if (idx !== -1) composerItems.splice(idx, 1);
        };
      }),
      addAgentPanel: vi.fn((contribution: PluginAgentPanelContribution) => {
        agentPanels.push(contribution);
        return () => {
          const idx = agentPanels.indexOf(contribution);
          if (idx !== -1) agentPanels.splice(idx, 1);
        };
      }),
      addSettingsScreen: vi.fn((contribution: PluginSettingsScreenContribution) => {
        settingsScreens.push(contribution);
        return () => {
          const idx = settingsScreens.indexOf(contribution);
          if (idx !== -1) settingsScreens.splice(idx, 1);
        };
      }),
      addCommandCenterItem: vi.fn((contribution: PluginCommandCenterItemContribution) => {
        commandCenterItems.push(contribution);
        return () => {
          const idx = commandCenterItems.indexOf(contribution);
          if (idx !== -1) commandCenterItems.splice(idx, 1);
        };
      }),
      addSlashCommand: vi.fn((contribution: PluginClientSlashCommandContribution) => {
        slashCommands.push(contribution);
        return () => {
          const idx = slashCommands.indexOf(contribution);
          if (idx !== -1) slashCommands.splice(idx, 1);
        };
      }),
    };

    const cleanup = contribute(client as PluginClientContext);

    await new Promise<void>((resolve) => {
      setTimeout(() => {
        expect(client.addComposerPill).toHaveBeenCalledTimes(1);
        expect(pills.length).toBe(1);
        expect(pills[0].id).toBe("quick-tools");
        expect(pills[0].button.behavior.kind).toBe("popover");

        // Popover Content forwards onOpenSkillsPanel -> client.openPanel
        const behavior = pills[0].button.behavior;
        if (behavior.kind === "popover") {
          const ContentFn = behavior.Content as React.FunctionComponent<PluginButtonContentProps>;
          const element = ContentFn({
            context: "agent",
            workspaceId: "ws-1",
            agentId: "agent-1",
            theme: {} as any,
            host: { id: "h1", label: "Local" },
            layout: { compact: false, platform: "web" },
            close: vi.fn(),
          }) as React.ReactElement<{ onOpenSkillsPanel?: () => void }>;
          element.props.onOpenSkillsPanel?.();
          expect(client.openPanel).toHaveBeenCalledWith("quick-tools-skills", {
            workspaceId: "ws-1",
            agentId: "agent-1",
          });
        }

        // Subsequent upsert for the same workspace keeps the pill pinned in place (no remove + re-add)
        onAgentUpdate?.({
          type: "agent_update",
          payload: {
            kind: "upsert",
            agent: { id: "agent-1", workspaceId: "ws-1" },
          },
        });
        expect(client.addComposerPill).toHaveBeenCalledTimes(1);
        expect(pills).toHaveLength(1);

        // Clearing workspaceId removes the pill
        onAgentUpdate?.({
          type: "agent_update",
          payload: {
            kind: "upsert",
            agent: { id: "agent-1", workspaceId: null },
          },
        });
        expect(pills).toHaveLength(0);

        // Re-assigning workspaceId re-registers the pill
        onAgentUpdate?.({
          type: "agent_update",
          payload: {
            kind: "upsert",
            agent: { id: "agent-1", workspaceId: "ws-1" },
          },
        });
        expect(client.addComposerPill).toHaveBeenCalledTimes(2);
        expect(pills).toHaveLength(1);

        expect(client.addComposerItem).toHaveBeenCalledTimes(1);
        expect(composerItems).toHaveLength(1);
        expect(composerItems[0].id).toBe("quick-prompts-draft");

        expect(attachmentSources).toEqual([quickToolsAgentAttachmentSource]);

        expect(client.addAgentPanel).toHaveBeenCalledTimes(2);
        expect(agentPanels).toHaveLength(2);
        expect(agentPanels[0]).toMatchObject({
          id: "quick-tools-skills",
          title: "Skills",
          icon: "Sparkles",
        });
        expect(agentPanels[1]).toMatchObject({
          id: "quick-tools-agents",
          title: "Agents",
          icon: "Bot",
        });
        expect(typeof agentPanels[0].Component).toBe("function");
        expect(typeof agentPanels[1].Component).toBe("function");

        expect(client.addSettingsScreen).toHaveBeenCalledTimes(1);
        expect(settingsScreens).toHaveLength(1);
        expect(settingsScreens[0].id).toBe("quick-tools");

        expect(commandCenterItems.map((item) => item.id)).toEqual([
          "quick-tools-settings",
          "quick-tools-open-skills",
          "quick-tools-agents-hub",
          "quick-tools-review-agent",
          "quick-tools-handoff-agent",
          "quick-tools-dispatch-agent",
        ]);
        const openSkillsCommand = commandCenterItems[1];
        if (openSkillsCommand.context === "agent") {
          const openPanel = vi.fn();
          void openSkillsCommand.onSelect({ openPanel } as any);
          expect(openPanel).toHaveBeenCalledWith("quick-tools-skills");
        }

        // Command Center Agents item uses workspaceLayout.open when present, else falls back to openPanel
        const handoffCommand = commandCenterItems.find(
          (item) => item.id === "quick-tools-handoff-agent",
        );
        expect(handoffCommand?.context).toBe("agent");
        if (handoffCommand?.context === "agent") {
          const openPanel = vi.fn();
          const layoutOpen = vi.fn();
          void handoffCommand.onSelect({
            agent: { id: "agent-1" },
            openPanel,
            workspaceLayout: { open: layoutOpen },
          } as any);
          expect(layoutOpen).toHaveBeenCalledWith({ panelId: "quick-tools-agents" });
          expect(openPanel).not.toHaveBeenCalled();
          expect(consumePendingAgentsPanelIntent("agent-1")).toEqual({ mode: "handoff" });

          void handoffCommand.onSelect({
            agent: { id: "agent-1" },
            openPanel,
          } as any);
          expect(openPanel).toHaveBeenCalledWith("quick-tools-agents");
        }

        // Slash commands include user prompt shortcuts followed by collaboration commands
        expect(slashCommands.map((cmd) => cmd.name)).toEqual([
          "continue",
          "review",
          "fix",
          "test",
          "yes",
          "agents",
          "review-agent",
          "handoff",
          "dispatch",
        ]);

        const reviewSlash = slashCommands.find((cmd) => cmd.name === "review-agent");
        if (reviewSlash?.context === "agent") {
          const openPanel = vi.fn();
          void reviewSlash.onSubmit({
            agent: { id: "agent-1" },
            args: "  api worker ",
            openPanel,
          } as any);
          expect(consumePendingAgentsPanelIntent("agent-1")).toEqual({
            mode: "review",
            query: "api worker",
          });
          expect(openPanel).toHaveBeenCalledWith("quick-tools-agents");
        }

        expect(client.rpc).toHaveBeenCalledWith(
          expect.objectContaining({ name: "quick_tools.workspace_labels.sync.request" }),
          {},
        );

        cleanup();
        expect(pills).toHaveLength(0);
        expect(composerItems).toHaveLength(0);
        expect(attachmentSources).toHaveLength(0);
        expect(agentPanels).toHaveLength(0);
        expect(settingsScreens).toHaveLength(0);
        expect(commandCenterItems).toHaveLength(0);
        expect(slashCommands).toHaveLength(0);
        resolve();
      }, 25);
    });
  });

  it("falls back to addWorkspacePanel when addAgentPanel is absent and skips addAttachmentSource on older hosts", async () => {
    const workspacePanels: any[] = [];
    const client: Partial<PluginClientContext> = {
      rpc: vi.fn().mockResolvedValue({ items: [] }),
      addWorkspacePanel: vi.fn((contribution) => {
        workspacePanels.push(contribution);
        return () => {
          const idx = workspacePanels.indexOf(contribution);
          if (idx !== -1) workspacePanels.splice(idx, 1);
        };
      }),
      addSettingsScreen: vi.fn(() => () => {}),
      addCommandCenterItem: vi.fn(() => () => {}),
    };

    const cleanup = contribute(client as PluginClientContext);
    await new Promise((r) => setTimeout(r, 25));

    expect(workspacePanels).toHaveLength(2);
    expect(workspacePanels[0]).toMatchObject({
      id: "quick-tools-skills",
      title: "Skills",
      icon: "Sparkles",
      context: "agent",
    });
    expect(workspacePanels[1]).toMatchObject({
      id: "quick-tools-agents",
      title: "Agents",
      icon: "Bot",
      context: "agent",
    });

    cleanup();
    expect(workspacePanels).toHaveLength(0);
  });

  it("omits panel command center items when openPanel and workspaceLayout are unavailable", async () => {
    const pills: PluginComposerPillContribution[] = [];
    const commandCenterItems: PluginCommandCenterItemContribution[] = [];
    const client: Partial<PluginClientContext> = {
      paseo: {
        agents: {
          list: vi.fn().mockResolvedValue({
            subscription: {
              subscribe: vi.fn(({ snapshot }) => {
                snapshot({
                  entries: [{ agent: { id: "agent-1", workspaceId: "ws-1" } }],
                });
              }),
            },
          }),
        },
      } as any,
      rpc: vi.fn().mockResolvedValue({ items: [] }),
      addComposerPill: vi.fn((contribution) => {
        pills.push(contribution);
        return { update: vi.fn(), remove: vi.fn() };
      }),
      addAgentPanel: vi.fn(() => () => {}),
      addSettingsScreen: vi.fn(() => () => {}),
      addCommandCenterItem: vi.fn((contribution) => {
        commandCenterItems.push(contribution);
        return () => {};
      }),
    };

    const cleanup = contribute(client as PluginClientContext);

    await new Promise<void>((resolve) => {
      setTimeout(() => {
        expect(commandCenterItems.map((i) => i.id)).toEqual(["quick-tools-settings"]);
        const behavior = pills[0]?.button.behavior;
        expect(behavior?.kind).toBe("popover");
        if (behavior?.kind === "popover") {
          const ContentFn = behavior.Content as React.FunctionComponent<PluginButtonContentProps>;
          const element = ContentFn({
            context: "agent",
            workspaceId: "ws-1",
            agentId: "agent-1",
            theme: {} as any,
            host: { id: "h1", label: "Local" },
            layout: { compact: false, platform: "web" },
            close: vi.fn(),
          }) as React.ReactElement<{ onOpenSkillsPanel?: () => void }>;
          expect(element.props.onOpenSkillsPanel).toBeUndefined();
        }
        cleanup();
        resolve();
      }, 25);
    });
  });

  it("yields colliding collaboration slash commands to enabled user shortcuts and respects enableAgents=false", async () => {
    const slashCommands: PluginClientSlashCommandContribution[] = [];
    const attachmentSources: unknown[] = [];
    const agentPanels: PluginAgentPanelContribution[] = [];
    const commandCenterItems: PluginCommandCenterItemContribution[] = [];

    const clientCollision: Partial<PluginClientContext> = {
      rpc: vi.fn(async (contract: { name: string }) => {
        if (contract.name === "settings.quick-tools.read") {
          return { status: "ready", revision: "rev-1", values: { enableAgents: true } };
        }
        if (contract.name === "quick_tools.prompts.global.get.request") {
          return {
            items: [
              { shortcut: "/handoff", content: "User handoff", enabled: true },
              { shortcut: "dispatch", content: "Disabled dispatch", enabled: false },
            ],
          };
        }
        return {};
      }) as any,
      openPanel: vi.fn(),
      addAttachmentSource: vi.fn((c) => {
        attachmentSources.push(c);
        return () => {
          const idx = attachmentSources.indexOf(c);
          if (idx !== -1) attachmentSources.splice(idx, 1);
        };
      }),
      addAgentPanel: vi.fn((c) => {
        agentPanels.push(c);
        return () => {
          const idx = agentPanels.indexOf(c);
          if (idx !== -1) agentPanels.splice(idx, 1);
        };
      }),
      addSettingsScreen: vi.fn(() => () => {}),
      addCommandCenterItem: vi.fn((c) => {
        commandCenterItems.push(c);
        return () => {
          const idx = commandCenterItems.indexOf(c);
          if (idx !== -1) commandCenterItems.splice(idx, 1);
        };
      }),
      addSlashCommand: vi.fn((c) => {
        slashCommands.push(c);
        return () => {
          const idx = slashCommands.indexOf(c);
          if (idx !== -1) slashCommands.splice(idx, 1);
        };
      }),
    };

    const cleanup1 = contribute(clientCollision as PluginClientContext);
    await new Promise((r) => setTimeout(r, 25));

    // Enabled user shortcut "/handoff" (normalized to "handoff") wins and skips collaboration /handoff; disabled "dispatch" does not block /dispatch
    expect(slashCommands.map((c) => c.name)).toEqual([
      "handoff",
      "agents",
      "review-agent",
      "dispatch",
    ]);
    expect(slashCommands[0].description).toBe("User handoff");

    // Hot-updating global prompts re-registers slash commands immediately
    setCachedGlobalItems([
      {
        id: "u1",
        label: "Custom",
        shortcut: "custom",
        content: "Custom prompt",
        triggerType: "fixed",
        enabled: true,
        createdAt: 1,
        order: 0,
      },
    ]);
    expect(slashCommands.map((c) => c.name)).toEqual([
      "custom",
      "agents",
      "review-agent",
      "handoff",
      "dispatch",
    ]);

    // Toggling enableAgents=false tears down collaboration registrations immediately
    notifyEnableAgentsChanged(false);
    expect(attachmentSources).toHaveLength(0);
    expect(agentPanels.map((p) => p.id)).toEqual(["quick-tools-skills"]);
    expect(commandCenterItems.map((c) => c.id)).toEqual([
      "quick-tools-settings",
      "quick-tools-open-skills",
    ]);
    expect(slashCommands.map((c) => c.name)).toEqual(["custom"]);

    // Toggling enableAgents=true restores them immediately
    notifyEnableAgentsChanged(true);
    expect(attachmentSources).toHaveLength(1);
    expect(agentPanels.map((p) => p.id)).toEqual(["quick-tools-skills", "quick-tools-agents"]);
    expect(slashCommands.map((c) => c.name)).toEqual([
      "custom",
      "agents",
      "review-agent",
      "handoff",
      "dispatch",
    ]);
    cleanup1();

    // When enableAgents is false, no attachment source, agents panel, collaboration command center items, or collab slash commands register
    const disabledSlash: PluginClientSlashCommandContribution[] = [];
    const disabledPanels: PluginAgentPanelContribution[] = [];
    const disabledCommands: PluginCommandCenterItemContribution[] = [];
    const addAttachmentSource = vi.fn(() => () => {});

    const clientDisabled: Partial<PluginClientContext> = {
      rpc: vi.fn(async (contract: { name: string }) => {
        if (contract.name === "settings.quick-tools.read") {
          return { status: "ready", revision: "rev-1", values: { enableAgents: false } };
        }
        if (contract.name === "quick_tools.prompts.global.get.request") {
          return { items: [{ shortcut: "continue", content: "c", enabled: true }] };
        }
        return {};
      }) as any,
      openPanel: vi.fn(),
      addAttachmentSource,
      addAgentPanel: vi.fn((c) => {
        disabledPanels.push(c);
        return () => {};
      }),
      addSettingsScreen: vi.fn(() => () => {}),
      addCommandCenterItem: vi.fn((c) => {
        disabledCommands.push(c);
        return () => {};
      }),
      addSlashCommand: vi.fn((c) => {
        disabledSlash.push(c);
        return () => {};
      }),
    };

    const cleanup2 = contribute(clientDisabled as PluginClientContext);
    await new Promise((r) => setTimeout(r, 25));

    expect(addAttachmentSource).not.toHaveBeenCalled();
    expect(disabledPanels.map((p) => p.id)).toEqual(["quick-tools-skills"]);
    expect(disabledCommands.map((c) => c.id)).toEqual([
      "quick-tools-settings",
      "quick-tools-open-skills",
    ]);
    expect(disabledSlash.map((c) => c.name)).toEqual(["continue"]);
    cleanup2();
  });

  it("skips illegal shortcuts instead of throwing when the host validates slash command names", async () => {
    const slashCommands: PluginClientSlashCommandContribution[] = [];

    const client: Partial<PluginClientContext> = {
      rpc: vi.fn(async (contract: { name: string }) => {
        if (contract.name === "settings.quick-tools.read") {
          return { status: "ready", revision: "rev-1", values: { enableAgents: false } };
        }
        if (contract.name === "quick_tools.prompts.global.get.request") {
          return {
            items: [
              { id: "ok", shortcut: "deploy", content: "d", enabled: true },
              { id: "upper", shortcut: "Analyze", content: "a", enabled: true },
              { id: "slash", shortcut: "/beta", content: "b", enabled: true },
              { id: "space", shortcut: "run tests", content: "r", enabled: true },
            ],
          };
        }
        return {};
      }) as any,
      openPanel: vi.fn(),
      addAttachmentSource: vi.fn(() => () => {}),
      addAgentPanel: vi.fn(() => () => {}),
      addSettingsScreen: vi.fn(() => () => {}),
      addCommandCenterItem: vi.fn(() => () => {}),
      // Mirror the real host: names must match ^[a-z][a-z0-9-]*$ or registration throws.
      addSlashCommand: vi.fn((c: PluginClientSlashCommandContribution) => {
        if (!/^[a-z][a-z0-9-]*$/.test(c.name)) {
          throw new Error(`Invalid client slash command name: ${c.name}`);
        }
        slashCommands.push(c);
        return () => {
          const idx = slashCommands.indexOf(c);
          if (idx !== -1) slashCommands.splice(idx, 1);
        };
      }),
    };

    const cleanup = contribute(client as PluginClientContext);
    await new Promise((r) => setTimeout(r, 25));

    expect(slashCommands.map((c) => c.name)).toEqual(["deploy", "analyze", "beta"]);
    // Names are normalized before reaching the host so legacy data like "Analyze" or "/beta" keeps working.
    expect(client.addSlashCommand).not.toHaveBeenCalledWith(
      expect.objectContaining({ name: expect.stringMatching(/[A-Z/]/) }),
    );
    // Updating the cache re-registers commands; illegal entries must not throw here either.
    expect(() => {
      setCachedGlobalItems([
        {
          id: "bad",
          label: "Bad",
          shortcut: "Analyze",
          content: "a",
          triggerType: "fixed",
          enabled: true,
          createdAt: 1,
          order: 0,
        },
        {
          id: "good",
          label: "Good",
          shortcut: "ship",
          content: "s",
          triggerType: "fixed",
          enabled: true,
          createdAt: 2,
          order: 1,
        },
      ]);
    }).not.toThrow();
    expect(slashCommands.map((c) => c.name)).toEqual(["analyze", "ship"]);
    cleanup();
  });

  it("binds each slash command and command center handler to its own item rather than the final loop entry", async () => {
    const commandCenterItems: PluginCommandCenterItemContribution[] = [];
    const slashCommands: PluginClientSlashCommandContribution[] = [];
    const openPanel = vi.fn();

    const client: Partial<PluginClientContext> = {
      rpc: vi.fn(async (contract: { name: string }) => {
        if (contract.name === "settings.quick-tools.read") {
          return { status: "ready", revision: "rev-1", values: { enableAgents: true } };
        }
        if (contract.name === "quick_tools.prompts.global.get.request") {
          return {
            items: [
              { shortcut: "/alpha", content: "First prompt", enabled: true },
              { shortcut: "/beta", content: "Second prompt", enabled: true },
            ],
          };
        }
        return {};
      }) as any,
      openPanel,
      addAttachmentSource: vi.fn(() => () => {}),
      addAgentPanel: vi.fn(() => () => {}),
      addSettingsScreen: vi.fn(() => () => {}),
      addCommandCenterItem: vi.fn((contribution: PluginCommandCenterItemContribution) => {
        commandCenterItems.push(contribution);
        return () => {
          const idx = commandCenterItems.indexOf(contribution);
          if (idx !== -1) commandCenterItems.splice(idx, 1);
        };
      }),
      addSlashCommand: vi.fn((contribution: PluginClientSlashCommandContribution) => {
        slashCommands.push(contribution);
        return () => {
          const idx = slashCommands.indexOf(contribution);
          if (idx !== -1) slashCommands.splice(idx, 1);
        };
      }),
    };

    const cleanup = contribute(client as PluginClientContext);
    try {
      await new Promise((r) => setTimeout(r, 25));

      expect(slashCommands.map((c) => c.name)).toEqual([
        "alpha",
        "beta",
        "agents",
        "review-agent",
        "handoff",
        "dispatch",
      ]);

      const alphaSlash = slashCommands.find((c) => c.name === "alpha");
      const betaSlash = slashCommands.find((c) => c.name === "beta");
      expect(alphaSlash?.context).toBe("agent");
      expect(betaSlash?.context).toBe("agent");

      const send = vi.fn().mockResolvedValue(undefined);
      const ref = vi.fn(() => ({ send }));

      if (alphaSlash?.context === "agent") {
        await alphaSlash.onSubmit({
          agent: { id: "agent-1" },
          args: "",
          paseo: { agents: { ref } },
        } as any);
        expect(ref).toHaveBeenCalledWith("agent-1");
        expect(send).toHaveBeenNthCalledWith(1, "First prompt");

        await alphaSlash.onSubmit({
          agent: { id: "agent-1" },
          args: "  extra details ",
          paseo: { agents: { ref } },
        } as any);
        expect(send).toHaveBeenNthCalledWith(2, "First prompt\nextra details");
      }

      if (betaSlash?.context === "agent") {
        await betaSlash.onSubmit({
          agent: { id: "agent-1" },
          args: "",
          paseo: { agents: { ref } },
        } as any);
        expect(send).toHaveBeenNthCalledWith(3, "Second prompt");
      }

      const agentsHubCmd = commandCenterItems.find((c) => c.id === "quick-tools-agents-hub");
      const reviewAgentCmd = commandCenterItems.find((c) => c.id === "quick-tools-review-agent");
      expect(agentsHubCmd?.context).toBe("agent");
      expect(reviewAgentCmd?.context).toBe("agent");

      if (agentsHubCmd?.context === "agent") {
        void agentsHubCmd.onSelect({ agent: { id: "agent-1" }, openPanel } as any);
        expect(consumePendingAgentsPanelIntent("agent-1")).toEqual({ mode: undefined });
      }

      if (reviewAgentCmd?.context === "agent") {
        void reviewAgentCmd.onSelect({ agent: { id: "agent-1" }, openPanel } as any);
        expect(consumePendingAgentsPanelIntent("agent-1")).toEqual({ mode: "review" });
      }

      const agentsSlash = slashCommands.find((c) => c.name === "agents");
      const reviewSlash = slashCommands.find((c) => c.name === "review-agent");
      expect(agentsSlash?.context).toBe("agent");
      expect(reviewSlash?.context).toBe("agent");

      if (agentsSlash?.context === "agent") {
        void agentsSlash.onSubmit({
          agent: { id: "agent-1" },
          args: "hub query",
          openPanel,
        } as any);
        expect(consumePendingAgentsPanelIntent("agent-1")).toEqual({
          mode: undefined,
          query: "hub query",
        });
      }

      if (reviewSlash?.context === "agent") {
        void reviewSlash.onSubmit({
          agent: { id: "agent-1" },
          args: "review query",
          openPanel,
        } as any);
        expect(consumePendingAgentsPanelIntent("agent-1")).toEqual({
          mode: "review",
          query: "review query",
        });
      }
    } finally {
      cleanup();
    }
  });
});
