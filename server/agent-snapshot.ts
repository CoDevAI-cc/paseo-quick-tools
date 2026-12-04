import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { AgentDirectoryEntry, AgentSnapshotTier } from "../shared/contracts.js";

type TimelineRefetchResult = Awaited<
  ReturnType<ReturnType<PluginHandlerContext["paseo"]["agents"]["ref"]>["timeline"]["refetch"]>
>;
export type PaseoTimelineEntry = TimelineRefetchResult["entries"][number];
export type PaseoTimelineItem = PaseoTimelineEntry["item"];

export interface AgentSnapshotTimelineEntry {
  provider?: string;
  item: PaseoTimelineItem;
  turnId?: string;
  timestamp?: string;
}

export interface ExtractAgentSnapshotInput {
  agent: AgentDirectoryEntry;
  workspaceName?: string | null;
  entries: readonly AgentSnapshotTimelineEntry[];
  tier?: AgentSnapshotTier;
}

export interface AgentSnapshotResult {
  text: string;
  turnsIncluded: number;
  charCount: number;
  truncated: boolean;
  lastAssistantPreview: string | null;
}

interface TierConfig {
  maxTurns: number;
  maxChars: number;
  includeTools: boolean;
}

const TIER_CONFIGS: Record<AgentSnapshotTier, TierConfig> = {
  ref_only: { maxTurns: 0, maxChars: 2000, includeTools: false },
  brief: { maxTurns: 1, maxChars: 2000, includeTools: false },
  compact: { maxTurns: 4, maxChars: 8000, includeTools: true },
  detailed: { maxTurns: 10, maxChars: 20000, includeTools: true },
};

const PREVIEW_MAX_CHARS = 240;
const TRUNCATION_MARKER = "\n...[truncated]";

function collapseInline(text: string, maxLength: number): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  if (maxLength <= 3) {
    return normalized.slice(0, Math.max(0, maxLength));
  }
  return `${normalized.slice(0, maxLength - 3).trimEnd()}...`;
}

function cleanMessageText(text: string): string {
  return text.trim();
}

export function formatProviderModel(provider: string, model: string | null): string {
  const trimmedProvider = provider.trim();
  const trimmedModel = model?.trim() ?? "";
  if (!trimmedModel) {
    return trimmedProvider || "unknown";
  }
  if (!trimmedProvider) {
    return trimmedModel;
  }
  if (trimmedModel.startsWith(`${trimmedProvider}/`)) {
    return trimmedModel;
  }
  return `${trimmedProvider}/${trimmedModel}`;
}

function formatHeader(agent: AgentDirectoryEntry, workspaceName: string | null): string {
  const agentLabel = agent.title?.trim() ? `${agent.title.trim()} (${agent.id})` : agent.id;
  const workspaceLabel = workspaceName?.trim()
    ? agent.workspaceId
      ? `${workspaceName.trim()} (${agent.workspaceId})`
      : workspaceName.trim()
    : (agent.workspaceId ?? "None");
  const lines = [
    `Agent: ${agentLabel}`,
    `Workspace: ${workspaceLabel}`,
    `CWD: ${agent.cwd || "N/A"}`,
    `Provider/Model: ${formatProviderModel(agent.provider, agent.model)}`,
    `Status: ${agent.status}`,
  ];
  return lines.join("\n");
}

function extractLastAssistantPreview(
  entries: readonly AgentSnapshotTimelineEntry[],
): string | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const item = entries[index].item;
    if (item.type === "assistant_message") {
      const cleaned = cleanMessageText(item.text);
      if (cleaned.length > 0) {
        return collapseInline(cleaned, PREVIEW_MAX_CHARS);
      }
    }
  }
  return null;
}

type ToolCallItem = Extract<PaseoTimelineItem, { type: "tool_call" }>;

