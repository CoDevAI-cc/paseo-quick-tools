/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { useComposers, useSettings } from "@getpaseo/plugin/client";
import {
  invocationText,
  formatSkillInsertText,
  insertSkillIntoComposer,
  sendSkillInvocation,
} from "../client/skill-invoke.js";
import { isSkillPinned, toggleSkillPin } from "../client/skill-pin.js";
import { clearSkillsCache, countSkillEntries, useSkillsQuery } from "../client/use-skills.js";
import { useGlobalQuickPrompts } from "../client/use-quick-prompts.js";
import { SkillBrowser } from "../client/skill-browser.js";
import { SkillsPanel } from "../client/skills-panel.js";
import type { QuickPromptItem, QuickToolsSkillsListOutput } from "../shared/contracts.js";

const mockCopyText = vi.fn().mockResolvedValue(undefined);
const mockToastShow = vi.fn();
const mockToastError = vi.fn();
const mockAgentSend = vi.fn().mockResolvedValue(undefined);
const mockSkillsListRpc = vi.fn();
const mockSkillsReadRpc = vi.fn();
const mockGlobalSetRpc = vi.fn();
const mockGlobalGetRpc = vi.fn().mockResolvedValue({ items: [] });
const mockFallbackRpc = vi.fn().mockResolvedValue({});

const STABLE_AGENT = { status: "idle", cwd: "/repos/acme", labels: [] };
const STABLE_PASEO = {
  agents: {
    ref: vi.fn(() => ({
      send: mockAgentSend,
    })),
  },
};
const STABLE_SETTINGS = {
  status: "ready",
  revision: "rev-1",
  saving: false,
  saveError: null,
  save: vi.fn().mockResolvedValue(true),
  values: {
    aiSuggestions: true,
    enableSkills: true,
    showBuiltInCommands: true,
    autoLabelWorkspaces: true,
    localLabelColor: "sky",
    worktreeLabelColor: "violet",
  },
};
const STABLE_TOAST = { show: mockToastShow, error: mockToastError };

vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: vi.fn(() => STABLE_AGENT),
  usePaseo: vi.fn(() => STABLE_PASEO),
  useComposers: vi.fn(() => []),
  useSettings: vi.fn(() => STABLE_SETTINGS),
  useRpc: vi.fn((contract) => {
    if (contract.name === "quick_tools.skills.list.request") return mockSkillsListRpc;
    if (contract.name === "quick_tools.skills.read.request") return mockSkillsReadRpc;
    if (contract.name.includes("global.set")) return mockGlobalSetRpc;
    if (contract.name.includes("global.get")) return mockGlobalGetRpc;
    return mockFallbackRpc;
  }),
}));

vi.mock("@getpaseo/plugin/client/ui", () => ({
  useToast: vi.fn(() => STABLE_TOAST),
  copyText: (...args: [string]) => mockCopyText(...args),
  Icon: vi.fn(({ name }) => <span data-testid={`icon-${name}`}>{name}</span>),
  ScrollView: ({ children, style, contentContainerStyle }: any) => (
    <div data-testid="skills-scroll-view" style={{ ...style, ...contentContainerStyle }}>
      {children}
    </div>
  ),
  TextInput: ({ testID, value, onChangeText, placeholder }: any) => (
    <input
      data-testid={testID}
      value={value ?? ""}
      placeholder={placeholder}
      onChange={(e: any) => onChangeText?.(e.target.value)}
    />
  ),
}));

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

const FULL_SKILLS_DATA: QuickToolsSkillsListOutput = {
  provider: "claude",
  scanned: true,
  cwd: "/repos/acme",
  skills: [
    {
      id: "plugin-guard",
      name: "checkout-guard",
      description: "Model-only payment guard",
      source: { kind: "plugin", label: "Plugin", dir: "~/.paseo/plugins/acme/skills" },
      path: "~/.paseo/plugins/acme/skills/checkout-guard/SKILL.md",
      userInvocable: false,
      status: "discovered",
    },
    {
      id: "proj-release",
      name: "release-check",
      description: "Verify release checklist",
      source: { kind: "project", label: "Project", dir: "/repos/acme/.agents/skills" },
      path: "/repos/acme/.agents/skills/release-check/SKILL.md",
      userInvocable: true,
      status: "discovered",
    },
  ],
  reported: {
    available: true,
    error: "Built-in command feed partial",
    skills: [
      {
        name: "simplify",
        description: "Review modified code for reuse",
        argumentHint: "[focus]",
      },
    ],
    commands: [
      {
        name: "compact",
        description: "Compact session context",
        argumentHint: "",
      },
    ],
  },
};

