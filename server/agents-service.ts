import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type {
  AgentAttachmentItem,
  AgentDirectoryEntry,
  AgentProfileEntry,
  AgentSnapshotTier,
  AgentTurnBehavior,
  ProjectDirectoryEntry,
  ProviderSummaryEntry,
  QuickToolsAgentsAttachmentSearchInput,
  QuickToolsAgentsAttachmentSearchOutput,
  QuickToolsAgentsContextListInput,
  QuickToolsAgentsContextListOutput,
  QuickToolsAgentsDispatchCreateInput,
  QuickToolsAgentsDispatchCreateOutput,
  QuickToolsAgentsMessageSendInput,
  QuickToolsAgentsMessageSendOutput,
  QuickToolsAgentsSnapshotGetInput,
  QuickToolsAgentsSnapshotGetOutput,
  WorkspaceDirectoryEntry,
} from "../shared/contracts.js";
import {
  AgentSnapshotCache,
  extractAgentSnapshot,
  formatProviderModel,
  type AgentSnapshotResult,
  type AgentSnapshotTimelineEntry,
} from "./agent-snapshot.js";
import { hasSkillNamed, type SkillRoots } from "./skills-service.js";

const PAGE_LIMIT = 200;
const ATTACHMENT_SEARCH_LIMIT = 8;
const SNAPSHOT_CONCURRENCY_LIMIT = 4;

type PaseoApi = PluginHandlerContext["paseo"];
type PaseoAgentCreateConfig = Parameters<
  ReturnType<PaseoApi["workspaces"]["ref"]>["agents"]["create"]
>[0]["config"];

interface RawWorkspaceLike {
  id: string;
  projectId: string;
  projectDisplayName: string;
  name: string;
  title?: string | null;
  workspaceKind?: string;
  kind?: string;
  workspaceDirectory?: string | null;
  directory?: string | null;
  gitRuntime?: { currentBranch?: string | null } | null;
  branch?: string | null;
  labels?: readonly string[];
  status: string;
  background?: boolean;
  archivingAt?: string | null;
  archivedAt?: string | null;
  internal?: boolean;
}

interface RawAgentLike {
  id: string;
  title?: string | null;
  provider: string;
  model?: string | null;
  status: string;
  workspaceId?: string | null;
  cwd: string;
  updatedAt?: string;
  lastActivityAt?: string | null;
  lastUserMessageAt?: string | null;
  background?: boolean;
  archivingAt?: string | null;
  archivedAt?: string | null;
  internal?: boolean;
}

interface RawProfileLike {
  id: string;
  name: string;
  provider: string;
  model?: string | null;
  modeId?: string | null;
  thinkingOptionId?: string | null;
  notes?: string | null;
  systemPrompt?: string;
  options?: Record<string, unknown>;
  featureValues?: Record<string, unknown>;
}

interface PageResult<T> {
  entries?: readonly T[];
  pageInfo?: {
    hasMore?: boolean;
    nextCursor?: string | null;
  };
}

function isHiddenEntity(entity: {
  background?: boolean;
  archivingAt?: string | null;
  archivedAt?: string | null;
  internal?: boolean;
}): boolean {
  return (
    entity.background === true ||
    Boolean(entity.archivingAt) ||
    Boolean(entity.archivedAt) ||
    entity.internal === true
  );
}

function toWorkspaceDirectoryEntry(raw: RawWorkspaceLike): WorkspaceDirectoryEntry {
  return {
    id: raw.id,
    projectId: raw.projectId,
    projectDisplayName: raw.projectDisplayName,
    name: raw.name,
    title: raw.title ?? null,
    kind: raw.workspaceKind ?? raw.kind ?? "directory",
    directory: raw.workspaceDirectory ?? raw.directory ?? null,
    branch: raw.gitRuntime?.currentBranch ?? raw.branch ?? null,
    labels: Array.isArray(raw.labels) ? [...raw.labels] : [],
    status: raw.status,
  };
}

