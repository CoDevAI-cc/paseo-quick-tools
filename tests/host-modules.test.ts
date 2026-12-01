import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

type ModuleTarget = "client" | "server" | "shared";

const SHARED_HOST_MODULES = new Set(["zod", "@getpaseo/plugin"]);

const CLIENT_HOST_MODULES = new Set([
  ...SHARED_HOST_MODULES,
  "react",
  "react-native",
  "@tanstack/react-query",
  "@getpaseo/plugin/client",
  "@getpaseo/plugin/client/ui",
]);

const SERVER_HOST_MODULES = new Set([
  ...SHARED_HOST_MODULES,
  "@getpaseo/plugin/server",
  "@getpaseo/plugin/server/provider",
  "@getpaseo/plugin/server/usage",
  "@getpaseo/plugin/server/acp",
]);

const FORBIDDEN_DOM_GLOBAL_RE = /\b(?:window|document|localStorage|sessionStorage|navigator)\b/;

function collectSourceFiles(entryNames: readonly string[]): string[] {
  const results: string[] = [];
  for (const name of entryNames) {
    const full = path.join(pluginRoot, name);
    const st = statSync(full, { throwIfNoEntry: false });
    if (!st) continue;
    if (st.isFile()) {
      results.push(full);
      continue;
    }
    if (st.isDirectory()) {
      for (const child of readdirSync(full, { withFileTypes: true })) {
        const childPath = path.join(full, child.name);
        if (child.isDirectory()) {
          results.push(...collectSourceFiles([path.relative(pluginRoot, childPath)]));
        } else if (/\.(?:ts|tsx|mts|cts)$/i.test(child.name)) {
          results.push(childPath);
        }
      }
    }
  }
  return results.sort();
}

function classifyTarget(relPath: string): ModuleTarget {
  if (relPath === "index.server.ts" || relPath.startsWith("server/")) return "server";
  if (relPath === "index.client.tsx" || relPath.startsWith("client/")) return "client";
  if (relPath.startsWith("shared/")) return "shared";
  throw new Error(`Unexpected module path outside client/server/shared: ${relPath}`);
}

function extractSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  const staticRe =
    /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[^"';]+?\s+from\s+)?["']([^"']+)["']/g;
  const dynamicRe = /\bimport\(\s*["']([^"']+)["']\s*\)/g;
  const requireRe = /\brequire\(\s*["']([^"']+)["']\s*\)/g;
  for (const re of [staticRe, dynamicRe, requireRe]) {
    for (const match of source.matchAll(re)) {
      if (match[1]) specifiers.push(match[1]);
    }
  }
  return specifiers;
}

function assertRelativeBoundary(
  importerPath: string,
  importerTarget: ModuleTarget,
  specifier: string,
): void {
  const resolved = path.resolve(path.dirname(importerPath), specifier);
  const rel = path.relative(pluginRoot, resolved).replaceAll("\\", "/");
  expect(rel.startsWith(".."), `${importerPath} escapes plugin root via "${specifier}"`).toBe(
    false,
  );

  const normalizedSourceRel = rel.replace(/\.(?:js|jsx|mjs|cjs)$/i, ".ts");
  const targetDir = normalizedSourceRel.split("/")[0];
  if (importerTarget === "shared") {
    expect(
      targetDir === "shared",
      `${importerPath} (shared) must not import "${specifier}" outside shared/`,
    ).toBe(true);
    return;
  }
  if (importerTarget === "client") {
    expect(
      targetDir !== "server" && normalizedSourceRel !== "index.server.ts",
      `${importerPath} (client) must not import server module "${specifier}"`,
    ).toBe(true);
    return;
  }
  expect(
    targetDir !== "client" && normalizedSourceRel !== "index.client.tsx",
    `${importerPath} (server) must not import client module "${specifier}"`,
  ).toBe(true);
}

describe("standalone host module boundary", () => {
  it("enforces per-target Paseo host module allowlists and client/server/shared isolation", () => {
    const files = collectSourceFiles([
      "index.client.tsx",
      "index.server.ts",
      "client",
      "server",
      "shared",
    ]);
    expect(files.length).toBeGreaterThan(0);

    for (const filePath of files) {
      const rel = path.relative(pluginRoot, filePath).replaceAll("\\", "/");
      const target = classifyTarget(rel);
      const content = readFileSync(filePath, "utf8");
      const allowed =
        target === "server"
          ? SERVER_HOST_MODULES
          : target === "client"
            ? CLIENT_HOST_MODULES
            : SHARED_HOST_MODULES;

      for (const specifier of extractSpecifiers(content)) {
        if (specifier.startsWith("./") || specifier.startsWith("../")) {
          assertRelativeBoundary(filePath, target, specifier);
          continue;
        }
        expect(specifier).not.toBe("@getpaseo/client");
        expect(specifier.startsWith("@getpaseo/client/")).toBe(false);

        if (specifier.startsWith("node:")) {
          expect(target, `${rel} must not import Node builtin "${specifier}"`).toBe("server");
          continue;
        }

        expect(
          allowed.has(specifier),
          `${rel} (${target}) imports non-whitelisted module "${specifier}"`,
        ).toBe(true);
      }

      if (target === "client" || target === "shared") {
        expect(
          FORBIDDEN_DOM_GLOBAL_RE.test(content),
          `${rel} must not reference browser DOM globals directly`,
        ).toBe(false);
      }
    }
  });
});
