/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { useComposers, useRpc, useSettings } from "@getpaseo/plugin/client";
import { QuickToolsPopover, clearLastAssistantTextCache } from "../client/popover.js";
import { QuickPromptsSettingsScreen } from "../client/settings-screen.js";
import { executeQuickPrompt } from "../client/prompt-executor.js";
import { clearSkillsCache } from "../client/use-skills.js";
import {
  WORKSPACE_LABEL_COLOR_PALETTE,
  WORKSPACE_LABEL_LIGHT_COLOR_PALETTE,
  resolveWorkspaceLabelColorTheme,
} from "../client/color-palette.js";

const mockSyncLabels = vi.fn().mockResolvedValue({ tagged: 2, skipped: 4 });
const mockCopyText = vi.fn().mockResolvedValue(undefined);
const mockToastShow = vi.fn();
const mockToastError = vi.fn();
const mockSaveSettings = vi.fn().mockResolvedValue(true);
const mockAgentSend = vi.fn().mockResolvedValue(undefined);
const mockSkillsListRpc = vi.fn();
const mockSkillsReadRpc = vi.fn();
const mockGlobalSetRpc = vi.fn();

const STABLE_AGENT = { status: "idle", cwd: "/repos/demo", labels: [] };
const STABLE_WORKSPACE = {
  projectId: "test-proj",
  kind: "worktree",
  branch: "feat/quick-tools",
  directory: "/repos/demo/.worktrees/feat-quick-tools",
};
const mockTimelineRefetch = vi.fn().mockResolvedValue({ entries: [] });
const mockAgentRef = vi.fn(() => ({
  send: mockAgentSend,
  timeline: {
    refetch: mockTimelineRefetch,
  },
}));
const STABLE_PASEO = {
  agents: {
    ref: mockAgentRef,
  },
};
const STABLE_SETTINGS = {
  status: "ready",
  revision: "rev-1",
  saving: false,
  saveError: null,
  save: mockSaveSettings,
  values: {
    aiSuggestions: true,
    enableSkills: true,
    showBuiltInCommands: true,
    autoLabelWorkspaces: true,
    localLabelColor: "emerald",
    worktreeLabelColor: "amber",
  },
};
const EMPTY_COMPOSERS: readonly unknown[] = [];

const SAMPLE_SKILLS_LIST = {
  provider: "claude",
  scanned: true,
  cwd: "/repos/demo",
  skills: [
    {
      id: "skill-proj-deploy",
      name: "deploy-check",
      description: "Verify release checklist before deploy",
      source: { kind: "project", label: "Project", dir: "/repos/demo/.agents/skills" },
      path: "/repos/demo/.agents/skills/deploy-check/SKILL.md",
      userInvocable: true,
      status: "discovered",
    },
    {
      id: "skill-personal-audit",
      name: "security-audit",
      description: "Scan diff for common security flaws",
      source: { kind: "personal", label: "Personal", dir: "~/.agents/skills" },
      path: "~/.agents/skills/security-audit/SKILL.md",
      userInvocable: true,
      status: "discovered",
    },
  ],
  reported: {
    available: true,
    error: null,
    skills: [
      {
        name: "simplify",
        description: "Simplify recently modified code",
        argumentHint: "[scope]",
      },
    ],
    commands: [
      {
        name: "compact",
        description: "Compact context history",
        argumentHint: "",
      },
    ],
  },
};

// Mock @getpaseo/plugin/client hooks
vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: vi.fn(() => STABLE_AGENT),
  useWorkspace: vi.fn(() => STABLE_WORKSPACE),
  usePaseo: vi.fn(() => STABLE_PASEO),
  useComposers: vi.fn(() => EMPTY_COMPOSERS),
  useSettings: vi.fn(() => STABLE_SETTINGS),
  useRpc: vi.fn((contract) => {
    if (contract.name.includes("workspace_labels.sync")) {
      return mockSyncLabels;
    }
    if (contract.name === "quick_tools.skills.list.request") {
      return mockSkillsListRpc;
    }
    if (contract.name === "quick_tools.skills.read.request") {
      return mockSkillsReadRpc;
    }
    if (contract.name.includes("global.set")) {
      return mockGlobalSetRpc;
    }
    return vi.fn().mockImplementation(async () => {
      if (contract.name.includes("global.get")) {
        return {
          items: [
            {
              id: "p1",
              label: "Go",
              content: "Let us go",
              triggerType: "fixed",
              icon: "Rocket",
              color: "sky",
              enabled: true,
              createdAt: 1,
              order: 0,
            },
            {
              id: "p2",
              label: "Review",
              content: "Review code",
              triggerType: "fixed",
              icon: "Eye",
              color: "violet",
              enabled: true,
              createdAt: 2,
              order: 1,
            },
          ],
        };
      }
      return { items: [], disabledGlobalIds: [] };
    });
  }),
}));

