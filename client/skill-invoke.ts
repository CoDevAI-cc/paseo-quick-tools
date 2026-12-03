import type { PluginComposer } from "@getpaseo/plugin/client";
import type { PaseoClientApi } from "./host-capabilities.js";

const inFlightInvocations = new Set<string>();

export function invocationText(name: string, args?: string | null): string {
  const trimmed = args?.trim() ?? "";
  return trimmed ? `/${name} ${trimmed}` : `/${name}`;
}

export function formatSkillInsertText(name: string): string {
  return `/${name} `;
}

export type SkillInsertComposer = Pick<
  PluginComposer,
  "prompt" | "setPrompt" | "insertText" | "focus"
>;

export function insertSkillIntoComposer(composer: SkillInsertComposer, name: string): void {
  const text = formatSkillInsertText(name);
  if (!composer.prompt) {
    composer.setPrompt(text);
    try {
      void Promise.resolve(
        composer.focus({ selection: { start: text.length, end: text.length } }),
      ).catch(() => {});
    } catch {
      // Ignore focus failures
    }
    return;
  }
  composer.insertText(text);
  try {
    void Promise.resolve(composer.focus()).catch(() => {});
  } catch {
    // Ignore focus failures
  }
}

export interface SendSkillInvocationOptions {
  paseo: PaseoClientApi | null;
  agentId: string;
  name: string;
  args?: string | null;
  isSending?: () => boolean;
  setSending?: (sending: boolean) => void;
  isShowing?: () => boolean;
  onSuccess?: () => void;
  onError?: (message: string) => void;
  onUnseenFailure?: (message: string) => void;
}

export async function sendSkillInvocation(options: SendSkillInvocationOptions): Promise<boolean> {
  const {
    paseo,
    agentId,
    name,
    args,
    isSending,
    setSending,
    isShowing,
    onSuccess,
    onError,
    onUnseenFailure,
  } = options;

  if (isSending?.()) return false;

  const flightKey = `${agentId}\0${name}`;
  if (inFlightInvocations.has(flightKey)) return false;

  const canMutateUi = () => !isShowing || isShowing();

  if (!agentId || !paseo?.agents) {
    const message = "Cannot resolve agent, skill not sent";
    if (canMutateUi()) {
      onError?.(message);
    } else {
      onUnseenFailure?.(message);
    }
    return false;
  }

  inFlightInvocations.add(flightKey);
  if (canMutateUi()) {
    setSending?.(true);
  }

  try {
    await paseo.agents.ref(agentId).send(invocationText(name, args));
    if (canMutateUi()) {
      setSending?.(false);
      onSuccess?.();
    }
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (canMutateUi()) {
      setSending?.(false);
      onError?.(message);
    } else {
      onUnseenFailure?.(message);
    }
    return false;
  } finally {
    inFlightInvocations.delete(flightKey);
  }
}
