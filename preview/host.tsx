import React, { useEffect, useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";

/**
 * Dev-only mock of the Paseo plugin host (`@getpaseo/plugin/client` and
 * `@getpaseo/plugin/client/ui`). Bundled in place of the real host modules by
 * `preview/build.mjs` so the real plugin components can render standalone with
 * fictional data. Never imported by plugin runtime code.
 */

type Listener = () => void;
const toastListeners = new Set<Listener>();
const toastLog: Array<{ id: number; kind: "info" | "error"; message: string }> = [];
let toastSeq = 0;

function emitToast(kind: "info" | "error", message: string) {
  toastLog.push({ id: ++toastSeq, kind, message });
  for (const listener of toastListeners) listener();
}

export function useToast() {
  return {
    show: (message: string) => emitToast("info", message),
    error: (message: string) => emitToast("error", message),
  };
}

export function ToastHost() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick((t) => t + 1);
    toastListeners.add(listener);
    return () => {
      toastListeners.delete(listener);
    };
  }, []);
  const recent = toastLog.slice(-3);
  return (
    <div
      style={{
        position: "fixed",
        left: 0,
        right: 0,
        bottom: 28,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 8,
        pointerEvents: "none",
      }}
    >
      {recent.map((t) => (
        <div
          key={t.id}
          style={{
            background: t.kind === "error" ? "#3a1d20" : "#1d2733",
            border: `1px solid ${t.kind === "error" ? "#e5484d" : "#2e323c"}`,
            color: "#e6e9ef",
            borderRadius: 8,
            padding: "8px 14px",
            fontSize: 13,
            boxShadow: "0 6px 24px rgba(0,0,0,.45)",
          }}
        >
          {t.message}
        </div>
      ))}
    </div>
  );
}

export const previewStore = {
  globalItems: [] as Array<Record<string, unknown>>,
};

const mockPaseo = {
  agents: {
    ref: () => ({
      send: async (text: string) => {
        emitToast("info", `Sent: ${text}`);
      },
      timeline: {
        refetch: async () => ({
          entries: [
            {
              item: {
                type: "assistant_message",
                text: "I analyzed the checkout flow and prepared the fix: 3 files updated, 1 migration added, the checkout error handled, and every test passes locally. Proceed with applying these changes to the database? (y/n)",
              },
            },
          ],
        }),
      },
    }),
  },
};

export function usePaseo() {
  return mockPaseo;
}

export function useComposers() {
  return [
    {
      context: "agent",
      prompt: "",
      setModel: async () => true,
      setPrompt: () => {},
      insertText: () => {},
      focus: async () => {},
    },
  ];
}

export function useComposer() {
  return {
    context: "draft",
    prompt: "",
    setModel: async () => true,
    setPrompt: () => {},
    insertText: () => {},
    focus: async () => {},
  };
}

const mockWorkspace = {
  projectId: "proj-acme-storefront",
  kind: "worktree",
  branch: "feat/checkout-flow",
  directory: "~/Projects/acme-storefront/.worktrees/checkout-flow",
};

export function useWorkspace(_id: string, selector: (ws: unknown) => unknown) {
  return selector(mockWorkspace);
}

const mockAgent = {
  status: "idle",
  provider: "zai",
  model: "glm-4.7",
  cwd: "~/Projects/acme-storefront",
  currentModeId: "code",
  thinkingOptionId: null,
  labels: { profileId: "code-review" },
};

export function useAgent(_id: string, selector: (a: unknown) => unknown) {
  return selector(mockAgent);
}

const mockSettingsValues = {
  aiSuggestions: true,
  enableSkills: true,
  showBuiltInCommands: true,
  enableAgents: true,
  autoLabelWorkspaces: true,
  localLabelColor: "sky",
  worktreeLabelColor: "violet",
};

export function useSettings(_schema: unknown) {
  return {
    status: "ready" as const,
    values: { ...mockSettingsValues },
    saving: false,
    saveError: null,
    revision: 1,
    save: async () => true,
  };
}