function toAgentDirectoryEntry(raw: RawAgentLike): AgentDirectoryEntry {
  return {
    id: raw.id,
    title: raw.title ?? null,
    provider: raw.provider,
    model: raw.model ?? null,
    status: raw.status,
    workspaceId: raw.workspaceId ?? null,
    cwd: raw.cwd,
    updatedAt: raw.updatedAt ?? "",
    lastActivityAt: raw.lastActivityAt ?? raw.lastUserMessageAt ?? null,
  };
}

function unwrapAgentEntry(entry: unknown): RawAgentLike | null {
  if (!entry || typeof entry !== "object") {
    return null;
  }
  const record = entry as { agent?: RawAgentLike };
  if (record.agent && typeof record.agent === "object") {
    return record.agent;
  }
  return entry as RawAgentLike;
}

async function listAllPages<T>(
  fetchPage: (page: { limit: number; cursor?: string }) => Promise<PageResult<T> | undefined>,
): Promise<T[]> {
  const results: T[] = [];
  let cursor: string | undefined;
  const seenCursors = new Set<string>();

  for (;;) {
    const response = await fetchPage(
      cursor ? { limit: PAGE_LIMIT, cursor } : { limit: PAGE_LIMIT },
    );
    const entries = response?.entries ?? [];
    results.push(...entries);

    const nextCursor = response?.pageInfo?.hasMore ? response.pageInfo.nextCursor : null;
    if (!nextCursor || seenCursors.has(nextCursor)) {
      break;
    }
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }

  return results;
}

async function listAllWorkspaces(paseo: PaseoApi): Promise<WorkspaceDirectoryEntry[]> {
  const entries = await listAllPages<RawWorkspaceLike>((page) => paseo.workspaces.list({ page }));
  const visible: WorkspaceDirectoryEntry[] = [];
  for (const ws of entries) {
    if (!isHiddenEntity(ws)) {
      visible.push(toWorkspaceDirectoryEntry(ws));
    }
  }
  return visible;
}

async function listAllAgents(paseo: PaseoApi): Promise<AgentDirectoryEntry[]> {
  const entries = await listAllPages<unknown>((page) => paseo.agents.list({ page }));
  const visible: AgentDirectoryEntry[] = [];
  for (const entry of entries) {
    const rawAgent = unwrapAgentEntry(entry);
    if (rawAgent && !isHiddenEntity(rawAgent)) {
      visible.push(toAgentDirectoryEntry(rawAgent));
    }
  }
  return visible;
}

async function listProjects(paseo: PaseoApi): Promise<ProjectDirectoryEntry[]> {
  const response = await paseo.projects.list();
  const projects = response?.projects ?? [];
  return projects.map((project) => ({
    id: project.projectId,
    displayName: project.projectCustomName ?? project.projectDisplayName,
    rootPath: project.projectRootPath,
    kind: project.projectKind,
  }));
}

async function listProfiles(paseo: PaseoApi): Promise<AgentProfileEntry[]> {
  const response = await paseo.config.get();
  const profiles = response?.config?.agentProfiles ?? [];
  return profiles.map((profile) => ({
    id: profile.id,
    name: profile.name,
    provider: profile.provider,
    model: profile.model ?? null,
    modeId: profile.modeId ?? null,
    thinkingOptionId: profile.thinkingOptionId ?? null,
    notes: profile.notes ?? null,
  }));
}

async function listProviders(paseo: PaseoApi): Promise<ProviderSummaryEntry[]> {
  const response = await paseo.providers.snapshot();
  const entries = response?.entries ?? [];
  return entries
    .filter((entry) => entry.enabled !== false)
    .map((entry) => ({
      provider: entry.provider,
      label: entry.label ?? entry.provider,
      status: entry.status,
      models: (entry.models ?? [])
        .filter((model) => model.isSelectable !== false)
        .map((model) => ({ id: model.id, label: model.label })),
      modes: (entry.modes ?? []).map((mode) => ({ id: mode.id, label: mode.label })),
      defaultModeId: entry.defaultModeId ?? null,
    }));
}