describe("skill-invoke helpers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("formats invocation and insert text accurately", () => {
    expect(invocationText("deploy", "")).toBe("/deploy");
    expect(invocationText("deploy", "  --prod  ")).toBe("/deploy --prod");
    expect(formatSkillInsertText("deploy")).toBe("/deploy ");
  });

  it("inserts into empty composer via setPrompt and focused selection, and non-empty via insertText", () => {
    const emptyComposer = {
      prompt: "",
      setPrompt: vi.fn(),
      insertText: vi.fn(),
      focus: vi.fn(() => {
        throw new Error("focus unavailable");
      }),
    };
    insertSkillIntoComposer(emptyComposer, "deploy");
    expect(emptyComposer.setPrompt).toHaveBeenCalledWith("/deploy ");
    expect(emptyComposer.insertText).not.toHaveBeenCalled();

    const filledComposer = {
      prompt: "Check ",
      setPrompt: vi.fn(),
      insertText: vi.fn(),
      focus: vi.fn().mockRejectedValue(new Error("rejected focus")),
    };
    insertSkillIntoComposer(filledComposer, "deploy");
    expect(filledComposer.insertText).toHaveBeenCalledWith("/deploy ");
    expect(filledComposer.setPrompt).not.toHaveBeenCalled();
  });

  it("guards sendSkillInvocation against re-entrancy and stale UI mutation", async () => {
    let resolveSend!: () => void;
    let rejectSend!: (err: Error) => void;
    const sendMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((res) => {
            resolveSend = res;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<void>((_, rej) => {
            rejectSend = rej;
          }),
      );

    const paseo = { agents: { ref: () => ({ send: sendMock }) } } as any;
    const setSending = vi.fn();
    const onSuccess = vi.fn();
    const onError = vi.fn();
    const onUnseenFailure = vi.fn();
    let showing = true;

    const first = sendSkillInvocation({
      paseo,
      agentId: "agent-1",
      name: "deploy",
      args: "prod",
      setSending,
      isShowing: () => showing,
      onSuccess,
      onError,
      onUnseenFailure,
    });

    // Re-entrant call while in flight is ignored
    const duplicate = await sendSkillInvocation({
      paseo,
      agentId: "agent-1",
      name: "deploy",
      setSending,
    });
    expect(duplicate).toBe(false);
    expect(sendMock).toHaveBeenCalledTimes(1);

    // Switch away before first send resolves
    showing = false;
    resolveSend();
    await first;
    expect(onSuccess).not.toHaveBeenCalled();
    expect(setSending).toHaveBeenCalledTimes(1); // Only initial true, never false after unmounted

    // Second send fails while not showing -> calls onUnseenFailure
    const second = sendSkillInvocation({
      paseo,
      agentId: "agent-1",
      name: "audit",
      setSending,
      isShowing: () => false,
      onError,
      onUnseenFailure,
    });
    rejectSend(new Error("Daemon offline"));
    const secondResult = await second;
    expect(secondResult).toBe(false);
    expect(onError).not.toHaveBeenCalled();
    expect(onUnseenFailure).toHaveBeenCalledWith("Daemon offline");
  });
});