const FICTIONAL_SKILLS = [
  {
    id: "proj-release-check",
    name: "release-check",
    description:
      "Run pre-release checks across acme-storefront workspaces and verify build artifacts.",
    source: {
      kind: "project",
      label: "Project",
      dir: "~/Projects/acme-storefront/.agents/skills",
    },
    path: "~/Projects/acme-storefront/.agents/skills/release-check/SKILL.md",
    userInvocable: true,
    status: "discovered",
    body: "1. Run typecheck and unit tests across checkout-flow.\n2. Verify bundle outputs and changelog entries.\n3. Report any failing gates before tagging.",
  },
  {
    id: "personal-diff-review",
    name: "diff-review",
    description: "Audit staged diff for security regressions, type safety, and edge-case coverage.",
    source: {
      kind: "personal",
      label: "Personal",
      dir: "~/.agents/skills",
    },
    path: "~/.agents/skills/diff-review/SKILL.md",
    userInvocable: true,
    status: "discovered",
    body: "Inspect the current branch diff against main.\nHighlight correctness risks, missing tests, and unintended API changes.",
  },
  {
    id: "plugin-checkout-guard",
    name: "checkout-guard",
    description: "Background convention check for idempotency keys on payment mutations.",
    source: {
      kind: "plugin",
      label: "Plugin",
      dir: "~/.paseo/plugins/acme-payments/skills",
    },
    path: "~/.paseo/plugins/acme-payments/skills/checkout-guard/SKILL.md",
    userInvocable: false,
    status: "discovered",
    body: "Automatically verify that payment intent handlers enforce an idempotency key header.",
  },
];

