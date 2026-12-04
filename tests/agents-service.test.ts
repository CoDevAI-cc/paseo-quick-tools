import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentSnapshotCache } from "../server/agent-snapshot.js";
import {
  createAgentAttachmentSearchHandler,
  createAgentDispatchCreateHandler,
  createAgentMessageSendHandler,
  createAgentsContextListHandler,
  createAgentSnapshotGetHandler,
} from "../server/agents-service.js";
import { hasSkillNamed, type SkillRoots } from "../server/skills-service.js";
import { AgentAttachmentItemSchema } from "../shared/contracts.js";

function createTempRoots(baseDir: string): SkillRoots {
  return {
    claudeHome: path.join(baseDir, "claude"),
    codexHome: path.join(baseDir, "codex"),
    agentsHome: path.join(baseDir, "agents"),
    adminSkillsDir: path.join(baseDir, "admin"),
    hermesHome: path.join(baseDir, "hermes"),
    geminiHome: path.join(baseDir, "gemini"),
    xdgConfigHome: path.join(baseDir, "xdg"),
    opencodeHome: path.join(baseDir, "opencode"),
    piAgentDir: path.join(baseDir, "pi"),
    ompAgentDir: path.join(baseDir, "omp"),
  };
}

function writeSkill(dir: string, folderName: string, name: string, description: string): void {
  const skillDir = path.join(dir, folderName);
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(
    path.join(skillDir, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`,
  );
}

describe("hasSkillNamed", () => {
  let tempDir: string;
  let roots: SkillRoots;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(tmpdir(), "paseo-qt-has-skill-"));
    roots = createTempRoots(tempDir);
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("detects paseo-handoff from filesystem-discovered skills for the agent", async () => {
    const projectDir = path.join(tempDir, "repo");
    writeSkill(
      path.join(projectDir, ".claude", "skills"),
      "paseo-handoff",
      "paseo-handoff",
      "Cross-agent handoff skill",
    );

    const commands = vi.fn();
    const context = {
      paseo: {
        agents: {
          ref: vi.fn(() => ({
            cwd: projectDir,
            current: () => null,
            refresh: vi.fn().mockResolvedValue({
              agent: { provider: "claude", cwd: projectDir },
              project: null,
            }),
            commands,
          })),
        },
      },
    } as unknown as PluginHandlerContext;

    await expect(hasSkillNamed("agent-1", "paseo-handoff", context, roots)).resolves.toBe(true);
    expect(commands).not.toHaveBeenCalled();
  });

  it("falls back to handle.commands() when skill is reported by the live session", async () => {
    const projectDir = path.join(tempDir, "repo");
    mkdirSync(projectDir, { recursive: true });

    const context = {
      paseo: {
        agents: {
          ref: vi.fn(() => ({
            cwd: projectDir,
            current: () => null,
            refresh: vi.fn().mockResolvedValue({
              agent: { provider: "codex", cwd: projectDir },
              project: null,
            }),
            commands: vi.fn().mockResolvedValue({
              commands: [{ name: "/paseo-handoff", description: "Handoff", kind: "skill" }],
              error: null,
            }),
          })),
        },
      },
    } as unknown as PluginHandlerContext;

    await expect(hasSkillNamed("agent-1", "paseo-handoff", context, roots)).resolves.toBe(true);
    await expect(hasSkillNamed("agent-1", "missing-skill", context, roots)).resolves.toBe(false);
  });

  it("returns false when agent snapshot is unavailable and commands() fails", async () => {
    const context = {
      paseo: {
        agents: {
          ref: vi.fn(() => ({
            cwd: null,
            current: () => null,
            refresh: vi.fn().mockRejectedValue(new Error("not found")),
            commands: vi.fn().mockRejectedValue(new Error("unavailable")),
          })),
        },
      },
    } as unknown as PluginHandlerContext;

    await expect(hasSkillNamed("agent-missing", "paseo-handoff", context, roots)).resolves.toBe(
      false,
    );
  });
});

function makeRawWorkspace(overrides: Record<string, unknown> = {}) {
  return {
    id: "ws-1",
    projectId: "prj-1",
    projectDisplayName: "Quick Tools",
    name: "main",
    title: "Main Checkout",
    workspaceKind: "local_checkout",
    workspaceDirectory: "/repo/main",
    gitRuntime: { currentBranch: "main" },
    labels: ["Local"],
    status: "done",
    background: false,
    archivingAt: null,
    internal: false,
    ...overrides,
  };
}

function makeRawAgent(overrides: Record<string, unknown> = {}) {
  return {
    id: "agent-1",
    title: "Primary Agent",
    provider: "claude",
    model: "claude-sonnet-4-5",
    status: "idle",
    workspaceId: "ws-1",
    cwd: "/repo/main",
    updatedAt: "2026-12-04T01:00:00.000Z",
    lastUserMessageAt: "2026-12-04T00:59:00.000Z",
    background: false,
    archivedAt: null,
    internal: false,
    ...overrides,
  };
}

describe("createAgentsContextListHandler", () => {
  let tempDir: string;
  let roots: SkillRoots;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(tmpdir(), "paseo-qt-ctx-list-"));
    roots = createTempRoots(tempDir);
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("pages workspaces and agents with PAGE_LIMIT=200 and seenCursors guard, filters hidden entries, and detects paseo-handoff", async () => {
    const projectDir = path.join(tempDir, "repo");
    writeSkill(
      path.join(projectDir, ".claude", "skills"),
      "paseo-handoff",
      "paseo-handoff",
      "Handoff skill",
    );

    const workspacesList = vi
      .fn()
      .mockResolvedValueOnce({
        entries: [
          makeRawWorkspace({ id: "ws-1" }),
          makeRawWorkspace({ id: "ws-bg", background: true }),
          makeRawWorkspace({ id: "ws-archiving", archivingAt: "2026-12-04T00:00:00.000Z" }),
          makeRawWorkspace({ id: "ws-internal", internal: true }),
        ],
        pageInfo: { hasMore: true, nextCursor: "c1", prevCursor: null },
      })
      .mockResolvedValueOnce({
        entries: [makeRawWorkspace({ id: "ws-2", name: "wt-feat", title: null })],
        pageInfo: { hasMore: true, nextCursor: "c1", prevCursor: "c1" }, // repeated cursor guard
      });

    const agentsList = vi
      .fn()
      .mockResolvedValueOnce({
        entries: [
          { agent: makeRawAgent({ id: "agent-1", cwd: projectDir }) },
          { agent: makeRawAgent({ id: "agent-bg", background: true }) },
          { agent: makeRawAgent({ id: "agent-archived", archivedAt: "2026-12-04T00:00:00.000Z" }) },
          { agent: makeRawAgent({ id: "agent-internal", internal: true }) },
        ],
        pageInfo: { hasMore: true, nextCursor: "a1", prevCursor: null },
      })
      .mockResolvedValueOnce({
        entries: [{ agent: makeRawAgent({ id: "agent-2", title: "Worker" }) }],
        pageInfo: { hasMore: false, nextCursor: null, prevCursor: "a1" },
      });

    const context = {
      paseo: {
        workspaces: { list: workspacesList },
        agents: {
          list: agentsList,
          ref: vi.fn(() => ({
            cwd: projectDir,
            current: () => null,
            refresh: vi.fn().mockResolvedValue({
              agent: { provider: "claude", cwd: projectDir },
            }),
          })),
        },
        projects: {
          list: vi.fn().mockResolvedValue({
            projects: [
              {
                projectId: "prj-1",
                projectDisplayName: "Quick Tools",
                projectRootPath: "/repo",
                projectKind: "git",
              },
            ],
          }),
        },
        config: {
          get: vi.fn().mockResolvedValue({
            config: {
              agentProfiles: [
                {
                  id: "prof-1",
                  name: "Fast Claude",
                  provider: "claude",
                  model: "claude-haiku-4-5",
                  modeId: "code",
                  thinkingOptionId: "low",
                  notes: "Quick tasks",
                },
              ],
            },
          }),
        },
        providers: {
          snapshot: vi.fn().mockResolvedValue({
            entries: [
              {
                provider: "claude",
                label: "Claude Code",
                status: "ready",
                enabled: true,
                models: [{ id: "claude-sonnet-4-5", label: "Sonnet 4.5" }],
                modes: [{ id: "code", label: "Code" }],
                defaultModeId: "code",
              },
              {
                provider: "disabled-prov",
                label: "Disabled",
                status: "unavailable",
                enabled: false,
                models: [],
                modes: [],
              },
            ],
          }),
        },
      },
    } as unknown as PluginHandlerContext;

    const handler = createAgentsContextListHandler(roots);
    const result = await handler({ sourceAgentId: "agent-1", sourceWorkspaceId: "ws-1" }, context);

    expect(workspacesList).toHaveBeenNthCalledWith(1, { page: { limit: 200 } });
    expect(workspacesList).toHaveBeenNthCalledWith(2, { page: { limit: 200, cursor: "c1" } });
    expect(workspacesList).toHaveBeenCalledTimes(2);

    expect(agentsList).toHaveBeenNthCalledWith(1, { page: { limit: 200 } });
    expect(agentsList).toHaveBeenNthCalledWith(2, { page: { limit: 200, cursor: "a1" } });

    expect(result.sourceAgentId).toBe("agent-1");
    expect(result.sourceWorkspaceId).toBe("ws-1");
    expect(result.hasHandoffSkill).toBe(true);
    expect(result.workspaces.map((w) => w.id)).toEqual(["ws-1", "ws-2"]);
    expect(result.agents.map((a) => a.id)).toEqual(["agent-1", "agent-2"]);
    expect(result.projects).toEqual([
      { id: "prj-1", displayName: "Quick Tools", rootPath: "/repo", kind: "git" },
    ]);
    expect(result.profiles).toEqual([
      {
        id: "prof-1",
        name: "Fast Claude",
        provider: "claude",
        model: "claude-haiku-4-5",
        modeId: "code",
        thinkingOptionId: "low",
        notes: "Quick tasks",
      },
    ]);
    expect(result.providers).toEqual([
      {
        provider: "claude",
        label: "Claude Code",
        status: "ready",
        models: [{ id: "claude-sonnet-4-5", label: "Sonnet 4.5" }],
        modes: [{ id: "code", label: "Code" }],
        defaultModeId: "code",
      },
    ]);
  });

  it("degrades gracefully when projects, config, or providers fail", async () => {
    const context = {
      paseo: {
        workspaces: {
          list: vi.fn().mockResolvedValue({
            entries: [makeRawWorkspace()],
            pageInfo: { hasMore: false, nextCursor: null, prevCursor: null },
          }),
        },
        agents: {
          list: vi.fn().mockResolvedValue({
            entries: [{ agent: makeRawAgent() }],
            pageInfo: { hasMore: false, nextCursor: null, prevCursor: null },
          }),
          ref: vi.fn(),
        },
        projects: { list: vi.fn().mockRejectedValue(new Error("unsupported")) },
        config: { get: vi.fn().mockRejectedValue(new Error("unsupported")) },
        providers: { snapshot: vi.fn().mockRejectedValue(new Error("unsupported")) },
      },
    } as unknown as PluginHandlerContext;

    const handler = createAgentsContextListHandler(roots);
    const result = await handler({}, context);

    expect(result.hasHandoffSkill).toBe(false);
    expect(result.workspaces).toHaveLength(1);
    expect(result.agents).toHaveLength(1);
    expect(result.projects).toEqual([]);
    expect(result.profiles).toEqual([]);
    expect(result.providers).toEqual([]);
  });
});

describe("createAgentSnapshotGetHandler", () => {
  it("refreshes agent, falls back when wholeTurns fails, and caches by agentId:tier:updatedAt", async () => {
    const refetch = vi
      .fn()
      .mockRejectedValueOnce(new Error("wholeTurns not supported"))
      .mockResolvedValueOnce({
        entries: [
          { turnId: "t1", item: { type: "user_message", text: "Hello" } },
          { turnId: "t1", item: { type: "assistant_message", text: "Hi there" } },
        ],
      });

    const refreshAgent = vi.fn().mockResolvedValue({
      agent: makeRawAgent({ id: "agent-1", updatedAt: "2026-12-04T01:00:00.000Z" }),
    });
    const refreshWorkspace = vi.fn().mockResolvedValue({
      id: "ws-1",
      name: "main",
      title: "Main Checkout",
    });

    const context = {
      paseo: {
        agents: {
          ref: vi.fn(() => ({
            refresh: refreshAgent,
            current: () => null,
            timeline: { refetch },
          })),
          list: vi.fn(),
        },
        workspaces: {
          ref: vi.fn(() => ({
            refresh: refreshWorkspace,
            current: () => null,
          })),
        },
      },
    } as unknown as PluginHandlerContext;

    const cache = new AgentSnapshotCache();
    const handler = createAgentSnapshotGetHandler(cache);

    const first = await handler({ agentId: "agent-1", tier: "compact" }, context);
    expect(first.workspaceName).toBe("Main Checkout");
    expect(first.tier).toBe("compact");
    expect(first.summary.turnsIncluded).toBe(1);
    expect(first.summary.lastAssistantPreview).toBe("Hi there");
    expect(refetch).toHaveBeenNthCalledWith(1, { direction: "tail", limit: 40, wholeTurns: true });
    expect(refetch).toHaveBeenNthCalledWith(2, { direction: "tail", limit: 40 });

    // Second call with same updatedAt hits cache without calling timeline.refetch again
    const second = await handler({ agentId: "agent-1", tier: "compact" }, context);
    expect(second.text).toBe(first.text);
    expect(refetch).toHaveBeenCalledTimes(2);
  });

  it("falls back to agents.list when agents.ref().refresh() fails and uses limit=80 for detailed", async () => {
    const refetch = vi.fn().mockResolvedValue({
      entries: [{ turnId: "t1", item: { type: "assistant_message", text: "Detailed reply" } }],
    });

    const context = {
      paseo: {
        agents: {
          ref: vi.fn(() => ({
            refresh: vi.fn().mockRejectedValue(new Error("refresh unavailable")),
            current: () => null,
            timeline: { refetch },
          })),
          list: vi.fn().mockResolvedValue({
            entries: [{ agent: makeRawAgent({ id: "agent-2", workspaceId: undefined }) }],
            pageInfo: { hasMore: false, nextCursor: null, prevCursor: null },
          }),
        },
        workspaces: { ref: vi.fn() },
      },
    } as unknown as PluginHandlerContext;

    const handler = createAgentSnapshotGetHandler(new AgentSnapshotCache());
    const result = await handler({ agentId: "agent-2", tier: "detailed" }, context);

    expect(result.agent.id).toBe("agent-2");
    expect(result.workspaceName).toBeNull();
    expect(refetch).toHaveBeenCalledWith({ direction: "tail", limit: 80, wholeTurns: true });
  });
});

describe("createAgentAttachmentSearchHandler", () => {
  it("excludes source agent, filters by query, prioritizes same workspace then updatedAt desc, caps at 8, and bounds concurrency <= 4", async () => {
    const workspaces = [
      makeRawWorkspace({ id: "ws-same", name: "same", title: "Same Workspace" }),
      makeRawWorkspace({ id: "ws-other", name: "other", title: "Other Workspace" }),
    ];

    const agents = Array.from({ length: 12 }, (_, idx) => ({
      agent: makeRawAgent({
        id: `agent-${idx}`,
        title: `Searchable Agent ${idx}`,
        workspaceId: idx === 11 ? "ws-same" : "ws-other",
        updatedAt: `2026-12-04T01:${String(idx).padStart(2, "0")}:00.000Z`,
      }),
    }));
    // Also add excluded current agent and a non-matching agent
    agents.push({
      agent: makeRawAgent({
        id: "agent-self",
        title: "Searchable Self",
        workspaceId: "ws-same",
        updatedAt: "2026-12-04T02:00:00.000Z",
      }),
    });
    agents.push({
      agent: makeRawAgent({
        id: "agent-nomatch",
        title: "Unrelated Worker",
        provider: "codex",
        cwd: "/tmp/unrelated",
        workspaceId: "ws-other",
        updatedAt: "2026-12-04T02:00:00.000Z",
      }),
    });

    let activeFetches = 0;
    let maxActiveFetches = 0;

    const context = {
      paseo: {
        workspaces: {
          list: vi.fn().mockResolvedValue({
            entries: workspaces,
            pageInfo: { hasMore: false, nextCursor: null, prevCursor: null },
          }),
        },
        agents: {
          list: vi.fn().mockResolvedValue({
            entries: agents,
            pageInfo: { hasMore: false, nextCursor: null, prevCursor: null },
          }),
          ref: vi.fn((id: string) => ({
            timeline: {
              refetch: vi.fn(async () => {
                activeFetches += 1;
                maxActiveFetches = Math.max(maxActiveFetches, activeFetches);
                await new Promise((resolve) => setTimeout(resolve, 10));
                activeFetches -= 1;
                return {
                  entries: [
                    { turnId: "t1", item: { type: "assistant_message", text: `Ctx ${id}` } },
                  ],
                };
              }),
            },
          })),
        },
      },
    } as unknown as PluginHandlerContext;

    const handler = createAgentAttachmentSearchHandler(new AgentSnapshotCache());
    const result = await handler(
      { query: "searchable", workspaceId: "ws-same", agentId: "agent-self" },
      context,
    );

    expect(result.items).toHaveLength(8);
    expect(result.items.some((item) => item.id === "agent-self")).toBe(false);
    expect(result.items[0].id).toBe("agent-11"); // same workspace prioritized
    expect(result.items[0].identifier).toBe("★ Same Workspace");
    expect(result.items[0].title).toBe("[idle] Searchable Agent 11");
    expect(result.items[1].id).toBe("agent-10"); // newest updatedAt in other workspace
    expect(result.items[1].identifier).toBe("Other Workspa…");
    expect(result.items[1].title).toBe("[idle] Searchable Agent 10");
    expect(result.items[7].id).toBe("agent-4");
    expect(maxActiveFetches).toBeLessThanOrEqual(4);

    for (const item of result.items) {
      expect(AgentAttachmentItemSchema.safeParse(item).success).toBe(true);
      expect(item.url).toBe(`paseo://agent/${encodeURIComponent(item.id)}`);
      expect(item.resourceType).toBe("agent");
      expect(item.text).toContain(`Ctx ${item.id}`);
    }
  });
});