describe("skill-pin helpers", () => {
  it("checks pinned state and toggles pinning without shortcut", async () => {
    const existing: QuickPromptItem[] = [
      {
        id: "p1",
        label: "Continue",
        content: "Continue",
        triggerType: "fixed",
        enabled: true,
        createdAt: 1,
        order: 0,
      },
    ];
    expect(isSkillPinned(existing, "deploy")).toBe(false);

    let saved: QuickPromptItem[] = existing;
    const setGlobalItems = vi.fn(async (next: QuickPromptItem[]) => {
      saved = next;
    });

    await toggleSkillPin({
      skillName: "deploy",
      globalItems: saved,
      setGlobalItems,
      toast: STABLE_TOAST,
    });

    expect(saved).toHaveLength(2);
    expect(saved[1]).toMatchObject({
      label: "deploy",
      content: "/deploy",
      icon: "Sparkles",
      color: "violet",
      triggerType: "fixed",
      enabled: true,
    });
    expect(saved[1].shortcut).toBeUndefined();
    expect(isSkillPinned(saved, "deploy")).toBe(true);

    await toggleSkillPin({
      skillName: "deploy",
      globalItems: saved,
      setGlobalItems,
      toast: STABLE_TOAST,
    });
    expect(saved).toHaveLength(1);
    expect(isSkillPinned(saved, "deploy")).toBe(false);
  });
});