const FICTIONAL_AGENTS_CONTEXT = {
  sourceAgentId: "agent-checkout-flow",
  sourceWorkspaceId: "ws-checkout-flow",
  hasHandoffSkill: true,
  workspaces: [
    {
      id: "ws-checkout-flow",
      projectId: "proj-acme-storefront",
      projectDisplayName: "acme-storefront",
      name: "checkout-flow",
      title: "checkout-flow",
      kind: "worktree",
      directory: "~/Projects/acme-storefront/.worktrees/checkout-flow",
      branch: "feat/checkout-flow",
      labels: ["WT"],
      status: "done",
    },
    {
      id: "ws-acme-main",
      projectId: "proj-acme-storefront",
      projectDisplayName: "acme-storefront",
      name: "acme-storefront",
      title: "acme-storefront (main)",
      kind: "local_checkout",
      directory: "~/Projects/acme-storefront",
      branch: "main",
      labels: ["Local"],
      status: "done",
    },
    {
      id: "ws-payments-spike",
      projectId: "proj-acme-payments",
      projectDisplayName: "acme-payments",
      name: "payments-spike",
      title: "payments-spike",
      kind: "worktree",
      directory: "~/Projects/acme-payments/.worktrees/webhooks",
      branch: "spike/webhooks",
      labels: ["WT"],
      status: "running",
    },
  ],
  agents: [
    {
      id: "agent-checkout-flow",
      title: "Checkout Flow Fix",
      provider: "zai",
      model: "glm-4.7",
      status: "idle",
      workspaceId: "ws-checkout-flow",
      cwd: "~/Projects/acme-storefront/.worktrees/checkout-flow",
      updatedAt: "2026-12-04T09:40:00.000Z",
      lastActivityAt: "2026-12-04T09:40:00.000Z",
    },
    {
      id: "agent-checkout-tests",
      title: "Checkout Test Runner",
      provider: "claude",
      model: "claude-sonnet-4-5",
      status: "running",
      workspaceId: "ws-checkout-flow",
      cwd: "~/Projects/acme-storefront/.worktrees/checkout-flow",
      updatedAt: "2026-12-04T09:45:00.000Z",
      lastActivityAt: "2026-12-04T09:45:00.000Z",
    },
    {
      id: "agent-payments-webhook",
      title: "Webhook Idempotency Audit",
      provider: "codex",
      model: "gpt-5.3-codex",
      status: "idle",
      workspaceId: "ws-payments-spike",
      cwd: "~/Projects/acme-payments/.worktrees/webhooks",
      updatedAt: "2026-12-04T09:30:00.000Z",
      lastActivityAt: "2026-12-04T09:30:00.000Z",
    },
  ],
  projects: [
    {
      id: "proj-acme-storefront",
      displayName: "acme-storefront",
      rootPath: "~/Projects/acme-storefront",
      kind: "git",
    },
    {
      id: "proj-acme-payments",
      displayName: "acme-payments",
      rootPath: "~/Projects/acme-payments",
      kind: "git",
    },
  ],
  profiles: [
    {
      id: "code-review",
      name: "Code Reviewer",
      provider: "claude",
      model: "claude-sonnet-4-5",
      modeId: "plan",
      thinkingOptionId: null,
      notes: "Read-only code review profile",
    },
    {
      id: "implementer",
      name: "Implementer",
      provider: "codex",
      model: "gpt-5.3-codex",
      modeId: "code",
      thinkingOptionId: null,
      notes: "Full edit and test execution profile",
    },
  ],
  providers: [
    {
      provider: "claude",
      label: "Claude",
      status: "ready",
      models: [
        { id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5" },
        { id: "claude-opus-4-1", label: "Claude Opus 4.1" },
      ],
      modes: [
        { id: "code", label: "Code" },
        { id: "plan", label: "Plan" },
      ],
      defaultModeId: "code",
    },
    {
      provider: "codex",
      label: "Codex",
      status: "ready",
      models: [{ id: "gpt-5.3-codex", label: "GPT-5.3 Codex" }],
      modes: [{ id: "code", label: "Code" }],
      defaultModeId: "code",
    },
  ],
};

let previewDispatchSeq = 1;

export function notifyPreviewNavigation(message: string) {
  emitToast("info", message);
}

export function useRpc(contract: { name: string }) {
  return async (input: Record<string, unknown> = {}) => {
    switch (contract.name) {
      case "quick_tools.prompts.global.get.request":
        return { items: previewStore.globalItems };
      case "quick_tools.prompts.global.set.request":
        previewStore.globalItems = [...(input.items as Array<Record<string, unknown>>)];
        return { items: previewStore.globalItems, success: true };
      case "quick_tools.prompts.project.get.request":
        return {
          projectId: input.projectId ?? "proj-acme-storefront",
          items: [],
          disabledGlobalIds: [],
          order: [],
        };
      case "quick_tools.prompts.project.set.request":
        return { success: true };
      case "quick_tools.workspace_labels.sync.request":
        return { tagged: 12, skipped: 3 };
      case "quick_tools.skills.list.request":
        return {
          provider: "zai",
          scanned: true,
          cwd: "~/Projects/acme-storefront/.worktrees/checkout-flow",
          skills: FICTIONAL_SKILLS.map(({ body: _body, ...entry }) => entry),
          reported: {
            available: true,
            error: null,
            skills: [
              {
                name: "simplify",
                description: "Review changed code for reuse, quality, and efficiency.",
                argumentHint: "[focus]",
              },
            ],
            commands: [
              {
                name: "compact",
                description: "Compact conversation context while preserving key decisions.",
                argumentHint: "[instructions]",
              },
            ],
          },
        };
      case "quick_tools.skills.read.request": {
        const found = FICTIONAL_SKILLS.find((skill) => skill.id === input.skillId);
        if (!found) {
          throw new Error(`Unknown preview skill: ${String(input.skillId)}`);
        }
        return {
          name: found.name,
          description: found.description,
          path: found.path,
          body: found.body,
        };
      }
      case "quick_tools.agents.context.list.request":
        return FICTIONAL_AGENTS_CONTEXT;
      case "quick_tools.agents.snapshot.get.request": {
        const targetAgent =
          FICTIONAL_AGENTS_CONTEXT.agents.find((a) => a.id === input.agentId) ??
          FICTIONAL_AGENTS_CONTEXT.agents[1];
        const tier = String(input.tier ?? "compact");
        const ws = FICTIONAL_AGENTS_CONTEXT.workspaces.find(
          (w) => w.id === targetAgent.workspaceId,
        );
        const text =
          tier === "ref_only"
            ? `Agent ${targetAgent.title ?? targetAgent.id} (${targetAgent.id}) in ${ws?.name ?? "workspace"}`
            : `[User] Verify retry handling and idempotency checks.\n[Assistant] Updated 4 test specs in checkout-flow (${tier} snapshot). All 18 assertions pass.`;
        return {
          agent: targetAgent,
          workspaceName: ws?.name ?? null,
          tier,
          text,
          summary: {
            turnsIncluded: tier === "ref_only" ? 0 : 4,
            charCount: text.length,
            truncated: false,
            lastAssistantPreview: "Updated 4 test specs in checkout-flow.",
          },
        };
      }
      case "quick_tools.agents.attachment.search.request": {
        const query = String(input.query ?? "").toLowerCase();
        const items = FICTIONAL_AGENTS_CONTEXT.agents
          .filter((a) => !query || `${a.title ?? ""} ${a.id}`.toLowerCase().includes(query))
          .map((a) => {
            const ws = FICTIONAL_AGENTS_CONTEXT.workspaces.find((w) => w.id === a.workspaceId);
            const wsName = ws?.name ?? a.id.slice(0, 6);
            const statusTag = a.status === "running" ? "run" : a.status;
            return {
              id: a.id,
              identifier: a.workspaceId === "ws-checkout-flow" ? `★ ${wsName}` : wsName,
              title: `[${statusTag}] ${a.title ?? a.provider}`,
              subtitle: `${wsName} · ${a.provider} · ${a.status}`,
              url: `paseo://agent/${a.id}`,
              text: `Agent ${a.title ?? a.id} (${a.id})`,
              resourceType: "agent",
            };
          });
        return { items };
      }
      case "quick_tools.agents.message.send.request": {
        const msg = String(input.message ?? "");
        const behavior = String(input.activeTurnBehavior ?? "queue");
        emitToast("info", `Dispatched message (${behavior}) to ${String(input.targetAgentId)}`);
        return {
          success: true,
          targetAgentId: String(input.targetAgentId),
          deliveredTextLength: msg.length,
          appliedBehavior: behavior,
        };
      }
      case "quick_tools.agents.dispatch.create.request": {
        const target =
          (input.workspaceTarget as { kind?: string; workspaceId?: string; branchName?: string }) ??
          {};
        const createdId = `agent-preview-${previewDispatchSeq++}`;
        const wsId =
          target.kind === "existing"
            ? String(target.workspaceId ?? "ws-acme-main")
            : `ws-wt-${previewDispatchSeq}`;
        return {
          success: true,
          workspaceId: wsId,
          createdWorkspace: target.kind === "new_worktree",
          agentId: createdId,
          title: String(input.title || target.branchName || "Dispatched Agent"),
          error: null,
        };
      }
      default:
        throw new Error(`Unexpected preview RPC: ${contract.name}`);
    }
  };
}

export async function copyText(value: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  throw new Error("Clipboard unavailable");
}

const ICON_PATHS: Record<string, string> = {
  Copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  GitBranch:
    '<line x1="6" x2="6" y1="3" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
  Settings:
    '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.24a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.24a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.24a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.24a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  Tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r="1"/>',
  Rocket:
    '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
  Zap: '<path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>',
  Bug: '<circle cx="12" cy="13" r="5"/><path d="M12 8V5.5"/><path d="M9 5h6"/><path d="M7 11H4"/><path d="M7 15H4.5"/><path d="M17 11h3"/><path d="M17 15h2.5"/>',
  FlaskConical:
    '<path d="M10 2v7.5L4.5 19a1.5 1.5 0 0 0 1.3 2.2h12.4a1.5 1.5 0 0 0 1.3-2.2L14 9.5V2"/><path d="M8.5 2h7"/><path d="M7 16h10"/>',
  Eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
  Sparkles:
    '<path d="M12 3l1.9 5.2a2 2 0 0 0 1.2 1.2L20.3 11.3a2 2 0 0 1 0 3.4l-5.2 1.9a2 2 0 0 0-1.2 1.2L12 21l-1.9-5.2a2 2 0 0 0-1.2-1.2L3.7 12.7a2 2 0 0 1 0-3.4l5.2-1.9a2 2 0 0 0 1.2-1.2z"/>',
  Wrench:
    '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  Play: '<path d="M5 3l14 9-14 9V3z"/>',
  CheckCircle2: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="M22 4L12 14.01l-3-3"/>',
  GitPullRequest:
    '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><line x1="6" x2="6" y1="9" y2="21"/>',
  Terminal: '<path d="M4 17l6-6-6-6"/><line x1="12" x2="20" y1="19" y2="19"/>',
  FileSearch:
    '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><circle cx="11.5" cy="14.5" r="2.5"/><path d="M13.3 16.3L15 18"/>',
  X: '<path d="M18 6L6 18"/><path d="M6 6l12 12"/>',
  Plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  Pencil: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  Trash2:
    '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
  ChevronDown: '<path d="M6 9l6 6 6-6"/>',
  Pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  CornerDownLeft: '<polyline points="9 10 4 15 9 20"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/>',
  Maximize2:
    '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" x2="14" y1="3" y2="10"/><line x1="3" x2="10" y1="21" y2="14"/>',
  ArrowLeft: '<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
  Search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  Bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  RefreshCw:
    '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  ArrowRightLeft:
    '<path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/>',
  ChevronRight: '<path d="m9 18 6-6-6-6"/>',
  Check: '<path d="M20 6 9 17l-5-5"/>',
  ExternalLink:
    '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
};

export function Icon({
  name,
  size = 14,
  color = "#e6e9ef",
}: {
  name: string;
  size?: number;
  color?: string;
}) {
  const paths = ICON_PATHS[name] ?? ICON_PATHS.Sparkles;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0, display: "block" }}
      dangerouslySetInnerHTML={{ __html: paths }}
    />
  );
}