describe("createAgentMessageSendHandler", () => {
  it("defaults to queue, optionally appends source snapshot and single-turn report-back footer", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const refetch = vi.fn().mockResolvedValue({
      entries: [{ turnId: "t1", item: { type: "assistant_message", text: "Source finding" } }],
    });

    const context = {
      paseo: {
        agents: {
          ref: vi.fn((id: string) => {
            if (id === "source-1") {
              return {
                refresh: vi.fn().mockResolvedValue({
                  agent: makeRawAgent({ id: "source-1", title: "Coordinator" }),
                }),
                current: () => null,
                timeline: { refetch },
              };
            }
            return { send };
          }),
          list: vi.fn(),
        },
        workspaces: {
          ref: vi.fn(() => ({
            refresh: vi.fn().mockResolvedValue({ id: "ws-1", title: "Main", name: "main" }),
            current: () => null,
          })),
        },
      },
    } as unknown as PluginHandlerContext;

    const handler = createAgentMessageSendHandler(new AgentSnapshotCache());
    const result = await handler(
      {
        targetAgentId: "target-1",
        sourceAgentId: "source-1",
        message: "Please check the failing spec.",
        includeSourceSnapshot: true,
        sourceSnapshotTier: "brief",
        reportBack: true,
      },
      context,
    );

    expect(result.success).toBe(true);
    expect(result.targetAgentId).toBe("target-1");
    expect(result.appliedBehavior).toBe("queue");
    expect(send).toHaveBeenCalledTimes(1);

    const [deliveredText, sendOpts] = send.mock.calls[0];
    expect(sendOpts).toEqual({
      sourceAgentId: "source-1",
    });
    expect(deliveredText).toContain("Please check the failing spec.");
    expect(deliveredText).toContain("Source finding");
    expect(deliveredText).toContain(
      "Report back once to source agent source-1 via send_agent_prompt when done or blocked; do not expect or loop on replies.",
    );
    expect(result.deliveredTextLength).toBe(deliveredText.length);
  });

  it("degrades gracefully on older Paseo hosts lacking agentMessageProvenance or nonAgentMessageQueue", async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(
        new Error("Update the Paseo host to send messages with agent provenance."),
      )
      .mockRejectedValueOnce(
        new Error(
          "Update the Paseo host to queue a message behind a running turn without an agent sender.",
        ),
      )
      .mockResolvedValueOnce(undefined);

    const context = {
      paseo: {
        agents: {
          ref: vi.fn(() => ({ send })),
        },
      },
    } as unknown as PluginHandlerContext;

    const handler = createAgentMessageSendHandler();
    const result = await handler(
      {
        targetAgentId: "target-legacy",
        sourceAgentId: "source-1",
        message: "Follow up on older host",
        activeTurnBehavior: "queue",
      },
      context,
    );

    expect(send).toHaveBeenCalledTimes(3);
    expect(send).toHaveBeenNthCalledWith(3, "Follow up on older host");
    expect(result).toEqual({
      success: true,
      targetAgentId: "target-legacy",
      deliveredTextLength: "Follow up on older host".length,
      appliedBehavior: null,
    });
  });

  it("applies explicit steer/interrupt behavior and omits sourceAgentId/footer when not requested", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const context = {
      paseo: {
        agents: {
          ref: vi.fn(() => ({ send })),
        },
      },
    } as unknown as PluginHandlerContext;

    const handler = createAgentMessageSendHandler();
    const result = await handler(
      {
        targetAgentId: "target-2",
        message: "Stop and pivot",
        activeTurnBehavior: "interrupt",
      },
      context,
    );

    expect(result.appliedBehavior).toBe("interrupt");
    expect(send).toHaveBeenCalledWith("Stop and pivot", { activeTurnBehavior: "interrupt" });
  });
});

