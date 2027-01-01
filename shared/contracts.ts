import { defineAttachmentSource, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { definePermittedRpc } from "./rpc-permissions.js";

export const QuickPromptTriggerTypeSchema = z.enum(["fixed", "rule", "ephemeral"]);
export type QuickPromptTriggerType = z.infer<typeof QuickPromptTriggerTypeSchema>;

export const QuickPromptAgentStatusSchema = z.enum(["idle", "running", "error"]);
export type QuickPromptAgentStatus = z.infer<typeof QuickPromptAgentStatusSchema>;

export const QuickPromptRuleConditionSchema = z.object({
  keywords: z.array(z.string()).optional(),
  regex: z.string().optional(),
  agentStatuses: z.array(QuickPromptAgentStatusSchema).optional(),
  agentProfiles: z.array(z.string()).optional(),
});
export type QuickPromptRuleCondition = z.infer<typeof QuickPromptRuleConditionSchema>;

export const QUICK_PROMPT_COLORS = [
  "neutral",
  "sky",
  "emerald",
  "amber",
  "rose",
  "violet",
  "indigo",
] as const;
export type QuickPromptColor = (typeof QUICK_PROMPT_COLORS)[number];

// Keep synchronized with WORKSPACE_LABEL_COLORS in packages/protocol/src/workspace-labels.ts
export const WORKSPACE_LABEL_COLORS = [
  "violet",
  "sky",
  "emerald",
  "orange",
  "pink",
  "indigo",
  "teal",
  "red",
  "amber",
  "blue",
] as const;
export const WorkspaceLabelColorSchema = z.enum(WORKSPACE_LABEL_COLORS);
export type WorkspaceLabelColor = z.infer<typeof WorkspaceLabelColorSchema>;

export const DEFAULT_LOCAL_LABEL_COLOR: WorkspaceLabelColor = "sky";
export const DEFAULT_WORKTREE_LABEL_COLOR: WorkspaceLabelColor = "violet";

export const QuickPromptItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  content: z.string(),
  shortcut: z.string().optional(),
  icon: z.string().optional(),
  color: z.enum(QUICK_PROMPT_COLORS).optional(),
  triggerType: QuickPromptTriggerTypeSchema,
  ruleCondition: QuickPromptRuleConditionSchema.optional(),
  enabled: z.boolean(),
  builtIn: z.boolean().optional(),
  ephemeral: z.boolean().optional(),
  createdAt: z.number(),
  order: z.number(),
  targetModelId: z.string().optional(),
});
export type QuickPromptItem = z.infer<typeof QuickPromptItemSchema>;

export const GlobalQuickPromptsRecordSchema = z.object({
  version: z.literal(1).optional(),
  items: z.array(QuickPromptItemSchema),
});
export type GlobalQuickPromptsRecord = z.infer<typeof GlobalQuickPromptsRecordSchema>;

export const ProjectQuickPromptsRecordSchema = z.object({
  version: z.literal(1).optional(),
  projectId: z.string(),
  items: z.array(QuickPromptItemSchema),
  disabledGlobalIds: z.array(z.string()),
  order: z.array(z.string()).optional(),
});
export type ProjectQuickPromptsRecord = z.infer<typeof ProjectQuickPromptsRecordSchema>;

