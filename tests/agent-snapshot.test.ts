import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import { describe, expect, it } from "vitest";
import {
  AgentSnapshotCache,
  extractAgentSnapshot,
  type AgentSnapshotTimelineEntry,
} from "../server/agent-snapshot.js";
import type { AgentDirectoryEntry } from "../shared/contracts.js";

function makeAgent(overrides: Partial<AgentDirectoryEntry> = {}): AgentDirectoryEntry {
  return {
    id: "agent-123",
    title: "Auth Refactor",
    provider: "claude",
    model: "claude-sonnet-4-5",
    status: "idle",
    workspaceId: "ws-1",
    cwd: "/repo/worktree-auth",
    updatedAt: "2026-12-04T01:00:00.000Z",
    lastActivityAt: "2026-12-04T01:00:00.000Z",
    ...overrides,
  };
}

function makeTurnEntries(turnIndex: number, assistantText?: string): AgentSnapshotTimelineEntry[] {
  const turnId = `turn-${turnIndex}`;
  return [
    {
      turnId,
      item: { type: "user_message", text: `Task step ${turnIndex}` },
    },
    {
      turnId,
      item: { type: "reasoning", text: `Internal thought ${turnIndex} should be hidden` },
    },
    {
      turnId,
      item: { type: "compaction", status: "completed", trigger: "auto", preTokens: 12000 },
    },
    {
      turnId,
      item: {
        type: "tool_call",
        callId: `call-read-${turnIndex}`,
        name: "Read",
        status: "completed",
        error: null,
        detail: { type: "read", filePath: `src/file-${turnIndex}.ts` },
      },
    },
    {
      turnId,
      item: {
        type: "assistant_message",
        text: assistantText ?? `Completed step ${turnIndex}`,
      },
    },
  ];
}