async function resolveAgentDirectoryEntry(
  agentId: string,
  paseo: PaseoApi,
): Promise<AgentDirectoryEntry | null> {
  const handle = paseo.agents.ref(agentId);
  let rawAgent: RawAgentLike | null = null;

  try {
    const refreshed = await handle.refresh();
    if (refreshed?.agent) {
      rawAgent = refreshed.agent as unknown as RawAgentLike;
    }
  } catch {
    rawAgent = null;
  }

  if (!rawAgent && typeof handle.current === "function") {
    rawAgent = handle.current() as unknown as RawAgentLike | null;
  }

  if (rawAgent) {
    return toAgentDirectoryEntry(rawAgent);
  }

  try {
    const agents = await listAllAgents(paseo);
    return agents.find((entry) => entry.id === agentId) ?? null;
  } catch {
    return null;
  }
}

async function resolveWorkspaceName(
  workspaceId: string | null,
  paseo: PaseoApi,
): Promise<string | null> {
  if (!workspaceId) {
    return null;
  }

  const handle = paseo.workspaces.ref(workspaceId);
  try {
    const refreshed = await handle.refresh();
    if (refreshed) {
      return refreshed.title?.trim() || refreshed.name || null;
    }
  } catch {
    // Fall back to cached handle snapshot when available
  }

  if (typeof handle.current === "function") {
    const current = handle.current();
    if (current) {
      return current.title?.trim() || current.name || null;
    }
  }

  return null;
}

async function fetchTimelineEntriesWithFallback(
  agentId: string,
  tier: AgentSnapshotTier,
  paseo: PaseoApi,
): Promise<readonly AgentSnapshotTimelineEntry[]> {
  const timeline = paseo.agents.ref(agentId).timeline;
  const limit = tier === "detailed" ? 80 : 40;

  try {
    const result = await timeline.refetch({ direction: "tail", limit, wholeTurns: true });
    return (result?.entries ?? []) as readonly AgentSnapshotTimelineEntry[];
  } catch {
    const fallback = await timeline.refetch({ direction: "tail", limit });
    return (fallback?.entries ?? []) as readonly AgentSnapshotTimelineEntry[];
  }
}

async function fetchOrExtractSnapshot(
  agent: AgentDirectoryEntry,
  workspaceName: string | null,
  tier: AgentSnapshotTier,
  paseo: PaseoApi,
  cache: AgentSnapshotCache,
  allowEmptyOnTimelineError = false,
): Promise<AgentSnapshotResult> {
  if (agent.updatedAt) {
    const cached = cache.get(agent.id, tier, agent.updatedAt);
    if (cached) {
      return cached;
    }
  }

  let entries: readonly AgentSnapshotTimelineEntry[] = [];
  try {
    entries = await fetchTimelineEntriesWithFallback(agent.id, tier, paseo);
  } catch (error) {
    if (!allowEmptyOnTimelineError) {
      throw error;
    }
  }

  const snapshot = extractAgentSnapshot({
    agent,
    workspaceName,
    entries,
    tier,
  });

  if (agent.updatedAt) {
    cache.set(agent.id, tier, agent.updatedAt, snapshot);
  }

  return snapshot;
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) {
    return [];
  }
  const results = Array.from<R>({ length: items.length });
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, limit), items.length);

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await worker(items[currentIndex], currentIndex);
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

function settledOrDefault<T>(result: PromiseSettledResult<T>, fallback: T): T {
  return result.status === "fulfilled" ? result.value : fallback;
}

function compareUpdatedAtDesc(a: string, b: string): number {
  const timeA = Date.parse(a);
  const timeB = Date.parse(b);
  const validA = Number.isFinite(timeA);
  const validB = Number.isFinite(timeB);
  if (validA && validB && timeA !== timeB) {
    return timeB - timeA;
  }
  if (validA !== validB) {
    return validB ? 1 : -1;
  }
  return b.localeCompare(a);
}

function formatReportBackFooter(sourceAgentId: string): string {
  return `Report back once to source agent ${sourceAgentId} via send_agent_prompt when done or blocked; do not expect or loop on replies.`;
}