export const DEFAULT_QUICK_PROMPT_ITEMS: readonly QuickPromptItem[] = [
  {
    id: "builtin-continue",
    label: "Continue",
    content: "Please continue to the next step.",
    shortcut: "continue",
    icon: "Rocket",
    color: "sky",
    triggerType: "fixed",
    enabled: true,
    builtIn: true,
    createdAt: 1,
    order: 0,
  },
  {
    id: "builtin-review",
    label: "Review",
    content:
      "Please review my recent code changes for potential edge cases, type safety, and performance issues.",
    shortcut: "review",
    icon: "Eye",
    color: "violet",
    triggerType: "fixed",
    enabled: true,
    builtIn: true,
    createdAt: 2,
    order: 1,
  },
  {
    id: "builtin-fix",
    label: "Fix Error",
    content:
      "Please analyze the error message above, identify the root cause, fix the issues, and re-run verification.",
    shortcut: "fix",
    icon: "Bug",
    color: "amber",
    triggerType: "rule",
    ruleCondition: {
      keywords: ["error", "exception", "failed", "failure", "报错", "失败"],
    },
    enabled: true,
    builtIn: true,
    createdAt: 3,
    order: 2,
  },
  {
    id: "builtin-test",
    label: "Run Tests",
    content: "Please run the relevant unit tests and ensure they all pass.",
    shortcut: "test",
    icon: "FlaskConical",
    color: "emerald",
    triggerType: "rule",
    ruleCondition: {
      keywords: ["test", "vitest", "jest", "spec", "测试"],
    },
    enabled: true,
    builtIn: true,
    createdAt: 4,
    order: 3,
  },
  {
    id: "builtin-approve",
    label: "Proceed",
    content: "Confirmed, please proceed with the proposed plan.",
    shortcut: "yes",
    icon: "CheckCircle2",
    color: "emerald",
    triggerType: "rule",
    ruleCondition: {
      keywords: ["(y/n)", "proceed?", "approve", "confirm", "确认", "是否继续", "请选择"],
    },
    enabled: true,
    builtIn: true,
    createdAt: 5,
    order: 4,
  },
];

export const quickPromptsGlobalGetRpc = definePermittedRpc({
  name: "quick_tools.prompts.global.get.request",
  permissions: ["daemon.read", "workspace.read"],
  input: z.object({}).optional().default({}),
  output: z.object({
    items: z.array(QuickPromptItemSchema),
  }),
});

export const quickPromptsGlobalSetRpc = definePermittedRpc({
  name: "quick_tools.prompts.global.set.request",
  permissions: ["daemon.manage"],
  input: z.object({
    items: z.array(QuickPromptItemSchema),
  }),
  output: z.object({
    items: z.array(QuickPromptItemSchema),
    success: z.boolean(),
  }),
});

export const quickPromptsProjectGetRpc = definePermittedRpc({
  name: "quick_tools.prompts.project.get.request",
  permissions: ["workspace.read"],
  input: z.object({
    projectId: z.string(),
  }),
  output: z.object({
    projectId: z.string(),
    items: z.array(QuickPromptItemSchema),
    disabledGlobalIds: z.array(z.string()),
    order: z.array(z.string()).optional(),
  }),
});

export const quickPromptsProjectSetRpc = definePermittedRpc({
  name: "quick_tools.prompts.project.set.request",
  permissions: ["workspace.write"],
  input: z.object({
    projectId: z.string(),
    items: z.array(QuickPromptItemSchema).optional(),
    disabledGlobalIds: z.array(z.string()).optional(),
    order: z.array(z.string()).optional(),
  }),
  output: z.object({
    projectId: z.string(),
    items: z.array(QuickPromptItemSchema),
    disabledGlobalIds: z.array(z.string()),
    order: z.array(z.string()).optional(),
    success: z.boolean(),
  }),
});

export const quickPromptsWorkspaceLabelsSyncRpc = definePermittedRpc({
  name: "quick_tools.workspace_labels.sync.request",
  permissions: ["workspace.write"],
  input: z
    .object({
      force: z.boolean().optional(),
      syncColor: z.boolean().optional(),
      localLabelColor: WorkspaceLabelColorSchema.optional(),
      worktreeLabelColor: WorkspaceLabelColorSchema.optional(),
    })
    .optional()
    .default({}),
  output: z.object({
    tagged: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
  }),
});

export const SkillSourceKindSchema = z.enum(["project", "repo", "personal", "admin", "plugin"]);
export type SkillSourceKind = z.infer<typeof SkillSourceKindSchema>;

export const SkillSourceSchema = z.object({
  kind: SkillSourceKindSchema,
  label: z.string(),
  dir: z.string(),
});
export type SkillSource = z.infer<typeof SkillSourceSchema>;

export const SkillEntrySchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  source: SkillSourceSchema,
  path: z.string(),
  userInvocable: z.boolean(),
  status: z.enum(["discovered"]),
});
export type SkillEntry = z.infer<typeof SkillEntrySchema>;

