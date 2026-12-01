#!/usr/bin/env node
/**
 * Generate multi-platform release promotion drafts and webhook payloads
 * from package.json, paseo-plugin.json, and release notes / git log.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PROTECTED_TOP_DIRS = new Set([
  ".git",
  ".github",
  "assets",
  "client",
  "docs",
  "preview",
  "scripts",
  "server",
  "shared",
  "tests",
]);
const TAG_PATTERN = /^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$/;

function requireValue(argv, index, flag) {
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

function parseArgs(argv) {
  const args = {
    tag: "",
    notesFile: "",
    outDir: path.join(rootDir, "dist", "promo"),
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--tag") {
      args.tag = requireValue(argv, i, "--tag");
      i++;
    } else if (arg === "--notes-file") {
      args.notesFile = requireValue(argv, i, "--notes-file");
      i++;
    } else if (arg === "--out-dir") {
      args.outDir = path.resolve(requireValue(argv, i, "--out-dir"));
      i++;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (args.tag && !TAG_PATTERN.test(args.tag)) {
    throw new Error(`Invalid SemVer tag '${args.tag}'. Expected vX.Y.Z`);
  }

  const relOut = path.relative(rootDir, args.outDir);
  if (relOut.startsWith("..") || path.isAbsolute(relOut)) {
    throw new Error(`--out-dir must stay inside the repository: ${args.outDir}`);
  }
  const topSegment = relOut.split(path.sep)[0];
  if (!topSegment || topSegment === "." || PROTECTED_TOP_DIRS.has(topSegment)) {
    throw new Error(`--out-dir cannot target protected directory: ${args.outDir}`);
  }

  return args;
}

function readJson(relPath) {
  return JSON.parse(readFileSync(path.join(rootDir, relPath), "utf8"));
}

function getRecentCommits(targetTag) {
  try {
    const tags = execFileSync("git", ["tag", "--list", "v*", "--sort=-v:refname"], {
      cwd: rootDir,
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .filter((t) => TAG_PATTERN.test(t));

    let logArgs = ["log", "-n", "8", "--pretty=format:- %s"];
    if (tags.length > 0) {
      const targetIndex = tags.indexOf(targetTag);
      if (targetIndex >= 0 && tags[targetIndex + 1]) {
        logArgs = ["log", `${tags[targetIndex + 1]}..${targetTag}`, "--pretty=format:- %s"];
      } else if (targetIndex === -1) {
        logArgs = ["log", `${tags[0]}..HEAD`, "--pretty=format:- %s"];
      }
    }

    const out = execFileSync("git", logArgs, { cwd: rootDir, encoding: "utf8" }).trim();
    if (out) {
      // Release commits are ceremony, not highlights; skip them when the tag
      // points at the chore(release) commit itself.
      const meaningful = out.split("\n").filter((line) => !/^-\s+chore\(release\)/.test(line));
      if (meaningful.length > 0) return meaningful.join("\n");
    }
  } catch {
    // fallback below
  }
  return "- One-click quick prompts, slash shortcuts, ephemeral AI suggestions, and automated Local / WT workspace labeling.";
}

function truncateToGraphemes(text, maxGraphemes) {
  const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
  const graphemes = Array.from(segmenter.segment(text), (s) => s.segment);
  if (graphemes.length <= maxGraphemes) return text;
  if (maxGraphemes <= 1) return "";
  return `${graphemes.slice(0, maxGraphemes - 1).join("")}…`;
}

function buildSocialPost({ name, tag, highlight, repoUrl, installCmd }) {
  const header = `${name} ${tag} for Paseo is out!`;
  const footer = [
    `Try the interactive demo (fictional data): ${demoUrl}`,
    `GitHub & docs: ${repoUrl}`,
    `Install: ${installCmd}`,
    `#Paseo #AIAgents #DevTools`,
  ].join("\n");

  const fixedOverhead = `${header}\n\n\n\n${footer}`;
  const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
  const fixedLen = Array.from(segmenter.segment(fixedOverhead)).length;
  const maxHighlightLen = Math.max(0, 280 - fixedLen);
  const fittedHighlight = truncateToGraphemes(highlight, maxHighlightLen);

  return [header, "", fittedHighlight, "", footer]
    .filter((line, idx) => idx !== 2 || line)
    .join("\n");
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const pkg = readJson("package.json");
  const manifest = readJson("paseo-plugin.json");

  const version = pkg.version;
  const tag = args.tag || `v${version}`;
  const paseoReq = manifest.requirements?.paseo ?? ">=0.17.3";
  const repoUrl = "https://github.com/CoDevAI-cc/paseo-quick-tools";
  const demoUrl = "https://codevai-cc.github.io/paseo-quick-tools/";
  const installCmd = "paseo plugin install git:CoDevAI-cc/paseo-quick-tools";

  let releaseNotes = "";
  if (args.notesFile) {
    if (!existsSync(args.notesFile)) {
      throw new Error(`--notes-file does not exist: ${args.notesFile}`);
    }
    releaseNotes = readFileSync(args.notesFile, "utf8").trim();
  }
  if (!releaseNotes) {
    releaseNotes = getRecentCommits(tag);
  }

  const shortHighlight =
    releaseNotes
      .split("\n")
      .map((line) => line.replace(/^[-*#>\s]+/, "").trim())
      .find((line) => line.length > 0 && line.length <= 120) ?? manifest.description;

  const socialEn = buildSocialPost({
    name: manifest.name,
    tag,
    highlight: shortHighlight,
    repoUrl,
    installCmd,
  });

  const communityEn = [
    `# Show HN / Reddit: ${manifest.name} ${tag} — Quick prompts & workspace shortcuts for Paseo`,
    "",
    `When driving coding agents inside Paseo, small interactions add up fast:`,
    `1. Re-typing the same review/fix/test prompts for every conversation.`,
    `2. Missing the exact moment an agent asks "proceed? (y/n)" and context-switching away.`,
    `3. Losing track of which workspaces are local checkouts and which are Git worktrees.`,
    "",
    `**${manifest.name} (${tag})** solves this inside Paseo:`,
    `- **Composer popover & prompt grid**: One-click prompts with per-prompt icons, color badges, and slash shortcuts.`,
    `- **Ephemeral AI suggestions**: Extracts confirmed \`[y/n]\` or anchored choice lists from the latest assistant message, one tap to reply.`,
    `- **Rule & profile triggers**: Surface prompts by keywords, regex, agent status, or agent profile.`,
    `- **Global & project prompt manager + automated Local / WT labeling**: Per-project overrides, ordering, and badge colors.`,
    "",
    `## What's New in ${tag}`,
    releaseNotes,
    "",
    `- Live interactive demo (fictional data only): ${demoUrl}`,
    `- Screenshots: ${repoUrl}#interface-preview`,
    `- GitHub & Docs: ${repoUrl}`,
    `- Install: \`${installCmd}\``,
  ].join("\n");

  const communityZh = [
    `# ${manifest.name} ${tag} 发布：面向 Paseo 的一键快捷提示词、斜杠指令与工作区自动标签`,
    "",
    `在 Paseo 中驱动 AI Agent 日常开发时，最常见的重复摩擦是：`,
    `1. **高频提示词重复输入**：Review / Fix / 跑测试等固定提示词每次会话都要手打；`,
    `2. **错过确认时机**：Agent 抛出 "是否继续 (y/n)" 时人不在屏幕前，上下文切换后还得回翻；`,
    `3. **工作区类型混乱**：分不清哪些是本地检出、哪些是 Git Worktree，复制路径全靠手选。`,
    "",
    `**${manifest.name} (${tag})** 为 Paseo 提供快捷效率层：`,
    `- **输入框浮窗与提示词网格**：一键发送常用提示词，支持图标、配色徽章与斜杠快捷指令；`,
    `- **AI 临时建议**：自动从最新助手消息提取 \`[y/n]\` 确认或选项列表，一键回复；`,
    `- **规则与 Profile 触发**：按关键词、正则、Agent 状态或 Profile 动态出现；`,
    `- **全局/项目提示词管理 + 自动 Local / WT 标签**：项目级覆盖、排序与徽章配色。`,
    "",
    `## ${tag} 更新摘要`,
    releaseNotes,
    "",
    `- 在线交互沙盒（免安装，纯虚构脱敏数据）：${demoUrl}`,
    `- 截图预览：${repoUrl}#interface-preview`,
    `- 开源仓库：${repoUrl}`,
    `- 安装命令：\`${installCmd}\``,
  ].join("\n");

  const discordPayload = {
    username: "Quick Tools Release Bot",
    embeds: [
      {
        title: `${manifest.name} ${tag} Released`,
        url: `${repoUrl}/releases/tag/${tag}`,
        description: manifest.description,
        color: 0x10b981,
        fields: [
          {
            name: "Highlights",
            value: releaseNotes.slice(0, 1000) || manifest.description,
          },
          {
            name: "Install",
            value: `\`${installCmd}\``,
            inline: true,
          },
          {
            name: "Screenshots",
            value: `[Interface Preview](${repoUrl}#interface-preview)`,
            inline: true,
          },
        ],
        footer: {
          text: `${pkg.name} • Paseo ${paseoReq}`,
        },
      },
    ],
  };

  mkdirSync(args.outDir, { recursive: true });
  writeFileSync(path.join(args.outDir, "social-en.md"), `${socialEn}\n`, "utf8");
  writeFileSync(path.join(args.outDir, "community-en.md"), `${communityEn}\n`, "utf8");
  writeFileSync(path.join(args.outDir, "community-zh.md"), `${communityZh}\n`, "utf8");
  writeFileSync(
    path.join(args.outDir, "discord-payload.json"),
    `${JSON.stringify(discordPayload, null, 2)}\n`,
    "utf8",
  );

  console.log(`Generated promotion assets for ${tag} in ${args.outDir}`);
}

main();