async function composeCollaborationText(
  baseText: string,
  options: {
    sourceAgentId?: string;
    includeSourceSnapshot?: boolean;
    sourceSnapshotTier?: AgentSnapshotTier;
    reportBack?: boolean;
  },
  paseo: PaseoApi,
  cache: AgentSnapshotCache,
): Promise<string> {
  const sections = [baseText];

  if (options.includeSourceSnapshot && options.sourceAgentId) {
    const sourceAgent = await resolveAgentDirectoryEntry(options.sourceAgentId, paseo);
    if (sourceAgent) {
      const workspaceName = await resolveWorkspaceName(sourceAgent.workspaceId, paseo);
      const snapshot = await fetchOrExtractSnapshot(
        sourceAgent,
        workspaceName,
        options.sourceSnapshotTier ?? "compact",
        paseo,
        cache,
        true,
      );
      sections.push(`--- Source Agent Context ---\n${snapshot.text}`);
    }
  }

  if (options.reportBack && options.sourceAgentId) {
    sections.push(formatReportBackFooter(options.sourceAgentId));
  }

  return sections.join("\n\n");
}

function baseProviderOf(provider: string | undefined): string {
  const trimmed = provider?.trim() ?? "";
  if (!trimmed) {
    return "";
  }
  const slashIndex = trimmed.indexOf("/");
  return slashIndex > 0 ? trimmed.slice(0, slashIndex) : trimmed;
}

async function resolveDefaultModelForProvider(
  providerId: string,
  paseo: PaseoApi,
): Promise<string | null> {
  try {
    const snapshot = await paseo.providers?.snapshot?.();
    const entry = snapshot?.entries?.find((item) => item.provider === providerId);
    const models = (entry?.models ?? []).filter((m) => m.isSelectable !== false);
    const preferred = models.find((m) => m.isDefault) ?? models[0];
    if (preferred?.id) {
      return preferred.id;
    }
  } catch {
    // Fall through to listModels lookup
  }

  try {
    const modelsResult = await paseo.providers?.listModels?.(providerId);
    const models = (modelsResult?.models ?? []).filter((m) => m.isSelectable !== false);
    const preferred = models.find((m) => m.isDefault) ?? models[0];
    if (preferred?.id) {
      return preferred.id;
    }
  } catch {
    // No fallback model discovered
  }

  return null;
}

async function resolveDispatchAgentConfig(
  input: QuickToolsAgentsDispatchCreateInput,
  paseo: PaseoApi,
): Promise<PaseoAgentCreateConfig> {
  let profile: RawProfileLike | undefined;
  if (input.profileId) {
    const configResult = await paseo.config.get();
    const profiles = (configResult?.config?.agentProfiles ?? []) as RawProfileLike[];
    profile = profiles.find((entry) => entry.id === input.profileId);
    if (!profile) {
      throw new Error(`Agent profile not found: ${input.profileId}`);
    }
  }

  const overrideProvider = input.provider?.trim() ?? "";
  const profileProvider = profile?.provider?.trim() ?? "";
  const isProviderOverriddenToDifferent = Boolean(
    profile &&
    overrideProvider &&
    baseProviderOf(overrideProvider) !== baseProviderOf(profileProvider),
  );

  const overrideModel = input.model?.trim() || undefined;
  const effectiveModel = isProviderOverriddenToDifferent
    ? overrideModel
    : (overrideModel ?? (profile?.model?.trim() || undefined));

  let resolvedProvider = isProviderOverriddenToDifferent
    ? overrideProvider
    : overrideProvider || profileProvider;

  if (effectiveModel && !overrideProvider && overrideModel && profileProvider.includes("/")) {
    resolvedProvider = baseProviderOf(profileProvider);
  }

  if (effectiveModel && resolvedProvider && !resolvedProvider.includes("/")) {
    resolvedProvider = `${resolvedProvider}/${effectiveModel}`;
  }

  if (!resolvedProvider.trim()) {
    throw new Error("A provider is required to dispatch an agent.");
  }

  if (!resolvedProvider.includes("/")) {
    const defaultModel = await resolveDefaultModelForProvider(resolvedProvider, paseo);
    if (!defaultModel) {
      throw new Error(
        `No selectable model found for provider "${resolvedProvider}". Select a model explicitly.`,
      );
    }
    resolvedProvider = `${resolvedProvider}/${defaultModel}`;
  }

  const modeId = isProviderOverriddenToDifferent
    ? input.modeId?.trim() || undefined
    : input.modeId?.trim() || profile?.modeId?.trim() || undefined;

  const thinkingOptionId = isProviderOverriddenToDifferent
    ? input.thinkingOptionId?.trim() || undefined
    : input.thinkingOptionId?.trim() || profile?.thinkingOptionId?.trim() || undefined;

  const carryProfileExtras = Boolean(profile && !isProviderOverriddenToDifferent);
  const systemPrompt = carryProfileExtras ? profile?.systemPrompt : undefined;
  const profileOptions = carryProfileExtras
    ? (profile?.options ?? profile?.featureValues)
    : undefined;

  return {
    provider: resolvedProvider,
    ...(modeId ? { modeId } : {}),
    ...(thinkingOptionId ? { thinkingOptionId } : {}),
    ...(systemPrompt ? { systemPrompt } : {}),
    ...(profileOptions ? { options: profileOptions } : {}),
  };
}