describe("createAgentDispatchCreateHandler", () => {
  it("materializes profile config with overrides, preserves systemPrompt/options on same provider, and strips them when provider changes", async () => {
    const agentsCreate = vi.fn().mockResolvedValue({
      id: "new-agent-1",
      current: () => ({ title: "Backend Task" }),
    });
    const context = {
      paseo: {
        config: {
          get: vi.fn().mockResolvedValue({
            config: {
              agentProfiles: [
                {
                  id: "prof-claude",
                  name: "Claude Reviewer",
                  provider: "claude",
                  model: "claude-sonnet-4-5",
                  modeId: "plan",
                  thinkingOptionId: "high",
                  systemPrompt: "Always review carefully.",
                  featureValues: { fast_mode: false },
                },
              ],
            },
          }),
        },
        workspaces: {
          ref: vi.fn(() => ({
            agents: { create: agentsCreate },
          })),
        },
      },
    } as unknown as PluginHandlerContext;

    const handler = createAgentDispatchCreateHandler();

    // Same provider: inherits systemPrompt & featureValues fallback, overrides model
    const sameProviderResult = await handler(
      {
        workspaceTarget: { kind: "existing", workspaceId: "ws-1" },
        profileId: "prof-claude",
        model: "claude-opus-4-6",
        title: "Backend Task",
        prompt: "Review server module",
      },
      context,
    );

    expect(sameProviderResult).toEqual({
      success: true,
      workspaceId: "ws-1",
      createdWorkspace: false,
      agentId: "new-agent-1",
      title: "Backend Task",
      error: null,
    });
    expect(agentsCreate).toHaveBeenNthCalledWith(1, {
      config: {
        provider: "claude/claude-opus-4-6",
        modeId: "plan",
        thinkingOptionId: "high",
        systemPrompt: "Always review carefully.",
        options: { fast_mode: false },
      },
      title: "Backend Task",
      prompt: "Review server module",
    });

    // Different provider override: drops profile systemPrompt, options, modeId, thinkingOptionId, model
    await handler(
      {
        workspaceTarget: { kind: "existing", workspaceId: "ws-1" },
        profileId: "prof-claude",
        provider: "codex",
        model: "gpt-5",
        prompt: "Switch to codex",
      },
      context,
    );

    expect(agentsCreate).toHaveBeenNthCalledWith(2, {
      config: {
        provider: "codex/gpt-5",
      },
      prompt: "Switch to codex",
    });
  });

  it("validates non-empty provider", async () => {
    const context = {
      paseo: {
        config: { get: vi.fn().mockResolvedValue({ config: {} }) },
        workspaces: { ref: vi.fn() },
      },
    } as unknown as PluginHandlerContext;

    const handler = createAgentDispatchCreateHandler();
    await expect(
      handler(
        {
          workspaceTarget: { kind: "existing", workspaceId: "ws-1" },
          prompt: "Hello",
        },
        context,
      ),
    ).rejects.toThrow(/provider/i);
  });

  it("creates new_worktree workspace and returns recoverable partial failure when agents.create throws", async () => {
    const workspacesCreate = vi.fn().mockResolvedValue({ id: "ws-wt-99" });
    const agentsCreate = vi.fn().mockRejectedValue(new Error("provider binary missing"));

    const context = {
      paseo: {
        workspaces: {
          create: workspacesCreate,
          ref: vi.fn(() => ({
            agents: { create: agentsCreate },
          })),
        },
      },
    } as unknown as PluginHandlerContext;

    const handler = createAgentDispatchCreateHandler();
    const result = await handler(
      {
        workspaceTarget: {
          kind: "new_worktree",
          projectId: "prj-1",
          branchName: "feat/cross-agent",
          baseBranch: "main",
          title: "Cross Agent WT",
        },
        provider: "claude",
        model: "claude-sonnet-4-5",
        prompt: "Build feature",
        sourceAgentId: "source-1",
        reportBack: true,
      },
      context,
    );

    expect(workspacesCreate).toHaveBeenCalledWith({
      source: {
        kind: "worktree",
        projectId: "prj-1",
        action: "branch-off",
        branchName: "feat/cross-agent",
        baseBranch: "main",
      },
      title: "Cross Agent WT",
    });
    expect(agentsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        config: { provider: "claude/claude-sonnet-4-5" },
        parent: "source-1",
      }),
    );
    expect(result).toEqual({
      success: false,
      workspaceId: "ws-wt-99",
      createdWorkspace: true,
      agentId: null,
      title: null,
      error: "provider binary missing",
    });
  });

  it("resolves default selectable model when model is omitted and aborts before workspaces.create if none exists", async () => {
    const agentsCreate = vi.fn().mockResolvedValue({
      id: "agent-default-model",
      current: () => ({ title: "Default Model Worker" }),
    });
    const workspacesCreate = vi.fn();

    const contextWithModel = {
      paseo: {
        config: {
          get: vi.fn().mockResolvedValue({
            config: {
              agentProfiles: [{ id: "prof-nomodel", name: "Claude Any", provider: "claude" }],
            },
          }),
        },
        providers: {
          snapshot: vi.fn().mockResolvedValue({
            entries: [
              {
                provider: "claude",
                status: "ready",
                enabled: true,
                models: [
                  { id: "claude-haiku", label: "Haiku", isSelectable: true },
                  { id: "claude-sonnet-4", label: "Sonnet 4", isDefault: true, isSelectable: true },
                ],
              },
            ],
          }),
        },
        workspaces: {
          create: workspacesCreate,
          ref: vi.fn(() => ({ agents: { create: agentsCreate } })),
        },
      },
    } as unknown as PluginHandlerContext;

    const handler = createAgentDispatchCreateHandler();
    const ok = await handler(
      {
        workspaceTarget: { kind: "existing", workspaceId: "ws-1" },
        profileId: "prof-nomodel",
        prompt: "Run check",
      },
      contextWithModel,
    );

    expect(ok.success).toBe(true);
    expect(agentsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        config: expect.objectContaining({ provider: "claude/claude-sonnet-4" }),
      }),
    );

    const contextNoModel = {
      paseo: {
        config: { get: vi.fn().mockResolvedValue({ config: {} }) },
        providers: {
          snapshot: vi.fn().mockResolvedValue({
            entries: [{ provider: "custom-cli", status: "ready", enabled: true, models: [] }],
          }),
          listModels: vi.fn().mockResolvedValue({ models: [] }),
        },
        workspaces: {
          create: workspacesCreate,
          ref: vi.fn(),
        },
      },
    } as unknown as PluginHandlerContext;

    await expect(
      handler(
        {
          workspaceTarget: {
            kind: "new_worktree",
            projectId: "prj-1",
            branchName: "feat/should-not-create",
          },
          provider: "custom-cli",
          prompt: "Run check",
        },
        contextNoModel,
      ),
    ).rejects.toThrow(/No selectable model found/);
    expect(workspacesCreate).not.toHaveBeenCalled();
  });
});
