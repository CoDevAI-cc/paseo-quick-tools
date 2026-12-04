import React from "react";
import { Icon, notifyPreviewNavigation, previewStore } from "./host.js";
import { QuickToolsPopover } from "../client/popover.js";
import { QuickPromptsModal } from "../client/modal.js";
import { QuickPromptsSettingsScreen } from "../client/settings-screen.js";
import { SkillsPanel } from "../client/skills-panel.js";
import { AgentsPanel } from "../client/agents-panel.js";
import type { PluginTheme } from "@getpaseo/plugin";
import type { QuickPromptItem } from "../shared/contracts.js";

export const THEME: PluginTheme = {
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
};

function item(
  partial: Partial<QuickPromptItem> & Pick<QuickPromptItem, "id" | "label">,
): QuickPromptItem {
  return {
    content: partial.label,
    triggerType: "fixed",
    enabled: true,
    createdAt: 1,
    order: 0,
    ...partial,
  };
}

export const FICTIONAL_ITEMS: QuickPromptItem[] = [
  item({
    id: "builtin-continue",
    label: "Continue",
    content: "Please continue to the next step.",
    shortcut: "continue",
    icon: "Rocket",
    color: "sky",
    builtIn: true,
    order: 0,
  }),
  item({
    id: "builtin-review",
    label: "Review",
    content:
      "Please review my recent code changes for potential edge cases, type safety, and performance issues.",
    shortcut: "review",
    icon: "Eye",
    color: "violet",
    builtIn: true,
    order: 1,
  }),
  item({
    id: "builtin-fix",
    label: "Fix Error",
    content:
      "Please analyze the error message above, identify the root cause, fix the issues, and re-run verification.",
    shortcut: "fix",
    icon: "Bug",
    color: "amber",
    triggerType: "rule",
    ruleCondition: { keywords: ["error", "exception", "failed", "报错", "失败"] },
    builtIn: true,
    order: 2,
  }),
  item({
    id: "builtin-test",
    label: "Run Tests",
    content: "Please run the relevant unit tests and ensure they all pass.",
    shortcut: "test",
    icon: "FlaskConical",
    color: "emerald",
    triggerType: "rule",
    ruleCondition: { keywords: ["test", "vitest", "jest", "spec", "测试"] },
    builtIn: true,
    order: 3,
  }),
  item({
    id: "builtin-approve",
    label: "Proceed",
    content: "Confirmed, please proceed with the proposed plan.",
    shortcut: "yes",
    icon: "CheckCircle2",
    color: "emerald",
    triggerType: "rule",
    ruleCondition: { keywords: ["(y/n)", "proceed?", "approve", "confirm", "确认", "是否继续"] },
    builtIn: true,
    order: 4,
  }),
  item({
    id: "custom-summary",
    label: "Summarize PR",
    content:
      "Summarize the changes in this pull request: intent, affected modules, and risk notes for reviewers.",
    shortcut: "summary",
    icon: "GitPullRequest",
    color: "indigo",
    targetModelId: "glm-4.7-air",
    createdAt: 6,
    order: 5,
  }),
  item({
    id: "custom-commit",
    label: "Commit Message",
    content:
      "Write a concise conventional commit message for the staged changes, with a short body explaining why.",
    shortcut: "commit",
    icon: "Terminal",
    color: "rose",
    triggerType: "rule",
    ruleCondition: { keywords: ["commit message", "提交信息"] },
    createdAt: 7,
    order: 6,
  }),
];

function WorkspaceRow({
  name,
  branch,
  kind,
  active,
}: {
  name: string;
  branch: string;
  kind: "Local" | "WT";
  active?: boolean;
}) {
  const tint = kind === "WT" ? "#241f33" : "#17262e";
  const border = kind === "WT" ? "#5f4b8e" : "#2b5d74";
  const text = kind === "WT" ? "#a392d5" : "#6aa6ce";
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "9px 12px",
        borderRadius: 8,
        background: active ? "#232733" : "transparent",
        borderLeft: active ? "2px solid #6c9ef8" : "2px solid transparent",
      }}
    >
      <span
        style={{
          fontSize: 12,
          fontWeight: 600,
          color: "#c8cdd8",
          flex: 1,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {name}
      </span>
      <span
        style={{
          fontSize: 10,
          fontWeight: 600,
          padding: "2px 6px",
          borderRadius: 4,
          background: tint,
          border: `1px solid ${border}`,
          color: text,
        }}
      >
        {kind}
      </span>
      <span
        style={{
          fontSize: 11,
          color: "#78808f",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          maxWidth: 110,
        }}
      >
        {branch}
      </span>
    </div>
  );
}

