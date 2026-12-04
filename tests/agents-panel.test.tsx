/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { useComposers, useSettings } from "@getpaseo/plugin/client";
import {
  buildDispatchInitialPrompt,
  buildHandoffDirectMessage,
  buildHandoffSkillPrompt,
  buildReportBackFooter,
  buildReviewPrompt,
} from "../client/agent-prompt-builder.js";
import {
  clearAgentsHubCache,
  clearPendingAgentsPanelIntents,
  clearRecentDispatches,
  consumePendingAgentsPanelIntent,
  getRecentDispatches,
  openTargetAgent,
  recordRecentDispatch,
  setPendingAgentsPanelIntent,
  useRecentDispatches,
} from "../client/use-agents-hub.js";
import { AgentsPanel } from "../client/agents-panel.js";
import { QuickPromptsSettingsScreen } from "../client/settings-screen.js";
import type {
  AgentDirectoryEntry,
  QuickToolsAgentsContextListOutput,
  WorkspaceDirectoryEntry,
} from "../shared/contracts.js";

const mockToastShow = vi.fn();
const mockToastError = vi.fn();
const mockAgentSend = vi.fn().mockResolvedValue(undefined);
const mockSaveSettings = vi.fn().mockResolvedValue(true);
const mockContextListRpc = vi.fn();
const mockSnapshotGetRpc = vi.fn();
const mockMessageSendRpc = vi.fn();
const mockDispatchCreateRpc = vi.fn();
const mockFallbackRpc = vi.fn().mockResolvedValue({ items: [] });

const STABLE_PASEO = {
  agents: {
    ref: vi.fn(() => ({
      send: mockAgentSend,
    })),
  },
};

const STABLE_SETTINGS = {
  status: "ready" as const,
  revision: "rev-1",
  saving: false,
  saveError: null,
  save: mockSaveSettings,
  values: {
    aiSuggestions: true,
    enableSkills: true,
    showBuiltInCommands: true,
    enableAgents: true,
    autoLabelWorkspaces: true,
    localLabelColor: "sky",
    worktreeLabelColor: "violet",
  },
};

const STABLE_TOAST = { show: mockToastShow, error: mockToastError };

vi.mock("@getpaseo/plugin/client", () => ({
  usePaseo: vi.fn(() => STABLE_PASEO),
  useComposers: vi.fn(() => []),
  useSettings: vi.fn(() => STABLE_SETTINGS),
  useRpc: vi.fn((contract) => {
    if (contract.name === "quick_tools.agents.context.list.request") return mockContextListRpc;
    if (contract.name === "quick_tools.agents.snapshot.get.request") return mockSnapshotGetRpc;
    if (contract.name === "quick_tools.agents.message.send.request") return mockMessageSendRpc;
    if (contract.name === "quick_tools.agents.dispatch.create.request")
      return mockDispatchCreateRpc;
    return mockFallbackRpc;
  }),
}));

vi.mock("@getpaseo/plugin/client/ui", () => {
  const Modal = ({ open, children }: any) => (open ? <div>{children}</div> : null);
  Modal.Content = ({ children }: any) => <div>{children}</div>;
  return {
    useToast: vi.fn(() => STABLE_TOAST),
    Icon: vi.fn(({ name }) => <span data-testid={`icon-${name}`}>{name}</span>),
    Modal,
    ScrollView: ({ children, style, contentContainerStyle }: any) => (
      <div style={{ ...style, ...contentContainerStyle }}>{children}</div>
    ),
    TextInput: ({ testID, value, onChangeText, placeholder, multiline }: any) =>
      multiline ? (
        <textarea
          data-testid={testID}
          value={value ?? ""}
          placeholder={placeholder}
          onChange={(e: any) => onChangeText?.(e.target.value)}
        />
      ) : (
        <input
          data-testid={testID}
          value={value ?? ""}
          placeholder={placeholder}
          onChange={(e: any) => onChangeText?.(e.target.value)}
        />
      ),
    SettingsSection: ({ title, children }: any) => (
      <section data-testid={`settings-section-${title}`}>
        <h3>{title}</h3>
        {children}
      </section>
    ),
    SettingsCard: ({ children }: any) => <div>{children}</div>,
    SettingsSwitch: ({ testID, label, value, disabled, onValueChange }: any) => (
      <label>
        <span>{label}</span>
        <input
          type="checkbox"
          role="switch"
          data-testid={testID}
          checked={Boolean(value)}
          disabled={Boolean(disabled)}
          onChange={(e: any) => onValueChange(e.target.checked)}
        />
      </label>
    ),
    SettingsSelect: ({ label }: any) => <div>{label}</div>,
    SettingsAction: ({ label }: any) => <div>{label}</div>,
  };
});

