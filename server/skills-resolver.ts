import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { ReportedSkill, SkillEntry, SkillSourceKind } from "../shared/contracts.js";

export interface ParsedFrontmatter {
  frontmatter: Record<string, string>;
  body: string;
}

export interface SkillCandidateDir {
  dir: string;
  kind: SkillSourceKind;
  label: string;
  namePrefix?: string;
}

function unquoteScalar(value: string): string {
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function foldMultilineBlock(lines: readonly string[]): string {
  const paragraphs: string[] = [];
  let current: string[] = [];

  for (const line of lines) {
    if (line.trim() === "") {
      if (current.length > 0) {
        paragraphs.push(current.join(" "));
        current = [];
      }
    } else {
      current.push(line.trim());
    }
  }

  if (current.length > 0) {
    paragraphs.push(current.join(" "));
  }

  return paragraphs.join("\n");
}

function stripCommonIndent(lines: string[]): string[] {
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") {
    lines.pop();
  }
  const indents = lines
    .filter((line) => line.trim() !== "")
    .map((line) => /^(\s*)/.exec(line)?.[1].length ?? 0);
  const minIndent = indents.length > 0 ? Math.min(...indents) : 0;
  return lines.map((line) => (line.length >= minIndent ? line.slice(minIndent) : ""));
}

/**
 * Parses leading YAML-like `---` frontmatter (`key: value`, `>` folded and `|` literal multiline
 * scalars, skipping indented nested keys). Returns `{ frontmatter: {}, body: raw }` when the
 * opening or closing fence is missing.
 */
export function parseFrontmatter(raw: string): ParsedFrontmatter {
  const firstNewline = raw.indexOf("\n");
  if (firstNewline === -1) {
    return { frontmatter: {}, body: raw };
  }

  const firstLine = raw.slice(0, firstNewline).replace(/\r$/, "");
  if (firstLine !== "---") {
    return { frontmatter: {}, body: raw };
  }

  const fmLines: string[] = [];
  let pos = firstNewline + 1;
  let body: string | null = null;

  while (pos <= raw.length) {
    const nextNewline = raw.indexOf("\n", pos);
    const lineEnd = nextNewline === -1 ? raw.length : nextNewline;
    const line = raw.slice(pos, lineEnd).replace(/\r$/, "");

    if (line === "---") {
      body = nextNewline === -1 ? "" : raw.slice(nextNewline + 1);
      break;
    }

    fmLines.push(line);
    if (nextNewline === -1) {
      break;
    }
    pos = nextNewline + 1;
  }

  if (body === null) {
    return { frontmatter: {}, body: raw };
  }

  const frontmatter: Record<string, string> = {};
  let index = 0;

  while (index < fmLines.length) {
    const line = fmLines[index];
    if (line.trim() === "" || line.trimStart().startsWith("#") || /^\s/.test(line)) {
      index += 1;
      continue;
    }

    const match = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
    if (!match) {
      index += 1;
      continue;
    }

    const key = match[1];
    const rawValue = match[2].trim();

    if (/^[>|][-+]?$/.test(rawValue)) {
      const isFolded = rawValue.startsWith(">");
      const blockLines: string[] = [];
      index += 1;

      while (index < fmLines.length) {
        const nextLine = fmLines[index];
        if (nextLine.trim() === "" || /^\s/.test(nextLine)) {
          blockLines.push(nextLine);
          index += 1;
        } else {
          break;
        }
      }

      const unindented = stripCommonIndent(blockLines);
      frontmatter[key] = isFolded ? foldMultilineBlock(unindented) : unindented.join("\n");
      continue;
    }

    if (rawValue.length > 0) {
      frontmatter[key] = unquoteScalar(rawValue);
    }

    index += 1;
  }

  return { frontmatter, body };
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    const st = await stat(targetPath);
    return st.isDirectory() || st.isFile();
  } catch {
    return false;
  }
}

async function isDirectoryFollowingSymlinks(targetPath: string): Promise<boolean> {
  try {
    const st = await stat(targetPath);
    return st.isDirectory();
  } catch {
    return false;
  }
}

/**
 * Walks up from `cwd` looking for a `.git` directory or file (worktrees/submodules).
 * Returns `null` when reaching filesystem root without finding `.git`.
 */
