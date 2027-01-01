import React, { useCallback, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { useComposers, useSettings, type PluginAgentPanelProps } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { quickPromptsSettings } from "../shared/contracts.js";
import { SkillBrowser } from "./skill-browser.js";
import { toggleSkillPin } from "./skill-pin.js";
import { useGlobalQuickPrompts } from "./use-quick-prompts.js";

export function SkillsPanel({ agentId, params, theme, layout, navigation }: PluginAgentPanelProps) {
  const resolvedAgentId = params?.agentId ?? agentId;
  const settings = useSettings(quickPromptsSettings);
  const showBuiltInCommands =
    settings.status === "ready" ? (settings.values.showBuiltInCommands ?? true) : true;

  const composers = useComposers({ agentId: resolvedAgentId });
  const activeComposer = composers[0] ?? null;
  const { items: globalItems, setGlobalItems } = useGlobalQuickPrompts();
  const toast = useToast();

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

  const handleInvoked = useCallback(() => {
    navigation?.openAgent({ agentId: resolvedAgentId });
  }, [navigation, resolvedAgentId]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          flex: 1,
          minHeight: 0,
          backgroundColor: theme.colors.surface0,
          padding: layout.compact ? 12 : 16,
        },
        inner: {
          flex: 1,
          minHeight: 0,
          width: "100%",
          maxWidth: 760,
          alignSelf: "center",
        },
      }),
    [layout.compact, theme.colors.surface0],
  );

  return (
    <View style={styles.container}>
      <View style={styles.inner}>
        <SkillBrowser
          frame="screen"
          agentId={resolvedAgentId}
          showBuiltInCommands={showBuiltInCommands}
          activeComposer={activeComposer}
          globalItems={globalItems}
          onTogglePin={handleTogglePin}
          onInvoked={handleInvoked}
          theme={theme}
          layout={layout}
        />
      </View>
    </View>
  );
}