const THEME = {
  colors: {
    surface0: "#17181d",
    surface1: "#1e2128",
    surface2: "#262a33",
    border: "#2e323c",
    foreground: "#e6e9ef",
    foregroundMuted: "#8a91a0",
    accent: "#6c9ef8",
    accentForeground: "#ffffff",
    statusSuccess: "#3fb950",
    statusWarning: "#d29922",
    statusDanger: "#e5484d",
  },
} as any;

const AGENT_SELF: AgentDirectoryEntry = {
  id: "agent-self",
  title: "Current Coordinator",
  provider: "claude",
  model: "claude-sonnet-4-5",
  status: "idle",
  workspaceId: "ws-current",
  cwd: "/repos/acme/.worktrees/feature",
  updatedAt: "2026-12-04T09:00:00.000Z",
  lastActivityAt: "2026-12-04T09:00:00.000Z",
};

const AGENT_PEER_RUNNING: AgentDirectoryEntry = {
  id: "agent-peer-1",
  title: "API Worker",
  provider: "codex",
  model: "gpt-5.3-codex",
  status: "running",
  workspaceId: "ws-current",
  cwd: "/repos/acme/.worktrees/feature",
  updatedAt: "2026-12-04T09:05:00.000Z",
  lastActivityAt: "2026-12-04T09:05:00.000Z",
};

const AGENT_OTHER_WS: AgentDirectoryEntry = {
  id: "agent-other-1",
  title: "Docs Reviewer",
  provider: "zai",
  model: "glm-4.7",
  status: "idle",
  workspaceId: "ws-other",
  cwd: "/repos/docs",
  updatedAt: "2026-12-04T08:50:00.000Z",
  lastActivityAt: "2026-12-04T08:50:00.000Z",
};

const WORKSPACE_CURRENT: WorkspaceDirectoryEntry = {
  id: "ws-current",
  projectId: "proj-acme",
  projectDisplayName: "acme",
  name: "feature-wt",
  title: "feature-wt",
  kind: "worktree",
  directory: "/repos/acme/.worktrees/feature",
  branch: "feat/collab",
  labels: ["WT"],
  status: "done",
};

const WORKSPACE_OTHER: WorkspaceDirectoryEntry = {
  id: "ws-other",
  projectId: "proj-docs",
  projectDisplayName: "docs",
  name: "docs-main",
  title: "docs-main",
  kind: "local_checkout",
  directory: "/repos/docs",
  branch: "main",
  labels: ["Local"],
  status: "done",
};

