import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi, afterEach, beforeEach } from "vitest";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import {
  dirsUpToRepoRoot,
  findRepoRoot,
  parseFrontmatter,
  readSkillCandidates,
  resolveAntigravitySkills,
  resolveClaudeSkills,
  resolveCodexSkills,
  resolveHermesSkills,
  resolveOpenCodeSkills,
  resolvePiSkills,
  selectReported,
  supportsCommands,
} from "../server/skills-resolver.js";
import {
  createListSkillsHandler,
  createReadSkillHandler,
  defaultSkillRoots,
} from "../server/skills-service.js";

describe("parseFrontmatter", () => {
  it("parses simple key-value pairs, multiline folded (>), literal (|), and skips nested indented keys", () => {
    const raw = [
      "---",
      "name: code-review",
      "description: >",
      "  Review recent changes",
      "  for edge cases.",
      "",
      "  Focus on correctness.",
      "guide: |",
      "  Line 1",
      "  Line 2",
      "metadata:",
      "  author: alice",
      "  version: 1.0",
      'user-invocable: "false"',
      "---",
      "# Body Heading",
      "Details here.",
    ].join("\n");

    const parsed = parseFrontmatter(raw);
    expect(parsed.frontmatter).toEqual({
      name: "code-review",
      description: "Review recent changes for edge cases.\nFocus on correctness.",
      guide: "Line 1\nLine 2",
      "user-invocable": "false",
    });
    expect(parsed.body).toBe("# Body Heading\nDetails here.");
  });

  it("returns empty frontmatter and original raw string when fence is missing or unterminated", () => {
    const noFence = "# Just markdown\nNo frontmatter here.";
    expect(parseFrontmatter(noFence)).toEqual({
      frontmatter: {},
      body: noFence,
    });

    const unterminated = "---\nname: broken\ndescription: missing end";
    expect(parseFrontmatter(unterminated)).toEqual({
      frontmatter: {},
      body: unterminated,
    });
  });
});

describe("findRepoRoot & dirsUpToRepoRoot", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "paseo-skills-git-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("walks up to .git directory and returns dirs from cwd to repo root", async () => {
    const repo = path.join(root, "repo");
    const nested = path.join(repo, "packages", "app");
    await mkdir(path.join(repo, ".git"), { recursive: true });
    await mkdir(nested, { recursive: true });

    expect(await findRepoRoot(nested)).toBe(repo);
    expect(await dirsUpToRepoRoot(nested)).toEqual([nested, path.join(repo, "packages"), repo]);
  });

  it("supports worktree .git file", async () => {
    const worktree = path.join(root, "wt");
    const nested = path.join(worktree, "src");
    await mkdir(nested, { recursive: true });
    await writeFile(path.join(worktree, ".git"), "gitdir: /some/main/.git/worktrees/wt\n");

    expect(await findRepoRoot(nested)).toBe(worktree);
    expect(await dirsUpToRepoRoot(nested)).toEqual([nested, worktree]);
  });

  it("returns null repo root and [resolvedCwd] when outside git", async () => {
    const outside = path.join(root, "plain", "dir");
    await mkdir(outside, { recursive: true });

    expect(await findRepoRoot(outside)).toBeNull();
    expect(await dirsUpToRepoRoot(outside)).toEqual([path.resolve(outside)]);
  });
});