function formatToolCallLine(item: ToolCallItem): string {
  const statusSuffix =
    item.status === "failed" || item.status === "canceled" ? ` (${item.status})` : "";
  const detail = item.detail;
  if (!detail || typeof detail !== "object") {
    return `[${item.name || "tool"}]${statusSuffix}`;
  }

  switch (detail.type) {
    case "shell":
      return `[shell] ${collapseInline(detail.command, 160)}${statusSuffix}`;
    case "edit":
      return `[edit] ${detail.filePath}${statusSuffix}`;
    case "write":
      return `[write] ${detail.filePath}${statusSuffix}`;
    case "read":
      return `[read] ${detail.filePath}${statusSuffix}`;
    case "search": {
      const matches =
        typeof detail.numMatches === "number" ? ` (${detail.numMatches} matches)` : "";
      return `[search] ${collapseInline(detail.query, 120)}${matches}${statusSuffix}`;
    }
    case "fetch":
      return `[fetch] ${collapseInline(detail.url, 120)}${statusSuffix}`;
    case "worktree_setup":
      return `[worktree_setup] ${detail.branchName} (${detail.worktreePath})${statusSuffix}`;
    case "sub_agent":
      return `[sub_agent] ${collapseInline(detail.description || detail.subAgentType || item.name || "sub_agent", 140)}${statusSuffix}`;
    case "plan":
      return `[plan] ${collapseInline(detail.text, 160)}`;
    case "plain_text": {
      const label = item.name || detail.label || "tool";
      const summary = detail.text ? ` ${collapseInline(detail.text, 120)}` : "";
      return `[${label}]${summary}${statusSuffix}`;
    }
    default:
      return `[${item.name || "tool"}]${statusSuffix}`;
  }
}

function formatTimelineItem(item: PaseoTimelineItem, includeTools: boolean): string | null {
  switch (item.type) {
    case "user_message": {
      const text = cleanMessageText(item.text);
      return text ? `User: ${text}` : null;
    }
    case "assistant_message": {
      const text = cleanMessageText(item.text);
      return text ? `Assistant: ${text}` : null;
    }
    case "tool_call":
      return includeTools ? formatToolCallLine(item) : null;
    case "error": {
      const message = cleanMessageText(item.message);
      return message ? `Error: ${message}` : null;
    }
    case "notification": {
      const message = cleanMessageText(item.message);
      return message ? `[${item.level}] ${message}` : null;
    }
    case "reasoning":
    case "compaction":
    case "todo":
    case "plugin":
      return null;
  }
}

function groupIntoFormattedTurns(
  entries: readonly AgentSnapshotTimelineEntry[],
  includeTools: boolean,
): string[] {
  const rawTurns: Array<{ key: string | null; items: AgentSnapshotTimelineEntry[] }> = [];

  for (const entry of entries) {
    const turnId = entry.turnId?.trim() || null;
    const current = rawTurns[rawTurns.length - 1];
    if (turnId) {
      if (!current || current.key !== turnId) {
        rawTurns.push({ key: turnId, items: [entry] });
      } else {
        current.items.push(entry);
      }
    } else if (!current || entry.item.type === "user_message") {
      rawTurns.push({ key: null, items: [entry] });
    } else {
      current.items.push(entry);
    }
  }

  const formattedTurns: string[] = [];
  for (const turn of rawTurns) {
    const lines: string[] = [];
    for (const entry of turn.items) {
      const line = formatTimelineItem(entry.item, includeTools);
      if (line) {
        lines.push(line);
      }
    }
    if (lines.length > 0) {
      formattedTurns.push(lines.join("\n"));
    }
  }

  return formattedTurns;
}

function clipTextToBudget(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  if (maxChars <= TRUNCATION_MARKER.length) {
    return text.slice(0, Math.max(0, maxChars));
  }
  return `${text.slice(0, maxChars - TRUNCATION_MARKER.length).trimEnd()}${TRUNCATION_MARKER}`;
}