const STABLE_TOAST = { show: mockToastShow, error: mockToastError };

vi.mock("@getpaseo/plugin/client/ui", () => ({
  useToast: vi.fn(() => STABLE_TOAST),
  copyText: (...args: [string]) => mockCopyText(...args),
  Icon: vi.fn(({ name }) => <span data-testid={`icon-${name}`}>{name}</span>),
  Modal: Object.assign(() => null, { Content: () => null }),
  ScrollView: ({ children, style, contentContainerStyle }: any) => (
    <div style={{ ...style, ...contentContainerStyle }}>{children}</div>
  ),
  TextInput: ({ testID, value, onChangeText, placeholder }: any) => (
    <input
      data-testid={testID}
      value={value ?? ""}
      placeholder={placeholder}
      onChange={(e: any) => onChangeText?.(e.target.value)}
    />
  ),
  SettingsSection: ({ title, children }: any) => (
    <div data-testid={`settings-section-${title}`}>
      <span>{title}</span>
      {children}
    </div>
  ),
  SettingsCard: ({ children }: any) => <div>{children}</div>,
  SettingsSwitch: ({ label, value, disabled, onValueChange }: any) => (
    <button
      type="button"
      data-testid={`settings-switch-${label}`}
      disabled={Boolean(disabled)}
      onClick={() => onValueChange(!value)}
    >
      {label}: {String(value)}
    </button>
  ),
  SettingsSelect: ({ label, value, options, onValueChange }: any) => (
    <select
      data-testid={`settings-select-${label}`}
      value={value}
      onChange={(e: any) => onValueChange(e.target.value)}
    >
      {options.map((opt: any) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  ),
  SettingsAction: ({ label, actionLabel, onPress }: any) => (
    <button type="button" data-testid={`settings-action-${label}`} onClick={onPress}>
      {actionLabel}
    </button>
  ),
}));

vi.mock("../client/prompt-executor.js", () => ({
  executeQuickPrompt: vi.fn().mockResolvedValue(true),
}));

const DARK_THEME = {
  colors: {
    surface0: "#111",
    surface1: "#222",
    surface2: "#333",
    border: "#444",
    foreground: "#fff",
    foregroundMuted: "#888",
    accent: "#3b82f6",
    accentForeground: "#fff",
    statusSuccess: "#3fb950",
    statusWarning: "#d29922",
    statusDanger: "#e5484d",
  },
} as any;

describe("QuickToolsPopover", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearSkillsCache();
    clearLastAssistantTextCache();
    mockTimelineRefetch.mockResolvedValue({ entries: [] });
    vi.mocked(useSettings).mockReturnValue(STABLE_SETTINGS as any);
    vi.mocked(useComposers).mockReturnValue(EMPTY_COMPOSERS as any);
    mockSkillsListRpc.mockResolvedValue(SAMPLE_SKILLS_LIST);
    mockSkillsReadRpc.mockResolvedValue({
      name: "deploy-check",
      description: "Verify release checklist before deploy",
      path: "/repos/demo/.agents/skills/deploy-check/SKILL.md",
      body: "Run typecheck, tests, and bundle verification.",
    });
    mockGlobalSetRpc.mockImplementation(async ({ items }: any) => ({
      items,
      success: true,
    }));
  });

  afterEach(() => {
    cleanup();
  });

  it("renders segmented Prompts/Skills tabs without removed info card or quick actions and prefetches skills", async () => {
    const close = vi.fn();
    const onOpenSettings = vi.fn();
    const onOpenSkillsPanel = vi.fn();

    const { getByTestId, queryByTestId, getByText } = render(
      <QuickToolsPopover
        workspaceId="ws-1"
        agentId="agent-1"
        theme={DARK_THEME}
        host={{ id: "host-1", label: "Local" }}
        layout={{ compact: false, platform: "web" }}
        close={close}
        onOpenSettings={onOpenSettings}
        onOpenSkillsPanel={onOpenSkillsPanel}
        context="agent"
      />,
    );

    await waitFor(() => {
      expect(getByTestId("quick-prompt-chip-p1")).toBeDefined();
      expect(getByTestId("quick-prompt-chip-p2")).toBeDefined();
      expect(getByTestId("quick-tools-tab-prompts")).toBeDefined();
      expect(getByTestId("quick-tools-tab-skills")).toBeDefined();
      expect(getByText("Skills · 4")).toBeDefined();
    });

    // Prefetched immediately on mount
    expect(mockSkillsListRpc).toHaveBeenCalledWith({ agentId: "agent-1" });

    // Removed infoCard and action chips must stay absent
    expect(queryByTestId("quick-tools-info-card")).toBeNull();
    expect(queryByTestId("quick-tools-action-copy-path")).toBeNull();
    expect(queryByTestId("quick-tools-action-copy-branch")).toBeNull();
    expect(queryByTestId("quick-tools-action-sync-labels")).toBeNull();
    expect(queryByTestId("quick-tools-open-skills-tab")).toBeNull();

    // Settings trigger opens Quick Tools settings and closes popover
    const settingsBtn = getByTestId("quick-tools-settings-trigger");
    fireEvent.click(settingsBtn);
    expect(onOpenSettings).toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
  });

  it("switches to Skills tab, supports search, detail view, insert, invoke, pin, and open tab", async () => {
    const mockComposer = {
      prompt: "",
      setPrompt: vi.fn(),
      insertText: vi.fn(),
      focus: vi.fn().mockResolvedValue(undefined),
      setModel: vi.fn(async () => {}),
    };
    vi.mocked(useComposers).mockReturnValue([mockComposer] as any);
    const close = vi.fn();
    const onOpenSkillsPanel = vi.fn();

    const { getByTestId, getByText, queryByTestId } = render(
      <QuickToolsPopover
        workspaceId="ws-1"
        agentId="agent-1"
        theme={DARK_THEME}
        host={{ id: "host-1", label: "Local" }}
        layout={{ compact: false, platform: "web" }}
        close={close}
        onOpenSettings={vi.fn()}
        onOpenSkillsPanel={onOpenSkillsPanel}
        context="agent"
      />,
    );

    await waitFor(() => expect(getByText("Skills · 4")).toBeDefined());

    fireEvent.click(getByTestId("quick-tools-tab-skills"));

    await waitFor(() => {
      expect(getByTestId("skills-search-input")).toBeDefined();
      expect(getByTestId("skill-row-deploy-check")).toBeDefined();
      expect(getByTestId("skill-row-security-audit")).toBeDefined();
      expect(getByTestId("skill-row-simplify")).toBeDefined();
      expect(getByTestId("skill-row-compact")).toBeDefined();
      expect(getByTestId("quick-tools-open-skills-tab")).toBeDefined();
    });

    // Search filters rows
    fireEvent.change(getByTestId("skills-search-input"), { target: { value: "deploy" } });
    expect(getByTestId("skill-row-deploy-check")).toBeDefined();
    expect(queryByTestId("skill-row-security-audit")).toBeNull();

    // Quick insert from row
    fireEvent.click(getByTestId("skill-insert-deploy-check"));
    expect(mockComposer.setPrompt).toHaveBeenCalledWith("/deploy-check ");
    expect(close).toHaveBeenCalledTimes(1);

    // Clear search and pin a skill from row
    fireEvent.change(getByTestId("skills-search-input"), { target: { value: "" } });
    fireEvent.click(getByTestId("skill-pin-deploy-check"));
    await waitFor(() => {
      expect(mockGlobalSetRpc).toHaveBeenCalledWith({
        items: expect.arrayContaining([
          expect.objectContaining({
            label: "deploy-check",
            content: "/deploy-check",
            icon: "Sparkles",
            color: "violet",
            triggerType: "fixed",
            enabled: true,
          }),
        ]),
      });
    });

    // Open detail view and invoke with args
    fireEvent.click(getByTestId("skill-row-deploy-check"));
    await waitFor(() => {
      expect(mockSkillsReadRpc).toHaveBeenCalledWith({
        agentId: "agent-1",
        skillId: "skill-proj-deploy",
      });
      expect(getByText("Run typecheck, tests, and bundle verification.")).toBeDefined();
    });

    fireEvent.change(getByTestId("skills-args-input"), { target: { value: "--prod" } });
    fireEvent.click(getByTestId("skills-invoke-button"));
    await waitFor(() => {
      expect(mockAgentSend).toHaveBeenCalledWith("/deploy-check --prod");
      expect(close).toHaveBeenCalledTimes(2);
    });

    // Open full Skills panel button
    fireEvent.click(getByTestId("quick-tools-open-skills-tab"));
    expect(onOpenSkillsPanel).toHaveBeenCalledTimes(1);
  });

  it("hides segmented tabs and skips skills prefetch when enableSkills is false", async () => {
    vi.mocked(useSettings).mockReturnValue({
      ...STABLE_SETTINGS,
      values: {
        ...STABLE_SETTINGS.values,
        enableSkills: false,
      },
    } as any);

    const { getByText, queryByTestId } = render(
      <QuickToolsPopover
        workspaceId="ws-1"
        agentId="agent-1"
        theme={DARK_THEME}
        host={{ id: "host-1", label: "Local" }}
        layout={{ compact: false, platform: "web" }}
        close={vi.fn()}
        context="agent"
      />,
    );

    expect(getByText("Quick Tools")).toBeDefined();
    expect(queryByTestId("quick-tools-tab-prompts")).toBeNull();
    expect(queryByTestId("quick-tools-tab-skills")).toBeNull();
    expect(mockSkillsListRpc).not.toHaveBeenCalled();
  });

  it("preserves high-contrast light and dark workspace label palettes", () => {
    const lightEmerald = resolveWorkspaceLabelColorTheme("emerald", "#ffffff");
    const darkAmber = resolveWorkspaceLabelColorTheme("amber", "#111111");
    expect(lightEmerald.text).toBe("#3e6e5d");
    expect(darkAmber.text).toBe("#b29d64");
    expect(WORKSPACE_LABEL_LIGHT_COLOR_PALETTE.emerald.text).toBe("#3e6e5d");
    expect(WORKSPACE_LABEL_COLOR_PALETTE.emerald.text).toBe("#6cae96");
  });

  it("forwards active composer from useComposers to executeQuickPrompt when clicking a prompt chip", async () => {
    const mockComposer = { setModel: vi.fn(async () => {}) };
    vi.mocked(useComposers).mockReturnValue([mockComposer] as any);
    const close = vi.fn();

    const { getByTestId } = render(
      <QuickToolsPopover
        workspaceId="ws-1"
        agentId="agent-1"
        theme={DARK_THEME}
        host={{ id: "host-1", label: "Local" }}
        layout={{ compact: false, platform: "web" }}
        close={close}
        context="agent"
      />,
    );

    const chip = await waitFor(() => getByTestId("quick-prompt-chip-p1"));
    fireEvent.click(chip);

    await waitFor(() => {
      expect(close).toHaveBeenCalledTimes(1);
      expect(executeQuickPrompt).toHaveBeenCalledWith(
        expect.objectContaining({
          agentId: "agent-1",
          composer: mockComposer,
          item: expect.objectContaining({ id: "p1" }),
        }),
      );
    });
  });

  it("renders fixed prompts above separated Suggested section when assistant options are extracted and caches last text", async () => {
    mockTimelineRefetch.mockResolvedValueOnce({
      entries: [
        {
          item: {
            type: "assistant_message",
            text: "Please choose:\n1. **Option Alpha**: first choice\n2. **Option Beta**: second choice\nWhich one?",
          },
        },
      ],
    });

    const { container, getByTestId, getByText, unmount } = render(
      <QuickToolsPopover
        workspaceId="ws-1"
        agentId="agent-cache-test"
        theme={DARK_THEME}
        host={{ id: "host-1", label: "Local" }}
        layout={{ compact: false, platform: "web" }}
        close={vi.fn()}
        context="agent"
      />,
    );

    await waitFor(() => getByTestId("quick-prompts-fixed-section"));
    await waitFor(() => getByTestId("quick-prompts-suggested-section"));
    expect(getByText("Suggested")).toBeDefined();
    expect(getByTestId("quick-prompt-chip-ephemeral-opt-1")).toBeDefined();
    expect(getByTestId("quick-prompt-chip-ephemeral-opt-2")).toBeDefined();

    // Fixed section must appear before Suggested section in DOM order
    const html = (container as unknown as { innerHTML: string }).innerHTML;
    expect(html.indexOf("quick-prompts-fixed-section")).toBeGreaterThan(-1);
    expect(html.indexOf("quick-prompts-fixed-section")).toBeLessThan(
      html.indexOf("quick-prompts-suggested-section"),
    );

    // Reopening with a pending refetch renders cached suggestions immediately without flicker
    unmount();
    mockTimelineRefetch.mockReturnValueOnce(new Promise(() => {}));

    const reopened = render(
      <QuickToolsPopover
        workspaceId="ws-1"
        agentId="agent-cache-test"
        theme={DARK_THEME}
        host={{ id: "host-1", label: "Local" }}
        layout={{ compact: false, platform: "web" }}
        close={vi.fn()}
        context="agent"
      />,
    );

    expect(reopened.getByTestId("quick-prompts-suggested-section")).toBeDefined();
    expect(reopened.getByTestId("quick-prompt-chip-ephemeral-opt-1")).toBeDefined();
  });

  it("uses larger touch targets and single-column full-width cards in compact mobile layout", async () => {
    const compactRender = render(
      <QuickToolsPopover
        workspaceId="ws-1"
        agentId="agent-1"
        theme={DARK_THEME}
        host={{ id: "host-1", label: "Local" }}
        layout={{ compact: true, platform: "ios" }}
        close={vi.fn()}
        onOpenSettings={vi.fn()}
        context="agent"
      />,
    );

    const compactChip = await waitFor(() => compactRender.getByTestId("quick-prompt-chip-p1"));
    const compactTab = compactRender.getByTestId("quick-tools-tab-prompts");
    const compactSettingsBtn = compactRender.getByTestId("quick-tools-settings-trigger");

    const getComputedStyle = (
      globalThis as unknown as { getComputedStyle: (el: unknown) => Record<string, string> }
    ).getComputedStyle;
    const chipStyle = getComputedStyle(compactChip);
    const tabStyle = getComputedStyle(compactTab);
    const settingsStyle = getComputedStyle(compactSettingsBtn);

    expect(chipStyle.minHeight).toBe("44px");
    expect(chipStyle.width).toBe("100%");
    expect(tabStyle.minHeight).toBe("34px");
    expect(settingsStyle.width).toBe("34px");
    expect(settingsStyle.height).toBe("34px");

    compactRender.unmount();

    const desktopRender = render(
      <QuickToolsPopover
        workspaceId="ws-1"
        agentId="agent-1"
        theme={DARK_THEME}
        host={{ id: "host-1", label: "Local" }}
        layout={{ compact: false, platform: "web" }}
        close={vi.fn()}
        onOpenSettings={vi.fn()}
        context="agent"
      />,
    );

    const desktopChip = await waitFor(() => desktopRender.getByTestId("quick-prompt-chip-p1"));
    const desktopChipStyle = getComputedStyle(desktopChip);
    expect(desktopChipStyle.minHeight).toBe("32px");
    expect(desktopChipStyle.width).toBe("48.8%");
  });

  it("inserts fixed /skill prompts into composer instead of sending when insertSlashPrompts is enabled", async () => {
    const mockComposer = {
      prompt: "",
      setPrompt: vi.fn(),
      insertText: vi.fn(),
      focus: vi.fn().mockResolvedValue(undefined),
      setModel: vi.fn(async () => {}),
    };
    vi.mocked(useComposers).mockReturnValue([mockComposer] as any);
    vi.mocked(useSettings).mockReturnValue({
      ...STABLE_SETTINGS,
      values: {
        ...STABLE_SETTINGS.values,
        insertSlashPrompts: true,
      },
    } as any);

    const originalUseRpc = vi.mocked(useRpc).getMockImplementation();
    vi.mocked(useRpc).mockImplementation((contract: any) => {
      if (contract.name.includes("global.get")) {
        return vi.fn().mockResolvedValue({
          items: [
            {
              id: "slash-fixed",
              label: "Deploy",
              content: "  /deploy-check  ",
              triggerType: "fixed",
              enabled: true,
              createdAt: 1,
              order: 0,
            },
            {
              id: "plain-fixed",
              label: "Continue",
              content: "Please continue.",
              triggerType: "fixed",
              enabled: true,
              createdAt: 2,
              order: 1,
            },
          ],
        });
      }
      return originalUseRpc ? originalUseRpc(contract) : vi.fn().mockResolvedValue({});
    });

    const close = vi.fn();
    try {
      const { getByTestId } = render(
        <QuickToolsPopover
          workspaceId="ws-1"
          agentId="agent-1"
          theme={DARK_THEME}
          host={{ id: "host-1", label: "Local" }}
          layout={{ compact: false, platform: "web" }}
          close={close}
          context="agent"
        />,
      );

      fireEvent.click(await waitFor(() => getByTestId("quick-prompt-chip-slash-fixed")));
      expect(close).toHaveBeenCalledTimes(1);
      expect(mockComposer.setPrompt).toHaveBeenCalledWith("/deploy-check ");
      expect(executeQuickPrompt).not.toHaveBeenCalled();

      fireEvent.click(getByTestId("quick-prompt-chip-plain-fixed"));
      await waitFor(() => {
        expect(executeQuickPrompt).toHaveBeenCalledWith(
          expect.objectContaining({
            item: expect.objectContaining({ id: "plain-fixed" }),
          }),
        );
      });
    } finally {
      if (originalUseRpc) {
        vi.mocked(useRpc).mockImplementation(originalUseRpc);
      }
    }
  });

  it("inserts /skill when tapping a skill row in the popover if tapSkillRowToInsert is enabled", async () => {
    const mockComposer = {
      prompt: "",
      setPrompt: vi.fn(),
      insertText: vi.fn(),
      focus: vi.fn().mockResolvedValue(undefined),
      setModel: vi.fn(async () => {}),
    };
    vi.mocked(useComposers).mockReturnValue([mockComposer] as any);
    vi.mocked(useSettings).mockReturnValue({
      ...STABLE_SETTINGS,
      values: {
        ...STABLE_SETTINGS.values,
        tapSkillRowToInsert: true,
      },
    } as any);
    const close = vi.fn();

    const { getByTestId } = render(
      <QuickToolsPopover
        workspaceId="ws-1"
        agentId="agent-1"
        theme={DARK_THEME}
        host={{ id: "host-1", label: "Local" }}
        layout={{ compact: false, platform: "web" }}
        close={close}
        context="agent"
      />,
    );

    fireEvent.click(await waitFor(() => getByTestId("quick-tools-tab-skills")));
    fireEvent.click(await waitFor(() => getByTestId("skill-row-deploy-check")));
    expect(mockComposer.setPrompt).toHaveBeenCalledWith("/deploy-check ");
    expect(close).toHaveBeenCalledTimes(1);
    expect(mockSkillsReadRpc).not.toHaveBeenCalled();
  });
});

