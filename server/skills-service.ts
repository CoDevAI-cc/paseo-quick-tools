import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type {
  QuickToolsSkillsListInput,
  QuickToolsSkillsListOutput,
  QuickToolsSkillsReadInput,
  QuickToolsSkillsReadOutput,
  ReportedSkills,
  SkillEntry,
} from "../shared/contracts.js";
import {
  parseFrontmatter,
  resolveAntigravitySkills,
  resolveClaudeSkills,
  resolveCodexSkills,
  resolveHermesSkills,
  resolveOpenCodeSkills,
  resolvePiSkills,
  selectReported,
  supportsCommands,
} from "./skills-resolver.js";

export interface SkillRoots {
  claudeHome: string;
  codexHome: string;
  agentsHome: string;
  adminSkillsDir: string;
  hermesHome: string;
  geminiHome: string;
  xdgConfigHome: string;
  opencodeHome: string;
  piAgentDir: string;
  ompAgentDir: string;
}

function resolveEnvPath(fallback: string, ...candidates: Array<string | undefined>): string {
  for (const value of candidates) {
    const trimmed = value?.trim();
    if (trimmed && trimmed.length > 0) {
      return trimmed;
    }
  }
  return fallback;
}

export function defaultSkillRoots(env: NodeJS.ProcessEnv = process.env): SkillRoots {
  const home = resolveEnvPath(os.homedir(), env.HOME);
  return {
    claudeHome: resolveEnvPath(path.join(home, ".claude"), env.CLAUDE_CONFIG_DIR, env.CLAUDE_HOME),
    codexHome: resolveEnvPath(path.join(home, ".codex"), env.CODEX_HOME),
    agentsHome: resolveEnvPath(path.join(home, ".agents"), env.AGENTS_HOME),
    adminSkillsDir: resolveEnvPath("/etc/codex/skills", env.CODEX_ADMIN_SKILLS_DIR),
    hermesHome: resolveEnvPath(path.join(home, ".hermes"), env.HERMES_HOME),
    geminiHome: resolveEnvPath(path.join(home, ".gemini"), env.GEMINI_HOME),
    xdgConfigHome: resolveEnvPath(path.join(home, ".config"), env.XDG_CONFIG_HOME),
    opencodeHome: resolveEnvPath(path.join(home, ".opencode"), env.OPENCODE_HOME),
    piAgentDir: resolveEnvPath(path.join(home, ".pi", "agent"), env.PI_CODING_AGENT_DIR),
    ompAgentDir: resolveEnvPath(path.join(home, ".omp", "agent"), env.OMP_CODING_AGENT_DIR),
  };
}

function mergeSkillRoots(overrides?: Partial<SkillRoots>): SkillRoots {
  const defaults = defaultSkillRoots();
  return overrides ? { ...defaults, ...overrides } : defaults;
}

async function resolveAgentSnapshot(
  handle: ReturnType<PluginHandlerContext["paseo"]["agents"]["ref"]>,
): Promise<{ provider: string; cwd: string | null } | null> {
  let agent: { provider?: unknown; cwd?: unknown } | null = null;
  try {
    const refreshed = await handle.refresh();
    agent = refreshed?.agent ?? null;
  } catch {
    agent = null;
  }

  if (!agent) {
    agent = handle.current();
  }

  if (!agent) {
    return null;
  }

  const provider = typeof agent.provider === "string" ? agent.provider : "";
  const cwd = typeof agent.cwd === "string" && agent.cwd.length > 0 ? agent.cwd : null;
  return { provider, cwd };
}

async function discoverSkillsForAgent(
  provider: string,
  cwd: string | null,
  roots: SkillRoots,
): Promise<{ scanned: boolean; skills: SkillEntry[] }> {
  const normalized = provider.trim().toLowerCase();

  if (normalized === "hermes") {
    return {
      scanned: true,
      skills: await resolveHermesSkills({ hermesHome: roots.hermesHome }),
    };
  }

  if (!cwd) {
    return { scanned: false, skills: [] };
  }

  switch (normalized) {
    case "claude":
      return {
        scanned: true,
        skills: await resolveClaudeSkills({ cwd, claudeHome: roots.claudeHome }),
      };
    case "codex":
      return {
        scanned: true,
        skills: await resolveCodexSkills({
          cwd,
          codexHome: roots.codexHome,
          agentsHome: roots.agentsHome,
          adminSkillsDir: roots.adminSkillsDir,
        }),
      };
    case "antigravity":
      return {
        scanned: true,
        skills: await resolveAntigravitySkills({
          cwd,
          agentsHome: roots.agentsHome,
          geminiHome: roots.geminiHome,
        }),
      };
    case "opencode":
      return {
        scanned: true,
        skills: await resolveOpenCodeSkills({
          cwd,
          agentsHome: roots.agentsHome,
          xdgConfigHome: roots.xdgConfigHome,
          opencodeHome: roots.opencodeHome,
        }),
      };
    case "pi":
    case "omp":
      return {
        scanned: true,
        skills: await resolvePiSkills({
          cwd,
          agentsHome: roots.agentsHome,
          piAgentDir: roots.piAgentDir,
          ompAgentDir: roots.ompAgentDir,
          provider: normalized,
        }),
      };
    default:
      return { scanned: false, skills: [] };
  }
}