export function extractAgentSnapshot(input: ExtractAgentSnapshotInput): AgentSnapshotResult {
  const tier: AgentSnapshotTier = input.tier ?? "compact";
  const config = TIER_CONFIGS[tier];
  const workspaceName = input.workspaceName ?? null;
  const header = formatHeader(input.agent, workspaceName);
  const lastAssistantPreview = extractLastAssistantPreview(input.entries);

  if (tier === "ref_only") {
    const parts = [header];
    if (lastAssistantPreview) {
      parts.push(`Last Assistant Preview: ${lastAssistantPreview}`);
    }
    parts.push(
      `Hint: Use get_agent_activity or get_agent_status to inspect full live details for ${input.agent.id}.`,
    );
    const fullText = parts.join("\n");
    const truncated = fullText.length > config.maxChars;
    const text = clipTextToBudget(fullText, config.maxChars);
    return {
      text,
      turnsIncluded: 0,
      charCount: text.length,
      truncated,
      lastAssistantPreview,
    };
  }

  const allTurns = groupIntoFormattedTurns(input.entries, config.includeTools);
  if (allTurns.length === 0) {
    const truncated = header.length > config.maxChars;
    const text = clipTextToBudget(header, config.maxChars);
    return {
      text,
      turnsIncluded: 0,
      charCount: text.length,
      truncated,
      lastAssistantPreview,
    };
  }

  const recentTurns = allTurns.slice(-config.maxTurns);
  let truncated = allTurns.length > recentTurns.length;

  const selectedFromNewest: string[] = [];
  let usedChars = header.length;

  for (let index = recentTurns.length - 1; index >= 0; index -= 1) {
    const turnText = recentTurns[index];
    const separatorLength = 2; // "\n\n"
    if (usedChars + separatorLength + turnText.length <= config.maxChars) {
      selectedFromNewest.push(turnText);
      usedChars += separatorLength + turnText.length;
    } else if (selectedFromNewest.length === 0) {
      // Preserve header + most recent turn within strict maxChars budget.
      const remainingBudget = config.maxChars - header.length - separatorLength;
      if (remainingBudget > 0) {
        selectedFromNewest.push(clipTextToBudget(turnText, remainingBudget));
      }
      truncated = true;
      break;
    } else {
      truncated = true;
      break;
    }
  }

  const orderedTurns = selectedFromNewest.reverse();
  const combined = orderedTurns.length > 0 ? `${header}\n\n${orderedTurns.join("\n\n")}` : header;
  const text = clipTextToBudget(combined, config.maxChars);
  if (text.length < combined.length) {
    truncated = true;
  }

  return {
    text,
    turnsIncluded: orderedTurns.length,
    charCount: text.length,
    truncated,
    lastAssistantPreview,
  };
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export class AgentSnapshotCache<T = AgentSnapshotResult> {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly entries = new Map<string, CacheEntry<T>>();

  constructor(options?: { ttlMs?: number; maxEntries?: number; now?: () => number }) {
    this.ttlMs = options?.ttlMs ?? 10_000;
    this.maxEntries = options?.maxEntries ?? 100;
    this.now = options?.now ?? (() => Date.now());
  }

  buildKey(agentId: string, tier: AgentSnapshotTier, updatedAt: string): string {
    return `${agentId}:${tier}:${updatedAt}`;
  }

  get(agentId: string, tier: AgentSnapshotTier, updatedAt: string): T | undefined {
    const key = this.buildKey(agentId, tier, updatedAt);
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(agentId: string, tier: AgentSnapshotTier, updatedAt: string, value: T): void {
    const key = this.buildKey(agentId, tier, updatedAt);
    const currentTime = this.now();
    this.entries.delete(key);

    for (const [existingKey, existingEntry] of this.entries) {
      if (currentTime >= existingEntry.expiresAt) {
        this.entries.delete(existingKey);
      }
    }

    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.entries.delete(oldestKey);
    }

    this.entries.set(key, {
      value,
      expiresAt: currentTime + this.ttlMs,
    });
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}
