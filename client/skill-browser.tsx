import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { usePaseo, type PluginComposer, type PluginHostProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput, copyText, useToast } from "@getpaseo/plugin/client/ui";
import type { PluginTheme } from "@getpaseo/plugin";
import type {
  QuickPromptItem,
  ReportedSkill,
  SkillEntry,
  SkillSourceKind,
} from "../shared/contracts.js";
import { isSkillPinned } from "./skill-pin.js";
import { insertSkillIntoComposer, sendSkillInvocation } from "./skill-invoke.js";
import { useSkillDetailQuery, useSkillsQuery } from "./use-skills.js";

const MONO_FONT = Platform.select({ ios: "Menlo", default: "monospace" });

const SOURCE_PRECEDENCE: readonly SkillSourceKind[] = [
  "project",
  "repo",
  "personal",
  "admin",
  "plugin",
];

const SOURCE_FALLBACK_LABELS: Record<SkillSourceKind, string> = {
  project: "Project",
  repo: "Repository",
  personal: "Personal",
  admin: "Admin",
  plugin: "Plugin",
};

export type SelectedSkillTarget =
  | { kind: "discovered"; entry: SkillEntry }
  | { kind: "reported_skill"; skill: ReportedSkill }
  | { kind: "reported_command"; skill: ReportedSkill };

export interface SkillBrowserProps {
  frame: "popover" | "screen";
  agentId: string;
  showBuiltInCommands?: boolean;
  activeComposer?: PluginComposer | null;
  globalItems: readonly QuickPromptItem[];
  onTogglePin: (skillName: string) => void | Promise<void | boolean>;
  onInvoked?: () => void;
  onInserted?: () => void;
  theme: PluginTheme;
  layout?: PluginHostProps["layout"];
}

function getSelectedKey(agentId: string, target: SelectedSkillTarget | null): string {
  if (!target) return "";
  if (target.kind === "discovered") return `${agentId}\0discovered:${target.entry.id}`;
  return `${agentId}\0${target.kind}:${target.skill.name}`;
}

function resolveBadgeLabel(selected: SelectedSkillTarget): string {
  if (selected.kind === "discovered") {
    return selected.entry.source.label;
  }
  if (selected.kind === "reported_command") {
    return "Built-in command";
  }
  return "Built-in skill";
}

function matchesSearch(query: string, name: string, description: string): boolean {
  if (!query) return true;
  return name.toLowerCase().includes(query) || description.toLowerCase().includes(query);
}