describe("QuickPromptsSettingsScreen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useSettings).mockReturnValue(STABLE_SETTINGS as any);
    mockSaveSettings.mockResolvedValue(true);
    mockSyncLabels.mockResolvedValue({ tagged: 2, skipped: 4 });
  });

  afterEach(() => {
    cleanup();
  });

  it("allows configuring Local Label Color and WT Label Color and triggers color sync without forcing unlabeled workspaces", async () => {
    const { getByTestId } = render(
      <QuickPromptsSettingsScreen
        theme={{ colors: { foreground: "#fff" } } as any}
        host={{ id: "host-1", label: "Local" }}
        layout={{ compact: false, platform: "web" }}
      />,
    );

    const localSelect = getByTestId("settings-select-Local Label Color") as unknown as {
      value: string;
    };
    const wtSelect = getByTestId("settings-select-WT Label Color") as unknown as {
      value: string;
    };
    expect(localSelect.value).toBe("emerald");
    expect(wtSelect.value).toBe("amber");

    fireEvent.change(localSelect, { target: { value: "teal" } });
    await waitFor(() => {
      expect(mockSaveSettings).toHaveBeenCalledWith(
        expect.objectContaining({ localLabelColor: "teal" }),
        "rev-1",
      );
      expect(mockSyncLabels).toHaveBeenCalledWith({
        force: false,
        syncColor: true,
        localLabelColor: "teal",
        worktreeLabelColor: "amber",
      });
    });

    fireEvent.change(wtSelect, { target: { value: "orange" } });
    await waitFor(() => {
      expect(mockSaveSettings).toHaveBeenCalledWith(
        expect.objectContaining({ worktreeLabelColor: "orange" }),
        "rev-1",
      );
      expect(mockSyncLabels).toHaveBeenCalledWith({
        force: false,
        syncColor: true,
        localLabelColor: "emerald",
        worktreeLabelColor: "orange",
      });
    });
  });

  it("renders Enable Skills and Show Built-in Commands switches and disables commands switch when skills are off", async () => {
    const { getByTestId, rerender } = render(
      <QuickPromptsSettingsScreen
        theme={{ colors: { foreground: "#fff" } } as any}
        host={{ id: "host-1", label: "Local" }}
        layout={{ compact: false, platform: "web" }}
      />,
    );

    expect(getByTestId("settings-section-Skills")).toBeDefined();
    const enableSkillsBtn = getByTestId("settings-switch-Enable Skills") as unknown as {
      disabled: boolean;
    };
    const showCommandsBtn = getByTestId("settings-switch-Show Built-in Commands") as unknown as {
      disabled: boolean;
    };
    expect(enableSkillsBtn.disabled).toBe(false);
    expect(showCommandsBtn.disabled).toBe(false);

    fireEvent.click(showCommandsBtn as any);
    expect(mockSaveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ showBuiltInCommands: false }),
      "rev-1",
    );

    fireEvent.click(enableSkillsBtn as any);
    expect(mockSaveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ enableSkills: false }),
      "rev-1",
    );

    vi.mocked(useSettings).mockReturnValue({
      ...STABLE_SETTINGS,
      values: {
        ...STABLE_SETTINGS.values,
        enableSkills: false,
      },
    } as any);

    rerender(
      <QuickPromptsSettingsScreen
        theme={{ colors: { foreground: "#fff" } } as any}
        host={{ id: "host-1", label: "Local" }}
        layout={{ compact: false, platform: "web" }}
      />,
    );

    expect(
      (
        getByTestId("settings-switch-Show Built-in Commands") as unknown as {
          disabled: boolean;
        }
      ).disabled,
    ).toBe(true);
    expect(
      (
        getByTestId("settings-switch-Tap Skill Row to Insert") as unknown as {
          disabled: boolean;
        }
      ).disabled,
    ).toBe(true);
  });

  it("renders and saves Insert Slash Prompts and Tap Skill Row to Insert toggles", () => {
    const { getByTestId } = render(
      <QuickPromptsSettingsScreen
        theme={{ colors: { foreground: "#fff" } } as any}
        host={{ id: "host-1", label: "Local" }}
        layout={{ compact: false, platform: "web" }}
      />,
    );

    const insertSlashBtn = getByTestId("settings-switch-Insert Slash Prompts") as unknown as {
      disabled: boolean;
    };
    const tapSkillRowBtn = getByTestId("settings-switch-Tap Skill Row to Insert") as unknown as {
      disabled: boolean;
    };
    expect(insertSlashBtn.disabled).toBe(false);
    expect(tapSkillRowBtn.disabled).toBe(false);

    fireEvent.click(insertSlashBtn as any);
    expect(mockSaveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ insertSlashPrompts: true }),
      "rev-1",
    );

    fireEvent.click(tapSkillRowBtn as any);
    expect(mockSaveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ tapSkillRowToInsert: true }),
      "rev-1",
    );
  });
});
