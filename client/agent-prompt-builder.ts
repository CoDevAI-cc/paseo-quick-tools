import type {
  AgentDirectoryEntry,
  AgentProfileEntry,
  WorkspaceDirectoryEntry,
} from "../shared/contracts.js";

export interface BuildReviewPromptInput {
  mode: "snapshot" | "ref_only";
  agent: AgentDirectoryEntry;
  workspaceName?: string | null;
  snapshotText?: string | null;
  instruction?: string | null;
}

export interface BuildHandoffDirectMessageInput {
  message: string;
  sourceAgent?: AgentDirectoryEntry | null;
  sourceSnapshotText?: string | null;
  reportBack?: boolean;
}

export interface BuildHandoffNewWorktreeTarget {
  projectId: string;
  projectName?: string;
  branchName: string;
  baseBranch?: string;
  title?: string;
}

export interface BuildHandoffSkillPromptInput {
  hasHandoffSkill: boolean;
  targetKind: "existing_agent" | "existing_workspace" | "new_worktree";
  targetAgent?: AgentDirectoryEntry | null;
  targetWorkspace?: WorkspaceDirectoryEntry | null;
  newWorktree?: BuildHandoffNewWorktreeTarget | null;
  profile?: AgentProfileEntry | null;
  provider?: string | null;
  model?: string | null;
  modeId?: string | null;
  instruction: string;
  reportBack?: boolean;
  sourceAgentId?: string | null;
  sourceTitle?: string | null;
  sourceSnapshotText?: string | null;
}

export interface BuildDispatchInitialPromptInput {
  prompt: string;
  sourceAgent?: AgentDirectoryEntry | null;
  sourceSnapshotText?: string | null;
  reportBack?: boolean;
}

function formatAgentDescriptor(agent: AgentDirectoryEntry, workspaceName?: string | null): string {
  const displayName = agent.title?.trim() || agent.id;
  const parts = [
    `Agent: ${displayName} (${agent.id})`,
    workspaceName ? `Workspace: ${workspaceName}` : null,
    `Provider: ${agent.provider}${agent.model ? ` / ${agent.model}` : ""}`,
    `Status: ${agent.status}`,
    `CWD: ${agent.cwd}`,
  ].filter((part): part is string => Boolean(part));
  return parts.join("\n");
}

function formatSourceContextBlock(
  sourceAgent?: AgentDirectoryEntry | null,
  sourceSnapshotText?: string | null,
): string {
  const trimmedSnapshot = sourceSnapshotText?.trim();
  if (!trimmedSnapshot) return "";

  const label = sourceAgent
    ? `${sourceAgent.title?.trim() || sourceAgent.id} (${sourceAgent.id})`
    : "Source agent";

  return [`## Source Context (${label})`, trimmedSnapshot].join("\n");
}

export function buildReportBackFooter(sourceAgentId: string, sourceTitle?: string | null): string {
  const trimmedId = sourceAgentId.trim();
  if (!trimmedId) return "";

  const label = sourceTitle?.trim() ? `${sourceTitle.trim()} (${trimmedId})` : trimmedId;

  return [
    "---",
    `Report-back instruction (single turn only): When your task is complete, send one concise summary back to ${label} via send_agent_prompt (targetAgentId: "${trimmedId}").`,
    "Do not reply back again if the incoming message already contains a report-back footer or is itself a report-back response, to prevent A<->B reply loops.",
  ].join("\n");
}

export function buildReviewPrompt(input: BuildReviewPromptInput): string {
  const { mode, agent, workspaceName, snapshotText, instruction } = input;
  const trimmedInstruction = instruction?.trim() ?? "";
  const trimmedSnapshot = snapshotText?.trim() ?? "";
  const header = formatAgentDescriptor(agent, workspaceName);

  if (mode === "ref_only") {
    const sections = [
      "Review the referenced Paseo agent context:",
      header,
      `Reference: paseo://agent/${agent.id}`,
      trimmedSnapshot ? `Summary:\n${trimmedSnapshot}` : null,
      trimmedInstruction
        ? `Focus:\n${trimmedInstruction}`
        : "Focus:\nInspect the referenced agent's current state, recent changes, and potential risks or next steps.",
    ].filter((section): section is string => Boolean(section));
    return sections.join("\n\n");
  }

  const sections = [
    "Review this agent context snapshot:",
    header,
    trimmedSnapshot
      ? `Snapshot:\n${trimmedSnapshot}`
      : "Snapshot:\n(No recent conversation snapshot available.)",
    trimmedInstruction
      ? `Review instructions:\n${trimmedInstruction}`
      : "Review instructions:\nHighlight key findings, potential edge cases, risks, and recommended next steps.",
  ];
  return sections.join("\n\n");
}

export function buildHandoffDirectMessage(input: BuildHandoffDirectMessageInput): string {
  const { message, sourceAgent, sourceSnapshotText, reportBack } = input;
  const trimmedMessage = message.trim();
  const contextBlock = formatSourceContextBlock(sourceAgent, sourceSnapshotText);
  const footer =
    reportBack && sourceAgent?.id ? buildReportBackFooter(sourceAgent.id, sourceAgent.title) : "";

  return [contextBlock, trimmedMessage, footer].filter(Boolean).join("\n\n");
}