export const SkillBrowser = memo(function SkillBrowser({
  frame,
  agentId,
  showBuiltInCommands = true,
  activeComposer = null,
  globalItems,
  onTogglePin,
  onInvoked,
  onInserted,
  theme,
  layout,
}: SkillBrowserProps) {
  const paseo = usePaseo();
  const toast = useToast();
  const isCompact = frame === "screen" || Boolean(layout?.compact);
  const { height: viewportHeight } = useWindowDimensions();
  const popoverScrollMaxHeight = isCompact ? Math.max(240, Math.round(viewportHeight * 0.7)) : 380;

  const [searchQuery, setSearchQuery] = useState("");
  const [selected, setSelected] = useState<SelectedSkillTarget | null>(null);
  const [argsText, setArgsText] = useState("");
  const [sending, setSending] = useState(false);
  const [invokeError, setInvokeError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const sendingRef = useRef(false);
  const activeDetailKeyRef = useRef("");

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setSelected(null);
  }, [agentId]);

  useEffect(() => {
    activeDetailKeyRef.current = getSelectedKey(agentId, selected);
    setArgsText("");
    setInvokeError(null);
    sendingRef.current = false;
    setSending(false);
  }, [agentId, selected]);

  const skillsQuery = useSkillsQuery(agentId, true);
  const selectedSkillId = selected?.kind === "discovered" ? selected.entry.id : null;
  const detailQuery = useSkillDetailQuery(agentId, selectedSkillId, Boolean(selectedSkillId));

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const groupedDiscovered = useMemo(() => {
    const entries = skillsQuery.data?.skills ?? [];
    const byKind = new Map<SkillSourceKind, SkillEntry[]>();
    for (const kind of SOURCE_PRECEDENCE) {
      byKind.set(kind, []);
    }
    for (const entry of entries) {
      if (!matchesSearch(normalizedQuery, entry.name, entry.description)) continue;
      const bucket = byKind.get(entry.source.kind);
      if (bucket) {
        bucket.push(entry);
      }
    }
    const groups: Array<{ kind: SkillSourceKind; label: string; entries: SkillEntry[] }> = [];
    for (const kind of SOURCE_PRECEDENCE) {
      const bucket = byKind.get(kind);
      if (bucket && bucket.length > 0) {
        const groupLabel =
          kind === "plugin"
            ? SOURCE_FALLBACK_LABELS.plugin
            : bucket[0]?.source.label || SOURCE_FALLBACK_LABELS[kind];
        groups.push({
          kind,
          label: groupLabel,
          entries: bucket,
        });
      }
    }
    return groups;
  }, [normalizedQuery, skillsQuery.data?.skills]);

  const filteredBuiltInSkills = useMemo(() => {
    const list = skillsQuery.data?.reported.skills ?? [];
    return list.filter((item) => matchesSearch(normalizedQuery, item.name, item.description));
  }, [normalizedQuery, skillsQuery.data?.reported.skills]);

  const filteredBuiltInCommands = useMemo(() => {
    if (!showBuiltInCommands) return [];
    const list = skillsQuery.data?.reported.commands ?? [];
    return list.filter((item) => matchesSearch(normalizedQuery, item.name, item.description));
  }, [normalizedQuery, showBuiltInCommands, skillsQuery.data?.reported.commands]);

  const totalVisible =
    groupedDiscovered.reduce((sum, g) => sum + g.entries.length, 0) +
    filteredBuiltInSkills.length +
    filteredBuiltInCommands.length;

  const reportedError = skillsQuery.data?.reported.error ?? null;

  const handleInsert = useCallback(
    (name: string) => {
      if (!activeComposer) return;
      insertSkillIntoComposer(activeComposer, name);
      onInserted?.();
    },
    [activeComposer, onInserted],
  );

  const handleInvoke = useCallback(
    async (name: string) => {
      const targetKey = activeDetailKeyRef.current;
      setInvokeError(null);
      await sendSkillInvocation({
        paseo,
        agentId,
        name,
        args: argsText,
        isSending: () => sendingRef.current,
        setSending: (next) => {
          sendingRef.current = next;
          setSending(next);
        },
        isShowing: () => mountedRef.current && activeDetailKeyRef.current === targetKey,
        onSuccess: () => {
          onInvoked?.();
        },
        onError: (message) => {
          setInvokeError(message);
          toast.error(message);
        },
        onUnseenFailure: (message) => {
          toast.error(`Failed to invoke /${name}: ${message}`);
        },
      });
    },
    [agentId, argsText, onInvoked, paseo, toast],
  );

  const handleCopyPath = useCallback(
    async (filePath: string) => {
      if (!filePath) return;
      try {
        await copyText(filePath);
        toast.show("Copied path");
      } catch {
        toast.error("Failed to copy path");
      }
    },
    [toast],
  );

  const colors = theme.colors;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        root: {
          flex: frame === "screen" ? 1 : undefined,
          flexShrink: frame === "popover" ? 1 : undefined,
          minHeight: 0,
          gap: frame === "screen" ? 12 : 8,
        },
        searchBox: {
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          height: isCompact ? 36 : 32,
          paddingHorizontal: 10,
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
        clearButton: {
          width: 24,
          height: 24,
          borderRadius: 4,
          alignItems: "center",
          justifyContent: "center",
        },
        scroll: {
          flex: frame === "screen" ? 1 : undefined,
          flexShrink: frame === "popover" ? 1 : undefined,
          minHeight: 0,
          maxHeight: frame === "popover" ? popoverScrollMaxHeight : undefined,
        },
        screenListContent: {
          gap: 16,
          paddingBottom: 24,
        },
        popoverListContent: {
          gap: 12,
          paddingBottom: 8,
        },
        section: {
          gap: 6,
        },
        sectionHeader: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 2,
        },
        sectionTitle: {
          fontSize: 12,
          fontWeight: "600",
          color: colors.foregroundMuted,
        },
        sectionCount: {
          fontSize: 11,
          fontWeight: "500",
          color: colors.foregroundMuted,
          fontVariant: ["tabular-nums"],
        },
        sectionList: {
          gap: 4,
        },
        row: {
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          minHeight: isCompact ? 44 : 38,
          paddingLeft: 10,
          paddingRight: 6,
          paddingVertical: 6,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
        },
        rowMain: {
          flex: 1,
          minWidth: 0,
          gap: 2,
          justifyContent: "center",
        },
        rowTitleLine: {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          minWidth: 0,
        },
        rowName: {
          fontSize: 13,
          fontWeight: "500",
          color: colors.foreground,
          flexShrink: 1,
        },
        modelOnlyPill: {
          paddingHorizontal: 6,
          paddingVertical: 1,
          borderRadius: 4,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface2,
        },
        modelOnlyPillText: {
          fontSize: 10,
          fontWeight: "500",
          color: colors.foregroundMuted,
        },
        rowDescription: {
          fontSize: 11,
          color: colors.foregroundMuted,
        },
        rowActions: {
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
        },
        iconButton: {
          width: isCompact ? 34 : 28,
          height: isCompact ? 34 : 28,
          borderRadius: 6,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 1,
          borderColor: "transparent",
        },
        iconButtonPinned: {
          backgroundColor: colors.surface2,
          borderColor: colors.border,
        },
        noticeCard: {
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
          paddingHorizontal: 10,
          paddingVertical: 8,
          gap: 4,
        },
        noticeTitle: {
          fontSize: 12,
          fontWeight: "500",
          color: colors.statusWarning ?? colors.foreground,
        },
        noticeText: {
          fontSize: 12,
          color: colors.foregroundMuted,
          lineHeight: 17,
        },
        stateBox: {
          paddingVertical: frame === "screen" ? 28 : 16,
          paddingHorizontal: 12,
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
        },
        stateText: {
          fontSize: 12,
          color: colors.foregroundMuted,
          textAlign: "center",
        },
        secondaryButton: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          minHeight: isCompact ? 36 : 30,
          paddingHorizontal: 12,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface2,
        },
        secondaryButtonActive: {
          borderColor: colors.accent,
        },
        secondaryButtonText: {
          fontSize: 12,
          fontWeight: "500",
          color: colors.foreground,
        },
        primaryButton: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          minHeight: isCompact ? 36 : 30,
          paddingHorizontal: 14,
          borderRadius: 6,
          backgroundColor: colors.accent,
        },
        primaryButtonText: {
          fontSize: 12,
          fontWeight: "600",
          color: colors.accentForeground ?? "#ffffff",
        },
        detailRoot: {
          flex: frame === "screen" ? 1 : undefined,
          flexShrink: frame === "popover" ? 1 : undefined,
          minHeight: 0,
          gap: frame === "screen" ? 12 : 10,
        },
        backButton: {
          flexDirection: "row",
          alignItems: "center",
          alignSelf: "flex-start",
          gap: 6,
          paddingVertical: 4,
          paddingHorizontal: 2,
        },
        backButtonText: {
          fontSize: 12,
          fontWeight: "500",
          color: colors.foregroundMuted,
        },
        detailScreenContent: {
          gap: 14,
          paddingBottom: 24,
        },
        detailPopoverContent: {
          gap: 10,
          paddingBottom: 8,
        },
        detailHeader: {
          gap: 6,
        },
        detailTitleRow: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        },
        detailTitle: {
          fontSize: frame === "screen" ? 16 : 14,
          fontWeight: "600",
          color: colors.foreground,
          flexShrink: 1,
        },
        sourceBadge: {
          paddingHorizontal: 8,
          paddingVertical: 2,
          borderRadius: 4,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface2,
        },
        sourceBadgeText: {
          fontSize: 11,
          fontWeight: "500",
          color: colors.foregroundMuted,
        },
        detailDescription: {
          fontSize: 12,
          lineHeight: 18,
          color: colors.foregroundMuted,
        },
        pathCard: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          paddingHorizontal: 10,
          paddingVertical: 8,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
        },
        pathText: {
          flex: 1,
          fontSize: 12,
          color: colors.foregroundMuted,
          fontFamily: MONO_FONT,
        },
        bodyCard: {
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
          padding: 10,
          gap: 6,
        },
        bodyText: {
          fontSize: 12,
          lineHeight: 18,
          color: colors.foreground,
        },
        argsSection: {
          gap: 6,
        },
        argsLabel: {
          fontSize: 12,
          fontWeight: "500",
          color: colors.foregroundMuted,
        },
        argsInputBox: {
          minHeight: isCompact ? 36 : 32,
          paddingHorizontal: 10,
          justifyContent: "center",
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
        },
        argsInput: {
          fontSize: 13,
          color: colors.foreground,
          paddingVertical: 0,
        },
        actionRow: {
          flexDirection: "row",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
        },
        errorText: {
          fontSize: 12,
          color: colors.statusDanger ?? colors.foreground,
        },
      }),
    [colors, frame, isCompact, popoverScrollMaxHeight],
  );

  const renderSkillRow = (
    key: string,
    name: string,
    description: string,
    userInvocable: boolean,
    onOpen: () => void,
  ) => {
    const pinned = isSkillPinned(globalItems, name);
    return (
      <View key={key} style={styles.row}>
        <Pressable
          testID={`skill-row-${name}`}
          accessibilityRole="button"
          accessibilityLabel={userInvocable ? `/${name}` : name}
          onPress={onOpen}
          style={({ pressed }) => [styles.rowMain, pressed && { opacity: 0.7 }]}
        >
          <View style={styles.rowTitleLine}>
            <Text style={styles.rowName} numberOfLines={1}>
              {userInvocable ? `/${name}` : name}
            </Text>
            {!userInvocable ? (
              <View style={styles.modelOnlyPill}>
                <Text style={styles.modelOnlyPillText}>Model only</Text>
              </View>
            ) : null}
          </View>
          {description ? (
            <Text style={styles.rowDescription} numberOfLines={1}>
              {description}
            </Text>
          ) : null}
        </Pressable>

        {userInvocable ? (
          <View style={styles.rowActions}>
            <Pressable
              testID={`skill-pin-${name}`}
              accessibilityRole="button"
              accessibilityLabel={pinned ? `Unpin ${name}` : `Pin ${name}`}
              hitSlop={4}
              onPress={() => void onTogglePin(name)}
              style={({ pressed }) => [
                styles.iconButton,
                pinned && styles.iconButtonPinned,
                pressed && { opacity: 0.7 },
              ]}
            >
              <Icon name="Pin" size={14} color={pinned ? colors.accent : colors.foregroundMuted} />
            </Pressable>
            {activeComposer ? (
              <Pressable
                testID={`skill-insert-${name}`}
                accessibilityRole="button"
                accessibilityLabel={`Insert /${name}`}
                hitSlop={4}
                onPress={() => handleInsert(name)}
                style={({ pressed }) => [styles.iconButton, pressed && { opacity: 0.7 }]}
              >
                <Icon name="CornerDownLeft" size={14} color={colors.foregroundMuted} />
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  };

  if (selected) {
    const isDiscovered = selected.kind === "discovered";
    const name = isDiscovered ? selected.entry.name : selected.skill.name;
    const userInvocable = isDiscovered ? selected.entry.userInvocable : true;
    const badgeLabel = resolveBadgeLabel(selected);
    const description = isDiscovered
      ? (detailQuery.data?.description ?? selected.entry.description)
      : selected.skill.description;
    const resolvedPath = isDiscovered ? (detailQuery.data?.path ?? selected.entry.path) : "";
    const argumentHint = isDiscovered ? "" : selected.skill.argumentHint;
    const pinned = isSkillPinned(globalItems, name);

    const renderDetailContent = () => {
      if (!isDiscovered) {
        if (!argumentHint) return null;
        return (
          <View style={styles.bodyCard}>
            <Text style={styles.noticeText}>Arguments: {argumentHint}</Text>
          </View>
        );
      }
      if (detailQuery.isLoading && !detailQuery.data) {
        return (
          <View style={styles.bodyCard}>
            <Text style={styles.noticeText}>Loading instructions…</Text>
          </View>
        );
      }
      if (detailQuery.error && !detailQuery.data) {
        return (
          <View style={styles.bodyCard}>
            <Text style={styles.errorText}>
              Failed to load skill instructions: {detailQuery.error.message}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry loading skill"
              onPress={() => void detailQuery.refetch()}
              style={({ pressed }) => [
                styles.secondaryButton,
                { alignSelf: "flex-start" },
                pressed && { opacity: 0.75 },
              ]}
            >
              <Text style={styles.secondaryButtonText}>Retry</Text>
            </Pressable>
          </View>
        );
      }
      if (detailQuery.data?.body) {
        return (
          <View style={styles.bodyCard}>
            <Text
              style={styles.bodyText}
              selectable={frame === "screen"}
              numberOfLines={frame === "popover" ? 6 : undefined}
            >
              {detailQuery.data.body}
            </Text>
          </View>
        );
      }
      return null;
    };

    return (
      <View style={styles.detailRoot}>
        <Pressable
          testID="skills-back-button"
          accessibilityRole="button"
          accessibilityLabel="All skills"
          onPress={() => setSelected(null)}
          style={({ pressed }) => [styles.backButton, pressed && { opacity: 0.7 }]}
        >
          <Icon name="ArrowLeft" size={13} color={colors.foregroundMuted} />
          <Text style={styles.backButtonText}>All skills</Text>
        </Pressable>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={
            frame === "screen" ? styles.detailScreenContent : styles.detailPopoverContent
          }
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          nestedScrollEnabled
        >
          <View style={styles.detailHeader}>
            <View style={styles.detailTitleRow}>
              <Text style={styles.detailTitle} numberOfLines={frame === "popover" ? 2 : undefined}>
                {userInvocable ? `/${name}` : name}
              </Text>
              <View style={styles.sourceBadge}>
                <Text style={styles.sourceBadgeText}>{badgeLabel}</Text>
              </View>
            </View>

            {description ? (
              <Text
                style={styles.detailDescription}
                numberOfLines={frame === "popover" ? 4 : undefined}
              >
                {description}
              </Text>
            ) : null}
          </View>

          {isDiscovered && frame === "screen" && resolvedPath ? (
            <View style={styles.pathCard}>
              <Text style={styles.pathText} selectable>
                {resolvedPath}
              </Text>
              <Pressable
                testID="skills-copy-path-button"
                accessibilityRole="button"
                accessibilityLabel="Copy path"
                onPress={() => void handleCopyPath(resolvedPath)}
                style={({ pressed }) => [styles.secondaryButton, pressed && { opacity: 0.75 }]}
              >
                <Icon name="Copy" size={12} color={colors.foreground} />
                <Text style={styles.secondaryButtonText}>Copy path</Text>
              </Pressable>
            </View>
          ) : null}

          {renderDetailContent()}

          {userInvocable ? (
            <>
              <View style={styles.argsSection}>
                <Text style={styles.argsLabel}>Arguments</Text>
                <View style={styles.argsInputBox}>
                  <TextInput
                    testID="skills-args-input"
                    value={argsText}
                    onChangeText={setArgsText}
                    placeholder={argumentHint || "Optional arguments"}
                    placeholderTextColor={colors.foregroundMuted}
                    style={styles.argsInput}
                  />
                </View>
              </View>

              <View style={styles.actionRow}>
                <Pressable
                  testID="skills-invoke-button"
                  accessibilityRole="button"
                  accessibilityLabel={`Invoke ${name}`}
                  disabled={sending}
                  onPress={() => void handleInvoke(name)}
                  style={({ pressed }) => [
                    styles.primaryButton,
                    sending && { opacity: 0.6 },
                    pressed && { opacity: 0.8 },
                  ]}
                >
                  <Text style={styles.primaryButtonText}>{sending ? "Sending…" : "Invoke"}</Text>
                </Pressable>

                {activeComposer ? (
                  <Pressable
                    testID="skills-insert-button"
                    accessibilityRole="button"
                    accessibilityLabel={`Insert /${name}`}
                    onPress={() => handleInsert(name)}
                    style={({ pressed }) => [styles.secondaryButton, pressed && { opacity: 0.75 }]}
                  >
                    <Icon name="CornerDownLeft" size={12} color={colors.foreground} />
                    <Text style={styles.secondaryButtonText}>Insert</Text>
                  </Pressable>
                ) : null}

                <Pressable
                  testID="skills-detail-pin-button"
                  accessibilityRole="button"
                  accessibilityLabel={pinned ? `Unpin ${name}` : `Pin ${name} to Prompts`}
                  onPress={() => void onTogglePin(name)}
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    pinned && styles.secondaryButtonActive,
                    pressed && { opacity: 0.75 },
                  ]}
                >
                  <Icon name="Pin" size={12} color={pinned ? colors.accent : colors.foreground} />
                  <Text style={[styles.secondaryButtonText, pinned && { color: colors.accent }]}>
                    {pinned ? "Pinned" : "Pin to Prompts"}
                  </Text>
                </Pressable>
              </View>

              {invokeError ? <Text style={styles.errorText}>{invokeError}</Text> : null}
            </>
          ) : (
            <View style={styles.noticeCard} testID="skills-model-only-notice">
              <Text style={styles.noticeText}>
                Model-invoked only. The agent invokes this skill automatically when relevant.
              </Text>
            </View>
          )}
        </ScrollView>
      </View>
    );
  }

  const renderListInner = () => {
    if (skillsQuery.isLoading && !skillsQuery.data) {
      return (
        <View style={styles.stateBox}>
          <Text style={styles.stateText}>Loading skills…</Text>
        </View>
      );
    }
    if (skillsQuery.error && !skillsQuery.data) {
      return (
        <View style={styles.stateBox}>
          <Text style={styles.stateText}>Failed to load skills: {skillsQuery.error.message}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry"
            onPress={() => void skillsQuery.refetch()}
            style={({ pressed }) => [styles.secondaryButton, pressed && { opacity: 0.75 }]}
          >
            <Text style={styles.secondaryButtonText}>Retry</Text>
          </Pressable>
        </View>
      );
    }
    if (totalVisible === 0 && !reportedError) {
      return (
        <View style={styles.stateBox}>
          <Text style={styles.stateText}>
            {normalizedQuery ? "No matching skills" : "No skills available for this agent"}
          </Text>
          {normalizedQuery ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              onPress={() => setSearchQuery("")}
              style={({ pressed }) => [styles.secondaryButton, pressed && { opacity: 0.75 }]}
            >
              <Text style={styles.secondaryButtonText}>Clear search</Text>
            </Pressable>
          ) : null}
        </View>
      );
    }
    return (
      <>
        {groupedDiscovered.map((group) => (
          <View key={group.kind} style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>{group.label}</Text>
              <Text style={styles.sectionCount}>{group.entries.length}</Text>
            </View>
            <View style={styles.sectionList}>
              {group.entries.map((entry) =>
                renderSkillRow(entry.id, entry.name, entry.description, entry.userInvocable, () =>
                  setSelected({ kind: "discovered", entry }),
                ),
              )}
            </View>
          </View>
        ))}

        {filteredBuiltInSkills.length > 0 ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Built-in skills</Text>
              <Text style={styles.sectionCount}>{filteredBuiltInSkills.length}</Text>
            </View>
            <View style={styles.sectionList}>
              {filteredBuiltInSkills.map((skill) =>
                renderSkillRow(
                  `reported-skill:${skill.name}`,
                  skill.name,
                  skill.description,
                  true,
                  () => setSelected({ kind: "reported_skill", skill }),
                ),
              )}
            </View>
          </View>
        ) : null}

        {showBuiltInCommands && filteredBuiltInCommands.length > 0 ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Built-in commands</Text>
              <Text style={styles.sectionCount}>{filteredBuiltInCommands.length}</Text>
            </View>
            <View style={styles.sectionList}>
              {filteredBuiltInCommands.map((cmd) =>
                renderSkillRow(
                  `reported-command:${cmd.name}`,
                  cmd.name,
                  cmd.description,
                  true,
                  () => setSelected({ kind: "reported_command", skill: cmd }),
                ),
              )}
            </View>
          </View>
        ) : null}

        {reportedError ? (
          <View style={styles.noticeCard} testID="skills-reported-error">
            <Text style={styles.noticeTitle}>Session commands unavailable</Text>
            <Text style={styles.noticeText}>{reportedError}</Text>
          </View>
        ) : null}
      </>
    );
  };

  return (
    <View style={styles.root}>
      <View style={styles.searchBox}>
        <Icon name="Search" size={14} color={colors.foregroundMuted} />
        <TextInput
          testID="skills-search-input"
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search skills"
          placeholderTextColor={colors.foregroundMuted}
          style={styles.searchInput}
        />
        {searchQuery ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            onPress={() => setSearchQuery("")}
            style={({ pressed }) => [styles.clearButton, pressed && { opacity: 0.7 }]}
          >
            <Icon name="X" size={12} color={colors.foregroundMuted} />
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={
          frame === "screen" ? styles.screenListContent : styles.popoverListContent
        }
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        nestedScrollEnabled
      >
        {renderListInner()}
      </ScrollView>
    </View>
  );
});