export function createAgentsContextListHandler(roots?: Partial<SkillRoots>) {
  return async (
    input: QuickToolsAgentsContextListInput = {},
    context: PluginHandlerContext,
  ): Promise<QuickToolsAgentsContextListOutput> => {
    const sourceAgentId = input.sourceAgentId ?? null;
    const sourceWorkspaceId = input.sourceWorkspaceId ?? null;

    const [workspacesRes, agentsRes, projectsRes, profilesRes, providersRes, handoffRes] =
      await Promise.allSettled([
        listAllWorkspaces(context.paseo),
        listAllAgents(context.paseo),
        listProjects(context.paseo),
        listProfiles(context.paseo),
        listProviders(context.paseo),
        sourceAgentId
          ? hasSkillNamed(sourceAgentId, "paseo-handoff", context, roots)
          : Promise.resolve(false),
      ]);

    return {
      sourceAgentId,
      sourceWorkspaceId,
      hasHandoffSkill: settledOrDefault(handoffRes, false),
      workspaces: settledOrDefault(workspacesRes, []),
      agents: settledOrDefault(agentsRes, []),
      projects: settledOrDefault(projectsRes, []),
      profiles: settledOrDefault(profilesRes, []),
      providers: settledOrDefault(providersRes, []),
    };
  };
}

export function createAgentSnapshotGetHandler(
  cache: AgentSnapshotCache = new AgentSnapshotCache(),
) {
  return async (
    input: QuickToolsAgentsSnapshotGetInput,
    context: PluginHandlerContext,
  ): Promise<QuickToolsAgentsSnapshotGetOutput> => {
    const tier: AgentSnapshotTier = input.tier ?? "compact";
    const agent = await resolveAgentDirectoryEntry(input.agentId, context.paseo);
    if (!agent) {
      throw new Error(`Agent not found: ${input.agentId}`);
    }

    const workspaceName = await resolveWorkspaceName(agent.workspaceId, context.paseo);
    const snapshot = await fetchOrExtractSnapshot(agent, workspaceName, tier, context.paseo, cache);

    return {
      agent,
      workspaceName,
      tier,
      text: snapshot.text,
      summary: {
        turnsIncluded: snapshot.turnsIncluded,
        charCount: snapshot.charCount,
        truncated: snapshot.truncated,
        lastAssistantPreview: snapshot.lastAssistantPreview,
      },
    };
  };
}

function truncateLabel(value: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  if (maxLength <= 1) {
    return trimmed.slice(0, Math.max(0, maxLength));
  }
  return `${trimmed.slice(0, maxLength - 1).trimEnd()}…`;
}

function shortStatusTag(status: string): string {
  switch (status) {
    case "running":
      return "run";
    case "error":
      return "err";
    case "initializing":
      return "init";
    default:
      return status || "idle";
  }
}

function formatAttachmentIdentifier(
  agent: AgentDirectoryEntry,
  workspaceName: string | null,
  sourceWorkspaceId?: string,
): string {
  const isSameWorkspace = Boolean(sourceWorkspaceId && agent.workspaceId === sourceWorkspaceId);
  const wsLabel = workspaceName ? truncateLabel(workspaceName, 14) : agent.id.slice(0, 6);
  return isSameWorkspace ? `★ ${wsLabel}` : wsLabel;
}

