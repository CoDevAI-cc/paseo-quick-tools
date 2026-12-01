// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readJson<T>(relPath: string): T {
  return JSON.parse(readFileSync(path.join(pluginRoot, relPath), "utf8")) as T;
}

function collectFiles(directory: string, exts?: RegExp): string[] {
  if (!existsSync(directory)) return [];
  const results: string[] = [];
  for (const name of readdirSync(directory)) {
    const fullPath = path.join(directory, name);
    if (statSync(fullPath).isDirectory()) {
      results.push(...collectFiles(fullPath, exts));
    } else if (!exts || exts.test(name)) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("manifest, assets, version, and overview compliance", () => {
  it("declares valid local icon and media screenshots in paseo-plugin.json", () => {
    const manifest = readJson<{
      id: string;
      icon?: string;
      media?: string[];
      requirements?: { paseo?: string };
    }>("paseo-plugin.json");

    expect(manifest.id).toBe("quick-tools");
    expect(manifest.icon).toBe("assets/logo.png");
    expect(existsSync(path.join(pluginRoot, manifest.icon!))).toBe(true);
    expect(existsSync(path.join(pluginRoot, "assets/logo.svg"))).toBe(true);
    expect(existsSync(path.join(pluginRoot, "assets/logo-mono.svg"))).toBe(true);
    expect(manifest.requirements?.paseo).toBe(">=0.17.3");

    expect(Array.isArray(manifest.media)).toBe(true);
    expect((manifest.media ?? []).length).toBeGreaterThanOrEqual(1);
    for (const item of manifest.media ?? []) {
      expect(item.startsWith("assets/screenshots/")).toBe(true);
      expect(item).toMatch(/\.(png|jpe?g|webp|gif)$/i);
      const abs = path.join(pluginRoot, item);
      expect(existsSync(abs)).toBe(true);
      expect(statSync(abs).size).toBeGreaterThan(1024);
    }
  });

  it("includes runtime entries, overviews, and assets in package.json files", () => {
    const pkg = readJson<{ version: string; files: string[] }>("package.json");

    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
    for (const required of [
      "paseo-plugin.json",
      "OVERVIEW.md",
      "OVERVIEW.*.md",
      "assets/",
      "index.client.tsx",
      "index.server.ts",
      "client/",
      "server/",
      "shared/",
    ]) {
      expect(pkg.files).toContain(required);
    }
    expect(pkg.files).not.toContain("preview/");
    expect(pkg.files).not.toContain("tests/");
    expect(pkg.files).not.toContain("docs/");
    expect(pkg.files).not.toContain("scripts/");
  });

  it("keeps README version badges aligned with package.json version", () => {
    const pkg = readJson<{ version: string }>("package.json");
    const badgeVersion = pkg.version.replaceAll("-", "--");
    for (const readmeName of ["README.md", "README.zh-CN.md"]) {
      const text = readFileSync(path.join(pluginRoot, readmeName), "utf8");
      expect(text).toContain(`version-${badgeVersion}-`);
    }
  });

  it("keeps OVERVIEW files compliant with Paseo Registry validator rules", () => {
    const forbidden = /\b(paseo\s+plugin\s+add|npm\s+install|npm\s+i)\b/i;
    for (const file of ["OVERVIEW.md", "OVERVIEW.zh-CN.md"]) {
      const content = readFileSync(path.join(pluginRoot, file), "utf8");
      expect(content).not.toMatch(forbidden);
    }
  });

  it("keeps preview showcase data 100% fictional and free of personal paths or credentials", () => {
    const filesToScan = [
      ...collectFiles(path.join(pluginRoot, "preview"), /\.(ts|tsx|mjs|html)$/i),
      ...collectFiles(path.join(pluginRoot, "assets"), /\.svg$/i),
      ...collectFiles(path.join(pluginRoot, "docs"), /\.md$/i),
      path.join(pluginRoot, "AGENTS.md"),
      path.join(pluginRoot, "README.md"),
      path.join(pluginRoot, "README.zh-CN.md"),
      path.join(pluginRoot, "OVERVIEW.md"),
      path.join(pluginRoot, "OVERVIEW.zh-CN.md"),
      path.join(pluginRoot, "RELEASING.md"),
    ];

    const genericSecretPatterns = [
      /\/Users\/(?!dev\b)[^/\s"'`<>]+/i,
      /\/home\/(?!dev\b|runner\b)[^/\s"'`<>]+/i,
      /\bghp_[A-Za-z0-9]{20,}\b/,
      /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
      /\bglpat-[A-Za-z0-9_-]{16,}\b/,
      /\bsk-[A-Za-z0-9]{20,}\b/,
      /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    ];

    for (const file of filesToScan) {
      const text = readFileSync(file, "utf8");
      const rel = path.relative(pluginRoot, file);
      for (const pattern of genericSecretPatterns) {
        expect(text, `${rel} matched ${pattern}`).not.toMatch(pattern);
      }
    }

    // Strict allowlist on the fictional showcase identities used by the preview
    // harness and the captured screenshots.
    const showcase = readFileSync(path.join(pluginRoot, "preview", "showcase.tsx"), "utf8");
    for (const identity of [
      "acme-storefront",
      "checkout-flow",
      "mac-studio-01",
      "feat/checkout-flow",
    ]) {
      expect(showcase, `showcase.tsx should contain fictional identity ${identity}`).toContain(
        identity,
      );
    }
    expect(showcase).not.toContain("/Users/");
    expect(showcase).not.toContain("/home/");
  });
});
