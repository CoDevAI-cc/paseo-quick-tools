import React, { memo, useCallback, useMemo, useState, useEffect } from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import type { PluginButtonContentProps } from "@getpaseo/plugin/client";
import {
  useAgent,
  useWorkspace,
  usePaseo,
  useSettings,
  useComposers,
} from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useEffectiveQuickPrompts } from "./use-quick-prompts.js";
import { resolveActiveAgentProfileIds } from "./quick-prompt-resolver.js";
import { executeQuickPrompt } from "./prompt-executor.js";
import { PROMPT_COLOR_PALETTE } from "./color-palette.js";
import { SkillBrowser } from "./skill-browser.js";
import { toggleSkillPin } from "./skill-pin.js";
import { countSkillEntries, useSkillsQuery } from "./use-skills.js";
import {
  quickPromptsSettings,
  type QuickPromptItem,
  type QuickPromptAgentStatus,
} from "../shared/contracts.js";

export type QuickToolsPopoverProps = PluginButtonContentProps & {
  workspaceId: string;
  agentId: string;
  onOpenSettings?: () => void;
  onOpenSkillsPanel?: () => void;
};

export type QuickPromptsPopoverProps = QuickToolsPopoverProps;

type PopoverTab = "prompts" | "skills";

function normalizeAgentStatus(status?: string): QuickPromptAgentStatus {
  if (status === "running") return "running";
  if (status === "error") return "error";
  return "idle";
}

function renderChipIcon(
  item: QuickPromptItem,
  isDynamic: boolean,
  textColor: string,
  badgeDotStyle: object,
) {
  if (item.icon) {
    return <Icon name={item.icon} size={12} color={textColor} />;
  }
  if (isDynamic) {
    return <View style={badgeDotStyle} />;
  }
  return null;
}