function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return style.reduce<Record<string, unknown>>(
      (acc, entry) => Object.assign(acc, flattenStyle(entry)),
      {},
    );
  }
  if (typeof style === "object") return style as Record<string, unknown>;
  return {};
}

export function Modal({
  title,
  open,
  onOpenChange,
  children,
}: {
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(6,8,12,.62)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 50,
      }}
    >
      <div
        style={{
          background: "#17181d",
          border: "1px solid #2e323c",
          borderRadius: 14,
          boxShadow: "0 24px 80px rgba(0,0,0,.55)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "12px 16px",
            borderBottom: "1px solid #2e323c",
          }}
        >
          <span style={{ color: "#e6e9ef", fontSize: 14, fontWeight: 600 }}>{title}</span>
          <button
            onClick={() => onOpenChange(false)}
            aria-label="Close"
            style={{
              background: "transparent",
              border: "none",
              color: "#8a91a0",
              cursor: "pointer",
              display: "flex",
              padding: 4,
            }}
          >
            <Icon name="X" size={16} color="#8a91a0" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

Modal.Content = function ModalContent({
  style,
  scrollable,
  children,
}: {
  style?: unknown;
  scrollable?: boolean;
  children: React.ReactNode;
}) {
  const flat = flattenStyle(style);
  return (
    <div
      style={{
        ...(flat as React.CSSProperties),
        overflowY: scrollable ? "auto" : undefined,
        maxHeight: scrollable ? 560 : undefined,
      }}
    >
      {children}
    </div>
  );
};

