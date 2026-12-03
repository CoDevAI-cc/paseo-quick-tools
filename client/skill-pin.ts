import type { ToastApi } from "@getpaseo/plugin/client/ui";
import type { QuickPromptItem } from "../shared/contracts.js";

export function isSkillPinned(globalItems: readonly QuickPromptItem[], skillName: string): boolean {
  const target = `/${skillName}`;
  return globalItems.some((item) => item.content.trim() === target);
}

export interface ToggleSkillPinInput {
  skillName: string;
  globalItems: readonly QuickPromptItem[];
  setGlobalItems: (items: QuickPromptItem[]) => Promise<void>;
  toast?: Pick<ToastApi, "show" | "error"> | null;
}

export async function toggleSkillPin({
  skillName,
  globalItems,
  setGlobalItems,
  toast,
}: ToggleSkillPinInput): Promise<boolean> {
  const target = `/${skillName}`;
  const pinned = isSkillPinned(globalItems, skillName);

  const nextItems: QuickPromptItem[] = pinned
    ? globalItems.filter((item) => item.content.trim() !== target)
    : [
        ...globalItems,
        {
          id: buildPinnedSkillId(globalItems, skillName),
          label: skillName,
          content: target,
          icon: "Sparkles",
          color: "violet",
          triggerType: "fixed",
          enabled: true,
          createdAt: Date.now(),
          order: globalItems.reduce((max, item) => Math.max(max, item.order), -1) + 1,
        },
      ];

  try {
    await setGlobalItems(nextItems);
    toast?.show(pinned ? `Unpinned /${skillName}` : `Pinned /${skillName} to Prompts`);
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    toast?.error(`Failed to update pin: ${message}`);
    return false;
  }
}

function buildPinnedSkillId(globalItems: readonly QuickPromptItem[], skillName: string): string {
  const base = `skill-${skillName}`;
  const existing = new Set(globalItems.map((item) => item.id));
  if (!existing.has(base)) return base;
  let suffix = 2;
  while (existing.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}