describe("readSkillCandidates", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "paseo-skills-candidates-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("deduplicates dirs, follows symlinks, enforces name+description, sets userInvocable, applies first-wins precedence, and sorts by name", async () => {
    const dirA = path.join(root, "a");
    const dirB = path.join(root, "b");
    const externalTarget = path.join(root, "external-skill");
    await mkdir(path.join(dirA, "zeta"), { recursive: true });
    await mkdir(path.join(dirA, "missing-desc"), { recursive: true });
    await mkdir(path.join(dirB, "zeta"), { recursive: true });
    await mkdir(path.join(dirB, "alpha"), { recursive: true });
    await mkdir(externalTarget, { recursive: true });

    await writeFile(
      path.join(dirA, "zeta", "SKILL.md"),
      "---\nname: zeta\ndescription: From A\n---\nBody A",
    );
    await writeFile(
      path.join(dirA, "missing-desc", "SKILL.md"),
      "---\nname: no-desc\n---\nIgnored",
    );
    await writeFile(
      path.join(dirB, "zeta", "SKILL.md"),
      "---\nname: zeta\ndescription: From B should lose\n---\nBody B",
    );
    await writeFile(
      path.join(dirB, "alpha", "SKILL.md"),
      "---\nname: alpha\ndescription: Hidden skill\nuser-invocable: false\n---\nAlpha body",
    );
    await writeFile(
      path.join(externalTarget, "SKILL.md"),
      "---\nname: beta\ndescription: Symlinked skill\n---\nBeta body",
    );
    await symlink(externalTarget, path.join(dirA, "beta-link"));

    const entries = await readSkillCandidates([
      { dir: dirA, kind: "project", label: "Project" },
      { dir: path.join(dirA, "."), kind: "repo", label: "Repo" },
      { dir: dirB, kind: "personal", label: "Personal" },
      { dir: path.join(root, "non-existent"), kind: "admin", label: "Admin" },
    ]);

    expect(entries.map((e) => e.name)).toEqual(["alpha", "beta", "zeta"]);
    expect(entries[0]).toMatchObject({
      name: "alpha",
      description: "Hidden skill",
      userInvocable: false,
      status: "discovered",
      source: { kind: "personal", label: "Personal", dir: dirB },
    });
    expect(entries[1]).toMatchObject({
      name: "beta",
      description: "Symlinked skill",
      userInvocable: true,
      source: { kind: "project", label: "Project", dir: dirA },
    });
    expect(entries[2]).toMatchObject({
      name: "zeta",
      description: "From A",
      userInvocable: true,
      source: { kind: "project", label: "Project", dir: dirA },
    });
  });
});

async function createSkill(
  skillsRoot: string,
  dirName: string,
  name: string,
  description: string,
  extraFrontmatter = "",
): Promise<string> {
  const skillDir = path.join(skillsRoot, dirName);
  await mkdir(skillDir, { recursive: true });
  const skillPath = path.join(skillDir, "SKILL.md");
  const lines = ["---", `name: ${name}`, `description: ${description}`];
  if (extraFrontmatter) {
    lines.push(extraFrontmatter);
  }
  lines.push("---", `Body for ${name}`);
  await writeFile(skillPath, lines.join("\n"));
  return skillPath;
}