function resolveAgentCwd(
  snapshot: { provider: string; cwd: string | null } | null,
  handle: ReturnType<PluginHandlerContext["paseo"]["agents"]["ref"]>,
): string | null {
  return (
    snapshot?.cwd ?? (typeof handle.cwd === "string" && handle.cwd.length > 0 ? handle.cwd : null)
  );
}

function normalizeSkillName(name: string): string {
  return name.trim().replace(/^\/+/, "").toLowerCase();
}

export async function hasSkillNamed(
  agentId: string,
  skillName: string,
  context: PluginHandlerContext,
  roots?: Partial<SkillRoots>,
): Promise<boolean> {
  const target = normalizeSkillName(skillName);
  if (!target) {
    return false;
  }

  const resolvedRoots = mergeSkillRoots(roots);
  const handle = context.paseo.agents.ref(agentId);
  const snapshot = await resolveAgentSnapshot(handle);
  const cwd = resolveAgentCwd(snapshot, handle);

  const { skills } = snapshot
    ? await discoverSkillsForAgent(snapshot.provider, cwd, resolvedRoots)
    : { skills: [] };

  if (skills.some((skill) => normalizeSkillName(skill.name) === target)) {
    return true;
  }

  if (!supportsCommands(handle)) {
    return false;
  }

  try {
    const response = await handle.commands();
    const rawCommands = Array.isArray(response?.commands) ? response.commands : [];
    const selected = selectReported(rawCommands, new Set(skills.map((skill) => skill.name)));
    return selected.skills.some((skill) => normalizeSkillName(skill.name) === target);
  } catch {
    return false;
  }
}

export function createListSkillsHandler(roots?: Partial<SkillRoots>) {
  return async (
    input: QuickToolsSkillsListInput,
    context: PluginHandlerContext,
  ): Promise<QuickToolsSkillsListOutput> => {
    const resolvedRoots = mergeSkillRoots(roots);
    const handle = context.paseo.agents.ref(input.agentId);
    const snapshot = await resolveAgentSnapshot(handle);

    const provider = snapshot?.provider ?? "";
    const cwd = resolveAgentCwd(snapshot, handle);
    const { scanned, skills } = snapshot
      ? await discoverSkillsForAgent(provider, cwd, resolvedRoots)
      : { scanned: false, skills: [] };

    let reported: ReportedSkills = {
      available: false,
      error: null,
      skills: [],
      commands: [],
    };

    if (supportsCommands(handle)) {
      try {
        const response = await handle.commands();
        const rawCommands = Array.isArray(response?.commands) ? response.commands : [];
        const responseError =
          typeof response?.error === "string" && response.error.length > 0 ? response.error : null;
        const discoveredNames = new Set(skills.map((skill) => skill.name));
        const selected = selectReported(rawCommands, discoveredNames);
        reported = {
          available:
            responseError === null || selected.skills.length > 0 || selected.commands.length > 0,
          error: responseError,
          skills: selected.skills,
          commands: selected.commands,
        };
      } catch (error) {
        reported = {
          available: false,
          error: error instanceof Error ? error.message : String(error),
          skills: [],
          commands: [],
        };
      }
    }

    return {
      provider,
      scanned,
      cwd,
      skills,
      reported,
    };
  };
}

export function createReadSkillHandler(roots?: Partial<SkillRoots>) {
  return async (
    input: QuickToolsSkillsReadInput,
    context: PluginHandlerContext,
  ): Promise<QuickToolsSkillsReadOutput> => {
    const resolvedRoots = mergeSkillRoots(roots);
    const handle = context.paseo.agents.ref(input.agentId);
    const snapshot = await resolveAgentSnapshot(handle);
    if (!snapshot) {
      throw new Error(`Agent not found: ${input.agentId}`);
    }

    const cwd = resolveAgentCwd(snapshot, handle);
    const { skills } = await discoverSkillsForAgent(snapshot.provider, cwd, resolvedRoots);
    const matched = skills.find((entry) => entry.id === input.skillId);
    if (!matched) {
      throw new Error(`Skill not found: ${input.skillId}`);
    }

    const raw = await readFile(matched.path, "utf8");
    const { body } = parseFrontmatter(raw);

    return {
      name: matched.name,
      description: matched.description,
      path: matched.path,
      body,
    };
  };
}