export function PopoverScene() {
  previewStore.globalItems = FICTIONAL_ITEMS;
  return (
    <div style={{ display: "flex", flex: 1, minHeight: 0, background: "#0f1115" }}>
      <div
        style={{
          width: 260,
          borderRight: "1px solid #22252d",
          padding: "14px 10px",
          display: "flex",
          flexDirection: "column",
          gap: 2,
        }}
      >
        <div
          style={{
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: 0.6,
            textTransform: "uppercase",
            color: "#6f7684",
            padding: "0 12px 10px",
          }}
        >
          Workspaces
        </div>
        <WorkspaceRow name="acme-storefront" branch="main" kind="Local" />
        <WorkspaceRow name="checkout-flow" branch="feat/checkout-flow" kind="WT" active />
        <WorkspaceRow name="docs-refresh" branch="docs/getting-started" kind="WT" />
        <WorkspaceRow name="payments-spike" branch="spike/webhooks" kind="Local" />
        <WorkspaceRow name="infra-tuning" branch="chogori/cache" kind="Local" />
      </div>

      <div style={{ flex: 1, display: "flex", flexDirection: "column", padding: "30px 36px" }}>
        <div style={{ marginBottom: 14, display: "flex", alignItems: "center", gap: 10 }}>
          <span
            style={{
              fontSize: 10,
              fontWeight: 600,
              padding: "2px 7px",
              borderRadius: 4,
              background: "#241f33",
              border: "1px solid #5f4b8e",
              color: "#a392d5",
            }}
          >
            WT
          </span>
          <span style={{ fontSize: 13, fontWeight: 600, color: "#c8cdd8" }}>checkout-flow</span>
          <span style={{ fontSize: 12, color: "#78808f" }}>
            feat/checkout-flow · glm-4.7 · idle
          </span>
        </div>

        <div
          style={{
            maxWidth: 620,
            alignSelf: "flex-start",
            background: "#1b1e25",
            border: "1px solid #2e323c",
            borderRadius: 12,
            padding: "12px 16px",
            marginBottom: 20,
          }}
        >
          <div
            style={{
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: 0.5,
              textTransform: "uppercase",
              color: "#6f7684",
              marginBottom: 6,
            }}
          >
            GLM-4.7 · Assistant
          </div>
          <div style={{ fontSize: 12.5, lineHeight: 1.55, color: "#c8cdd8" }}>
            I analyzed the checkout flow and prepared the fix: 3 files updated, 1 migration added,
            the checkout error handled, and every test passes locally. Proceed with applying these
            changes to the database? (y/n)
          </div>
        </div>

        <div
          style={{
            position: "relative",
            background: "#17181d",
            border: "1px solid #2e323c",
            borderRadius: 14,
            padding: 14,
            maxWidth: 720,
          }}
        >
          <div style={{ fontSize: 13, color: "#5d6472", paddingBottom: 26 }}>
            Plan, build, and ship — ask anything about this workspace…
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 5,
                height: 26,
                padding: "0 10px",
                borderRadius: 999,
                border: "1px solid #3b5dd8",
                background: "rgba(108,158,248,.14)",
                position: "relative",
              }}
            >
              <Icon name="Sparkles" size={12} color="#8fb0fa" />
              <span style={{ fontSize: 11, fontWeight: 600, color: "#8fb0fa" }}>Quick Tools</span>
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 5,
                height: 26,
                padding: "0 10px",
                borderRadius: 999,
                border: "1px solid #2e323c",
              }}
            >
              <span style={{ fontSize: 11, color: "#8a91a0" }}>glm-4.7</span>
            </div>
          </div>

          <div style={{ position: "absolute", left: 0, top: "calc(100% + 10px)" }}>
            <div
              style={{
                background: "#17181d",
                border: "1px solid #2e323c",
                borderRadius: 10,
                boxShadow: "0 18px 48px rgba(0,0,0,.5)",
              }}
            >
              <QuickToolsPopover
                context="agent"
                workspaceId="ws-checkout-flow"
                agentId="agent-checkout-flow"
                theme={THEME}
                host={{ id: "mac-studio-01", label: "mac-studio-01" }}
                layout={{ compact: false, platform: "web" }}
                close={() => {}}
                onOpenSettings={() => {}}
                onOpenSkillsPanel={() => {}}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ManagerScene() {
  return (
    <div style={{ flex: 1, minHeight: 0, background: "#0f1115" }}>
      <QuickPromptsModal
        visible
        onClose={() => {}}
        globalItems={FICTIONAL_ITEMS}
        onSaveGlobalItems={async () => {}}
        onResetGlobalDefaults={async () => {}}
        theme={THEME}
      />
    </div>
  );
}