const FULL_CONTEXT: QuickToolsAgentsContextListOutput = {
  sourceAgentId: "agent-self",
  sourceWorkspaceId: "ws-current",
  hasHandoffSkill: true,
  workspaces: [WORKSPACE_CURRENT, WORKSPACE_OTHER],
  agents: [AGENT_SELF, AGENT_PEER_RUNNING, AGENT_OTHER_WS],
  projects: [
    { id: "proj-acme", displayName: "acme", rootPath: "/repos/acme", kind: "git" },
    { id: "proj-docs", displayName: "docs", rootPath: "/repos/docs", kind: "git" },
  ],
  profiles: [
    {
      id: "prof-review",
      name: "Reviewer",
      provider: "claude",
      model: "claude-sonnet-4-5",
      modeId: "plan",
      thinkingOptionId: null,
      notes: null,
    },
  ],
  providers: [
    {
      provider: "claude",
      label: "Claude",
      status: "ready",
      models: [{ id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5" }],
      modes: [
        { id: "code", label: "Code" },
        { id: "plan", label: "Plan" },
      ],
      defaultModeId: "code",
    },
  ],
};

function makePanelProps(overrides: Partial<React.ComponentProps<typeof AgentsPanel>> = {}) {
  return {
    context: "agent" as const,
    workspaceId: "ws-current",
    agentId: "agent-self",
    params: { agentId: "agent-self" },
    revision: 1,
    tab: { setModified: vi.fn(), state: undefined, setState: vi.fn() },
    theme: THEME,
    host: { id: "host-1", label: "Local" },
    layout: { compact: false, platform: "web" as const },
    navigation: {
      openAgent: vi.fn(),
      openWorkspace: vi.fn(),
    },
    ...overrides,
  };
}

describe("agent-prompt-builder", () => {
  it("builds single-turn report-back footer preventing A<->B loops", () => {
    const footer = buildReportBackFooter("agent-src", "Coordinator");
    expect(footer).toContain('targetAgentId: "agent-src"');
    expect(footer).toContain("Coordinator (agent-src)");
    expect(footer).toContain("single turn only");
    expect(footer).toContain("prevent A<->B reply loops");
    expect(buildReportBackFooter("   ")).toBe("");
  });

  it("builds snapshot and ref_only review prompts", () => {
    const snapshotPrompt = buildReviewPrompt({
      mode: "snapshot",
      agent: AGENT_PEER_RUNNING,
      workspaceName: "feature-wt",
      snapshotText: "Assistant ran 12 tests.",
      instruction: "Check error paths",
    });
    expect(snapshotPrompt).toContain("API Worker (agent-peer-1)");
    expect(snapshotPrompt).toContain("Workspace: feature-wt");
    expect(snapshotPrompt).toContain("Assistant ran 12 tests.");
    expect(snapshotPrompt).toContain("Check error paths");

    const refPrompt = buildReviewPrompt({
      mode: "ref_only",
      agent: AGENT_OTHER_WS,
      workspaceName: "docs-main",
      snapshotText: "Short ref summary",
      instruction: "",
    });
    expect(refPrompt).toContain("paseo://agent/agent-other-1");
    expect(refPrompt).toContain("Short ref summary");
  });

  it("builds direct message and dispatch initial prompts with optional context and reportBack", () => {
    const direct = buildHandoffDirectMessage({
      message: "Run integration tests",
      sourceAgent: AGENT_SELF,
      sourceSnapshotText: "Recent API edits complete.",
      reportBack: true,
    });
    expect(direct).toContain("## Source Context (Current Coordinator (agent-self))");
    expect(direct).toContain("Recent API edits complete.");
    expect(direct).toContain("Run integration tests");
    expect(direct).toContain("send_agent_prompt");

    const dispatch = buildDispatchInitialPrompt({
      prompt: "Investigate flaky webhook test",
      sourceAgent: AGENT_SELF,
      sourceSnapshotText: "",
      reportBack: false,
    });
    expect(dispatch).toBe("Investigate flaky webhook test");
  });

  it("emits /paseo-handoff when skill exists and 8-section template when skill is absent", () => {
    const skillPrompt = buildHandoffSkillPrompt({
      hasHandoffSkill: true,
      targetKind: "existing_agent",
      targetAgent: AGENT_PEER_RUNNING,
      targetWorkspace: WORKSPACE_CURRENT,
      profile: FULL_CONTEXT.profiles[0],
      provider: "claude",
      model: "claude-sonnet-4-5",
      instruction: "Finish pagination",
      reportBack: true,
      sourceAgentId: "agent-self",
      sourceTitle: "Current Coordinator",
    });
    expect(skillPrompt.startsWith("/paseo-handoff")).toBe(true);
    expect(skillPrompt).toContain("Target agentId: agent-peer-1");
    expect(skillPrompt).toContain("Target workspaceId: ws-current");
    expect(skillPrompt).toContain("send_agent_prompt instead of creating a new agent");
    expect(skillPrompt).toContain("Finish pagination");
    expect(skillPrompt).toContain('targetAgentId: "agent-self"');

    const worktreeSkillPrompt = buildHandoffSkillPrompt({
      hasHandoffSkill: true,
      targetKind: "new_worktree",
      newWorktree: {
        projectId: "proj-acme",
        branchName: "feat/retry-queue",
        baseBranch: "main",
        title: "Retry queue",
      },
      instruction: "Implement exponential backoff",
    });
    expect(worktreeSkillPrompt).toContain("Target projectId: proj-acme");
    expect(worktreeSkillPrompt).toContain("New worktree branchName: feat/retry-queue");
    expect(worktreeSkillPrompt).toContain("Base branch: main");
    expect(worktreeSkillPrompt).toContain("Worktree title: Retry queue");

    const templatePrompt = buildHandoffSkillPrompt({
      hasHandoffSkill: false,
      targetKind: "existing_workspace",
      targetWorkspace: WORKSPACE_OTHER,
      instruction: "Update API docs",
      sourceSnapshotText: "API endpoints finalized.",
    });
    expect(templatePrompt).not.toContain("/paseo-handoff");
    expect(templatePrompt).toContain("Target workspaceId: ws-other");
    for (const heading of [
      "## Task",
      "## Context",
      "## Relevant files",
      "## Current state",
      "## What was tried",
      "## Decisions",
      "## Acceptance criteria",
      "## Constraints",
    ]) {
      expect(templatePrompt).toContain(heading);
    }
    expect(templatePrompt).toContain("API endpoints finalized.");
  });
});

describe("use-agents-hub helpers", () => {
  beforeEach(() => {
    clearPendingAgentsPanelIntents();
    clearRecentDispatches();
  });

  afterEach(() => {
    cleanup();
  });

  it("stores and consumes pending panel intents", () => {
    setPendingAgentsPanelIntent("agent-1", { mode: "handoff", query: "api" });
    expect(consumePendingAgentsPanelIntent("agent-1")).toEqual({
      mode: "handoff",
      query: "api",
    });
    expect(consumePendingAgentsPanelIntent("agent-1")).toBeNull();
  });

  it("tracks latest 10 dispatches and notifies subscribers", () => {
    function Probe() {
      const items = useRecentDispatches();
      return <span data-testid="recent-count">{items.length}</span>;
    }

    const { getByTestId } = render(<Probe />);
    expect((getByTestId("recent-count") as any).textContent).toBe("0");

    act(() => {
      for (let i = 1; i <= 12; i++) {
        recordRecentDispatch({
          id: `disp-${i}`,
          workspaceId: "ws-1",
          workspaceName: "ws",
          agentId: `agent-${i}`,
          title: `Task ${i}`,
          createdWorkspace: false,
          createdAt: i,
        });
      }
    });

    expect(getRecentDispatches()).toHaveLength(10);
    expect(getRecentDispatches()[0].agentId).toBe("agent-12");
    expect((getByTestId("recent-count") as any).textContent).toBe("10");
  });

  it("navigates safely via openTargetAgent across newer and older hosts", () => {
    const openAgent = vi.fn();
    expect(
      openTargetAgent({
        agentId: "a1",
        workspaceId: "w1",
        navigation: { openAgent, openWorkspace: vi.fn() },
      }),
    ).toBe(true);
    expect(openAgent).toHaveBeenCalledWith({ agentId: "a1" });

    const layoutOpen = vi.fn();
    expect(
      openTargetAgent({
        agentId: "a2",
        workspaceId: "w2",
        workspaceLayout: { open: layoutOpen },
      }),
    ).toBe(true);
    expect(layoutOpen).toHaveBeenCalledWith({
      panelId: "paseo/agent",
      params: { agentId: "a2" },
    });

    const openWorkspace = vi.fn();
    expect(
      openTargetAgent({
        agentId: "a3",
        workspaceId: "w3",
        navigation: { openAgent: undefined as any, openWorkspace },
      }),
    ).toBe(true);
    expect(openWorkspace).toHaveBeenCalledWith({ workspaceId: "w3" });

    expect(openTargetAgent({ agentId: "a4", workspaceId: null })).toBe(false);
  });
});

describe("AgentsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearAgentsHubCache();
    clearPendingAgentsPanelIntents();
    clearRecentDispatches();
    vi.mocked(useSettings).mockReturnValue(STABLE_SETTINGS as any);
    vi.mocked(useComposers).mockReturnValue([]);
    mockContextListRpc.mockResolvedValue(FULL_CONTEXT);
    mockSnapshotGetRpc.mockImplementation(async ({ agentId, tier }: any) => ({
      agent: FULL_CONTEXT.agents.find((a) => a.id === agentId) ?? AGENT_PEER_RUNNING,
      workspaceName: "feature-wt",
      tier: tier ?? "compact",
      text: `Snapshot(${tier ?? "compact"}) for ${agentId}`,
      summary: {
        turnsIncluded: tier === "ref_only" ? 0 : 3,
        charCount: 32,
        truncated: false,
        lastAssistantPreview: "Done",
      },
    }));
    mockMessageSendRpc.mockResolvedValue({
      success: true,
      targetAgentId: "agent-peer-1",
      deliveredTextLength: 42,
      appliedBehavior: "queue",
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("renders Review mode grouped agents, switches mode/tier, inserts to composer, and sends review", async () => {
    const setPrompt = vi.fn();
    const insertText = vi.fn();
    const focus = vi.fn().mockResolvedValue(undefined);
    vi.mocked(useComposers).mockReturnValue([
      {
        context: "agent",
        prompt: "",
        setPrompt,
        insertText,
        focus,
      } as any,
    ]);

    const { getByTestId, getByText, queryByTestId } = render(<AgentsPanel {...makePanelProps()} />);

    await waitFor(() => {
      expect(getByText("Current Workspace")).toBeDefined();
      expect(getByText("Other Workspaces")).toBeDefined();
      expect(getByTestId("agents-row-agent-peer-1")).toBeDefined();
      expect(getByTestId("agents-row-agent-other-1")).toBeDefined();
    });
    expect(queryByTestId("agents-row-agent-self")).toBeNull();

    await waitFor(() => {
      expect((getByTestId("review-snapshot-preview") as any).textContent).toContain(
        "Snapshot(compact) for agent-peer-1",
      );
    });

    fireEvent.click(getByTestId("review-tier-detailed"));
    await waitFor(() => {
      expect(mockSnapshotGetRpc).toHaveBeenCalledWith({
        agentId: "agent-peer-1",
        tier: "detailed",
      });
    });

    fireEvent.click(getByTestId("review-mode-ref_only"));
    await waitFor(() => {
      expect(mockSnapshotGetRpc).toHaveBeenCalledWith({
        agentId: "agent-peer-1",
        tier: "ref_only",
      });
    });

    fireEvent.change(getByTestId("review-instruction-input"), {
      target: { value: "Verify edge cases" },
    });

    fireEvent.click(getByTestId("review-insert-button"));
    expect(setPrompt).toHaveBeenCalledWith(expect.stringContaining("paseo://agent/agent-peer-1"));
    expect(focus).toHaveBeenCalled();

    fireEvent.click(getByTestId("review-send-button"));
    await waitFor(() => {
      expect(mockAgentSend).toHaveBeenCalledWith(expect.stringContaining("Verify edge cases"));
    });
  });

  it("supports Handoff mode with running behavior chips, Smart Handoff badge, and direct message send", async () => {
    const { getByTestId, getByText, queryByTestId } = render(<AgentsPanel {...makePanelProps()} />);

    await waitFor(() => expect(getByTestId("agents-row-agent-peer-1")).toBeDefined());
    fireEvent.click(getByTestId("agents-mode-handoff"));

    // Target agent-peer-1 is running -> queue/steer/interrupt visible
    await waitFor(() => {
      expect(getByTestId("handoff-behavior-queue")).toBeDefined();
      expect(getByTestId("handoff-behavior-steer")).toBeDefined();
      expect(getByTestId("handoff-behavior-interrupt")).toBeDefined();
      expect((getByTestId("handoff-skill-badge") as any).textContent).toBe("/paseo-handoff");
    });

    fireEvent.click(getByTestId("handoff-behavior-steer"));
    expect(getByText("Unsupported providers may interrupt the active turn.")).toBeDefined();

    const toggleSwitch = (el: unknown) => {
      const node = el as { querySelector?: (sel: string) => unknown };
      const input = node.querySelector?.("input") ?? el;
      fireEvent.click(input as any);
    };

    toggleSwitch(getByTestId("handoff-include-context-switch"));
    toggleSwitch(getByTestId("handoff-report-back-switch"));
    fireEvent.change(getByTestId("handoff-message-input"), {
      target: { value: "Take over API cleanup" },
    });

    fireEvent.click(getByTestId("handoff-send-button"));
    await waitFor(() => {
      expect(mockMessageSendRpc).toHaveBeenCalledWith({
        targetAgentId: "agent-peer-1",
        sourceAgentId: "agent-self",
        message: "Take over API cleanup",
        activeTurnBehavior: "steer",
        includeSourceSnapshot: true,
        sourceSnapshotTier: "compact",
        reportBack: true,
      });
    });

    // Switch to idle agent -> delivery behavior chips hidden
    fireEvent.click(getByTestId("agents-row-agent-other-1"));
    expect(queryByTestId("handoff-behavior-queue")).toBeNull();

    // When hasHandoffSkill is false, Smart Handoff shows 8-Section Template badge
    mockContextListRpc.mockResolvedValue({ ...FULL_CONTEXT, hasHandoffSkill: false });
    fireEvent.click(getByTestId("agents-refresh-button"));
    await waitFor(() => {
      expect((getByTestId("handoff-template-badge") as any).textContent).toBe("8-Section Template");
    });
  });

  it("handles Dispatch mode partial worktree failure recovery and direct create success", async () => {
    const openAgent = vi.fn();
    mockDispatchCreateRpc
      .mockResolvedValueOnce({
        success: false,
        workspaceId: "ws-partial-wt",
        createdWorkspace: true,
        agentId: null,
        title: null,
        error: "Provider bootstrap timed out",
      })
      .mockResolvedValueOnce({
        success: true,
        workspaceId: "ws-partial-wt",
        createdWorkspace: false,
        agentId: "agent-dispatched-9",
        title: "Retry Worker",
        error: null,
      });

    const { getByTestId, queryByTestId } = render(
      <AgentsPanel
        {...makePanelProps({
          navigation: { openAgent, openWorkspace: vi.fn() },
        })}
      />,
    );

    await waitFor(() => expect(getByTestId("agents-mode-dispatch")).toBeDefined());
    fireEvent.click(getByTestId("agents-mode-dispatch"));

    fireEvent.click(getByTestId("dispatch-target-new_worktree"));
    fireEvent.change(getByTestId("dispatch-branch-input"), {
      target: { value: "feat/retry-worker" },
    });
    fireEvent.change(getByTestId("dispatch-base-branch-input"), {
      target: { value: "main" },
    });
    fireEvent.change(getByTestId("dispatch-worktree-title-input"), {
      target: { value: "Retry Worker" },
    });
    fireEvent.click(getByTestId("dispatch-profile-prof-review"));
    fireEvent.click(getByTestId("dispatch-overrides-toggle"));
    expect(getByTestId("dispatch-overrides-panel")).toBeDefined();

    fireEvent.change(getByTestId("dispatch-prompt-input"), {
      target: { value: "Build retry worker" },
    });
    fireEvent.click(getByTestId("dispatch-submit-button"));

    // Partial failure automatically switches to Existing Workspace with ws-partial-wt selected,
    // even before contextQuery.refetch() includes ws-partial-wt in the server workspace list.
    await waitFor(() => {
      expect((getByTestId("dispatch-error-banner") as any).textContent).toContain(
        "Switched to Existing Workspace",
      );
      expect(queryByTestId("dispatch-branch-input")).toBeNull();
      expect(getByTestId("dispatch-workspace-ws-partial-wt")).toBeDefined();
    });

    // Wait a tick for useEffect & refetch to settle and confirm ws-partial-wt was NOT overwritten
    await new Promise((r) => setTimeout(r, 20));
    expect(getByTestId("dispatch-workspace-ws-partial-wt")).toBeDefined();

    // Retry reuses existing workspace without creating a duplicate worktree
    fireEvent.click(getByTestId("dispatch-submit-button"));
    await waitFor(() => {
      expect(mockDispatchCreateRpc).toHaveBeenLastCalledWith(
        expect.objectContaining({
          workspaceTarget: { kind: "existing", workspaceId: "ws-partial-wt" },
          profileId: "prof-review",
          prompt: "Build retry worker",
          title: undefined,
        }),
      );
      expect(mockToastShow).toHaveBeenCalledWith("Dispatched Retry Worker", {
        variant: "success",
      });
      expect(getByTestId("recent-dispatch-open-agent-dispatched-9")).toBeDefined();
    });

    // Stays on current agent until user explicitly clicks Open Agent
    expect(openAgent).not.toHaveBeenCalled();
    fireEvent.click(getByTestId("recent-dispatch-open-agent-dispatched-9"));
    expect(openAgent).toHaveBeenCalledWith({ agentId: "agent-dispatched-9" });
  });

  it("consumes pending intent for mode & query and renders mobile compact master-detail", async () => {
    setPendingAgentsPanelIntent("agent-self", { mode: "handoff", query: "Docs" });

    const { getByTestId, queryByTestId } = render(
      <AgentsPanel
        {...makePanelProps({
          layout: { compact: true, platform: "ios" },
        })}
      />,
    );

    await waitFor(() => {
      expect((getByTestId("agents-search-input") as any).value).toBe("Docs");
      expect(getByTestId("agents-row-agent-other-1")).toBeDefined();
    });
    // Compact mode starts on list view
    expect(queryByTestId("agents-detail-back-button")).toBeNull();
    expect(queryByTestId("agents-row-agent-peer-1")).toBeNull();

    // Tapping row opens detail view with Back button
    fireEvent.click(getByTestId("agents-row-agent-other-1"));
    await waitFor(() => {
      expect(getByTestId("agents-detail-back-button")).toBeDefined();
      expect(getByTestId("handoff-message-input")).toBeDefined();
    });

    fireEvent.click(getByTestId("agents-detail-back-button"));
    await waitFor(() => {
      expect(getByTestId("agents-row-agent-other-1")).toBeDefined();
      expect(queryByTestId("agents-detail-back-button")).toBeNull();
    });
  });

  it("exposes enableAgents toggle in QuickPromptsSettingsScreen", () => {
    const { getByTestId } = render(
      <QuickPromptsSettingsScreen
        theme={THEME}
        host={{ id: "host-1", label: "Local" }}
        layout={{ compact: false, platform: "web" }}
      />,
    );

    const switchEl = getByTestId("settings-enable-agents") as any;
    expect(switchEl.checked).toBe(true);
    fireEvent.click(switchEl);
    expect(mockSaveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ enableAgents: false }),
      "rev-1",
    );
  });
});