function formatAttachmentTitle(agent: AgentDirectoryEntry): string {
  const baseTitle = agent.title?.trim() || `${agent.provider} (${agent.id.slice(0, 6)})`;
  return `[${shortStatusTag(agent.status)}] ${baseTitle}`;
}

export function createAgentAttachmentSearchHandler(
  cache: AgentSnapshotCache = new AgentSnapshotCache(),
) {
  return async (
    input: QuickToolsAgentsAttachmentSearchInput,
    context: PluginHandlerContext,
  ): Promise<QuickToolsAgentsAttachmentSearchOutput> => {
    const [workspacesResult, agentsResult] = await Promise.allSettled([
      listAllWorkspaces(context.paseo),
      listAllAgents(context.paseo),
    ]);

    const workspaces = settledOrDefault(workspacesResult, []);
    const agents = settledOrDefault(agentsResult, []);
    const workspaceById = new Map(workspaces.map((ws) => [ws.id, ws]));
    const normalizedQuery = input.query.trim().toLowerCase();

    const filtered = agents.filter((agent) => {
      if (input.agentId && agent.id === input.agentId) {
        return false;
      }
      if (!normalizedQuery) {
        return true;
      }
      const ws = agent.workspaceId ? workspaceById.get(agent.workspaceId) : undefined;
      const haystacks = [
        agent.title ?? "",
        ws?.title ?? "",
        ws?.name ?? "",
        agent.provider,
        agent.cwd,
        agent.id,
      ];
      return haystacks.some((value) => value.toLowerCase().includes(normalizedQuery));
    });

    filtered.sort((a, b) => {
      if (input.workspaceId) {
        const aSame = a.workspaceId === input.workspaceId ? 1 : 0;
        const bSame = b.workspaceId === input.workspaceId ? 1 : 0;
        if (aSame !== bSame) {
          return bSame - aSame;
        }
      }
      return compareUpdatedAtDesc(a.updatedAt, b.updatedAt);
    });

    const topMatches = filtered.slice(0, ATTACHMENT_SEARCH_LIMIT);

    const items = await mapWithConcurrency(
      topMatches,
      SNAPSHOT_CONCURRENCY_LIMIT,
      async (agent): Promise<AgentAttachmentItem> => {
        const ws = agent.workspaceId ? workspaceById.get(agent.workspaceId) : undefined;
        const workspaceName = ws?.title?.trim() || ws?.name || null;
        const snapshot = await fetchOrExtractSnapshot(
          agent,
          workspaceName,
          "compact",
          context.paseo,
          cache,
          true,
        );

        const identifier = formatAttachmentIdentifier(agent, workspaceName, input.workspaceId);
        const title = formatAttachmentTitle(agent);
        const subtitleParts = [
          workspaceName,
          formatProviderModel(agent.provider, agent.model),
          agent.status,
          agent.id.slice(0, 8),
        ].filter((part): part is string => Boolean(part && part.length > 0));

        return {
          id: agent.id,
          identifier,
          title,
          ...(subtitleParts.length > 0 ? { subtitle: subtitleParts.join(" · ") } : {}),
          url: `paseo://agent/${encodeURIComponent(agent.id)}`,
          text: snapshot.text,
          resourceType: "agent",
        };
      },
    );

    return { items };
  };
}

function isHostProvenanceUnsupportedError(error: unknown): boolean {
  const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    message.includes("agent provenance") ||
    message.includes("agentmessageprovenance") ||
    message.includes("qualified agent address")
  );
}

function isHostQueueOptionUnsupportedError(error: unknown): boolean {
  const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    message.includes("queue a message behind a running turn") ||
    message.includes("nonagentmessagequeue")
  );
}