function buildTargetBindingLines(input: BuildHandoffSkillPromptInput): string[] {
  const {
    targetKind,
    targetAgent,
    targetWorkspace,
    newWorktree,
    profile,
    provider,
    model,
    modeId,
    reportBack,
    sourceAgentId,
  } = input;

  const lines: string[] = [`Target kind: ${targetKind}`];

  if (targetKind === "existing_agent") {
    const agentId = targetAgent?.id ?? "";
    const workspaceId = targetAgent?.workspaceId ?? targetWorkspace?.id ?? "";
    const agentLabel = targetAgent?.title?.trim() || agentId;
    if (agentLabel) lines.push(`Target agent: ${agentLabel}`);
    if (agentId) lines.push(`Target agentId: ${agentId}`);
    if (workspaceId) lines.push(`Target workspaceId: ${workspaceId}`);
    lines.push(
      "Delivery rule: Deliver directly to this existing agent using send_agent_prompt instead of creating a new agent.",
    );
  } else if (targetKind === "existing_workspace") {
    const workspaceId = targetWorkspace?.id ?? "";
    const workspaceLabel = targetWorkspace?.title?.trim() || targetWorkspace?.name || workspaceId;
    if (workspaceLabel) lines.push(`Target workspace: ${workspaceLabel}`);
    if (workspaceId) lines.push(`Target workspaceId: ${workspaceId}`);
    if (targetWorkspace?.branch) lines.push(`Workspace branch: ${targetWorkspace.branch}`);
  } else if (targetKind === "new_worktree" && newWorktree) {
    lines.push(`Target projectId: ${newWorktree.projectId}`);
    if (newWorktree.projectName) lines.push(`Target project: ${newWorktree.projectName}`);
    lines.push(`New worktree branchName: ${newWorktree.branchName}`);
    if (newWorktree.baseBranch?.trim()) {
      lines.push(`Base branch: ${newWorktree.baseBranch.trim()}`);
    }
    if (newWorktree.title?.trim()) {
      lines.push(`Worktree title: ${newWorktree.title.trim()}`);
    }
  }

  if (profile) {
    lines.push(`Profile: ${profile.name} (${profile.id})`);
  }
  const effectiveProvider = provider?.trim() || profile?.provider || "";
  if (effectiveProvider) {
    lines.push(`Provider: ${effectiveProvider}`);
  }
  const effectiveModel = model?.trim() || profile?.model || "";
  if (effectiveModel) {
    lines.push(`Model: ${effectiveModel}`);
  }
  const effectiveModeId = modeId?.trim() || profile?.modeId || "";
  if (effectiveModeId) {
    lines.push(`Mode: ${effectiveModeId}`);
  }
  if (reportBack && sourceAgentId?.trim()) {
    lines.push(`Report back to sourceAgentId: ${sourceAgentId.trim()}`);
  }

  return lines;
}

export function buildHandoffSkillPrompt(input: BuildHandoffSkillPromptInput): string {
  const {
    hasHandoffSkill,
    instruction,
    reportBack,
    sourceAgentId,
    sourceTitle,
    sourceSnapshotText,
  } = input;

  const trimmedInstruction = instruction.trim();
  const bindingLines = buildTargetBindingLines(input);
  const contextBlock = formatSourceContextBlock(null, sourceSnapshotText);
  const footer =
    reportBack && sourceAgentId?.trim() ? buildReportBackFooter(sourceAgentId, sourceTitle) : "";

  if (hasHandoffSkill) {
    const sections = [
      "/paseo-handoff",
      bindingLines.join("\n"),
      trimmedInstruction ? `Task:\n${trimmedInstruction}` : null,
      contextBlock || null,
      footer || null,
    ].filter((section): section is string => Boolean(section));
    return sections.join("\n\n");
  }

  const trimmedSnapshot = sourceSnapshotText?.trim() ?? "";
  const contextSection = trimmedSnapshot
    ? `## Context\n${trimmedSnapshot}`
    : "## Context\n(Summarize relevant background from the current session.)";

  const templateSections = [
    "Prepare and deliver a structured handoff briefing using the target details below.",
    `## Target Delivery\n${bindingLines.join("\n")}`,
    `## Task\n${trimmedInstruction || "(Describe the concrete goal and expected deliverable.)"}`,
    contextSection,
    "## Relevant files\n- (List key file paths and symbols)",
    "## Current state\n- (Describe what is currently implemented, running, or failing)",
    "## What was tried\n- (Summarize attempts, findings, or dead ends)",
    "## Decisions\n- (Record architecture or UX decisions already made)",
    "## Acceptance criteria\n- (List verifiable checks required before completion)",
    "## Constraints\n- (Specify boundaries, files not to modify, and safety rules)",
    footer || null,
  ].filter((section): section is string => Boolean(section));

  return templateSections.join("\n\n");
}

export function buildDispatchInitialPrompt(input: BuildDispatchInitialPromptInput): string {
  const { prompt, sourceAgent, sourceSnapshotText, reportBack } = input;
  const trimmedPrompt = prompt.trim();
  const contextBlock = formatSourceContextBlock(sourceAgent, sourceSnapshotText);
  const footer =
    reportBack && sourceAgent?.id ? buildReportBackFooter(sourceAgent.id, sourceAgent.title) : "";

  return [trimmedPrompt, contextBlock, footer].filter(Boolean).join("\n\n");
}