export function SettingsScene() {
  previewStore.globalItems = FICTIONAL_ITEMS;
  return (
    <div
      style={{
        flex: 1,
        background: "#0f1115",
        display: "flex",
        justifyContent: "center",
        paddingTop: 24,
        paddingBottom: 28,
        fontFamily: "system-ui, -apple-system, sans-serif",
      }}
    >
      <div style={{ width: 520 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 20 }}>
          <Icon name="Settings" size={16} color="#8fb0fa" />
          <span style={{ fontSize: 16, fontWeight: 700, color: "#e6e9ef" }}>Quick Tools</span>
          <span style={{ fontSize: 12, color: "#78808f" }}>Settings → Plugins → Quick Tools</span>
        </div>
        <QuickPromptsSettingsScreen
          theme={THEME}
          host={{ id: "mac-studio-01", label: "mac-studio-01" }}
          layout={{ compact: false, platform: "web" }}
        />
      </div>
    </div>
  );
}

export function SkillsScene() {
  previewStore.globalItems = FICTIONAL_ITEMS;
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        flex: 1,
        minHeight: 0,
        background: "#0f1115",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "12px 20px",
          borderBottom: "1px solid #22252d",
          background: "#13151b",
        }}
      >
        <Icon name="Sparkles" size={14} color="#8fb0fa" />
        <span style={{ fontSize: 13, fontWeight: 600, color: "#e6e9ef" }}>Skills</span>
        <span style={{ fontSize: 12, color: "#78808f" }}>
          acme-storefront · checkout-flow · feat/checkout-flow
        </span>
      </div>
      <div style={{ flex: 1, display: "flex", minHeight: 0 }}>
        <SkillsPanel
          context="agent"
          workspaceId="ws-checkout-flow"
          agentId="agent-checkout-flow"
          params={{ agentId: "agent-checkout-flow" }}
          revision={1}
          tab={{
            setModified: () => {},
            state: undefined,
            setState: () => {},
          }}
          theme={THEME}
          host={{ id: "mac-studio-01", label: "mac-studio-01" }}
          layout={{ compact: false, platform: "web" }}
          navigation={{
            openAgent: () => {},
            openWorkspace: () => {},
          }}
        />
      </div>
    </div>
  );
}

export function AgentsScene() {
  previewStore.globalItems = FICTIONAL_ITEMS;
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        flex: 1,
        minHeight: 0,
        background: "#0f1115",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "12px 20px",
          borderBottom: "1px solid #22252d",
          background: "#13151b",
        }}
      >
        <Icon name="Bot" size={14} color="#8fb0fa" />
        <span style={{ fontSize: 13, fontWeight: 600, color: "#e6e9ef" }}>Agents Hub</span>
        <span style={{ fontSize: 12, color: "#78808f" }}>
          acme-storefront · checkout-flow · feat/checkout-flow
        </span>
      </div>
      <div style={{ flex: 1, display: "flex", minHeight: 0 }}>
        <AgentsPanel
          context="agent"
          workspaceId="ws-checkout-flow"
          agentId="agent-checkout-flow"
          params={{ agentId: "agent-checkout-flow" }}
          revision={1}
          tab={{
            setModified: () => {},
            state: undefined,
            setState: () => {},
          }}
          theme={THEME}
          host={{ id: "mac-studio-01", label: "mac-studio-01" }}
          layout={{ compact: false, platform: "web" }}
          navigation={{
            openAgent: ({ agentId }) => notifyPreviewNavigation(`Open agent: ${agentId}`),
            openWorkspace: ({ workspaceId }) =>
              notifyPreviewNavigation(`Open workspace: ${workspaceId}`),
          }}
        />
      </div>
    </div>
  );
}

export const SCENES: Record<string, () => React.ReactElement> = {
  popover: PopoverScene,
  skills: SkillsScene,
  agents: AgentsScene,
  manager: ManagerScene,
  settings: SettingsScene,
};
