import { describe, it, expect, vi } from "vitest";
import type React from "react";
import contribute from "../index.client.js";
import type {
  PluginAgentPanelContribution,
  PluginButtonContentProps,
  PluginClientContext,
  PluginComposerPillContribution,
  PluginButtonRegistration,
  PluginSettingsScreenContribution,
  PluginCommandCenterItemContribution,
  PluginClientSlashCommandContribution,
  PluginComposerItemContribution,
} from "@getpaseo/plugin/client";

describe("Quick Prompts Client Entrypoint", () => {
  it("registers composer pill, composer item, skills agent panel, settings screen, command center items, and slash commands", () => {
    const pills: PluginComposerPillContribution[] = [];
    const composerItems: PluginComposerItemContribution[] = [];
    const agentPanels: PluginAgentPanelContribution[] = [];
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
      rpc: vi.fn().mockResolvedValue({
        items: [
          { shortcut: "continue", content: "c", enabled: true },
          { shortcut: "review", content: "r", enabled: true },
          { shortcut: "fix", content: "f", enabled: true },
          { shortcut: "test", content: "t", enabled: true },
          { shortcut: "yes", content: "y", enabled: true },
        ],
      }),
      openPanel: vi.fn(),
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

    return new Promise<void>((resolve) => {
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

        expect(client.addAgentPanel).toHaveBeenCalledTimes(1);
        expect(agentPanels).toHaveLength(1);
        expect(agentPanels[0]).toMatchObject({
          id: "quick-tools-skills",
          title: "Skills",
          icon: "Sparkles",
        });
        expect(typeof agentPanels[0].Component).toBe("function");

        expect(client.addSettingsScreen).toHaveBeenCalledTimes(1);
        expect(settingsScreens).toHaveLength(1);
        expect(settingsScreens[0].id).toBe("quick-tools");

        expect(client.addCommandCenterItem).toHaveBeenCalledTimes(2);
        expect(commandCenterItems).toHaveLength(2);
        expect(commandCenterItems.map((item) => item.id)).toEqual([
          "quick-tools-settings",
          "quick-tools-open-skills",
        ]);
        const openSkillsCommand = commandCenterItems[1];
        if (openSkillsCommand.context === "agent") {
          const openPanel = vi.fn();
          void openSkillsCommand.onSelect({ openPanel } as any);
          expect(openPanel).toHaveBeenCalledWith("quick-tools-skills");
        }

        expect(client.addSlashCommand).toHaveBeenCalled();
        expect(slashCommands.length).toBeGreaterThan(0);
        expect(client.rpc).toHaveBeenCalledWith(
          expect.objectContaining({ name: "quick_tools.workspace_labels.sync.request" }),
          {},
        );

        cleanup();
        expect(pills).toHaveLength(0);
        expect(composerItems).toHaveLength(0);
        expect(agentPanels).toHaveLength(0);
        expect(settingsScreens).toHaveLength(0);
        expect(commandCenterItems).toHaveLength(0);
        expect(slashCommands).toHaveLength(0);
        resolve();
      }, 25);
    });
  });

  it("falls back to addWorkspacePanel when addAgentPanel is absent", () => {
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
    expect(client.addWorkspacePanel).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "quick-tools-skills",
        title: "Skills",
        icon: "Sparkles",
        context: "agent",
      }),
    );
    expect(workspacePanels).toHaveLength(1);
    cleanup();
    expect(workspacePanels).toHaveLength(0);
  });

  it("omits quick-tools-open-skills and onOpenSkillsPanel when openPanel or panel APIs are unavailable", () => {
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

    return new Promise<void>((resolve) => {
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
});