describe("extractAgentSnapshot", () => {
  it("formats compact tier (default) with header, up to 4 recent turns, condensed tools, and skips reasoning/compaction", () => {
    const entries: AgentSnapshotTimelineEntry[] = [];
    for (let i = 1; i <= 6; i += 1) {
      entries.push(...makeTurnEntries(i));
    }
    entries.push(
      {
        turnId: "turn-6",
        item: {
          type: "tool_call",
          callId: "c-shell",
          name: "Bash",
          status: "completed",
          error: null,
          detail: { type: "shell", command: "npm test" },
        },
      },
      {
        turnId: "turn-6",
        item: {
          type: "tool_call",
          callId: "c-edit",
          name: "Edit",
          status: "completed",
          error: null,
          detail: { type: "edit", filePath: "src/auth.ts" },
        },
      },
      {
        turnId: "turn-6",
        item: {
          type: "tool_call",
          callId: "c-write",
          name: "Write",
          status: "completed",
          error: null,
          detail: { type: "write", filePath: "src/new.ts" },
        },
      },
      {
        turnId: "turn-6",
        item: {
          type: "tool_call",
          callId: "c-search",
          name: "Grep",
          status: "completed",
          error: null,
          detail: { type: "search", query: "verifyToken" },
        },
      },
      {
        turnId: "turn-6",
        item: {
          type: "tool_call",
          callId: "c-sub",
          name: "Task",
          status: "completed",
          error: null,
          detail: { type: "sub_agent", description: "Audit middleware" },
        },
      },
    );

    const result = extractAgentSnapshot({
      agent: makeAgent(),
      workspaceName: "feat/auth",
      entries,
    });

    expect(result.turnsIncluded).toBe(4);
    expect(result.truncated).toBe(true);
    expect(result.charCount).toBe(result.text.length);
    expect(result.charCount).toBeLessThanOrEqual(8000);
    expect(result.lastAssistantPreview).toBe("Completed step 6");

    expect(result.text).toContain("Agent: Auth Refactor (agent-123)");
    expect(result.text).toContain("Workspace: feat/auth");
    expect(result.text).toContain("CWD: /repo/worktree-auth");
    expect(result.text).toContain("Provider/Model: claude/claude-sonnet-4-5");
    expect(result.text).toContain("Status: idle");

    expect(result.text).not.toContain("Task step 1");
    expect(result.text).not.toContain("Task step 2");
    expect(result.text).toContain("Task step 3");
    expect(result.text).toContain("Task step 6");
    expect(result.text).not.toContain("Internal thought");
    expect(result.text).not.toContain("compaction");

    expect(result.text).toContain("[read] src/file-6.ts");
    expect(result.text).toContain("[shell] npm test");
    expect(result.text).toContain("[edit] src/auth.ts");
    expect(result.text).toContain("[write] src/new.ts");
    expect(result.text).toContain("[search] verifyToken");
    expect(result.text).toContain("[sub_agent] Audit middleware");
  });

  it("formats brief tier with only 1 recent turn, no tool calls, and <=2000 chars", () => {
    const entries = [...makeTurnEntries(1), ...makeTurnEntries(2)];
    const result = extractAgentSnapshot({
      agent: makeAgent(),
      workspaceName: "main",
      entries,
      tier: "brief",
    });

    expect(result.turnsIncluded).toBe(1);
    expect(result.truncated).toBe(true);
    expect(result.charCount).toBeLessThanOrEqual(2000);
    expect(result.text).not.toContain("Task step 1");
    expect(result.text).toContain("Task step 2");
    expect(result.text).toContain("Completed step 2");
    expect(result.text).not.toContain("[read]");
  });

  it("formats detailed tier with up to 10 recent turns and tool calls", () => {
    const entries: AgentSnapshotTimelineEntry[] = [];
    for (let i = 1; i <= 12; i += 1) {
      entries.push(...makeTurnEntries(i));
    }

    const result = extractAgentSnapshot({
      agent: makeAgent(),
      workspaceName: "main",
      entries,
      tier: "detailed",
    });

    expect(result.turnsIncluded).toBe(10);
    expect(result.truncated).toBe(true);
    expect(result.charCount).toBeLessThanOrEqual(20000);
    expect(result.text).not.toContain("Task step 2");
    expect(result.text).toContain("Task step 3");
    expect(result.text).toContain("Task step 12");
    expect(result.text).toContain("[read] src/file-12.ts");
  });

  it("formats ref_only tier with metadata, <=240 char preview, and activity/status hint", () => {
    const longReply = "A".repeat(320);
    const entries: AgentSnapshotTimelineEntry[] = [
      {
        turnId: "turn-1",
        item: { type: "user_message", text: "Check status" },
      },
      {
        turnId: "turn-1",
        item: { type: "assistant_message", text: longReply },
      },
    ];

    const result = extractAgentSnapshot({
      agent: makeAgent(),
      workspaceName: "main",
      entries,
      tier: "ref_only",
    });

    expect(result.turnsIncluded).toBe(0);
    expect(result.lastAssistantPreview).not.toBeNull();
    expect(result.lastAssistantPreview!.length).toBeLessThanOrEqual(240);
    expect(result.text).toContain("Agent: Auth Refactor (agent-123)");
    expect(result.text).toContain(result.lastAssistantPreview!);
    expect(result.text).toContain("get_agent_activity");
    expect(result.text).toContain("get_agent_status");
    expect(result.text).not.toContain("User: Check status");
  });

  it("strictly enforces maxChars while preserving header and most recent turn", () => {
    const giantReply = "X".repeat(9500);
    const entries: AgentSnapshotTimelineEntry[] = [
      ...makeTurnEntries(1, "Short previous reply"),
      {
        turnId: "turn-2",
        item: { type: "user_message", text: "Latest prompt" },
      },
      {
        turnId: "turn-2",
        item: { type: "assistant_message", text: giantReply },
      },
    ];

    const result = extractAgentSnapshot({
      agent: makeAgent(),
      workspaceName: "main",
      entries,
      tier: "compact",
    });

    expect(result.truncated).toBe(true);
    expect(result.turnsIncluded).toBe(1);
    expect(result.text.length).toBeLessThanOrEqual(8000);
    expect(result.charCount).toBe(result.text.length);
    expect(result.text.startsWith("Agent: Auth Refactor (agent-123)")).toBe(true);
    expect(result.text).toContain("Status: idle");
    expect(result.text).toContain("User: Latest prompt");
    expect(result.text).toContain("Assistant:");
  });

  it("handles turns without turnId by grouping on user_message boundaries", () => {
    const entries: Array<{ item: AgentTimelineItem }> = [
      { item: { type: "user_message", text: "First" } },
      { item: { type: "assistant_message", text: "First answer" } },
      { item: { type: "user_message", text: "Second" } },
      { item: { type: "assistant_message", text: "Second answer" } },
    ];

    const result = extractAgentSnapshot({
      agent: makeAgent({ model: null }),
      workspaceName: null,
      entries,
      tier: "brief",
    });

    expect(result.turnsIncluded).toBe(1);
    expect(result.truncated).toBe(true);
    expect(result.text).not.toContain("First answer");
    expect(result.text).toContain("Second answer");
    expect(result.text).toContain("Provider/Model: claude");
  });
});