describe("useSkillsQuery cache & SkillBrowser / SkillsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearSkillsCache();
    vi.mocked(useSettings).mockReturnValue(STABLE_SETTINGS as any);
    vi.mocked(useComposers).mockReturnValue([]);
    mockSkillsListRpc.mockResolvedValue(FULL_SKILLS_DATA);
    mockSkillsReadRpc.mockResolvedValue({
      name: "release-check",
      description: "Verify release checklist",
      path: "/repos/acme/.agents/skills/release-check/SKILL.md",
      body: "Step 1: Run tests.\nStep 2: Tag release.",
    });
    mockGlobalSetRpc.mockImplementation(async ({ items }: any) => ({ items, success: true }));
    // clearAllMocks drops the default resolved value set at module scope; restore it
    // so the post-failure re-sync in setGlobalItems gets a valid server snapshot.
    mockGlobalGetRpc.mockResolvedValue({ items: [] });
  });

  afterEach(() => {
    cleanup();
  });

  it("counts skill entries respecting showBuiltInCommands and dedupes shared cache across mounts", async () => {
    expect(countSkillEntries(FULL_SKILLS_DATA, true)).toBe(4);
    expect(countSkillEntries(FULL_SKILLS_DATA, false)).toBe(3);
    expect(countSkillEntries(null)).toBe(0);

    function Probe() {
      const q = useSkillsQuery("agent-shared", true);
      return <span>{q.data ? `loaded:${q.data.skills.length}` : "loading"}</span>;
    }

    const { getAllByText } = render(
      <>
        <Probe />
        <Probe />
      </>,
    );

    await waitFor(() => {
      expect(getAllByText("loaded:2")).toHaveLength(2);
    });
    expect(mockSkillsListRpc).toHaveBeenCalledTimes(1);
  });

  it("renders source groups in precedence order, hides actions on model-only skills, and supports screen path copy", async () => {
    const { getByTestId, getByText, queryByTestId } = render(
      <SkillBrowser
        frame="screen"
        agentId="agent-1"
        showBuiltInCommands={false}
        globalItems={[]}
        onTogglePin={vi.fn()}
        theme={THEME}
        layout={{ compact: false, platform: "web" }}
      />,
    );

    await waitFor(() => {
      expect(getByTestId("skills-scroll-view")).toBeDefined();
      expect(getByTestId("skill-row-release-check")).toBeDefined();
      expect(getByTestId("skill-row-checkout-guard")).toBeDefined();
      expect(getByTestId("skill-row-simplify")).toBeDefined();
      expect(getByTestId("skills-reported-error")).toBeDefined();
    });

    // showBuiltInCommands=false hides built-in commands
    expect(queryByTestId("skill-row-compact")).toBeNull();

    // Model-only skill hides pin/insert row actions and detail action controls
    expect(queryByTestId("skill-pin-checkout-guard")).toBeNull();
    fireEvent.click(getByTestId("skill-row-checkout-guard"));
    await waitFor(() => {
      expect(getByTestId("skills-model-only-notice")).toBeDefined();
      expect(queryByTestId("skills-invoke-button")).toBeNull();
      expect(queryByTestId("skills-detail-pin-button")).toBeNull();
    });

    // Back to list and open user-invocable skill in screen mode -> Copy path + full body
    fireEvent.click(getByTestId("skills-back-button"));
    fireEvent.click(getByTestId("skill-row-release-check"));
    await waitFor(() => {
      expect(getByText("/repos/acme/.agents/skills/release-check/SKILL.md")).toBeDefined();
      expect(getByTestId("skills-copy-path-button")).toBeDefined();
    });

    fireEvent.click(getByTestId("skills-copy-path-button"));
    await waitFor(() => {
      expect(mockCopyText).toHaveBeenCalledWith(
        "/repos/acme/.agents/skills/release-check/SKILL.md",
      );
      expect(mockToastShow).toHaveBeenCalledWith("Copied path");
    });
  });

  it("wires SkillsPanel navigation.openAgent on invoke", async () => {
    const openAgent = vi.fn();
    const { getByTestId } = render(
      <SkillsPanel
        context="agent"
        workspaceId="ws-1"
        agentId="legacy-agent"
        params={{ agentId: "param-agent" }}
        revision={1}
        tab={{ setModified: vi.fn(), state: undefined, setState: vi.fn() }}
        theme={THEME}
        host={{ id: "host-1", label: "Local" }}
        layout={{ compact: false, platform: "web" }}
        navigation={{ openAgent, openWorkspace: vi.fn() }}
      />,
    );

    await waitFor(() => expect(getByTestId("skill-row-release-check")).toBeDefined());
    expect(mockSkillsListRpc).toHaveBeenCalledWith({ agentId: "param-agent" });

    fireEvent.click(getByTestId("skill-row-release-check"));
    await waitFor(() => expect(getByTestId("skills-invoke-button")).toBeDefined());
    fireEvent.click(getByTestId("skills-invoke-button"));

    await waitFor(() => {
      expect(mockAgentSend).toHaveBeenCalledWith("/release-check");
      expect(openAgent).toHaveBeenCalledWith({ agentId: "param-agent" });
    });
  });

  it("groups multiple plugin skills under the Plugin header and resets selected detail when agentId changes", async () => {
    mockSkillsListRpc.mockResolvedValue({
      provider: "claude",
      scanned: true,
      cwd: "/repos/acme",
      skills: [
        {
          id: "plugin:alpha:one",
          name: "alpha:one",
          description: "Alpha plugin skill",
          source: { kind: "plugin", label: "alpha", dir: "/plugins/alpha/skills" },
          path: "/plugins/alpha/skills/one/SKILL.md",
          userInvocable: true,
          status: "discovered",
        },
        {
          id: "plugin:zeta:two",
          name: "zeta:two",
          description: "Zeta plugin skill",
          source: { kind: "plugin", label: "zeta", dir: "/plugins/zeta/skills" },
          path: "/plugins/zeta/skills/two/SKILL.md",
          userInvocable: true,
          status: "discovered",
        },
      ],
      reported: { available: true, error: null, skills: [], commands: [] },
    });

    const { getByTestId, getByText, queryByTestId, rerender } = render(
      <SkillBrowser
        frame="popover"
        agentId="agent-1"
        globalItems={[]}
        onTogglePin={vi.fn()}
        theme={THEME}
        layout={{ compact: false, platform: "web" }}
      />,
    );

    await waitFor(() => {
      expect(getByText("Plugin")).toBeDefined();
      expect(getByTestId("skill-row-alpha:one")).toBeDefined();
      expect(getByTestId("skill-row-zeta:two")).toBeDefined();
    });

    // Open detail view (shows plugin-specific badge "alpha"), then switch agentId -> resets to list
    fireEvent.click(getByTestId("skill-row-alpha:one"));
    await waitFor(() => {
      expect(getByTestId("skills-back-button")).toBeDefined();
      expect(getByText("alpha")).toBeDefined();
    });

    rerender(
      <SkillBrowser
        frame="popover"
        agentId="agent-2"
        globalItems={[]}
        onTogglePin={vi.fn()}
        theme={THEME}
        layout={{ compact: false, platform: "web" }}
      />,
    );

    await waitFor(() => {
      expect(queryByTestId("skills-back-button")).toBeNull();
      expect(getByTestId("skill-row-alpha:one")).toBeDefined();
    });
  });

  it("syncs global prompt pins across mounted hook instances and rolls back on setGlobalRpc failure", async () => {
    mockGlobalSetRpc
      .mockResolvedValueOnce({
        items: [
          {
            id: "skill-tdd",
            label: "tdd",
            content: "/tdd",
            triggerType: "fixed",
            enabled: true,
            createdAt: 100,
            order: 0,
          },
        ],
        success: true,
      })
      .mockRejectedValueOnce(new Error("Disk full"));

    function Probe({ id }: { id: string }) {
      const { items, setGlobalItems } = useGlobalQuickPrompts();
      return (
        <div>
          <span>{`${id}:${items.length}`}</span>
          <button
            type="button"
            data-testid={`pin-${id}`}
            onClick={() => {
              void toggleSkillPin({
                skillName: "tdd",
                globalItems: items,
                setGlobalItems,
                toast: STABLE_TOAST,
              });
            }}
          >
            pin
          </button>
        </div>
      );
    }

    const { getByTestId, getByText } = render(
      <>
        <Probe id="a" />
        <Probe id="b" />
      </>,
    );

    await waitFor(() => {
      expect(getByText("a:0")).toBeDefined();
      expect(getByText("b:0")).toBeDefined();
    });

    // Pin in instance A -> syncs to instance B
    fireEvent.click(getByTestId("pin-a"));
    await waitFor(() => {
      expect(getByText("a:1")).toBeDefined();
      expect(getByText("b:1")).toBeDefined();
    });

    // Unpin fails on RPC -> rolls back both instances to 1 and shows toast error
    fireEvent.click(getByTestId("pin-b"));
    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining("Disk full"));
      expect(getByText("a:1")).toBeDefined();
      expect(getByText("b:1")).toBeDefined();
    });
  });

  it("inserts on row tap only when tapRowToInsert, popover frame, userInvocable, and activeComposer are all satisfied", async () => {
    const composer = {
      prompt: "",
      setPrompt: vi.fn(),
      insertText: vi.fn(),
      focus: vi.fn().mockResolvedValue(undefined),
    } as any;
    const onInserted = vi.fn();

    // Screen frame with tapRowToInsert still opens detail view
    const screenRender = render(
      <SkillBrowser
        frame="screen"
        agentId="agent-1"
        tapRowToInsert={true}
        activeComposer={composer}
        globalItems={[]}
        onTogglePin={vi.fn()}
        onInserted={onInserted}
        theme={THEME}
        layout={{ compact: false, platform: "web" }}
      />,
    );

    await waitFor(() => expect(screenRender.getByTestId("skill-row-release-check")).toBeDefined());
    fireEvent.click(screenRender.getByTestId("skill-row-release-check"));
    await waitFor(() => expect(screenRender.getByTestId("skills-back-button")).toBeDefined());
    expect(composer.setPrompt).not.toHaveBeenCalled();
    expect(onInserted).not.toHaveBeenCalled();
    screenRender.unmount();

    // Popover frame with tapRowToInsert inserts user-invocable skill, while model-only still opens details
    const popoverRender = render(
      <SkillBrowser
        frame="popover"
        agentId="agent-1"
        tapRowToInsert={true}
        activeComposer={composer}
        globalItems={[]}
        onTogglePin={vi.fn()}
        onInserted={onInserted}
        theme={THEME}
        layout={{ compact: false, platform: "web" }}
      />,
    );

    await waitFor(() => expect(popoverRender.getByTestId("skill-row-release-check")).toBeDefined());
    fireEvent.click(popoverRender.getByTestId("skill-row-release-check"));
    expect(composer.setPrompt).toHaveBeenCalledWith("/release-check ");
    expect(onInserted).toHaveBeenCalledTimes(1);

    fireEvent.click(popoverRender.getByTestId("skill-row-checkout-guard"));
    await waitFor(() =>
      expect(popoverRender.getByTestId("skills-model-only-notice")).toBeDefined(),
    );
  });
});
