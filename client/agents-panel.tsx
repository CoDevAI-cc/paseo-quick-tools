import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Switch, Text, View } from "react-native";
import {
  useComposers,
  usePaseo,
  useSettings,
  type PluginAgentPanelProps,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import {
  quickPromptsSettings,
  type AgentDirectoryEntry,
  type AgentProfileEntry,
  type AgentSnapshotTier,
  type AgentTurnBehavior,
  type ProjectDirectoryEntry,
  type ProviderSummaryEntry,
  type WorkspaceDirectoryEntry,
} from "../shared/contracts.js";
import {
  buildHandoffDirectMessage,
  buildHandoffSkillPrompt,
  buildReviewPrompt,
} from "./agent-prompt-builder.js";
import {
  consumePendingAgentsPanelIntent,
  insertPromptToComposer,
  openTargetAgent,
  recordRecentDispatch,
  subscribeAgentsPanelIntent,
  useAgentSnapshotQuery,
  useAgentsContextQuery,
  useAgentsDispatchCreate,
  useAgentsMessageSend,
  useRecentDispatches,
  type AgentsPanelIntent,
  type AgentsPanelMode,
  type WorkspaceLayoutLike,
} from "./use-agents-hub.js";

const MONO_FONT = Platform.select({ ios: "Menlo", default: "monospace" });

export type AgentsPanelProps = PluginAgentPanelProps & {
  workspaceLayout?: WorkspaceLayoutLike;
};

type ReviewPromptMode = "snapshot" | "ref_only";
type HandoffStyle = "direct" | "smart";
type DispatchTargetKind = "existing" | "new_worktree";
type DispatchExecutionMode = "direct" | "handoff";

const SNAPSHOT_TIERS: ReadonlyArray<{
  value: Extract<AgentSnapshotTier, "brief" | "compact" | "detailed">;
  label: string;
}> = [
  { value: "brief", label: "Brief 2K" },
  { value: "compact", label: "Compact 8K" },
  { value: "detailed", label: "Detailed 20K" },
];

const DELIVERY_BEHAVIORS: ReadonlyArray<{ value: AgentTurnBehavior; label: string }> = [
  { value: "queue", label: "Queue" },
  { value: "steer", label: "Steer" },
  { value: "interrupt", label: "Interrupt" },
];

function statusColor(status: string, colors: PluginAgentPanelProps["theme"]["colors"]): string {
  if (status === "running") return colors.statusSuccess;
  if (status === "error") return colors.statusDanger;
  if (status === "initializing") return colors.statusWarning;
  return colors.foregroundMuted;
}

function matchesAgentQuery(
  agent: AgentDirectoryEntry,
  workspace: WorkspaceDirectoryEntry | undefined,
  normalizedQuery: string,
): boolean {
  if (!normalizedQuery) return true;
  const haystacks = [
    agent.id,
    agent.title ?? "",
    agent.provider,
    agent.model ?? "",
    agent.cwd,
    workspace?.name ?? "",
    workspace?.title ?? "",
    workspace?.projectDisplayName ?? "",
    workspace?.branch ?? "",
  ];
  return haystacks.some((value) => value.toLowerCase().includes(normalizedQuery));
}

function matchesWorkspaceQuery(
  workspace: WorkspaceDirectoryEntry,
  normalizedQuery: string,
): boolean {
  if (!normalizedQuery) return true;
  const haystacks = [
    workspace.id,
    workspace.name,
    workspace.title ?? "",
    workspace.projectDisplayName,
    workspace.branch ?? "",
    workspace.directory ?? "",
  ];
  return haystacks.some((value) => value.toLowerCase().includes(normalizedQuery));
}

function formatWorkspaceLabel(workspace?: WorkspaceDirectoryEntry | null): string {
  if (!workspace) return "No workspace";
  return workspace.title?.trim() || workspace.name;
}

function baseProviderOf(provider?: string | null): string {
  const trimmed = provider?.trim() ?? "";
  if (!trimmed) return "";
  const slashIndex = trimmed.indexOf("/");
  return slashIndex > 0 ? trimmed.slice(0, slashIndex) : trimmed;
}

export function AgentsPanel({
  agentId,
  workspaceId,
  params,
  revision,
  theme,
  layout,
  navigation,
  workspaceLayout,
}: AgentsPanelProps) {
  const resolvedAgentId = params?.agentId ?? agentId;
  const resolvedWorkspaceId = workspaceId;
  const isCompact = Boolean(layout?.compact);
  const colors = theme.colors;
  const paseo = usePaseo();
  const toast = useToast();
  const composers = useComposers({ agentId: resolvedAgentId });
  const activeComposer = composers[0] ?? null;

  const settings = useSettings(quickPromptsSettings);
  const enableAgents = settings.status === "ready" ? (settings.values.enableAgents ?? true) : true;

  const [mode, setMode] = useState<AgentsPanelMode>("review");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [compactDetailOpen, setCompactDetailOpen] = useState(false);

  // Review state
  const [reviewMode, setReviewMode] = useState<ReviewPromptMode>("snapshot");
  const [reviewTier, setReviewTier] = useState<"brief" | "compact" | "detailed">("compact");
  const [reviewInstruction, setReviewInstruction] = useState("");
  const [reviewSending, setReviewSending] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  // Handoff state
  const [handoffStyle, setHandoffStyle] = useState<HandoffStyle>("direct");
  const [deliveryBehavior, setDeliveryBehavior] = useState<AgentTurnBehavior>("queue");
  const [handoffIncludeContext, setHandoffIncludeContext] = useState(false);
  const [handoffReportBack, setHandoffReportBack] = useState(false);
  const [handoffMessage, setHandoffMessage] = useState("");
  const [handoffError, setHandoffError] = useState<string | null>(null);
  const [handoffSendingSmart, setHandoffSendingSmart] = useState(false);

  // Dispatch state
  const [dispatchTargetKind, setDispatchTargetKind] = useState<DispatchTargetKind>("existing");
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>("");
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [branchName, setBranchName] = useState("");
  const [baseBranch, setBaseBranch] = useState("");
  const [worktreeTitle, setWorktreeTitle] = useState("");
  const [selectedProfileId, setSelectedProfileId] = useState<string>("");
  const [showOverrides, setShowOverrides] = useState(false);
  const [overrideProvider, setOverrideProvider] = useState<string>("");
  const [overrideModel, setOverrideModel] = useState<string>("");
  const [overrideModeId, setOverrideModeId] = useState<string>("");
  const [dispatchExecutionMode, setDispatchExecutionMode] =
    useState<DispatchExecutionMode>("direct");
  const [dispatchIncludeContext, setDispatchIncludeContext] = useState(false);
  const [dispatchReportBack, setDispatchReportBack] = useState(false);
  const [dispatchPrompt, setDispatchPrompt] = useState("");
  const [dispatchError, setDispatchError] = useState<string | null>(null);
  const [dispatchSendingSmart, setDispatchSendingSmart] = useState(false);
  const [recoveredWorkspaces, setRecoveredWorkspaces] = useState<WorkspaceDirectoryEntry[]>([]);

  const pendingRecoveredWorkspaceIdRef = useRef<string | null>(null);
  const reviewSubmittingRef = useRef(false);
  const handoffSubmittingRef = useRef(false);
  const dispatchSubmittingRef = useRef(false);

  const applyIntent = useCallback((intent: AgentsPanelIntent | null) => {
    if (!intent) return;
    if (intent.mode) {
      setMode(intent.mode);
      setCompactDetailOpen(false);
    }
    if (intent.query !== undefined) {
      setSearchQuery(intent.query);
    }
  }, []);

  useEffect(() => {
    applyIntent(consumePendingAgentsPanelIntent(resolvedAgentId));
    return subscribeAgentsPanelIntent(resolvedAgentId, () => {
      applyIntent(consumePendingAgentsPanelIntent(resolvedAgentId));
    });
  }, [applyIntent, resolvedAgentId, revision]);

  const contextQuery = useAgentsContextQuery({
    sourceAgentId: resolvedAgentId,
    sourceWorkspaceId: resolvedWorkspaceId,
    enabled: enableAgents,
  });
  const contextData = contextQuery.data;

  const mergedWorkspaces = useMemo(() => {
    const base = contextData?.workspaces ?? [];
    if (recoveredWorkspaces.length === 0) return base;
    const existingIds = new Set(base.map((w) => w.id));
    const additions = recoveredWorkspaces.filter((w) => !existingIds.has(w.id));
    return additions.length > 0 ? [...additions, ...base] : base;
  }, [contextData?.workspaces, recoveredWorkspaces]);

  const workspaceMap = useMemo(() => {
    const map = new Map<string, WorkspaceDirectoryEntry>();
    for (const ws of mergedWorkspaces) {
      map.set(ws.id, ws);
    }
    return map;
  }, [mergedWorkspaces]);

  const agentMap = useMemo(() => {
    const map = new Map<string, AgentDirectoryEntry>();
    for (const agent of contextData?.agents ?? []) {
      map.set(agent.id, agent);
    }
    return map;
  }, [contextData?.agents]);

  const currentAgent = agentMap.get(resolvedAgentId) ?? null;

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const { currentWorkspaceAgents, otherWorkspaceAgents, allFilteredAgents } = useMemo(() => {
    const currentWs: AgentDirectoryEntry[] = [];
    const otherWs: AgentDirectoryEntry[] = [];
    for (const agent of contextData?.agents ?? []) {
      if (agent.id === resolvedAgentId) continue;
      const ws = agent.workspaceId ? workspaceMap.get(agent.workspaceId) : undefined;
      if (!matchesAgentQuery(agent, ws, normalizedQuery)) continue;
      if (agent.workspaceId && agent.workspaceId === resolvedWorkspaceId) {
        currentWs.push(agent);
      } else {
        otherWs.push(agent);
      }
    }
    return {
      currentWorkspaceAgents: currentWs,
      otherWorkspaceAgents: otherWs,
      allFilteredAgents: [...currentWs, ...otherWs],
    };
  }, [contextData?.agents, normalizedQuery, resolvedAgentId, resolvedWorkspaceId, workspaceMap]);

  // Keep selected agent valid when context updates on desktop/wide or when current selection vanishes.
  useEffect(() => {
    if (allFilteredAgents.length === 0) {
      setSelectedAgentId(null);
      setCompactDetailOpen(false);
      return;
    }
    if (selectedAgentId && allFilteredAgents.some((a) => a.id === selectedAgentId)) {
      return;
    }
    if (!isCompact) {
      setSelectedAgentId(allFilteredAgents[0].id);
    } else {
      setSelectedAgentId(null);
      setCompactDetailOpen(false);
    }
  }, [allFilteredAgents, isCompact, selectedAgentId]);

  // Default workspace / project selections in Dispatch mode.
  useEffect(() => {
    if (
      pendingRecoveredWorkspaceIdRef.current &&
      selectedWorkspaceId === pendingRecoveredWorkspaceIdRef.current
    ) {
      if ((contextData?.workspaces ?? []).some((w) => w.id === selectedWorkspaceId)) {
        pendingRecoveredWorkspaceIdRef.current = null;
      }
      return;
    }
    if (
      mergedWorkspaces.length > 0 &&
      !mergedWorkspaces.some((w) => w.id === selectedWorkspaceId)
    ) {
      const preferred =
        mergedWorkspaces.find((w) => w.id === resolvedWorkspaceId) ?? mergedWorkspaces[0];
      if (preferred) setSelectedWorkspaceId(preferred.id);
    }
  }, [contextData?.workspaces, mergedWorkspaces, resolvedWorkspaceId, selectedWorkspaceId]);

  useEffect(() => {
    const projects = contextData?.projects ?? [];
    if (projects.length > 0 && !projects.some((p) => p.id === selectedProjectId)) {
      setSelectedProjectId(projects[0].id);
    }
  }, [contextData?.projects, selectedProjectId]);

  const selectedAgent = allFilteredAgents.find((agent) => agent.id === selectedAgentId) ?? null;
  const selectedAgentWorkspace = selectedAgent?.workspaceId
    ? (workspaceMap.get(selectedAgent.workspaceId) ?? null)
    : null;

  const effectiveReviewTier: AgentSnapshotTier =
    reviewMode === "ref_only" ? "ref_only" : reviewTier;

  const reviewSnapshotQuery = useAgentSnapshotQuery({
    agentId: selectedAgent?.id,
    tier: effectiveReviewTier,
    enabled: enableAgents && mode === "review" && Boolean(selectedAgent?.id),
  });

  const needsSourceSnapshot =
    enableAgents &&
    ((mode === "handoff" && handoffIncludeContext) ||
      (mode === "dispatch" && dispatchIncludeContext));

  const sourceSnapshotQuery = useAgentSnapshotQuery({
    agentId: resolvedAgentId,
    tier: "compact",
    enabled: needsSourceSnapshot,
  });

  const { sendMessage, sending: sendingDirectMessage } = useAgentsMessageSend();
  const { createDispatch, creating: creatingDispatch } = useAgentsDispatchCreate();
  const recentDispatches = useRecentDispatches();

  const filteredWorkspaces = useMemo(() => {
    const matching = mergedWorkspaces.filter((ws) => matchesWorkspaceQuery(ws, normalizedQuery));
    if (selectedWorkspaceId && !matching.some((ws) => ws.id === selectedWorkspaceId)) {
      const selected = mergedWorkspaces.find((ws) => ws.id === selectedWorkspaceId);
      if (selected) return [selected, ...matching];
    }
    return matching;
  }, [mergedWorkspaces, normalizedQuery, selectedWorkspaceId]);

  const selectedWorkspace = mergedWorkspaces.find((w) => w.id === selectedWorkspaceId) ?? null;
  const selectedProject: ProjectDirectoryEntry | null =
    (contextData?.projects ?? []).find((p) => p.id === selectedProjectId) ?? null;
  const selectedProfile: AgentProfileEntry | null =
    (contextData?.profiles ?? []).find((p) => p.id === selectedProfileId) ?? null;
  const effectiveBaseProvider = baseProviderOf(overrideProvider || selectedProfile?.provider);
  const selectedProviderSummary: ProviderSummaryEntry | null =
    (contextData?.providers ?? []).find((p) => p.provider === effectiveBaseProvider) ?? null;

  const reviewPreviewPrompt = useMemo(() => {
    if (!selectedAgent) return "";
    return buildReviewPrompt({
      mode: reviewMode,
      agent: selectedAgent,
      workspaceName: formatWorkspaceLabel(selectedAgentWorkspace),
      snapshotText: reviewSnapshotQuery.data?.text ?? "",
      instruction: reviewInstruction,
    });
  }, [
    reviewInstruction,
    reviewMode,
    reviewSnapshotQuery.data?.text,
    selectedAgent,
    selectedAgentWorkspace,
  ]);

  const handoffPreviewText = useMemo(() => {
    if (!selectedAgent) return "";
    const sourceSnapshotText = handoffIncludeContext ? (sourceSnapshotQuery.data?.text ?? "") : "";
    if (handoffStyle === "direct") {
      return buildHandoffDirectMessage({
        message: handoffMessage,
        sourceAgent: currentAgent ?? {
          id: resolvedAgentId,
          title: null,
          provider: "",
          model: null,
          status: "idle",
          workspaceId: resolvedWorkspaceId,
          cwd: "",
          updatedAt: "",
          lastActivityAt: null,
        },
        sourceSnapshotText,
        reportBack: handoffReportBack,
      });
    }
    return buildHandoffSkillPrompt({
      hasHandoffSkill: Boolean(contextData?.hasHandoffSkill),
      targetKind: "existing_agent",
      targetAgent: selectedAgent,
      targetWorkspace: selectedAgentWorkspace,
      instruction: handoffMessage,
      reportBack: handoffReportBack,
      sourceAgentId: resolvedAgentId,
      sourceTitle: currentAgent?.title,
      sourceSnapshotText,
    });
  }, [
    contextData?.hasHandoffSkill,
    currentAgent,
    handoffIncludeContext,
    handoffMessage,
    handoffReportBack,
    handoffStyle,
    resolvedAgentId,
    resolvedWorkspaceId,
    selectedAgent,
    selectedAgentWorkspace,
    sourceSnapshotQuery.data?.text,
  ]);

  const dispatchHandoffPreviewText = useMemo(() => {
    const sourceSnapshotText = dispatchIncludeContext ? (sourceSnapshotQuery.data?.text ?? "") : "";
    return buildHandoffSkillPrompt({
      hasHandoffSkill: Boolean(contextData?.hasHandoffSkill),
      targetKind: dispatchTargetKind === "existing" ? "existing_workspace" : "new_worktree",
      targetWorkspace: dispatchTargetKind === "existing" ? selectedWorkspace : null,
      newWorktree:
        dispatchTargetKind === "new_worktree" && selectedProject
          ? {
              projectId: selectedProject.id,
              projectName: selectedProject.displayName,
              branchName: branchName.trim(),
              baseBranch: baseBranch.trim() || undefined,
              title: worktreeTitle.trim() || undefined,
            }
          : null,
      profile: selectedProfile,
      provider: overrideProvider || undefined,
      model: overrideModel || undefined,
      modeId: overrideModeId || undefined,
      instruction: dispatchPrompt,
      reportBack: dispatchReportBack,
      sourceAgentId: resolvedAgentId,
      sourceTitle: currentAgent?.title,
      sourceSnapshotText,
    });
  }, [
    baseBranch,
    branchName,
    contextData?.hasHandoffSkill,
    currentAgent?.title,
    dispatchIncludeContext,
    dispatchPrompt,
    dispatchReportBack,
    dispatchTargetKind,
    overrideModeId,
    overrideModel,
    overrideProvider,
    resolvedAgentId,
    selectedProfile,
    selectedProject,
    selectedWorkspace,
    sourceSnapshotQuery.data?.text,
    worktreeTitle,
  ]);

  const handleRefresh = useCallback(() => {
    void contextQuery.refetch();
    if (mode === "review" && selectedAgent?.id) {
      void reviewSnapshotQuery.refetch();
    }
    if (needsSourceSnapshot) {
      void sourceSnapshotQuery.refetch();
    }
  }, [
    contextQuery,
    mode,
    needsSourceSnapshot,
    reviewSnapshotQuery,
    selectedAgent?.id,
    sourceSnapshotQuery,
  ]);

  const handleSelectAgent = useCallback(
    (agentIdToSelect: string) => {
      setSelectedAgentId(agentIdToSelect);
      setReviewError(null);
      setHandoffError(null);
      if (isCompact) {
        setCompactDetailOpen(true);
      }
    },
    [isCompact],
  );

  const handleInsertReview = useCallback(() => {
    if (!selectedAgent || !reviewPreviewPrompt) return;
    if (reviewMode === "snapshot" && reviewSnapshotQuery.isLoading && !reviewSnapshotQuery.data) {
      toast.error("Snapshot is still loading");
      return;
    }
    if (!activeComposer) {
      toast.error("No active composer available for current agent");
      return;
    }
    insertPromptToComposer(activeComposer, reviewPreviewPrompt);
    toast.show("Inserted review prompt into composer", { variant: "success" });
  }, [
    activeComposer,
    reviewMode,
    reviewPreviewPrompt,
    reviewSnapshotQuery.data,
    reviewSnapshotQuery.isLoading,
    selectedAgent,
    toast,
  ]);

  const handleSendReview = useCallback(async () => {
    if (!selectedAgent || !reviewPreviewPrompt || reviewSubmittingRef.current || reviewSending) {
      return;
    }
    if (reviewMode === "snapshot" && reviewSnapshotQuery.isLoading && !reviewSnapshotQuery.data) {
      toast.error("Snapshot is still loading");
      return;
    }
    if (!resolvedAgentId || !paseo?.agents) {
      toast.error("Agent messaging unavailable");
      return;
    }
    reviewSubmittingRef.current = true;
    setReviewSending(true);
    setReviewError(null);
    try {
      await paseo.agents.ref(resolvedAgentId).send(reviewPreviewPrompt);
      toast.show("Sent review prompt", { variant: "success" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setReviewError(msg);
      toast.error(msg);
    } finally {
      reviewSubmittingRef.current = false;
      setReviewSending(false);
    }
  }, [
    paseo,
    resolvedAgentId,
    reviewMode,
    reviewPreviewPrompt,
    reviewSending,
    reviewSnapshotQuery.data,
    reviewSnapshotQuery.isLoading,
    selectedAgent,
    toast,
  ]);

  const handleInsertHandoff = useCallback(() => {
    if (!selectedAgent || !handoffPreviewText) return;
    if (!activeComposer) {
      toast.error("No active composer available for current agent");
      return;
    }
    insertPromptToComposer(activeComposer, handoffPreviewText);
    toast.show("Inserted handoff into composer", { variant: "success" });
  }, [activeComposer, handoffPreviewText, selectedAgent, toast]);

  const handleSendHandoff = useCallback(async () => {
    if (!selectedAgent || handoffSubmittingRef.current) return;
    const trimmed = handoffMessage.trim();
    if (!trimmed) {
      setHandoffError("Enter a message before sending");
      return;
    }
    setHandoffError(null);
    handoffSubmittingRef.current = true;

    try {
      if (handoffStyle === "direct") {
        await sendMessage({
          targetAgentId: selectedAgent.id,
          sourceAgentId: resolvedAgentId || undefined,
          message: trimmed,
          activeTurnBehavior: selectedAgent.status === "running" ? deliveryBehavior : undefined,
          includeSourceSnapshot: handoffIncludeContext,
          sourceSnapshotTier: handoffIncludeContext ? "compact" : undefined,
          reportBack: handoffReportBack,
        });
        toast.show(`Sent to ${selectedAgent.title?.trim() || selectedAgent.id}`, {
          variant: "success",
        });
        setHandoffMessage("");
        return;
      }

      if (!resolvedAgentId || !paseo?.agents) {
        toast.error("Agent messaging unavailable");
        return;
      }
      setHandoffSendingSmart(true);
      try {
        await paseo.agents.ref(resolvedAgentId).send(handoffPreviewText);
        toast.show("Sent smart handoff to current agent", { variant: "success" });
        setHandoffMessage("");
      } finally {
        setHandoffSendingSmart(false);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setHandoffError(msg);
      toast.error(msg);
    } finally {
      handoffSubmittingRef.current = false;
    }
  }, [
    deliveryBehavior,
    handoffIncludeContext,
    handoffMessage,
    handoffPreviewText,
    handoffReportBack,
    handoffStyle,
    paseo,
    resolvedAgentId,
    selectedAgent,
    sendMessage,
    toast,
  ]);

  const handleInsertDispatchHandoff = useCallback(() => {
    if (!dispatchHandoffPreviewText) return;
    if (!activeComposer) {
      toast.error("No active composer available for current agent");
      return;
    }
    insertPromptToComposer(activeComposer, dispatchHandoffPreviewText);
    toast.show("Inserted dispatch handoff into composer", { variant: "success" });
  }, [activeComposer, dispatchHandoffPreviewText, toast]);

  const handleSubmitDispatch = useCallback(async () => {
    if (dispatchSubmittingRef.current) return;
    const trimmedPrompt = dispatchPrompt.trim();
    if (!trimmedPrompt) {
      setDispatchError("Enter a task prompt before dispatching");
      return;
    }
    if (dispatchTargetKind === "existing" && !selectedWorkspaceId) {
      setDispatchError("Select a target workspace");
      return;
    }
    if (dispatchTargetKind === "new_worktree") {
      if (!selectedProjectId) {
        setDispatchError("Select a project for the new worktree");
        return;
      }
      if (!branchName.trim()) {
        setDispatchError("Enter a branch name for the new worktree");
        return;
      }
    }
    if (dispatchExecutionMode === "direct" && !selectedProfileId && !overrideProvider) {
      setDispatchError("Select an Agent Profile or expand Overrides to pick a Provider");
      return;
    }
    setDispatchError(null);
    dispatchSubmittingRef.current = true;

    try {
      if (dispatchExecutionMode === "handoff") {
        if (!resolvedAgentId || !paseo?.agents) {
          toast.error("Agent messaging unavailable");
          return;
        }
        setDispatchSendingSmart(true);
        try {
          await paseo.agents.ref(resolvedAgentId).send(dispatchHandoffPreviewText);
          toast.show("Delegated dispatch via handoff", { variant: "success" });
          setDispatchPrompt("");
        } finally {
          setDispatchSendingSmart(false);
        }
        return;
      }

      const res = await createDispatch({
        workspaceTarget:
          dispatchTargetKind === "existing"
            ? { kind: "existing", workspaceId: selectedWorkspaceId }
            : {
                kind: "new_worktree",
                projectId: selectedProjectId,
                branchName: branchName.trim(),
                baseBranch: baseBranch.trim() || undefined,
                title: worktreeTitle.trim() || undefined,
              },
        profileId: selectedProfileId || undefined,
        provider: overrideProvider || undefined,
        model: overrideModel || undefined,
        modeId: overrideModeId || undefined,
        title:
          dispatchTargetKind === "new_worktree" ? worktreeTitle.trim() || undefined : undefined,
        prompt: trimmedPrompt,
        sourceAgentId: resolvedAgentId || undefined,
        includeSourceSnapshot: dispatchIncludeContext,
        sourceSnapshotTier: dispatchIncludeContext ? "compact" : undefined,
        reportBack: dispatchReportBack,
      });

      if (!res.success) {
        if (res.createdWorkspace && res.workspaceId) {
          const recoveredId = res.workspaceId;
          pendingRecoveredWorkspaceIdRef.current = recoveredId;
          setRecoveredWorkspaces((prev) => {
            if (prev.some((w) => w.id === recoveredId)) return prev;
            return [
              {
                id: recoveredId,
                projectId: selectedProjectId,
                projectDisplayName: selectedProject?.displayName ?? "",
                name: worktreeTitle.trim() || branchName.trim() || recoveredId,
                title: worktreeTitle.trim() || null,
                kind: "worktree",
                directory: null,
                branch: branchName.trim() || null,
                labels: ["WT"],
                status: "done",
              },
              ...prev,
            ];
          });
          setDispatchTargetKind("existing");
          setSelectedWorkspaceId(recoveredId);
          void contextQuery.refetch();
          const recoveryMessage = `Worktree created (${recoveredId}), but starting the agent failed: ${res.error ?? "Unknown error"}. Switched to Existing Workspace so retrying will not create a duplicate worktree.`;
          setDispatchError(recoveryMessage);
          toast.error(recoveryMessage);
        } else {
          const message = res.error ?? "Failed to dispatch agent";
          setDispatchError(message);
          toast.error(message);
        }
        return;
      }

      if (res.agentId) {
        const resolvedWsId = res.workspaceId ?? selectedWorkspaceId;
        const resolvedWsName =
          workspaceMap.get(resolvedWsId)?.name ??
          (worktreeTitle.trim() || branchName.trim() || resolvedWsId || "Workspace");
        const resolvedTitle = res.title?.trim() || res.agentId;

        recordRecentDispatch({
          id: `${res.agentId}-${Date.now()}`,
          workspaceId: resolvedWsId,
          workspaceName: resolvedWsName,
          agentId: res.agentId,
          title: resolvedTitle,
          createdWorkspace: res.createdWorkspace,
          createdAt: Date.now(),
        });
        toast.show(`Dispatched ${resolvedTitle}`, { variant: "success" });
        setDispatchPrompt("");
        void contextQuery.refetch();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setDispatchError(msg);
      toast.error(msg);
    } finally {
      dispatchSubmittingRef.current = false;
    }
  }, [
    baseBranch,
    branchName,
    contextQuery,
    createDispatch,
    dispatchExecutionMode,
    dispatchHandoffPreviewText,
    dispatchIncludeContext,
    dispatchPrompt,
    dispatchReportBack,
    dispatchTargetKind,
    overrideModeId,
    overrideModel,
    overrideProvider,
    paseo,
    resolvedAgentId,
    selectedProfileId,
    selectedProject?.displayName,
    selectedProjectId,
    selectedWorkspaceId,
    toast,
    worktreeTitle,
    workspaceMap,
  ]);

  const canOpenTargetAgent = Boolean(
    navigation?.openAgent || navigation?.openWorkspace || workspaceLayout?.open,
  );

  const handleOpenDispatchedAgent = useCallback(
    (targetAgentId: string, targetWorkspaceId: string) => {
      const opened = openTargetAgent({
        agentId: targetAgentId,
        workspaceId: targetWorkspaceId,
        navigation,
        workspaceLayout,
      });
      if (!opened) {
        toast.error("Navigation to external agents is unavailable on this host");
      }
    },
    [navigation, toast, workspaceLayout],
  );

  const rowMinHeight = isCompact ? 44 : 40;
  const controlMinHeight = isCompact ? 44 : 32;

  const styles = useMemo(
    () =>
      StyleSheet.create({
        root: {
          flex: 1,
          backgroundColor: colors.surface0,
          padding: isCompact ? 12 : 16,
          gap: 12,
        },
        topBar: {
          gap: 8,
        },
        topRow: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        },
        modeBar: {
          flexDirection: "row",
          alignItems: "center",
          padding: 4,
          gap: 4,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
        },
        modeTab: {
          minHeight: isCompact ? 36 : 28,
          paddingHorizontal: 12,
          borderRadius: 4,
          alignItems: "center",
          justifyContent: "center",
        },
        modeTabActive: {
          backgroundColor: colors.surface2,
        },
        modeTabText: {
          fontSize: 12,
          fontWeight: "500",
          color: colors.foregroundMuted,
        },
        modeTabTextActive: {
          fontWeight: "600",
          color: colors.foreground,
        },
        searchRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        },
        searchBox: {
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          minHeight: controlMinHeight,
          paddingHorizontal: 12,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
        },
        searchInput: {
          flex: 1,
          fontSize: 13,
          color: colors.foreground,
          paddingVertical: 0,
        },
        iconButton: {
          minWidth: isCompact ? 44 : 32,
          minHeight: controlMinHeight,
          paddingHorizontal: 8,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
          alignItems: "center",
          justifyContent: "center",
        },
        clearButton: {
          width: 24,
          height: 24,
          borderRadius: 4,
          alignItems: "center",
          justifyContent: "center",
        },
        bodySplit: {
          flex: 1,
          flexDirection: isCompact ? "column" : "row",
          gap: 12,
          minHeight: 0,
        },
        listPane: {
          width: isCompact ? "100%" : 280,
          flex: isCompact ? 1 : undefined,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
          padding: 8,
        },
        listScroll: {
          flex: 1,
        },
        listContent: {
          gap: 12,
          paddingBottom: 8,
        },
        groupSection: {
          gap: 4,
        },
        groupHeader: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 4,
          paddingVertical: 4,
        },
        groupTitle: {
          fontSize: 12,
          fontWeight: "600",
          color: colors.foregroundMuted,
        },
        groupCount: {
          fontSize: 12,
          fontWeight: "500",
          color: colors.foregroundMuted,
          fontVariant: ["tabular-nums"],
        },
        agentRow: {
          minHeight: rowMinHeight,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: "transparent",
          backgroundColor: colors.surface0,
        },
        agentRowSelected: {
          borderColor: colors.accent,
          backgroundColor: colors.surface2,
        },
        statusDot: {
          width: 8,
          height: 8,
          borderRadius: 4,
        },
        agentRowBody: {
          flex: 1,
          minWidth: 0,
          gap: 2,
        },
        agentRowTitle: {
          fontSize: 13,
          fontWeight: "500",
          color: colors.foreground,
        },
        agentRowMeta: {
          fontSize: 12,
          color: colors.foregroundMuted,
          fontVariant: ["tabular-nums"],
        },
        detailPane: {
          flex: 1,
          minWidth: 0,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
          padding: isCompact ? 12 : 16,
        },
        detailScroll: {
          flex: 1,
        },
        detailContent: {
          gap: 16,
          paddingBottom: 16,
        },
        backButton: {
          flexDirection: "row",
          alignItems: "center",
          alignSelf: "flex-start",
          gap: 8,
          minHeight: 44,
          paddingHorizontal: 4,
        },
        backButtonText: {
          fontSize: 13,
          fontWeight: "500",
          color: colors.foregroundMuted,
        },
        detailHeader: {
          gap: 4,
        },
        detailTitleRow: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        },
        detailTitle: {
          fontSize: 16,
          fontWeight: "600",
          color: colors.foreground,
        },
        detailMeta: {
          fontSize: 12,
          color: colors.foregroundMuted,
          fontVariant: ["tabular-nums"],
        },
        monoId: {
          fontSize: 12,
          fontFamily: MONO_FONT,
          color: colors.foregroundMuted,
          fontVariant: ["tabular-nums"],
        },
        badge: {
          paddingHorizontal: 8,
          paddingVertical: 4,
          borderRadius: 4,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface2,
        },
        badgeText: {
          fontSize: 12,
          fontWeight: "500",
          color: colors.foreground,
        },
        controlGroup: {
          gap: 8,
        },
        fieldLabel: {
          fontSize: 12,
          fontWeight: "600",
          color: colors.foregroundMuted,
        },
        chipRow: {
          flexDirection: "row",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
        },
        chip: {
          minHeight: isCompact ? 44 : 32,
          paddingHorizontal: 12,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface0,
          alignItems: "center",
          justifyContent: "center",
        },
        chipActive: {
          borderColor: colors.accent,
          backgroundColor: colors.surface2,
        },
        chipText: {
          fontSize: 12,
          fontWeight: "500",
          color: colors.foregroundMuted,
          fontVariant: ["tabular-nums"],
        },
        chipTextActive: {
          color: colors.foreground,
          fontWeight: "600",
        },
        previewCard: {
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface0,
          padding: 12,
          gap: 8,
        },
        previewText: {
          fontSize: 12,
          lineHeight: 18,
          color: colors.foreground,
          fontFamily: MONO_FONT,
        },
        previewMetaRow: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        },
        previewMetaText: {
          fontSize: 12,
          color: colors.foregroundMuted,
          fontVariant: ["tabular-nums"],
        },
        textInputBox: {
          minHeight: controlMinHeight,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface0,
          justifyContent: "center",
        },
        textAreaBox: {
          minHeight: 84,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface0,
        },
        inputText: {
          fontSize: 13,
          color: colors.foreground,
          paddingVertical: 0,
        },
        switchRow: {
          minHeight: isCompact ? 44 : 36,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
        },
        switchLabel: {
          flex: 1,
          fontSize: 13,
          fontWeight: "500",
          color: colors.foreground,
        },
        actionRow: {
          flexDirection: "row",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
        },
        primaryButton: {
          minHeight: isCompact ? 44 : 36,
          paddingHorizontal: 16,
          borderRadius: 8,
          backgroundColor: colors.accent,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
        },
        primaryButtonText: {
          fontSize: 13,
          fontWeight: "600",
          color: colors.accentForeground,
        },
        secondaryButton: {
          minHeight: isCompact ? 44 : 36,
          paddingHorizontal: 16,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface2,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
        },
        secondaryButtonText: {
          fontSize: 13,
          fontWeight: "500",
          color: colors.foreground,
        },
        hintText: {
          fontSize: 12,
          lineHeight: 17,
          color: colors.foregroundMuted,
        },
        errorBanner: {
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.statusDanger,
          backgroundColor: colors.surface0,
          padding: 12,
          gap: 4,
        },
        errorText: {
          fontSize: 12,
          lineHeight: 17,
          color: colors.statusDanger,
        },
        emptyState: {
          paddingVertical: 24,
          paddingHorizontal: 16,
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
        },
        emptyText: {
          fontSize: 13,
          color: colors.foregroundMuted,
          textAlign: "center",
        },
        recentCard: {
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface0,
          padding: 12,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        },
        recentMain: {
          flex: 1,
          minWidth: 0,
          gap: 2,
        },
        recentTitle: {
          fontSize: 13,
          fontWeight: "500",
          color: colors.foreground,
        },
        openChip: {
          minHeight: isCompact ? 44 : 28,
          paddingHorizontal: 12,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface2,
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
        },
        openChipText: {
          fontSize: 12,
          fontWeight: "500",
          color: colors.foreground,
        },
        collapseButton: {
          minHeight: isCompact ? 44 : 32,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 12,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface0,
        },
        dispatchSplit: {
          flex: 1,
          flexDirection: isCompact ? "column" : "row",
          gap: 12,
          minHeight: 0,
        },
        dispatchMain: {
          flex: 1,
          minWidth: 0,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
          padding: isCompact ? 12 : 16,
        },
        dispatchRecentPane: {
          width: isCompact ? "100%" : 280,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
          padding: 12,
          gap: 8,
        },
      }),
    [colors, controlMinHeight, isCompact, rowMinHeight],
  );

  if (!enableAgents) {
    return (
      <View style={styles.root} testID="agents-disabled-notice">
        <View style={styles.emptyState}>
          <Text style={styles.detailTitle}>Cross-Agent Collaboration Disabled</Text>
          <Text style={styles.emptyText}>
            Enable Cross-Agent Collaboration in Quick Tools settings to review, hand off, and
            dispatch agents.
          </Text>
        </View>
      </View>
    );
  }

  const renderAgentRow = (agent: AgentDirectoryEntry) => {
    const ws = agent.workspaceId ? workspaceMap.get(agent.workspaceId) : undefined;
    const isSelected = selectedAgent?.id === agent.id;
    const title = agent.title?.trim() || `${agent.provider} (${agent.id.slice(0, 8)})`;
    const meta = [formatWorkspaceLabel(ws), agent.provider, agent.model ?? null, agent.status]
      .filter(Boolean)
      .join(" · ");

    return (
      <Pressable
        key={agent.id}
        testID={`agents-row-${agent.id}`}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ selected: isSelected }}
        onPress={() => handleSelectAgent(agent.id)}
        style={({ pressed }) => [
          styles.agentRow,
          isSelected && styles.agentRowSelected,
          pressed && { opacity: 0.8 },
        ]}
      >
        <View style={[styles.statusDot, { backgroundColor: statusColor(agent.status, colors) }]} />
        <View style={styles.agentRowBody}>
          <Text style={styles.agentRowTitle} numberOfLines={1}>
            {title}
          </Text>
          <Text style={styles.agentRowMeta} numberOfLines={1}>
            {meta}
          </Text>
        </View>
      </Pressable>
    );
  };

  const renderAgentListPane = () => {
    if (contextQuery.isLoading && !contextData) {
      return (
        <View style={styles.listPane}>
          <View style={styles.emptyState}>
            <Text style={styles.emptyText}>Loading agents…</Text>
          </View>
        </View>
      );
    }

    if (contextQuery.error && !contextData) {
      return (
        <View style={styles.listPane}>
          <View style={styles.emptyState}>
            <Text style={styles.errorText}>{contextQuery.error.message}</Text>
            <Pressable
              testID="agents-retry-button"
              accessibilityRole="button"
              accessibilityLabel="Retry loading agents"
              onPress={() => void contextQuery.refetch()}
              style={({ pressed }) => [styles.secondaryButton, pressed && { opacity: 0.8 }]}
            >
              <Text style={styles.secondaryButtonText}>Retry</Text>
            </Pressable>
          </View>
        </View>
      );
    }

    if (allFilteredAgents.length === 0) {
      return (
        <View style={styles.listPane}>
          <View style={styles.emptyState}>
            <Text style={styles.emptyText}>
              {normalizedQuery ? "No matching agents" : "No other agents available"}
            </Text>
          </View>
        </View>
      );
    }

    return (
      <View style={styles.listPane}>
        <ScrollView style={styles.listScroll} contentContainerStyle={styles.listContent}>
          {currentWorkspaceAgents.length > 0 ? (
            <View style={styles.groupSection}>
              <View style={styles.groupHeader}>
                <Text style={styles.groupTitle}>Current Workspace</Text>
                <Text style={styles.groupCount}>{currentWorkspaceAgents.length}</Text>
              </View>
              {currentWorkspaceAgents.map(renderAgentRow)}
            </View>
          ) : null}

          {otherWorkspaceAgents.length > 0 ? (
            <View style={styles.groupSection}>
              <View style={styles.groupHeader}>
                <Text style={styles.groupTitle}>Other Workspaces</Text>
                <Text style={styles.groupCount}>{otherWorkspaceAgents.length}</Text>
              </View>
              {otherWorkspaceAgents.map(renderAgentRow)}
            </View>
          ) : null}
        </ScrollView>
      </View>
    );
  };

  const renderReviewDetail = () => {
    if (!selectedAgent) {
      return (
        <View style={styles.detailPane}>
          <View style={styles.emptyState}>
            <Text style={styles.emptyText}>Select an agent to review its context</Text>
          </View>
        </View>
      );
    }

    const title = selectedAgent.title?.trim() || selectedAgent.id;
    const snapshot = reviewSnapshotQuery.data;
    const reviewWaitingForSnapshot =
      reviewMode === "snapshot" && reviewSnapshotQuery.isLoading && !snapshot;
    const reviewActionsDisabled = reviewSending || reviewWaitingForSnapshot || !resolvedAgentId;

    return (
      <View style={styles.detailPane}>
        {isCompact ? (
          <Pressable
            testID="agents-detail-back-button"
            accessibilityRole="button"
            accessibilityLabel="Back to agents"
            onPress={() => setCompactDetailOpen(false)}
            style={({ pressed }) => [styles.backButton, pressed && { opacity: 0.75 }]}
          >
            <Icon name="ArrowLeft" size={16} color={colors.foregroundMuted} />
            <Text style={styles.backButtonText}>Back</Text>
          </Pressable>
        ) : null}

        <ScrollView style={styles.detailScroll} contentContainerStyle={styles.detailContent}>
          <View style={styles.detailHeader}>
            <View style={styles.detailTitleRow}>
              <Text style={styles.detailTitle}>{title}</Text>
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{selectedAgent.status}</Text>
              </View>
            </View>
            <Text style={styles.detailMeta}>
              {formatWorkspaceLabel(selectedAgentWorkspace)} · {selectedAgent.provider}
              {selectedAgent.model ? ` · ${selectedAgent.model}` : ""}
            </Text>
            <Text style={styles.monoId}>{selectedAgent.id}</Text>
          </View>

          <View style={styles.controlGroup}>
            <Text style={styles.fieldLabel}>Context Mode</Text>
            <View style={styles.chipRow}>
              <Pressable
                testID="review-mode-snapshot"
                accessibilityRole="button"
                accessibilityState={{ selected: reviewMode === "snapshot" }}
                onPress={() => setReviewMode("snapshot")}
                style={({ pressed }) => [
                  styles.chip,
                  reviewMode === "snapshot" && styles.chipActive,
                  pressed && { opacity: 0.8 },
                ]}
              >
                <Text style={[styles.chipText, reviewMode === "snapshot" && styles.chipTextActive]}>
                  Snapshot
                </Text>
              </Pressable>
              <Pressable
                testID="review-mode-ref_only"
                accessibilityRole="button"
                accessibilityState={{ selected: reviewMode === "ref_only" }}
                onPress={() => setReviewMode("ref_only")}
                style={({ pressed }) => [
                  styles.chip,
                  reviewMode === "ref_only" && styles.chipActive,
                  pressed && { opacity: 0.8 },
                ]}
              >
                <Text style={[styles.chipText, reviewMode === "ref_only" && styles.chipTextActive]}>
                  Ref Only
                </Text>
              </Pressable>
            </View>
          </View>

          {reviewMode === "snapshot" ? (
            <View style={styles.controlGroup}>
              <Text style={styles.fieldLabel}>Snapshot Tier</Text>
              <View style={styles.chipRow}>
                {SNAPSHOT_TIERS.map((tierOption) => {
                  const active = reviewTier === tierOption.value;
                  return (
                    <Pressable
                      key={tierOption.value}
                      testID={`review-tier-${tierOption.value}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => setReviewTier(tierOption.value)}
                      style={({ pressed }) => [
                        styles.chip,
                        active && styles.chipActive,
                        pressed && { opacity: 0.8 },
                      ]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {tierOption.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          <View style={styles.controlGroup}>
            <Text style={styles.fieldLabel}>Live Preview</Text>
            <View style={styles.previewCard} testID="review-snapshot-preview">
              {reviewSnapshotQuery.isLoading && !snapshot ? (
                <Text style={styles.hintText}>Loading snapshot…</Text>
              ) : reviewSnapshotQuery.error && !snapshot ? (
                <View style={styles.controlGroup}>
                  <Text style={styles.errorText}>{reviewSnapshotQuery.error.message}</Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void reviewSnapshotQuery.refetch()}
                    style={({ pressed }) => [
                      styles.secondaryButton,
                      { alignSelf: "flex-start" },
                      pressed && { opacity: 0.8 },
                    ]}
                  >
                    <Text style={styles.secondaryButtonText}>Retry</Text>
                  </Pressable>
                </View>
              ) : (
                <>
                  <Text style={styles.previewText} selectable>
                    {snapshot?.text || "(No snapshot content)"}
                  </Text>
                  {snapshot ? (
                    <View style={styles.previewMetaRow}>
                      <Text style={styles.previewMetaText}>
                        {snapshot.summary.turnsIncluded} turns · {snapshot.summary.charCount} chars
                      </Text>
                      {snapshot.summary.truncated ? (
                        <Text style={styles.previewMetaText}>Truncated</Text>
                      ) : null}
                    </View>
                  ) : null}
                </>
              )}
            </View>
          </View>

          <View style={styles.controlGroup}>
            <Text style={styles.fieldLabel}>Review Focus</Text>
            <View style={styles.textAreaBox}>
              <TextInput
                testID="review-instruction-input"
                value={reviewInstruction}
                onChangeText={setReviewInstruction}
                placeholder="Optional review focus or question"
                placeholderTextColor={colors.foregroundMuted}
                multiline
                style={styles.inputText}
              />
            </View>
          </View>

          {reviewError ? (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{reviewError}</Text>
            </View>
          ) : null}

          <View style={styles.actionRow}>
            <Pressable
              testID="review-insert-button"
              accessibilityRole="button"
              accessibilityLabel="Insert to Composer"
              disabled={reviewWaitingForSnapshot}
              onPress={handleInsertReview}
              style={({ pressed }) => [
                styles.primaryButton,
                reviewWaitingForSnapshot && { opacity: 0.6 },
                pressed && { opacity: 0.85 },
              ]}
            >
              <Icon name="CornerDownLeft" size={14} color={colors.accentForeground} />
              <Text style={styles.primaryButtonText}>Insert to Composer</Text>
            </Pressable>

            <Pressable
              testID="review-send-button"
              accessibilityRole="button"
              accessibilityLabel="Send Now"
              disabled={reviewActionsDisabled}
              onPress={() => void handleSendReview()}
              style={({ pressed }) => [
                styles.secondaryButton,
                reviewActionsDisabled && { opacity: 0.6 },
                pressed && { opacity: 0.8 },
              ]}
            >
              <Text style={styles.secondaryButtonText}>
                {reviewSending ? "Sending…" : "Send Now"}
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      </View>
    );
  };

  const renderHandoffDetail = () => {
    if (!selectedAgent) {
      return (
        <View style={styles.detailPane}>
          <View style={styles.emptyState}>
            <Text style={styles.emptyText}>Select an agent to hand off work</Text>
          </View>
        </View>
      );
    }

    const title = selectedAgent.title?.trim() || selectedAgent.id;
    const isRunning = selectedAgent.status === "running";
    const isBusy = sendingDirectMessage || handoffSendingSmart;
    const hasSkill = Boolean(contextData?.hasHandoffSkill);

    return (
      <View style={styles.detailPane}>
        {isCompact ? (
          <Pressable
            testID="agents-detail-back-button"
            accessibilityRole="button"
            accessibilityLabel="Back to agents"
            onPress={() => setCompactDetailOpen(false)}
            style={({ pressed }) => [styles.backButton, pressed && { opacity: 0.75 }]}
          >
            <Icon name="ArrowLeft" size={16} color={colors.foregroundMuted} />
            <Text style={styles.backButtonText}>Back</Text>
          </Pressable>
        ) : null}

        <ScrollView style={styles.detailScroll} contentContainerStyle={styles.detailContent}>
          <View style={styles.detailHeader}>
            <View style={styles.detailTitleRow}>
              <Text style={styles.detailTitle}>{title}</Text>
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{selectedAgent.status}</Text>
              </View>
            </View>
            <Text style={styles.detailMeta}>
              {formatWorkspaceLabel(selectedAgentWorkspace)} · {selectedAgent.provider}
              {selectedAgent.model ? ` · ${selectedAgent.model}` : ""}
            </Text>
          </View>

          <View style={styles.controlGroup}>
            <Text style={styles.fieldLabel}>Handoff Method</Text>
            <View style={styles.chipRow}>
              <Pressable
                testID="handoff-style-direct"
                accessibilityRole="button"
                accessibilityState={{ selected: handoffStyle === "direct" }}
                onPress={() => setHandoffStyle("direct")}
                style={({ pressed }) => [
                  styles.chip,
                  handoffStyle === "direct" && styles.chipActive,
                  pressed && { opacity: 0.8 },
                ]}
              >
                <Text style={[styles.chipText, handoffStyle === "direct" && styles.chipTextActive]}>
                  Direct Message
                </Text>
              </Pressable>

              <Pressable
                testID="handoff-style-smart"
                accessibilityRole="button"
                accessibilityState={{ selected: handoffStyle === "smart" }}
                onPress={() => setHandoffStyle("smart")}
                style={({ pressed }) => [
                  styles.chip,
                  handoffStyle === "smart" && styles.chipActive,
                  pressed && { opacity: 0.8 },
                ]}
              >
                <Text style={[styles.chipText, handoffStyle === "smart" && styles.chipTextActive]}>
                  Smart Handoff
                </Text>
              </Pressable>

              <View
                style={styles.badge}
                testID={hasSkill ? "handoff-skill-badge" : "handoff-template-badge"}
              >
                <Text style={styles.badgeText}>
                  {hasSkill ? "/paseo-handoff" : "8-Section Template"}
                </Text>
              </View>
            </View>
          </View>

          {isRunning && handoffStyle === "direct" ? (
            <View style={styles.controlGroup}>
              <Text style={styles.fieldLabel}>Active Turn Delivery</Text>
              <View style={styles.chipRow}>
                {DELIVERY_BEHAVIORS.map((option) => {
                  const active = deliveryBehavior === option.value;
                  return (
                    <Pressable
                      key={option.value}
                      testID={`handoff-behavior-${option.value}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => setDeliveryBehavior(option.value)}
                      style={({ pressed }) => [
                        styles.chip,
                        active && styles.chipActive,
                        pressed && { opacity: 0.8 },
                      ]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {deliveryBehavior === "steer" ? (
                <Text style={styles.hintText}>
                  Unsupported providers may interrupt the active turn.
                </Text>
              ) : null}
            </View>
          ) : null}

          <View style={styles.controlGroup}>
            <View style={styles.switchRow}>
              <Text style={styles.switchLabel}>Include my recent context</Text>
              <Switch
                testID="handoff-include-context-switch"
                accessibilityLabel="Include my recent context"
                value={handoffIncludeContext}
                onValueChange={setHandoffIncludeContext}
              />
            </View>
            <View style={styles.switchRow}>
              <Text style={styles.switchLabel}>Report back when done</Text>
              <Switch
                testID="handoff-report-back-switch"
                accessibilityLabel="Report back when done"
                value={handoffReportBack}
                onValueChange={setHandoffReportBack}
              />
            </View>
          </View>

          <View style={styles.controlGroup}>
            <Text style={styles.fieldLabel}>
              {handoffStyle === "direct" ? "Message" : "Task Instruction"}
            </Text>
            <View style={styles.textAreaBox}>
              <TextInput
                testID="handoff-message-input"
                value={handoffMessage}
                onChangeText={setHandoffMessage}
                placeholder="Describe the task, files, and expected outcome"
                placeholderTextColor={colors.foregroundMuted}
                multiline
                style={styles.inputText}
              />
            </View>
          </View>

          <View style={styles.controlGroup}>
            <Text style={styles.fieldLabel}>Live Preview</Text>
            <View style={styles.previewCard} testID="handoff-preview">
              <Text style={styles.previewText} selectable>
                {handoffPreviewText || "(Enter a message to preview)"}
              </Text>
            </View>
          </View>

          {handoffError ? (
            <View style={styles.errorBanner} testID="handoff-error-banner">
              <Text style={styles.errorText}>{handoffError}</Text>
            </View>
          ) : null}

          <View style={styles.actionRow}>
            <Pressable
              testID="handoff-send-button"
              accessibilityRole="button"
              accessibilityLabel="Send"
              disabled={isBusy}
              onPress={() => void handleSendHandoff()}
              style={({ pressed }) => [
                styles.primaryButton,
                isBusy && { opacity: 0.6 },
                pressed && { opacity: 0.85 },
              ]}
            >
              <Text style={styles.primaryButtonText}>{isBusy ? "Sending…" : "Send"}</Text>
            </Pressable>

            <Pressable
              testID="handoff-insert-button"
              accessibilityRole="button"
              accessibilityLabel="Insert to Composer"
              onPress={handleInsertHandoff}
              style={({ pressed }) => [styles.secondaryButton, pressed && { opacity: 0.8 }]}
            >
              <Icon name="CornerDownLeft" size={14} color={colors.foreground} />
              <Text style={styles.secondaryButtonText}>Insert to Composer</Text>
            </Pressable>
          </View>
        </ScrollView>
      </View>
    );
  };

  const renderRecentDispatches = () => (
    <View style={styles.dispatchRecentPane} testID="recent-dispatches-section">
      <View style={styles.groupHeader}>
        <Text style={styles.groupTitle}>Recent Dispatches</Text>
        <Text style={styles.groupCount}>{recentDispatches.length}</Text>
      </View>
      {recentDispatches.length === 0 ? (
        <Text style={styles.hintText}>Created agents appear here for quick navigation.</Text>
      ) : (
        <View style={styles.groupSection}>
          {recentDispatches.map((entry) => (
            <View key={entry.id} style={styles.recentCard}>
              <Pressable
                testID={`recent-dispatch-row-${entry.agentId}`}
                accessibilityRole="button"
                accessibilityLabel={`Open ${entry.title}`}
                onPress={() => handleOpenDispatchedAgent(entry.agentId, entry.workspaceId)}
                style={({ pressed }) => [styles.recentMain, pressed && { opacity: 0.8 }]}
              >
                <Text style={styles.recentTitle} numberOfLines={1}>
                  {entry.title}
                </Text>
                <Text style={styles.agentRowMeta} numberOfLines={1}>
                  {entry.workspaceName}
                  {entry.createdWorkspace ? " · New WT" : ""}
                </Text>
                <Text style={styles.monoId} numberOfLines={1}>
                  {entry.agentId}
                </Text>
              </Pressable>
              {canOpenTargetAgent ? (
                <Pressable
                  testID={`recent-dispatch-open-${entry.agentId}`}
                  accessibilityRole="button"
                  accessibilityLabel={`Open Agent ${entry.title}`}
                  onPress={() => handleOpenDispatchedAgent(entry.agentId, entry.workspaceId)}
                  style={({ pressed }) => [styles.openChip, pressed && { opacity: 0.8 }]}
                >
                  <Text style={styles.openChipText}>Open Agent</Text>
                </Pressable>
              ) : null}
            </View>
          ))}
        </View>
      )}
    </View>
  );

  const renderDispatchPane = () => {
    const isBusy = creatingDispatch || dispatchSendingSmart;
    const providers = contextData?.providers ?? [];
    const modelsForProvider = selectedProviderSummary?.models ?? [];
    const modesForProvider = selectedProviderSummary?.modes ?? [];

    return (
      <View style={styles.dispatchSplit}>
        <View style={styles.dispatchMain}>
          <ScrollView style={styles.detailScroll} contentContainerStyle={styles.detailContent}>
            <View style={styles.controlGroup}>
              <Text style={styles.fieldLabel}>Target Workspace</Text>
              <View style={styles.chipRow}>
                <Pressable
                  testID="dispatch-target-existing"
                  accessibilityRole="button"
                  accessibilityState={{ selected: dispatchTargetKind === "existing" }}
                  onPress={() => setDispatchTargetKind("existing")}
                  style={({ pressed }) => [
                    styles.chip,
                    dispatchTargetKind === "existing" && styles.chipActive,
                    pressed && { opacity: 0.8 },
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      dispatchTargetKind === "existing" && styles.chipTextActive,
                    ]}
                  >
                    Existing Workspace
                  </Text>
                </Pressable>
                <Pressable
                  testID="dispatch-target-new_worktree"
                  accessibilityRole="button"
                  accessibilityState={{ selected: dispatchTargetKind === "new_worktree" }}
                  onPress={() => setDispatchTargetKind("new_worktree")}
                  style={({ pressed }) => [
                    styles.chip,
                    dispatchTargetKind === "new_worktree" && styles.chipActive,
                    pressed && { opacity: 0.8 },
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      dispatchTargetKind === "new_worktree" && styles.chipTextActive,
                    ]}
                  >
                    New Worktree
                  </Text>
                </Pressable>
              </View>
            </View>

            {dispatchTargetKind === "existing" ? (
              <View style={styles.controlGroup}>
                <Text style={styles.fieldLabel}>Workspace</Text>
                {filteredWorkspaces.length === 0 ? (
                  <Text style={styles.hintText}>No matching workspaces found.</Text>
                ) : (
                  <View style={styles.chipRow}>
                    {filteredWorkspaces.map((ws) => {
                      const active = ws.id === selectedWorkspaceId;
                      return (
                        <Pressable
                          key={ws.id}
                          testID={`dispatch-workspace-${ws.id}`}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          onPress={() => setSelectedWorkspaceId(ws.id)}
                          style={({ pressed }) => [
                            styles.chip,
                            active && styles.chipActive,
                            pressed && { opacity: 0.8 },
                          ]}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>
                            {formatWorkspaceLabel(ws)}
                            {ws.branch ? ` (${ws.branch})` : ""}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </View>
            ) : (
              <View style={styles.controlGroup}>
                <Text style={styles.fieldLabel}>Project</Text>
                <View style={styles.chipRow}>
                  {(contextData?.projects ?? []).map((proj) => {
                    const active = proj.id === selectedProjectId;
                    return (
                      <Pressable
                        key={proj.id}
                        testID={`dispatch-project-${proj.id}`}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => setSelectedProjectId(proj.id)}
                        style={({ pressed }) => [
                          styles.chip,
                          active && styles.chipActive,
                          pressed && { opacity: 0.8 },
                        ]}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {proj.displayName}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Text style={styles.fieldLabel}>Branch Name</Text>
                <View style={styles.textInputBox}>
                  <TextInput
                    testID="dispatch-branch-input"
                    value={branchName}
                    onChangeText={setBranchName}
                    placeholder="feat/new-task"
                    placeholderTextColor={colors.foregroundMuted}
                    style={styles.inputText}
                  />
                </View>

                <Text style={styles.fieldLabel}>Base Branch (Optional)</Text>
                <View style={styles.textInputBox}>
                  <TextInput
                    testID="dispatch-base-branch-input"
                    value={baseBranch}
                    onChangeText={setBaseBranch}
                    placeholder="main"
                    placeholderTextColor={colors.foregroundMuted}
                    style={styles.inputText}
                  />
                </View>

                <Text style={styles.fieldLabel}>Worktree Title (Optional)</Text>
                <View style={styles.textInputBox}>
                  <TextInput
                    testID="dispatch-worktree-title-input"
                    value={worktreeTitle}
                    onChangeText={setWorktreeTitle}
                    placeholder="Short descriptive title"
                    placeholderTextColor={colors.foregroundMuted}
                    style={styles.inputText}
                  />
                </View>
              </View>
            )}

            <View style={styles.controlGroup}>
              <Text style={styles.fieldLabel}>Agent Profile</Text>
              <View style={styles.chipRow}>
                <Pressable
                  testID="dispatch-profile-none"
                  accessibilityRole="button"
                  accessibilityState={{ selected: !selectedProfileId }}
                  onPress={() => setSelectedProfileId("")}
                  style={({ pressed }) => [
                    styles.chip,
                    !selectedProfileId && styles.chipActive,
                    pressed && { opacity: 0.8 },
                  ]}
                >
                  <Text style={[styles.chipText, !selectedProfileId && styles.chipTextActive]}>
                    Default
                  </Text>
                </Pressable>
                {(contextData?.profiles ?? []).map((profile) => {
                  const active = profile.id === selectedProfileId;
                  return (
                    <Pressable
                      key={profile.id}
                      testID={`dispatch-profile-${profile.id}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => setSelectedProfileId(profile.id)}
                      style={({ pressed }) => [
                        styles.chip,
                        active && styles.chipActive,
                        pressed && { opacity: 0.8 },
                      ]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {profile.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.controlGroup}>
              <Pressable
                testID="dispatch-overrides-toggle"
                accessibilityRole="button"
                accessibilityState={{ expanded: showOverrides }}
                onPress={() => setShowOverrides((prev) => !prev)}
                style={({ pressed }) => [styles.collapseButton, pressed && { opacity: 0.8 }]}
              >
                <Text style={styles.fieldLabel}>Override Provider / Model / Mode</Text>
                <Icon
                  name={showOverrides ? "ChevronDown" : "ChevronRight"}
                  size={14}
                  color={colors.foregroundMuted}
                />
              </Pressable>

              {showOverrides ? (
                <View style={styles.previewCard} testID="dispatch-overrides-panel">
                  <Text style={styles.fieldLabel}>Provider</Text>
                  <View style={styles.chipRow}>
                    <Pressable
                      testID="dispatch-provider-default"
                      accessibilityRole="button"
                      onPress={() => {
                        setOverrideProvider("");
                        setOverrideModel("");
                        setOverrideModeId("");
                      }}
                      style={({ pressed }) => [
                        styles.chip,
                        !overrideProvider && styles.chipActive,
                        pressed && { opacity: 0.8 },
                      ]}
                    >
                      <Text style={[styles.chipText, !overrideProvider && styles.chipTextActive]}>
                        Inherit
                      </Text>
                    </Pressable>
                    {providers.map((provider) => {
                      const active = overrideProvider === provider.provider;
                      return (
                        <Pressable
                          key={provider.provider}
                          testID={`dispatch-provider-${provider.provider}`}
                          accessibilityRole="button"
                          onPress={() => {
                            setOverrideProvider(provider.provider);
                            setOverrideModel("");
                            setOverrideModeId("");
                          }}
                          style={({ pressed }) => [
                            styles.chip,
                            active && styles.chipActive,
                            pressed && { opacity: 0.8 },
                          ]}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>
                            {provider.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  {modelsForProvider.length > 0 ? (
                    <>
                      <Text style={styles.fieldLabel}>Model</Text>
                      <View style={styles.chipRow}>
                        <Pressable
                          testID="dispatch-model-default"
                          accessibilityRole="button"
                          onPress={() => setOverrideModel("")}
                          style={({ pressed }) => [
                            styles.chip,
                            !overrideModel && styles.chipActive,
                            pressed && { opacity: 0.8 },
                          ]}
                        >
                          <Text style={[styles.chipText, !overrideModel && styles.chipTextActive]}>
                            Default
                          </Text>
                        </Pressable>
                        {modelsForProvider.map((m) => {
                          const active = overrideModel === m.id;
                          return (
                            <Pressable
                              key={m.id}
                              testID={`dispatch-model-${m.id}`}
                              accessibilityRole="button"
                              onPress={() => setOverrideModel(m.id)}
                              style={({ pressed }) => [
                                styles.chip,
                                active && styles.chipActive,
                                pressed && { opacity: 0.8 },
                              ]}
                            >
                              <Text style={[styles.chipText, active && styles.chipTextActive]}>
                                {m.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </>
                  ) : null}

                  {modesForProvider.length > 0 ? (
                    <>
                      <Text style={styles.fieldLabel}>Mode</Text>
                      <View style={styles.chipRow}>
                        <Pressable
                          testID="dispatch-mode-default"
                          accessibilityRole="button"
                          onPress={() => setOverrideModeId("")}
                          style={({ pressed }) => [
                            styles.chip,
                            !overrideModeId && styles.chipActive,
                            pressed && { opacity: 0.8 },
                          ]}
                        >
                          <Text style={[styles.chipText, !overrideModeId && styles.chipTextActive]}>
                            Default
                          </Text>
                        </Pressable>
                        {modesForProvider.map((m) => {
                          const active = overrideModeId === m.id;
                          return (
                            <Pressable
                              key={m.id}
                              testID={`dispatch-mode-${m.id}`}
                              accessibilityRole="button"
                              onPress={() => setOverrideModeId(m.id)}
                              style={({ pressed }) => [
                                styles.chip,
                                active && styles.chipActive,
                                pressed && { opacity: 0.8 },
                              ]}
                            >
                              <Text style={[styles.chipText, active && styles.chipTextActive]}>
                                {m.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </>
                  ) : null}
                </View>
              ) : null}
            </View>

            <View style={styles.controlGroup}>
              <Text style={styles.fieldLabel}>Dispatch Mode</Text>
              <View style={styles.chipRow}>
                <Pressable
                  testID="dispatch-mode-direct"
                  accessibilityRole="button"
                  accessibilityState={{ selected: dispatchExecutionMode === "direct" }}
                  onPress={() => setDispatchExecutionMode("direct")}
                  style={({ pressed }) => [
                    styles.chip,
                    dispatchExecutionMode === "direct" && styles.chipActive,
                    pressed && { opacity: 0.8 },
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      dispatchExecutionMode === "direct" && styles.chipTextActive,
                    ]}
                  >
                    Create Directly
                  </Text>
                </Pressable>
                <Pressable
                  testID="dispatch-mode-handoff"
                  accessibilityRole="button"
                  accessibilityState={{ selected: dispatchExecutionMode === "handoff" }}
                  onPress={() => setDispatchExecutionMode("handoff")}
                  style={({ pressed }) => [
                    styles.chip,
                    dispatchExecutionMode === "handoff" && styles.chipActive,
                    pressed && { opacity: 0.8 },
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      dispatchExecutionMode === "handoff" && styles.chipTextActive,
                    ]}
                  >
                    Delegate via Handoff
                  </Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.controlGroup}>
              <View style={styles.switchRow}>
                <Text style={styles.switchLabel}>Include my recent context</Text>
                <Switch
                  testID="dispatch-include-context-switch"
                  accessibilityLabel="Include my recent context"
                  value={dispatchIncludeContext}
                  onValueChange={setDispatchIncludeContext}
                />
              </View>
              <View style={styles.switchRow}>
                <Text style={styles.switchLabel}>Report back when done</Text>
                <Switch
                  testID="dispatch-report-back-switch"
                  accessibilityLabel="Report back when done"
                  value={dispatchReportBack}
                  onValueChange={setDispatchReportBack}
                />
              </View>
            </View>

            <View style={styles.controlGroup}>
              <Text style={styles.fieldLabel}>Task Prompt</Text>
              <View style={styles.textAreaBox}>
                <TextInput
                  testID="dispatch-prompt-input"
                  value={dispatchPrompt}
                  onChangeText={setDispatchPrompt}
                  placeholder="Describe the task for the dispatched agent"
                  placeholderTextColor={colors.foregroundMuted}
                  multiline
                  style={styles.inputText}
                />
              </View>
            </View>

            {dispatchExecutionMode === "handoff" ? (
              <View style={styles.controlGroup}>
                <Text style={styles.fieldLabel}>Live Preview</Text>
                <View style={styles.previewCard} testID="dispatch-handoff-preview">
                  <Text style={styles.previewText} selectable>
                    {dispatchHandoffPreviewText}
                  </Text>
                </View>
              </View>
            ) : null}

            {dispatchError ? (
              <View style={styles.errorBanner} testID="dispatch-error-banner">
                <Text style={styles.errorText}>{dispatchError}</Text>
              </View>
            ) : null}

            <View style={styles.actionRow}>
              <Pressable
                testID="dispatch-submit-button"
                accessibilityRole="button"
                accessibilityLabel={
                  dispatchExecutionMode === "direct" ? "Create Agent" : "Delegate Handoff"
                }
                disabled={isBusy}
                onPress={() => void handleSubmitDispatch()}
                style={({ pressed }) => [
                  styles.primaryButton,
                  isBusy && { opacity: 0.6 },
                  pressed && { opacity: 0.85 },
                ]}
              >
                <Text style={styles.primaryButtonText}>
                  {isBusy
                    ? "Dispatching…"
                    : dispatchExecutionMode === "direct"
                      ? "Create Agent"
                      : "Delegate Handoff"}
                </Text>
              </Pressable>

              {dispatchExecutionMode === "handoff" ? (
                <Pressable
                  testID="dispatch-insert-button"
                  accessibilityRole="button"
                  accessibilityLabel="Insert to Composer"
                  onPress={handleInsertDispatchHandoff}
                  style={({ pressed }) => [styles.secondaryButton, pressed && { opacity: 0.8 }]}
                >
                  <Icon name="CornerDownLeft" size={14} color={colors.foreground} />
                  <Text style={styles.secondaryButtonText}>Insert to Composer</Text>
                </Pressable>
              ) : null}
            </View>
          </ScrollView>
        </View>

        {renderRecentDispatches()}
      </View>
    );
  };

  return (
    <View style={styles.root} testID="agents-panel">
      <View style={styles.topBar}>
        <View style={styles.topRow}>
          <View style={styles.modeBar}>
            {(
              [
                { id: "review", label: "Review" },
                { id: "handoff", label: "Handoff" },
                { id: "dispatch", label: "Dispatch" },
              ] as const
            ).map((tab) => {
              const active = mode === tab.id;
              return (
                <Pressable
                  key={tab.id}
                  testID={`agents-mode-${tab.id}`}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    setMode(tab.id);
                    setCompactDetailOpen(false);
                  }}
                  style={({ pressed }) => [
                    styles.modeTab,
                    active && styles.modeTabActive,
                    pressed && { opacity: 0.8 },
                  ]}
                >
                  <Text style={[styles.modeTabText, active && styles.modeTabTextActive]}>
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Pressable
            testID="agents-refresh-button"
            accessibilityRole="button"
            accessibilityLabel="Refresh agents"
            onPress={handleRefresh}
            style={({ pressed }) => [styles.iconButton, pressed && { opacity: 0.75 }]}
          >
            <Icon name="RefreshCw" size={14} color={colors.foregroundMuted} />
          </Pressable>
        </View>

        <View style={styles.searchRow}>
          <View style={styles.searchBox}>
            <Icon name="Search" size={14} color={colors.foregroundMuted} />
            <TextInput
              testID="agents-search-input"
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search agents or workspaces"
              placeholderTextColor={colors.foregroundMuted}
              style={styles.searchInput}
            />
            {searchQuery ? (
              <Pressable
                testID="agents-search-clear"
                accessibilityRole="button"
                accessibilityLabel="Clear search"
                onPress={() => setSearchQuery("")}
                style={({ pressed }) => [styles.clearButton, pressed && { opacity: 0.75 }]}
              >
                <Icon name="X" size={12} color={colors.foregroundMuted} />
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>

      {mode === "dispatch" ? (
        renderDispatchPane()
      ) : (
        <View style={styles.bodySplit}>
          {!isCompact || !compactDetailOpen ? renderAgentListPane() : null}
          {!isCompact || compactDetailOpen
            ? mode === "review"
              ? renderReviewDetail()
              : renderHandoffDetail()
            : null}
        </View>
      )}
    </View>
  );
}