export const ReportedSkillSchema = z.object({
  name: z.string(),
  description: z.string(),
  argumentHint: z.string(),
});
export type ReportedSkill = z.infer<typeof ReportedSkillSchema>;

export const ReportedSkillsSchema = z.object({
  available: z.boolean(),
  error: z.string().nullable(),
  skills: z.array(ReportedSkillSchema),
  commands: z.array(ReportedSkillSchema),
});
export type ReportedSkills = z.infer<typeof ReportedSkillsSchema>;

export const quickToolsSkillsListRpc = definePermittedRpc({
  name: "quick_tools.skills.list.request",
  permissions: ["workspace.read"],
  input: z.object({
    agentId: z.string(),
  }),
  output: z.object({
    provider: z.string(),
    scanned: z.boolean(),
    cwd: z.string().nullable(),
    skills: z.array(SkillEntrySchema),
    reported: ReportedSkillsSchema,
  }),
});

export const quickToolsSkillsReadRpc = definePermittedRpc({
  name: "quick_tools.skills.read.request",
  permissions: ["workspace.read"],
  input: z.object({
    agentId: z.string(),
    skillId: z.string(),
  }),
  output: z.object({
    name: z.string(),
    description: z.string(),
    path: z.string(),
    body: z.string(),
  }),
});

export const AgentSnapshotTierSchema = z.enum(["brief", "compact", "detailed", "ref_only"]);
export type AgentSnapshotTier = z.infer<typeof AgentSnapshotTierSchema>;

export const AgentTurnBehaviorSchema = z.enum(["queue", "steer", "interrupt"]);
export type AgentTurnBehavior = z.infer<typeof AgentTurnBehaviorSchema>;

export const AgentDirectoryEntrySchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  provider: z.string(),
  model: z.string().nullable(),
  status: z.string(),
  workspaceId: z.string().nullable(),
  cwd: z.string(),
  updatedAt: z.string(),
  lastActivityAt: z.string().nullable(),
});
export type AgentDirectoryEntry = z.infer<typeof AgentDirectoryEntrySchema>;

export const WorkspaceDirectoryEntrySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  projectDisplayName: z.string(),
  name: z.string(),
  title: z.string().nullable(),
  kind: z.string(),
  directory: z.string().nullable(),
  branch: z.string().nullable(),
  labels: z.array(z.string()),
  status: z.string(),
});
export type WorkspaceDirectoryEntry = z.infer<typeof WorkspaceDirectoryEntrySchema>;

export const ProjectDirectoryEntrySchema = z.object({
  id: z.string(),
  displayName: z.string(),
  rootPath: z.string(),
  kind: z.string(),
});
export type ProjectDirectoryEntry = z.infer<typeof ProjectDirectoryEntrySchema>;

export const AgentProfileEntrySchema = z.object({
  id: z.string(),
  name: z.string(),
  provider: z.string(),
  model: z.string().nullable(),
  modeId: z.string().nullable(),
  thinkingOptionId: z.string().nullable(),
  notes: z.string().nullable(),
});
export type AgentProfileEntry = z.infer<typeof AgentProfileEntrySchema>;

export const ProviderSummaryEntrySchema = z.object({
  provider: z.string(),
  label: z.string(),
  status: z.string(),
  models: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
    }),
  ),
  modes: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
    }),
  ),
  defaultModeId: z.string().nullable(),
});
export type ProviderSummaryEntry = z.infer<typeof ProviderSummaryEntrySchema>;

export const AgentAttachmentItemSchema = z.object({
  id: z.string(),
  identifier: z.string(),
  title: z.string(),
  subtitle: z.string().optional(),
  url: z.url(),
  text: z.string(),
  resourceType: z.string(),
});
export type AgentAttachmentItem = z.infer<typeof AgentAttachmentItemSchema>;