export function createAgentMessageSendHandler(
  cache: AgentSnapshotCache = new AgentSnapshotCache(),
) {
  return async (
    input: QuickToolsAgentsMessageSendInput,
    context: PluginHandlerContext,
  ): Promise<QuickToolsAgentsMessageSendOutput> => {
    const requestedBehavior = input.activeTurnBehavior;
    const deliveredText = await composeCollaborationText(
      input.message,
      {
        sourceAgentId: input.sourceAgentId,
        includeSourceSnapshot: input.includeSourceSnapshot,
        sourceSnapshotTier: input.sourceSnapshotTier,
        reportBack: input.reportBack,
      },
      context.paseo,
      cache,
    );

    const handle = context.paseo.agents.ref(input.targetAgentId);
    let sourceAgentId = input.sourceAgentId;
    let activeTurnBehavior: AgentTurnBehavior | undefined = requestedBehavior;

    const sendWithCurrentOptions = () => {
      const options: { activeTurnBehavior?: AgentTurnBehavior; sourceAgentId?: string } = {};
      if (activeTurnBehavior) options.activeTurnBehavior = activeTurnBehavior;
      if (sourceAgentId) options.sourceAgentId = sourceAgentId;
      return Object.keys(options).length > 0
        ? handle.send(deliveredText, options)
        : handle.send(deliveredText);
    };

    try {
      await sendWithCurrentOptions();
    } catch (error) {
      if (sourceAgentId && isHostProvenanceUnsupportedError(error)) {
        sourceAgentId = undefined;
        try {
          await sendWithCurrentOptions();
        } catch (retryError) {
          if (activeTurnBehavior === "queue" && isHostQueueOptionUnsupportedError(retryError)) {
            activeTurnBehavior = undefined;
            await sendWithCurrentOptions();
          } else {
            throw retryError;
          }
        }
      } else if (activeTurnBehavior === "queue" && isHostQueueOptionUnsupportedError(error)) {
        activeTurnBehavior = undefined;
        await sendWithCurrentOptions();
      } else {
        throw error;
      }
    }

    const appliedBehavior: AgentTurnBehavior | null =
      activeTurnBehavior ?? (sourceAgentId ? "queue" : null);

    return {
      success: true,
      targetAgentId: input.targetAgentId,
      deliveredTextLength: deliveredText.length,
      appliedBehavior,
    };
  };
}

export function createAgentDispatchCreateHandler(
  cache: AgentSnapshotCache = new AgentSnapshotCache(),
) {
  return async (
    input: QuickToolsAgentsDispatchCreateInput,
    context: PluginHandlerContext,
  ): Promise<QuickToolsAgentsDispatchCreateOutput> => {
    const agentConfig = await resolveDispatchAgentConfig(input, context.paseo);
    const composedPrompt = await composeCollaborationText(
      input.prompt,
      {
        sourceAgentId: input.sourceAgentId,
        includeSourceSnapshot: input.includeSourceSnapshot,
        sourceSnapshotTier: input.sourceSnapshotTier,
        reportBack: input.reportBack,
      },
      context.paseo,
      cache,
    );

    let workspaceId: string;
    let createdWorkspace = false;

    if (input.workspaceTarget.kind === "new_worktree") {
      const wsHandle = await context.paseo.workspaces.create({
        source: {
          kind: "worktree",
          projectId: input.workspaceTarget.projectId,
          action: "branch-off",
          branchName: input.workspaceTarget.branchName,
          ...(input.workspaceTarget.baseBranch
            ? { baseBranch: input.workspaceTarget.baseBranch }
            : {}),
        },
        ...(input.workspaceTarget.title ? { title: input.workspaceTarget.title } : {}),
      });
      workspaceId = wsHandle.id;
      createdWorkspace = true;
    } else {
      workspaceId = input.workspaceTarget.workspaceId;
    }

    try {
      const agentHandle = await context.paseo.workspaces.ref(workspaceId).agents.create({
        config: agentConfig,
        ...(input.title ? { title: input.title } : {}),
        ...(composedPrompt ? { prompt: composedPrompt } : {}),
        ...(input.sourceAgentId ? { parent: input.sourceAgentId } : {}),
      });
      const currentAgent = typeof agentHandle.current === "function" ? agentHandle.current() : null;

      return {
        success: true,
        workspaceId,
        createdWorkspace,
        agentId: agentHandle.id,
        title: currentAgent?.title ?? input.title ?? null,
        error: null,
      };
    } catch (error) {
      if (createdWorkspace) {
        return {
          success: false,
          workspaceId,
          createdWorkspace: true,
          agentId: null,
          title: null,
          error: error instanceof Error ? error.message : String(error),
        };
      }
      throw error;
    }
  };
}