export const QuickToolsPopover = memo(function QuickToolsPopover({
  workspaceId,
  agentId,
  theme,
  layout,
  close,
  onOpenSettings,
  onOpenSkillsPanel,
}: QuickToolsPopoverProps) {
  const paseo = usePaseo();
  const composers = useComposers({ agentId });
  const activeComposer = composers[0] ?? null;
  const toast = useToast();

  const workspace = useWorkspace(workspaceId, (ws) => ({
    projectId: ws.projectId,
  }));
  const projectId = workspace?.projectId ?? null;

  const agent = useAgent(agentId, (a) => ({
    status: a.status,
    labels: a.labels,
  }));

  const [lastAssistantText, setLastAssistantText] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<PopoverTab>("prompts");

  // Background passive timeline observation without blocking UI mount
  useEffect(() => {
    if (!agentId || !paseo?.agents) return;
    let active = true;

    try {
      const ref = paseo.agents.ref(agentId);
      ref.timeline
        .refetch({ direction: "tail", limit: 10 })
        .then((page) => {
          if (!active || !page?.entries) return;
          for (let i = page.entries.length - 1; i >= 0; i--) {
            const entry = page.entries[i];
            if (entry?.item && entry.item.type === "assistant_message") {
              const text = entry.item.text?.trim();
              if (text) {
                setLastAssistantText(text);
                return;
              }
            }
          }
        })
        .catch(() => {});
    } catch {
      // Ignored
    }

    return () => {
      active = false;
    };
  }, [agentId, paseo]);

  const activeProfileIds = useMemo(
    () => resolveActiveAgentProfileIds(agent?.labels),
    [agent?.labels],
  );

  const settings = useSettings(quickPromptsSettings);
  const aiSuggestions = settings.status === "ready" ? settings.values.aiSuggestions : true;
  const enableSkills = settings.status === "ready" ? (settings.values.enableSkills ?? true) : true;
  const showBuiltInCommands =
    settings.status === "ready" ? (settings.values.showBuiltInCommands ?? true) : true;

  // Silently prefetch skills as soon as popover mounts
  const skillsQuery = useSkillsQuery(agentId, enableSkills);
  const skillCount = skillsQuery.data
    ? countSkillEntries(skillsQuery.data, showBuiltInCommands)
    : null;

  const effectiveTab: PopoverTab = enableSkills ? activeTab : "prompts";

  const { effectiveItems, globalItems, isLoading, setGlobalItems } = useEffectiveQuickPrompts({
    projectId,
    lastAssistantText,
    agentStatus: normalizeAgentStatus(agent?.status),
    agentProfileId: activeProfileIds,
    disableEphemeral: !aiSuggestions,
  });

  const handleSelectPrompt = useCallback(
    async (item: QuickPromptItem) => {
      close();
      await executeQuickPrompt({
        item,
        agentId,
        paseo,
        composer: activeComposer,
        onToastError: (msg) => toast.error(msg),
      });
    },
    [activeComposer, agentId, close, paseo, toast],
  );

  const handleTogglePin = useCallback(
    (skillName: string) =>
      toggleSkillPin({
        skillName,
        globalItems,
        setGlobalItems,
        toast,
      }),
    [globalItems, setGlobalItems, toast],
  );

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          width: layout.compact ? "100%" : 320,
          backgroundColor: layout.compact ? "transparent" : (theme.colors.surface0 ?? "#111"),
          padding: 8,
          gap: 8,
        },
        header: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          paddingHorizontal: 2,
        },
        headerTitle: {
          fontSize: 12,
          fontWeight: "600",
          color: theme.colors.foregroundMuted,
        },
        tabBar: {
          flexDirection: "row",
          alignItems: "center",
          gap: 2,
          padding: 2,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
        },
        tabButton: {
          height: 24,
          paddingHorizontal: 10,
          borderRadius: 4,
          alignItems: "center",
          justifyContent: "center",
        },
        tabButtonActive: {
          backgroundColor: theme.colors.surface2,
        },
        tabText: {
          fontSize: 12,
          fontWeight: "500",
          color: theme.colors.foregroundMuted,
          fontVariant: ["tabular-nums"],
        },
        tabTextActive: {
          fontWeight: "600",
          color: theme.colors.foreground,
        },
        headerActions: {
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
        },
        headerIconButton: {
          width: 24,
          height: 24,
          borderRadius: 4,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "transparent",
        },
        sectionTitle: {
          fontSize: 11,
          fontWeight: "600",
          color: theme.colors.foregroundMuted,
          paddingHorizontal: 2,
        },
        grid: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 6,
        },
        card: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          width: "48.8%",
          height: 32,
          paddingHorizontal: 8,
          borderRadius: 6,
          backgroundColor: theme.colors.surface1,
          borderWidth: 1,
          borderColor: theme.colors.border,
        },
        cardFullWidth: {
          width: "100%",
        },
        cardDynamic: {
          borderColor: theme.colors.accent,
        },
        labelRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          flexShrink: 1,
          minWidth: 0,
        },
        badgeDot: {
          width: 4,
          height: 4,
          borderRadius: 2,
          backgroundColor: theme.colors.accent,
        },
        cardText: {
          fontSize: 12,
          fontWeight: "500",
          color: theme.colors.foreground,
        },
        cardTextDynamic: {
          color: theme.colors.foreground,
        },
        shortcutTag: {
          fontSize: 10,
          fontWeight: "500",
          color: theme.colors.foregroundMuted,
          opacity: 0.75,
          marginLeft: 4,
        },
        emptyContainer: {
          paddingVertical: 12,
          paddingHorizontal: 12,
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
        },
        emptyText: {
          fontSize: 12,
          color: theme.colors.foregroundMuted,
        },
        emptyConfigButton: {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          height: 28,
          paddingHorizontal: 12,
          borderRadius: 6,
          backgroundColor: theme.colors.surface2,
          borderWidth: 1,
          borderColor: theme.colors.border,
        },
        emptyConfigText: {
          fontSize: 12,
          fontWeight: "500",
          color: theme.colors.foreground,
        },
      }),
    [theme, layout.compact],
  );

  const isOdd = effectiveItems.length % 2 === 1;

  const renderBody = () => {
    if (effectiveTab === "skills") {
      return (
        <SkillBrowser
          frame="popover"
          agentId={agentId}
          showBuiltInCommands={showBuiltInCommands}
          activeComposer={activeComposer}
          globalItems={globalItems}
          onTogglePin={handleTogglePin}
          onInvoked={close}
          onInserted={close}
          theme={theme}
          layout={layout}
        />
      );
    }

    if (effectiveItems.length === 0 && !isLoading) {
      return (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyText}>No quick prompts</Text>
          {onOpenSettings ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Configure Quick Tools"
              onPress={() => {
                onOpenSettings();
                close();
              }}
              style={styles.emptyConfigButton}
            >
              <Icon name="Settings" size={12} color={theme.colors.foreground} />
              <Text style={styles.emptyConfigText}>Configure Prompts</Text>
            </Pressable>
          ) : null}
        </View>
      );
    }

    return (
      <>
        {!enableSkills ? <Text style={styles.sectionTitle}>Quick Prompts</Text> : null}
        <View style={styles.grid}>
          {effectiveItems.map((item, index) => {
            const isLastOdd = isOdd && index === effectiveItems.length - 1;
            const isDynamic = item.triggerType === "ephemeral" || item.triggerType === "rule";
            const colorConfig =
              item.color && PROMPT_COLOR_PALETTE[item.color]
                ? PROMPT_COLOR_PALETTE[item.color]
                : null;
            const hasCustomTint = colorConfig && colorConfig.tint !== "transparent";
            const textColor = colorConfig ? colorConfig.text : theme.colors.foreground;

            return (
              <Pressable
                key={`btn-${item.id}`}
                testID={`quick-prompt-chip-${item.id}`}
                style={({ pressed }) => [
                  styles.card,
                  isLastOdd && styles.cardFullWidth,
                  isDynamic && styles.cardDynamic,
                  hasCustomTint && {
                    backgroundColor: colorConfig.tint,
                    borderColor: colorConfig.border,
                  },
                  pressed && { opacity: 0.7, transform: [{ scale: 0.98 }] },
                ]}
                accessibilityRole="button"
                accessibilityLabel={item.label}
                onPress={() => handleSelectPrompt(item)}
              >
                <View style={styles.labelRow}>
                  {renderChipIcon(item, isDynamic, textColor, styles.badgeDot)}
                  <Text
                    style={[
                      styles.cardText,
                      colorConfig ? { color: textColor } : isDynamic && styles.cardTextDynamic,
                    ]}
                    numberOfLines={1}
                  >
                    {item.label}
                  </Text>
                </View>

                {item.shortcut ? (
                  <Text
                    style={[
                      styles.shortcutTag,
                      colorConfig ? { color: textColor, opacity: 0.8 } : undefined,
                    ]}
                    numberOfLines={1}
                  >
                    /{`${item.shortcut}`}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        {enableSkills ? (
          <View style={styles.tabBar}>
            <Pressable
              testID="quick-tools-tab-prompts"
              accessibilityRole="tab"
              accessibilityState={{ selected: effectiveTab === "prompts" }}
              onPress={() => setActiveTab("prompts")}
              style={({ pressed }) => [
                styles.tabButton,
                effectiveTab === "prompts" && styles.tabButtonActive,
                pressed && { opacity: 0.75 },
              ]}
            >
              <Text style={[styles.tabText, effectiveTab === "prompts" && styles.tabTextActive]}>
                Prompts
              </Text>
            </Pressable>
            <Pressable
              testID="quick-tools-tab-skills"
              accessibilityRole="tab"
              accessibilityState={{ selected: effectiveTab === "skills" }}
              onPress={() => setActiveTab("skills")}
              style={({ pressed }) => [
                styles.tabButton,
                effectiveTab === "skills" && styles.tabButtonActive,
                pressed && { opacity: 0.75 },
              ]}
            >
              <Text style={[styles.tabText, effectiveTab === "skills" && styles.tabTextActive]}>
                {skillCount !== null ? `Skills · ${skillCount}` : "Skills"}
              </Text>
            </Pressable>
          </View>
        ) : (
          <Text style={styles.headerTitle}>Quick Tools</Text>
        )}

        <View style={styles.headerActions}>
          {enableSkills && effectiveTab === "skills" && onOpenSkillsPanel ? (
            <Pressable
              testID="quick-tools-open-skills-tab"
              style={({ pressed }) => [
                styles.headerIconButton,
                pressed && { opacity: 0.6, backgroundColor: theme.colors.surface2 },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Open skills tab"
              onPress={() => {
                onOpenSkillsPanel();
                close();
              }}
            >
              <Icon name="Maximize2" size={13} color={theme.colors.foregroundMuted} />
            </Pressable>
          ) : null}

          {onOpenSettings ? (
            <Pressable
              testID="quick-tools-settings-trigger"
              style={({ pressed }) => [
                styles.headerIconButton,
                pressed && { opacity: 0.6, backgroundColor: theme.colors.surface2 },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Configure Quick Tools"
              onPress={() => {
                onOpenSettings();
                close();
              }}
            >
              <Icon name="Settings" size={13} color={theme.colors.foregroundMuted} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {renderBody()}
    </View>
  );
});

export const QuickPromptsPopover = QuickToolsPopover;