export function ScrollView({
  style,
  contentContainerStyle,
  children,
}: {
  style?: unknown;
  contentContainerStyle?: unknown;
  children: React.ReactNode;
}) {
  const flat = flattenStyle(style);
  const contentFlat = flattenStyle(contentContainerStyle);
  return (
    <div style={{ ...(flat as React.CSSProperties), overflowY: "auto" }}>
      <div style={contentFlat as React.CSSProperties}>{children}</div>
    </div>
  );
}

export function TextInput({
  style,
  value,
  onChangeText,
  placeholder,
  multiline,
  testID,
}: {
  style?: unknown;
  value?: string;
  onChangeText?: (text: string) => void;
  placeholder?: string;
  placeholderTextColor?: string;
  multiline?: boolean;
  testID?: string;
}) {
  const flat = flattenStyle(style) as React.CSSProperties;
  const shared: React.CSSProperties = {
    ...flat,
    background: "transparent",
    color: flat.color ?? "#e6e9ef",
    border: "none",
    outline: "none",
    font: "inherit",
    padding: 0,
    resize: "none",
  };
  if (multiline) {
    return (
      <textarea
        data-testid={testID}
        style={{ ...shared, minHeight: 64 }}
        value={value ?? ""}
        placeholder={placeholder}
        onChange={(e) => onChangeText?.(e.target.value)}
      />
    );
  }
  return (
    <input
      data-testid={testID}
      style={shared}
      value={value ?? ""}
      placeholder={placeholder}
      onChange={(e) => onChangeText?.(e.target.value)}
    />
  );
}