export const quickToolsAgentsContextListRpc = definePermittedRpc({
  name: "quick_tools.agents.context.list.request",
  permissions: ["workspace.read"],
  input: z
    .object({
      sourceAgentId: z.string().optional(),
      sourceWorkspaceId: z.string().optional(),
    })
    .optional()
    .default({}),
  output: z.object({
    sourceAgentId: z.string().nullable(),
    sourceWorkspaceId: z.string().nullable(),
    hasHandoffSkill: z.boolean(),
    workspaces: z.array(WorkspaceDirectoryEntrySchema),
    agents: z.array(AgentDirectoryEntrySchema),
    projects: z.array(ProjectDirectoryEntrySchema),
    profiles: z.array(AgentProfileEntrySchema),
    providers: z.array(ProviderSummaryEntrySchema),
  }),
});

export const quickToolsAgentsSnapshotGetRpc = definePermittedRpc({
  name: "quick_tools.agents.snapshot.get.request",
  permissions: ["workspace.read"],
  input: z.object({
    agentId: z.string(),
    tier: AgentSnapshotTierSchema.optional(),
  }),
  output: z.object({
    agent: AgentDirectoryEntrySchema,
    workspaceName: z.string().nullable(),
    tier: AgentSnapshotTierSchema,
    text: z.string(),
    summary: z.object({
      turnsIncluded: z.number().int().nonnegative(),
      charCount: z.number().int().nonnegative(),
      truncated: z.boolean(),
      lastAssistantPreview: z.string().nullable(),
    }),
  }),
});

export const quickToolsAgentsAttachmentSearchRpc = definePermittedRpc({
  name: "quick_tools.agents.attachment.search.request",
  permissions: ["workspace.read"],
  input: z.object({
    query: z.string(),
    workspaceId: z.string().optional(),
    agentId: z.string().optional(),
  }),
  output: z.object({
    items: z.array(AgentAttachmentItemSchema),
  }),
});

export const quickToolsAgentsMessageSendRpc = definePermittedRpc({
  name: "quick_tools.agents.message.send.request",
  permissions: ["workspace.write"],
  input: z.object({
    targetAgentId: z.string(),
    sourceAgentId: z.string().optional(),
    message: z.string(),
    activeTurnBehavior: AgentTurnBehaviorSchema.optional(),
    includeSourceSnapshot: z.boolean().optional(),
    sourceSnapshotTier: AgentSnapshotTierSchema.optional(),
    reportBack: z.boolean().optional(),
  }),
  output: z.object({
    success: z.boolean(),
    targetAgentId: z.string(),
    deliveredTextLength: z.number().int().nonnegative(),
    appliedBehavior: AgentTurnBehaviorSchema.nullable(),
  }),
});

export const quickToolsAgentsDispatchCreateRpc = definePermittedRpc({
  name: "quick_tools.agents.dispatch.create.request",
  permissions: ["workspace.write"],
  input: z.object({
    workspaceTarget: z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("existing"),
        workspaceId: z.string(),
      }),
      z.object({
        kind: z.literal("new_worktree"),
        projectId: z.string(),
        branchName: z.string(),
        baseBranch: z.string().optional(),
        title: z.string().optional(),
      }),
    ]),
    profileId: z.string().optional(),
    provider: z.string().optional(),
    model: z.string().optional(),
    modeId: z.string().optional(),
    thinkingOptionId: z.string().optional(),
    title: z.string().optional(),
    prompt: z.string(),
    sourceAgentId: z.string().optional(),
    includeSourceSnapshot: z.boolean().optional(),
    sourceSnapshotTier: AgentSnapshotTierSchema.optional(),
    reportBack: z.boolean().optional(),
  }),
  output: z.object({
    success: z.boolean(),
    workspaceId: z.string().nullable(),
    createdWorkspace: z.boolean(),
    agentId: z.string().nullable(),
    title: z.string().nullable(),
    error: z.string().nullable(),
  }),
});

export const quickToolsAgentAttachmentSource = defineAttachmentSource({
  id: "quick-tools-agents",
  title: "Agent",
  icon: "Bot",
  pickerTitle: "Attach Agent Context",
  searchPlaceholder: "Search agents by title, workspace, or ID",
  search: quickToolsAgentsAttachmentSearchRpc,
});