describe("provider skill resolvers", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "paseo-skills-providers-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("resolveClaudeSkills discovers project, repo ancestors, personal, and projectPath-scoped installed plugins", async () => {
    const repo = path.join(root, "repo");
    const cwd = path.join(repo, "packages", "web");
    const otherRepo = path.join(root, "repo-other");
    const claudeHome = path.join(root, "claude-home");
    await mkdir(path.join(repo, ".git"), { recursive: true });
    await mkdir(cwd, { recursive: true });
    await mkdir(otherRepo, { recursive: true });

    await createSkill(path.join(cwd, ".claude", "skills"), "shared", "shared", "Project shared");
    await createSkill(path.join(repo, ".claude", "skills"), "shared", "shared", "Repo shared");
    await createSkill(path.join(repo, ".claude", "skills"), "repo-only", "repo-only", "From repo");
    await createSkill(path.join(claudeHome, "skills"), "personal", "personal", "From personal");

    const userPluginPath = path.join(root, "plugins", "superpowers");
    const matchedProjPluginPath = path.join(root, "plugins", "matched");
    const unmatchedProjPluginPath = path.join(root, "plugins", "unmatched");
    await createSkill(
      path.join(userPluginPath, "skills"),
      "brainstorm",
      "brainstorm",
      "User plugin",
    );
    await createSkill(
      path.join(matchedProjPluginPath, "skills"),
      "deploy",
      "deploy",
      "Matched project plugin",
    );
    await createSkill(
      path.join(unmatchedProjPluginPath, "skills"),
      "secret",
      "secret",
      "Unmatched project plugin",
    );

    await mkdir(path.join(claudeHome, "plugins"), { recursive: true });
    await writeFile(
      path.join(claudeHome, "plugins", "installed_plugins.json"),
      JSON.stringify({
        version: 2,
        plugins: {
          "superpowers@official": [{ scope: "user", installPath: userPluginPath }],
          "proj-tools@official": [
            { scope: "project", projectPath: repo, installPath: matchedProjPluginPath },
            { scope: "local", projectPath: otherRepo, installPath: unmatchedProjPluginPath },
          ],
        },
      }),
    );

    const skills = await resolveClaudeSkills({ cwd, claudeHome });
    expect(skills.map((s) => [s.name, s.source.kind, s.description])).toEqual([
      ["personal", "personal", "From personal"],
      ["proj-tools:deploy", "plugin", "Matched project plugin"],
      ["repo-only", "repo", "From repo"],
      ["shared", "project", "Project shared"],
      ["superpowers:brainstorm", "plugin", "User plugin"],
    ]);
  });

  it("resolveCodexSkills follows .agents -> .codex across project/repo -> personal -> admin", async () => {
    const repo = path.join(root, "repo");
    const cwd = path.join(repo, "sub");
    const codexHome = path.join(root, "codex-home");
    const agentsHome = path.join(root, "agents-home");
    const adminSkillsDir = path.join(root, "etc-codex-skills");
    await mkdir(path.join(repo, ".git"), { recursive: true });
    await mkdir(cwd, { recursive: true });

    await createSkill(path.join(cwd, ".agents", "skills"), "dup", "dup", "Project agents");
    await createSkill(path.join(cwd, ".codex", "skills"), "dup", "dup", "Project codex");
    await createSkill(path.join(repo, ".codex", "skills"), "repo-s", "repo-s", "Repo codex");
    await createSkill(path.join(agentsHome, "skills"), "pers-a", "pers-a", "Agents personal");
    await createSkill(path.join(codexHome, "skills"), "pers-c", "pers-c", "Codex personal");
    await createSkill(adminSkillsDir, "admin-s", "admin-s", "Admin skill");

    const skills = await resolveCodexSkills({ cwd, codexHome, agentsHome, adminSkillsDir });
    expect(skills.map((s) => [s.name, s.source.kind, s.description])).toEqual([
      ["admin-s", "admin", "Admin skill"],
      ["dup", "project", "Project agents"],
      ["pers-a", "personal", "Agents personal"],
      ["pers-c", "personal", "Codex personal"],
      ["repo-s", "repo", "Repo codex"],
    ]);
  });

  it("resolveHermesSkills discovers flat skills and one-level category dirs while skipping excluded dirs", async () => {
    const hermesHome = path.join(root, "hermes");
    const skillsRoot = path.join(hermesHome, "skills");

    await createSkill(skillsRoot, "flat-skill", "flat-skill", "Top level skill");
    await createSkill(
      path.join(skillsRoot, "devops"),
      "docker-debug",
      "docker-debug",
      "Category skill",
    );
    await createSkill(path.join(skillsRoot, ".git"), "ignored-git", "ignored-git", "Excluded");
    await createSkill(
      path.join(skillsRoot, "node_modules"),
      "ignored-nm",
      "ignored-nm",
      "Excluded",
    );
    await createSkill(path.join(skillsRoot, "_org"), "ignored-org", "ignored-org", "Excluded");
    await createSkill(path.join(skillsRoot, ".venv"), "ignored-venv", "ignored-venv", "Excluded");

    const skills = await resolveHermesSkills({ hermesHome });
    expect(skills.map((s) => [s.name, s.source.kind])).toEqual([
      ["docker-debug", "personal"],
      ["flat-skill", "personal"],
    ]);
  });

  it("resolveAntigravitySkills resolves project/repo, personal, and Builtin admin skills", async () => {
    const repo = path.join(root, "repo");
    const cwd = path.join(repo, "app");
    const agentsHome = path.join(root, "agents-home");
    const geminiHome = path.join(root, "gemini-home");
    await mkdir(path.join(repo, ".git"), { recursive: true });
    await mkdir(cwd, { recursive: true });

    await createSkill(path.join(cwd, ".gemini", "skills"), "proj-g", "proj-g", "Project gemini");
    await createSkill(path.join(repo, ".agents", "skills"), "repo-a", "repo-a", "Repo agents");
    await createSkill(path.join(geminiHome, "config", "skills"), "cfg-s", "cfg-s", "Config skill");
    await createSkill(path.join(geminiHome, "skills"), "gem-s", "gem-s", "Gemini personal");
    await createSkill(
      path.join(geminiHome, "antigravity-cli", "builtin", "skills"),
      "builtin-s",
      "builtin-s",
      "Builtin skill",
    );

    const skills = await resolveAntigravitySkills({ cwd, agentsHome, geminiHome });
    expect(skills.map((s) => [s.name, s.source.kind, s.source.label])).toEqual([
      ["builtin-s", "admin", "Builtin"],
      ["cfg-s", "personal", "Personal"],
      ["gem-s", "personal", "Personal"],
      ["proj-g", "project", "Project"],
      ["repo-a", "repo", "Repo"],
    ]);
  });

  it("resolveOpenCodeSkills resolves .opencode/.agents project/repo and personal dirs", async () => {
    const repo = path.join(root, "repo");
    const cwd = path.join(repo, "pkg");
    const agentsHome = path.join(root, "agents-home");
    const xdgConfigHome = path.join(root, "xdg-config");
    const opencodeHome = path.join(root, "opencode-home");
    await mkdir(path.join(repo, ".git"), { recursive: true });
    await mkdir(cwd, { recursive: true });

    await createSkill(
      path.join(cwd, ".opencode", "skills"),
      "oc-proj",
      "oc-proj",
      "Project opencode",
    );
    await createSkill(path.join(repo, ".agents", "skills"), "ag-repo", "ag-repo", "Repo agents");
    await createSkill(
      path.join(xdgConfigHome, "opencode", "skills"),
      "xdg-s",
      "xdg-s",
      "XDG skill",
    );
    await createSkill(path.join(opencodeHome, "skills"), "oc-home", "oc-home", "OpenCode home");
    await createSkill(path.join(agentsHome, "skills"), "ag-home", "ag-home", "Agents home");

    const skills = await resolveOpenCodeSkills({
      cwd,
      agentsHome,
      xdgConfigHome,
      opencodeHome,
    });
    expect(skills.map((s) => [s.name, s.source.kind])).toEqual([
      ["ag-home", "personal"],
      ["ag-repo", "repo"],
      ["oc-home", "personal"],
      ["oc-proj", "project"],
      ["xdg-s", "personal"],
    ]);
  });

  it("resolvePiSkills handles both pi and omp provider search orders", async () => {
    const repo = path.join(root, "repo");
    const cwd = path.join(repo, "pkg");
    const agentsHome = path.join(root, "agents-home");
    const piAgentDir = path.join(root, "pi-agent");
    const ompAgentDir = path.join(root, "omp-agent");
    await mkdir(path.join(repo, ".git"), { recursive: true });
    await mkdir(cwd, { recursive: true });

    await createSkill(path.join(cwd, ".omp", "skills"), "omp-only", "omp-only", "OMP project");
    await createSkill(path.join(cwd, ".pi", "skills"), "pi-proj", "pi-proj", "Pi project");
    await createSkill(path.join(ompAgentDir, "skills"), "omp-pers", "omp-pers", "OMP personal");
    await createSkill(path.join(piAgentDir, "skills"), "pi-pers", "pi-pers", "Pi personal");
    await createSkill(path.join(agentsHome, "skills"), "ag-pers", "ag-pers", "Agents personal");

    const piSkills = await resolvePiSkills({
      cwd,
      agentsHome,
      piAgentDir,
      ompAgentDir,
      provider: "pi",
    });
    expect(piSkills.map((s) => s.name)).toEqual(["ag-pers", "pi-pers", "pi-proj"]);

    const ompSkills = await resolvePiSkills({
      cwd,
      agentsHome,
      piAgentDir,
      ompAgentDir,
      provider: "omp",
    });
    expect(ompSkills.map((s) => s.name)).toEqual([
      "ag-pers",
      "omp-only",
      "omp-pers",
      "pi-pers",
      "pi-proj",
    ]);
  });
});