export function SettingsSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ marginBottom: 24 }}>
      <Text
        style={{
          fontSize: 11,
          fontWeight: "700",
          letterSpacing: 0.6,
          textTransform: "uppercase",
          color: "#8a91a0",
          marginBottom: 8,
        }}
      >
        {title}
      </Text>
      {children}
    </View>
  );
}

export function SettingsCard({ children }: { children: React.ReactNode }) {
  return (
    <View
      style={{
        borderRadius: 10,
        borderWidth: 1,
        borderColor: "#2e323c",
        backgroundColor: "#1b1e25",
        padding: 4,
      }}
    >
      {children}
    </View>
  );
}

function settingRowStyle() {
  return {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "space-between" as const,
    gap: 16,
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#262a33",
  };
}

export function SettingsSwitch({
  label,
  hint,
  value,
  disabled,
  onValueChange,
}: {
  label: string;
  hint?: string;
  value: boolean;
  disabled?: boolean;
  onValueChange: (enabled: boolean) => void;
}) {
  return (
    <View style={settingRowStyle()}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 13, fontWeight: "500", color: "#e6e9ef" }}>{label}</Text>
        {hint ? <Text style={{ fontSize: 12, color: "#8a91a0", marginTop: 2 }}>{hint}</Text> : null}
      </View>
      <Switch value={value} disabled={disabled} onValueChange={onValueChange} />
    </View>
  );
}

export function SettingsSelect({
  label,
  hint,
  value,
  options,
  disabled,
  onValueChange,
}: {
  label: string;
  hint?: string;
  value: string;
  options: readonly { label: string; value: string }[];
  disabled?: boolean;
  onValueChange: (value: string) => void;
}) {
  return (
    <View style={settingRowStyle()}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 13, fontWeight: "500", color: "#e6e9ef" }}>{label}</Text>
        {hint ? <Text style={{ fontSize: 12, color: "#8a91a0", marginTop: 2 }}>{hint}</Text> : null}
      </View>
      <select
        disabled={disabled}
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        style={{
          background: "#262a33",
          color: "#e6e9ef",
          border: "1px solid #2e323c",
          borderRadius: 6,
          fontSize: 12,
          padding: "5px 8px",
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </View>
  );
}

export function SettingsAction({
  label,
  hint,
  actionLabel,
  disabled,
  onPress,
}: {
  label: string;
  hint?: string;
  actionLabel: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <View style={[settingRowStyle(), { borderBottomWidth: 0 }]}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 13, fontWeight: "500", color: "#e6e9ef" }}>{label}</Text>
        {hint ? <Text style={{ fontSize: 12, color: "#8a91a0", marginTop: 2 }}>{hint}</Text> : null}
      </View>
      <Pressable
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => ({
          backgroundColor: pressed ? "#333a48" : "#262a33",
          borderWidth: 1,
          borderColor: "#2e323c",
          borderRadius: 6,
          paddingHorizontal: 12,
          paddingVertical: 5,
          opacity: disabled ? 0.5 : 1,
        })}
      >
        <Text style={{ fontSize: 12, fontWeight: "500", color: "#e6e9ef" }}>{actionLabel}</Text>
      </Pressable>
    </View>
  );
}