export type QuickPromptsGlobalGetInput = z.infer<typeof quickPromptsGlobalGetRpc.input>;
export type QuickPromptsGlobalGetOutput = z.infer<typeof quickPromptsGlobalGetRpc.output>;
export type QuickPromptsGlobalSetInput = z.infer<typeof quickPromptsGlobalSetRpc.input>;
export type QuickPromptsGlobalSetOutput = z.infer<typeof quickPromptsGlobalSetRpc.output>;
export type QuickPromptsProjectGetInput = z.infer<typeof quickPromptsProjectGetRpc.input>;
export type QuickPromptsProjectGetOutput = z.infer<typeof quickPromptsProjectGetRpc.output>;
export type QuickPromptsProjectSetInput = z.infer<typeof quickPromptsProjectSetRpc.input>;
export type QuickPromptsProjectSetOutput = z.infer<typeof quickPromptsProjectSetRpc.output>;
export type QuickPromptsWorkspaceLabelsSyncInput = z.infer<
  typeof quickPromptsWorkspaceLabelsSyncRpc.input
>;
export type QuickPromptsWorkspaceLabelsSyncOutput = z.infer<
  typeof quickPromptsWorkspaceLabelsSyncRpc.output
>;
export type QuickToolsSkillsListInput = z.infer<typeof quickToolsSkillsListRpc.input>;
export type QuickToolsSkillsListOutput = z.infer<typeof quickToolsSkillsListRpc.output>;
export type QuickToolsSkillsReadInput = z.infer<typeof quickToolsSkillsReadRpc.input>;
export type QuickToolsSkillsReadOutput = z.infer<typeof quickToolsSkillsReadRpc.output>;
export type QuickToolsAgentsContextListInput = z.infer<typeof quickToolsAgentsContextListRpc.input>;
export type QuickToolsAgentsContextListOutput = z.infer<
  typeof quickToolsAgentsContextListRpc.output
>;
export type QuickToolsAgentsSnapshotGetInput = z.infer<typeof quickToolsAgentsSnapshotGetRpc.input>;
export type QuickToolsAgentsSnapshotGetOutput = z.infer<
  typeof quickToolsAgentsSnapshotGetRpc.output
>;
export type QuickToolsAgentsAttachmentSearchInput = z.infer<
  typeof quickToolsAgentsAttachmentSearchRpc.input
>;
export type QuickToolsAgentsAttachmentSearchOutput = z.infer<
  typeof quickToolsAgentsAttachmentSearchRpc.output
>;
export type QuickToolsAgentsMessageSendInput = z.infer<typeof quickToolsAgentsMessageSendRpc.input>;
export type QuickToolsAgentsMessageSendOutput = z.infer<
  typeof quickToolsAgentsMessageSendRpc.output
>;
export type QuickToolsAgentsDispatchCreateInput = z.infer<
  typeof quickToolsAgentsDispatchCreateRpc.input
>;
export type QuickToolsAgentsDispatchCreateOutput = z.infer<
  typeof quickToolsAgentsDispatchCreateRpc.output
>;

export const quickPromptsSettings = defineSettings({
  id: "quick-tools",
  scope: "host",
  version: 1,
  schema: z.object({
    aiSuggestions: z.boolean().catch(true).default(true),
    autoLabelWorkspaces: z.boolean().catch(true).default(true),
    localLabelColor:
      WorkspaceLabelColorSchema.catch(DEFAULT_LOCAL_LABEL_COLOR).default(DEFAULT_LOCAL_LABEL_COLOR),
    worktreeLabelColor: WorkspaceLabelColorSchema.catch(DEFAULT_WORKTREE_LABEL_COLOR).default(
      DEFAULT_WORKTREE_LABEL_COLOR,
    ),
    enableSkills: z.boolean().catch(true).default(true),
    showBuiltInCommands: z.boolean().catch(true).default(true),
    enableAgents: z.boolean().catch(true).default(true),
    insertSlashPrompts: z.boolean().catch(false).default(false),
    tapSkillRowToInsert: z.boolean().catch(false).default(false),
  }),
});