describe("supportsCommands & selectReported", () => {
  it("structurally probes commands() method", () => {
    expect(supportsCommands(null)).toBe(false);
    expect(supportsCommands({})).toBe(false);
    expect(supportsCommands({ commands: "not-a-fn" })).toBe(false);
    expect(supportsCommands({ commands: async () => ({ commands: [] }) })).toBe(true);
  });

  it("filters discovered names and splits reported entries into sorted skills and commands", () => {
    const result = selectReported(
      [
        { name: "disk-skill", description: "Already on disk", argumentHint: "", kind: "skill" },
        { name: "zebra", description: "Bundled skill", argumentHint: "[arg]", kind: "skill" },
        { name: "alpha", description: "Default skill", argumentHint: "" },
        { name: "compact", description: "Compact conversation", argumentHint: "", kind: "command" },
        { name: "clear", description: "Clear history", argumentHint: "", kind: "command" },
      ],
      new Set(["disk-skill"]),
    );

    expect(result.skills).toEqual([
      { name: "alpha", description: "Default skill", argumentHint: "" },
      { name: "zebra", description: "Bundled skill", argumentHint: "[arg]" },
    ]);
    expect(result.commands).toEqual([
      { name: "clear", description: "Clear history", argumentHint: "" },
      { name: "compact", description: "Compact conversation", argumentHint: "" },
    ]);
  });
});