export async function findRepoRoot(cwd: string): Promise<string | null> {
  let current = path.resolve(cwd);

  while (true) {
    if (await pathExists(path.join(current, ".git"))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

/**
 * Returns resolved directories starting from `cwd` walking up to the git repo root (inclusive),
 * or `[path.resolve(cwd)]` if `cwd` is outside a git repository.
 */
export async function dirsUpToRepoRoot(cwd: string): Promise<string[]> {
  const resolvedCwd = path.resolve(cwd);
  const repoRoot = await findRepoRoot(resolvedCwd);
  if (!repoRoot) {
    return [resolvedCwd];
  }

  const dirs: string[] = [];
  let current = resolvedCwd;
  while (true) {
    dirs.push(current);
    if (current === repoRoot) {
      break;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }

  return dirs;
}

function formatPrefixedSkillName(rawName: string, namePrefix?: string): string {
  if (!namePrefix) {
    return rawName;
  }
  if (rawName.startsWith(`${namePrefix}:`)) {
    return rawName;
  }
  return `${namePrefix}:${rawName}`;
}

/**
 * Scans candidate skill directories in order, deduplicates directories by `path.resolve`,
 * inspects direct child directories and symlinks containing `SKILL.md`, enforces non-empty
 * `name` and `description`, applies first-wins deduplication by skill `name`, and returns entries
 * sorted alphabetically by `name`.
 */
export async function readSkillCandidates(
  candidates: readonly SkillCandidateDir[],
): Promise<SkillEntry[]> {
  const seenDirs = new Set<string>();
  const discoveredByName = new Map<string, SkillEntry>();

  for (const candidate of candidates) {
    const resolvedDir = path.resolve(candidate.dir);
    if (seenDirs.has(resolvedDir)) {
      continue;
    }
    seenDirs.add(resolvedDir);

    let dirents;
    try {
      dirents = await readdir(resolvedDir, { withFileTypes: true });
    } catch {
      continue;
    }

    dirents.sort((a, b) => a.name.localeCompare(b.name));

    for (const dirent of dirents) {
      const childPath = path.join(resolvedDir, dirent.name);
      if (dirent.isSymbolicLink()) {
        if (!(await isDirectoryFollowingSymlinks(childPath))) {
          continue;
        }
      } else if (!dirent.isDirectory()) {
        continue;
      }

      const skillFilePath = path.join(childPath, "SKILL.md");
      let raw: string;
      try {
        raw = await readFile(skillFilePath, "utf8");
      } catch {
        continue;
      }

      const { frontmatter } = parseFrontmatter(raw);
      const rawName = frontmatter.name?.trim();
      const description = frontmatter.description?.trim();
      if (!rawName || !description) {
        continue;
      }

      const name = formatPrefixedSkillName(rawName, candidate.namePrefix);

      if (discoveredByName.has(name)) {
        continue;
      }

      discoveredByName.set(name, {
        id: `${candidate.kind}:${name}`,
        name,
        description,
        source: {
          kind: candidate.kind,
          label: candidate.label,
          dir: resolvedDir,
        },
        path: skillFilePath,
        userInvocable: frontmatter["user-invocable"] !== "false",
        status: "discovered",
      });
    }
  }

  return Array.from(discoveredByName.values()).sort((a, b) => a.name.localeCompare(b.name));
}

const HERMES_EXCLUDED_DIRS = new Set([
  ".git",
  ".github",
  ".hub",
  ".archive",
  ".curator_backups",
  ".locks",
  ".venv",
  "venv",
  "node_modules",
  "site-packages",
  "__pycache__",
  ".tox",
  ".nox",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  "_org",
]);

function buildAncestorCandidates(
  dirs: readonly string[],
  relativeSkillDirs: readonly (readonly string[])[],
): SkillCandidateDir[] {
  const candidates: SkillCandidateDir[] = [];
  for (let i = 0; i < dirs.length; i += 1) {
    const kind: SkillSourceKind = i === 0 ? "project" : "repo";
    const label = i === 0 ? "Project" : "Repo";
    for (const segments of relativeSkillDirs) {
      candidates.push({
        dir: path.join(dirs[i], ...segments),
        kind,
        label,
      });
    }
  }
  return candidates;
}

function isPathInsideOrEqual(targetPath: string, containerPath: string): boolean {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedContainer = path.resolve(containerPath);
  const rel = path.relative(resolvedContainer, resolvedTarget);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function extractPluginName(pluginKey: string): string {
  const atIndex = pluginKey.lastIndexOf("@");
  return atIndex > 0 ? pluginKey.slice(0, atIndex) : pluginKey;
}

async function readClaudePluginCandidates(
  cwd: string,
  claudeHome: string,
): Promise<SkillCandidateDir[]> {
  const manifestPath = path.join(claudeHome, "plugins", "installed_plugins.json");
  let raw: string;
  try {
    raw = await readFile(manifestPath, "utf8");
  } catch {
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  if (!parsed || typeof parsed !== "object") {
    return [];
  }

  const pluginsField = (parsed as { plugins?: unknown }).plugins;
  if (!pluginsField || typeof pluginsField !== "object") {
    return [];
  }

  const candidates: SkillCandidateDir[] = [];
  const entries = Object.entries(pluginsField as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b),
  );

  for (const [pluginKey, value] of entries) {
    const pluginName = extractPluginName(pluginKey);
    const items = Array.isArray(value) ? value : [value];

    for (const item of items) {
      if (!item || typeof item !== "object") {
        continue;
      }
      const record = item as { installPath?: unknown; projectPath?: unknown; scope?: unknown };
      if (typeof record.installPath !== "string" || record.installPath.trim() === "") {
        continue;
      }

      const projectPath = typeof record.projectPath === "string" ? record.projectPath.trim() : "";
      if (projectPath) {
        if (!isPathInsideOrEqual(cwd, projectPath)) {
          continue;
        }
      } else if (record.scope === "project" || record.scope === "local") {
        continue;
      }

      candidates.push({
        dir: path.join(record.installPath, "skills"),
        kind: "plugin",
        label: pluginName,
        namePrefix: pluginName,
      });
    }
  }

  return candidates;
}

export async function resolveClaudeSkills(options: {
  cwd: string;
  claudeHome: string;
}): Promise<SkillEntry[]> {
  const dirs = await dirsUpToRepoRoot(options.cwd);
  const pluginCandidates = await readClaudePluginCandidates(options.cwd, options.claudeHome);

  return readSkillCandidates([
    ...buildAncestorCandidates(dirs, [[".claude", "skills"]]),
    { dir: path.join(options.claudeHome, "skills"), kind: "personal", label: "Personal" },
    ...pluginCandidates,
  ]);
}

export async function resolveCodexSkills(options: {
  cwd: string;
  codexHome: string;
  agentsHome: string;
  adminSkillsDir?: string;
}): Promise<SkillEntry[]> {
  const dirs = await dirsUpToRepoRoot(options.cwd);
  const candidates: SkillCandidateDir[] = [
    ...buildAncestorCandidates(dirs, [
      [".agents", "skills"],
      [".codex", "skills"],
    ]),
    { dir: path.join(options.agentsHome, "skills"), kind: "personal", label: "Personal" },
    { dir: path.join(options.codexHome, "skills"), kind: "personal", label: "Personal" },
  ];

  if (options.adminSkillsDir) {
    candidates.push({ dir: options.adminSkillsDir, kind: "admin", label: "Admin" });
  }

  return readSkillCandidates(candidates);
}

export async function resolveHermesSkills(options: { hermesHome: string }): Promise<SkillEntry[]> {
  const skillsRoot = path.join(options.hermesHome, "skills");
  const candidates: SkillCandidateDir[] = [
    { dir: skillsRoot, kind: "personal", label: "Personal" },
  ];

  let dirents;
  try {
    dirents = await readdir(skillsRoot, { withFileTypes: true });
  } catch {
    return [];
  }

  dirents.sort((a, b) => a.name.localeCompare(b.name));

  for (const dirent of dirents) {
    if (HERMES_EXCLUDED_DIRS.has(dirent.name)) {
      continue;
    }

    const childPath = path.join(skillsRoot, dirent.name);
    if (dirent.isSymbolicLink()) {
      if (!(await isDirectoryFollowingSymlinks(childPath))) {
        continue;
      }
    } else if (!dirent.isDirectory()) {
      continue;
    }

    if (await pathExists(path.join(childPath, "SKILL.md"))) {
      continue;
    }

    candidates.push({ dir: childPath, kind: "personal", label: "Personal" });
  }

  return readSkillCandidates(candidates);
}

export async function resolveAntigravitySkills(options: {
  cwd: string;
  agentsHome: string;
  geminiHome: string;
}): Promise<SkillEntry[]> {
  const dirs = await dirsUpToRepoRoot(options.cwd);
  return readSkillCandidates([
    ...buildAncestorCandidates(dirs, [
      [".agents", "skills"],
      [".gemini", "skills"],
    ]),
    { dir: path.join(options.agentsHome, "skills"), kind: "personal", label: "Personal" },
    { dir: path.join(options.geminiHome, "config", "skills"), kind: "personal", label: "Personal" },
    { dir: path.join(options.geminiHome, "skills"), kind: "personal", label: "Personal" },
    {
      dir: path.join(options.geminiHome, "antigravity-cli", "builtin", "skills"),
      kind: "admin",
      label: "Builtin",
    },
  ]);
}

export async function resolveOpenCodeSkills(options: {
  cwd: string;
  agentsHome: string;
  xdgConfigHome: string;
  opencodeHome: string;
}): Promise<SkillEntry[]> {
  const dirs = await dirsUpToRepoRoot(options.cwd);
  return readSkillCandidates([
    ...buildAncestorCandidates(dirs, [
      [".opencode", "skills"],
      [".agents", "skills"],
    ]),
    {
      dir: path.join(options.xdgConfigHome, "opencode", "skills"),
      kind: "personal",
      label: "Personal",
    },
    { dir: path.join(options.opencodeHome, "skills"), kind: "personal", label: "Personal" },
    { dir: path.join(options.agentsHome, "skills"), kind: "personal", label: "Personal" },
  ]);
}

export async function resolvePiSkills(options: {
  cwd: string;
  agentsHome: string;
  piAgentDir: string;
  ompAgentDir: string;
  provider: "pi" | "omp";
}): Promise<SkillEntry[]> {
  const dirs = await dirsUpToRepoRoot(options.cwd);
  const relativeSkillDirs =
    options.provider === "omp"
      ? [
          [".omp", "skills"],
          [".pi", "skills"],
          [".agents", "skills"],
        ]
      : [
          [".pi", "skills"],
          [".agents", "skills"],
        ];

  const personalCandidates: SkillCandidateDir[] =
    options.provider === "omp"
      ? [
          { dir: path.join(options.ompAgentDir, "skills"), kind: "personal", label: "Personal" },
          { dir: path.join(options.piAgentDir, "skills"), kind: "personal", label: "Personal" },
          { dir: path.join(options.agentsHome, "skills"), kind: "personal", label: "Personal" },
        ]
      : [
          { dir: path.join(options.piAgentDir, "skills"), kind: "personal", label: "Personal" },
          { dir: path.join(options.agentsHome, "skills"), kind: "personal", label: "Personal" },
        ];

  return readSkillCandidates([
    ...buildAncestorCandidates(dirs, relativeSkillDirs),
    ...personalCandidates,
  ]);
}

export interface ReportedCommandInput {
  name: string;
  description?: string;
  argumentHint?: string;
  kind?: string;
}

export interface CommandsCapableHandle {
  commands(options?: unknown): Promise<{
    commands: readonly ReportedCommandInput[];
    error?: string | null;
  }>;
}

export function supportsCommands(handle: unknown): handle is CommandsCapableHandle {
  return (
    handle !== null &&
    typeof handle === "object" &&
    "commands" in handle &&
    typeof (handle as { commands?: unknown }).commands === "function"
  );
}

export function selectReported(
  commands: readonly ReportedCommandInput[],
  discoveredNames: ReadonlySet<string> | Iterable<string>,
): { skills: ReportedSkill[]; commands: ReportedSkill[] } {
  const discovered =
    discoveredNames instanceof Set ? discoveredNames : new Set<string>(discoveredNames);

  const seen = new Set(discovered);
  const skills: ReportedSkill[] = [];
  const reportedCommands: ReportedSkill[] = [];

  for (const item of commands) {
    const normalizedName = item.name.trim().replace(/^\/+/, "");
    if (!normalizedName || seen.has(normalizedName)) {
      continue;
    }
    seen.add(normalizedName);
    const entry: ReportedSkill = {
      name: normalizedName,
      description: item.description ?? "",
      argumentHint: item.argumentHint ?? "",
    };
    if (item.kind === "command") {
      reportedCommands.push(entry);
    } else {
      skills.push(entry);
    }
  }

  skills.sort((a, b) => a.name.localeCompare(b.name));
  reportedCommands.sort((a, b) => a.name.localeCompare(b.name));

  return { skills, commands: reportedCommands };
}