describe("AgentSnapshotCache", () => {
  it("keys entries by agentId, tier, and updatedAt and expires entries after 10s TTL", () => {
    let nowMs = 1_000_000;
    const cache = new AgentSnapshotCache({ now: () => nowMs });

    const snap = extractAgentSnapshot({
      agent: makeAgent(),
      workspaceName: "main",
      entries: makeTurnEntries(1),
      tier: "compact",
    });

    expect(cache.buildKey("agent-123", "compact", "2026-12-04T01:00:00.000Z")).toBe(
      "agent-123:compact:2026-12-04T01:00:00.000Z",
    );

    cache.set("agent-123", "compact", "2026-12-04T01:00:00.000Z", snap);
    expect(cache.get("agent-123", "compact", "2026-12-04T01:00:00.000Z")).toEqual(snap);
    expect(cache.get("agent-123", "brief", "2026-12-04T01:00:00.000Z")).toBeUndefined();
    expect(cache.get("agent-123", "compact", "2026-12-04T01:00:01.000Z")).toBeUndefined();

    nowMs += 9_999;
    expect(cache.get("agent-123", "compact", "2026-12-04T01:00:00.000Z")).toEqual(snap);

    nowMs += 1;
    expect(cache.get("agent-123", "compact", "2026-12-04T01:00:00.000Z")).toBeUndefined();
  });

  it("evicts oldest entries once capacity exceeds 100", () => {
    let nowMs = 1_000_000;
    const cache = new AgentSnapshotCache<string>({ now: () => nowMs });

    for (let i = 0; i < 105; i += 1) {
      cache.set(`agent-${i}`, "compact", "t1", `value-${i}`);
    }

    expect(cache.size).toBe(100);
    expect(cache.get("agent-0", "compact", "t1")).toBeUndefined();
    expect(cache.get("agent-4", "compact", "t1")).toBeUndefined();
    expect(cache.get("agent-5", "compact", "t1")).toBe("value-5");
    expect(cache.get("agent-104", "compact", "t1")).toBe("value-104");
  });

  it("handles malformed tool_call entries missing detail without throwing", () => {
    const result = extractAgentSnapshot({
      agent: makeAgent(),
      workspaceName: "main",
      entries: [
        {
          turnId: "t1",
          item: {
            type: "tool_call",
            callId: "c1",
            name: "custom_tool",
            status: "completed",
            error: null,
            detail: undefined as any,
          },
        },
      ],
      tier: "compact",
    });

    expect(result.text).toContain("[custom_tool]");
  });
});