describe("skills-service handlers", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "paseo-skills-service-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("defaultSkillRoots derives paths from environment variables", () => {
    const roots = defaultSkillRoots({
      HOME: "/home/tester",
      CODEX_HOME: "/custom/codex",
      HERMES_HOME: "/custom/hermes",
      XDG_CONFIG_HOME: "/custom/xdg",
      PI_CODING_AGENT_DIR: "/custom/pi",
    });

    expect(roots.claudeHome).toBe("/home/tester/.claude");
    expect(roots.codexHome).toBe("/custom/codex");
    expect(roots.agentsHome).toBe("/home/tester/.agents");
    expect(roots.hermesHome).toBe("/custom/hermes");
    expect(roots.xdgConfigHome).toBe("/custom/xdg");
    expect(roots.piAgentDir).toBe("/custom/pi");
  });

  it("createListSkillsHandler merges disk skills with reported commands and falls back to current() when refresh() fails", async () => {
    const cwd = path.join(root, "workspace");
    const claudeHome = path.join(root, "claude-home");
    await createSkill(path.join(cwd, ".claude", "skills"), "disk-one", "disk-one", "On disk");

    const handle = {
      refresh: vi.fn().mockRejectedValue(new Error("refresh offline")),
      current: vi.fn().mockReturnValue({ provider: "claude", cwd }),
      commands: vi.fn().mockResolvedValue({
        commands: [
          {
            name: "disk-one",
            description: "Duplicate from runtime",
            argumentHint: "",
            kind: "skill",
          },
          { name: "bundled-skill", description: "Bundled", argumentHint: "[x]", kind: "skill" },
          { name: "help", description: "Show help", argumentHint: "", kind: "command" },
        ],
        error: null,
      }),
    };

    const ctx = {
      paseo: {
        agents: {
          ref: vi.fn().mockReturnValue(handle),
        },
      },
    } as unknown as PluginHandlerContext;

    const listHandler = createListSkillsHandler({ claudeHome });
    const result = await listHandler({ agentId: "agent-1" }, ctx);

    expect(result.provider).toBe("claude");
    expect(result.scanned).toBe(true);
    expect(result.cwd).toBe(cwd);
    expect(result.skills.map((s) => s.name)).toEqual(["disk-one"]);
    expect(result.reported).toEqual({
      available: true,
      error: null,
      skills: [{ name: "bundled-skill", description: "Bundled", argumentHint: "[x]" }],
      commands: [{ name: "help", description: "Show help", argumentHint: "" }],
    });
  });

  it("createListSkillsHandler captures commands() rejection in reported.error without failing", async () => {
    const cwd = path.join(root, "workspace");
    const codexHome = path.join(root, "codex-home");
    const agentsHome = path.join(root, "agents-home");
    await createSkill(path.join(cwd, ".codex", "skills"), "local-skill", "local-skill", "Works");

    const handle = {
      refresh: vi.fn().mockResolvedValue({ agent: { provider: "codex", cwd }, project: null }),
      current: vi.fn(),
      commands: vi.fn().mockRejectedValue(new Error("RPC transport closed")),
    };

    const ctx = {
      paseo: {
        agents: {
          ref: vi.fn().mockReturnValue(handle),
        },
      },
    } as unknown as PluginHandlerContext;

    const listHandler = createListSkillsHandler({
      codexHome,
      agentsHome,
      adminSkillsDir: path.join(root, "no-admin"),
    });
    const result = await listHandler({ agentId: "agent-2" }, ctx);

    expect(result.scanned).toBe(true);
    expect(result.skills.map((s) => s.name)).toEqual(["local-skill"]);
    expect(result.reported).toEqual({
      available: false,
      error: "RPC transport closed",
      skills: [],
      commands: [],
    });
  });

  it("createReadSkillHandler re-runs discovery, reads matched skill body, and rejects unknown skillId", async () => {
    const cwd = path.join(root, "workspace");
    const claudeHome = path.join(root, "claude-home");
    const skillPath = await createSkill(
      path.join(cwd, ".claude", "skills"),
      "review",
      "review",
      "Review code",
    );

    const handle = {
      refresh: vi.fn().mockResolvedValue({ agent: { provider: "claude", cwd }, project: null }),
      current: vi.fn(),
    };

    const ctx = {
      paseo: {
        agents: {
          ref: vi.fn().mockReturnValue(handle),
        },
      },
    } as unknown as PluginHandlerContext;

    const listHandler = createListSkillsHandler({ claudeHome });
    const readHandler = createReadSkillHandler({ claudeHome });

    const listed = await listHandler({ agentId: "agent-3" }, ctx);
    expect(listed.skills).toHaveLength(1);

    const read = await readHandler({ agentId: "agent-3", skillId: listed.skills[0].id }, ctx);
    expect(read).toEqual({
      name: "review",
      description: "Review code",
      path: skillPath,
      body: "Body for review",
    });

    await expect(readHandler({ agentId: "agent-3", skillId: "/etc/passwd" }, ctx)).rejects.toThrow(
      /Skill not found/,
    );
  });

  it("normalizes leading slashes, dedupes duplicates, and drops empty names in selectReported", () => {
    const split = selectReported(
      [
        { name: "/compact", description: "Compact", kind: "command" },
        { name: "compact", description: "Compact dup", kind: "command" },
        { name: "   ", description: "Blank" },
        { name: "/plan", description: "Plan mode", kind: "skill" },
        { name: "plan", description: "Plan dup", kind: "skill" },
      ],
      new Set(["plan"]),
    );
    expect(split).toEqual({
      skills: [],
      commands: [{ name: "compact", description: "Compact", argumentHint: "" }],
    });

    const roots = defaultSkillRoots({
      HOME: "/tmp/home-dir",
      CLAUDE_CONFIG_DIR: "   ",
      CLAUDE_HOME: "/tmp/custom-claude",
    });
    expect(roots.claudeHome).toBe("/tmp/custom-claude");
  });
});
