// @vitest-environment node
import { spawnSync, type ExecFileSyncOptions } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

interface MockAgent {
  destroy: () => void;
}

interface HttpResponse {
  status: number;
  ok: boolean;
  text: string;
}

interface RegistryPinCheckDeps {
  readPkg?: () => { version: string };
  git?: (args: string[]) => string;
  createAgent?: () => MockAgent;
  request?: (
    url: string,
    options: { agent: MockAgent; headers: Record<string, string> },
  ) => Promise<HttpResponse>;
  log?: (...args: unknown[]) => void;
  error?: (...args: unknown[]) => void;
}

interface RegistryPinCheckModule {
  EXIT_PIN_LAG: number;
  runRegistryPinCheck: (deps?: RegistryPinCheckDeps) => Promise<number>;
}

type ExecLike = (
  file: string,
  args: readonly string[],
  options?: ExecFileSyncOptions,
) => string | Buffer | null;

interface PrepareReleaseModule {
  git: (args: string[], options?: ExecFileSyncOptions, exec?: ExecLike) => string;
}

const MATCHING_COMMIT = "1111111111111111111111111111111111111111";
const LAGGING_COMMIT = "2222222222222222222222222222222222222222";
const ORIGIN_URL = "https://github.com/CoDevAI-cc/paseo-quick-tools.git";

let registryPinCheck: RegistryPinCheckModule;
let prepareRelease: PrepareReleaseModule;

beforeAll(async () => {
  const registryCheckUrl = pathToFileURL(
    path.join(pluginRoot, "scripts", "registry-pin-check.mjs"),
  ).href;
  const prepareReleaseUrl = pathToFileURL(
    path.join(pluginRoot, "scripts", "prepare-release.mjs"),
  ).href;

  registryPinCheck = (await import(/* @vite-ignore */ registryCheckUrl)) as RegistryPinCheckModule;
  prepareRelease = (await import(/* @vite-ignore */ prepareReleaseUrl)) as PrepareReleaseModule;
});

function extractStepRunScript(workflow: string, stepName: string): string {
  const lines = workflow.split(/\r?\n/);
  const stepHeader = `- name: ${stepName}`;
  const stepIndex = lines.findIndex((line) => line.trim() === stepHeader);
  if (stepIndex === -1) {
    throw new Error(`Could not find workflow step: ${stepName}`);
  }

  let runIndex = -1;
  for (let i = stepIndex + 1; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("- name:") || trimmed.startsWith("- uses:")) {
      break;
    }
    if (trimmed === "run: |") {
      runIndex = i;
      break;
    }
  }
  if (runIndex === -1) {
    throw new Error(`Could not find 'run: |' block for step: ${stepName}`);
  }

  const runIndent = lines[runIndex].indexOf("run: |");
  const bodyLines: string[] = [];
  let blockIndent: number | null = null;

  for (let i = runIndex + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "") {
      bodyLines.push("");
      continue;
    }
    const indent = line.length - line.trimStart().length;
    if (indent <= runIndent) {
      break;
    }
    if (blockIndent === null || indent < blockIndent) {
      blockIndent = indent;
    }
    bodyLines.push(line);
  }

  const stripCount = blockIndent ?? 0;
  return bodyLines
    .map((line) => (line.length >= stripCount ? line.slice(stripCount) : ""))
    .join("\n");
}

function runWorkflowSnippet(options: {
  script: string;
  token: string;
  syncExit: number;
  checkExit: number;
}): { status: number | null; stdout: string; stderr: string } {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "release-yml-"));
  try {
    const scriptPath = path.join(tempDir, "step.sh");
    const npmShimPath = path.join(tempDir, "npm");
    writeFileSync(scriptPath, `${options.script}\n`, "utf8");
    writeFileSync(
      npmShimPath,
      [
        "#!/usr/bin/env bash",
        'if [ "$1" = "run" ] && [ "$2" = "registry:sync" ]; then',
        '  exit "${FAKE_SYNC_EXIT:-0}"',
        "fi",
        'if [ "$1" = "run" ] && [ "$2" = "registry:check" ]; then',
        '  exit "${FAKE_CHECK_EXIT:-0}"',
        "fi",
        'echo "unexpected npm call: $*" >&2',
        "exit 99",
        "",
      ].join("\n"),
      "utf8",
    );
    chmodSync(npmShimPath, 0o755);

    const result = spawnSync("bash", ["-eo", "pipefail", scriptPath], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${tempDir}${path.delimiter}${process.env.PATH ?? ""}`,
        GITHUB_REF_NAME: "v0.3.5",
        GITHUB_SHA: MATCHING_COMMIT,
        REGISTRY_PR_TOKEN: options.token,
        FAKE_SYNC_EXIT: String(options.syncExit),
        FAKE_CHECK_EXIT: String(options.checkExit),
      },
    });
    return {
      status: result.status,
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
    };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

describe("release.yml workflow guard", () => {
  const workflowPath = path.join(pluginRoot, ".github", "workflows", "release.yml");
  const workflow = readFileSync(workflowPath, "utf8");
  const syncStepName = "Sync Paseo Registry bump PR and run mandatory registry check";

  it("runs registry sync after Create GitHub Release with warning fallback and valid bash syntax", () => {
    const releaseStepPos = workflow.indexOf("Create GitHub Release");
    const syncStepPos = workflow.indexOf(syncStepName);
    expect(releaseStepPos).toBeGreaterThan(-1);
    expect(syncStepPos).toBeGreaterThan(releaseStepPos);

    const script = extractStepRunScript(workflow, syncStepName);
    expect(script).toContain(
      'npm run registry:sync -- --tag "$GITHUB_REF_NAME" --commit "$GITHUB_SHA" || echo "::warning::',
    );

    const tempDir = mkdtempSync(path.join(os.tmpdir(), "release-yml-syntax-"));
    try {
      const scriptPath = path.join(tempDir, "step.sh");
      writeFileSync(scriptPath, `${script}\n`, "utf8");
      const syntax = spawnSync("bash", ["-n", scriptPath], { encoding: "utf8" });
      expect(syntax.status, syntax.stderr).toBe(0);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("exits 0 with both warnings when registry:sync fails and registry:check reports pin lag", () => {
    const script = extractStepRunScript(workflow, syncStepName);
    const res = runWorkflowSnippet({ script, token: "dummy", syncExit: 1, checkExit: 2 });

    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain("::warning::Failed to sync Paseo Registry bump PR for v0.3.5.");
    expect(res.stdout).toContain("::warning::Paseo Registry pin does not yet match v0.3.5");
  });

  it("exits 1 when registry:sync fails and registry:check fails with non-lag error", () => {
    const script = extractStepRunScript(workflow, syncStepName);
    const res = runWorkflowSnippet({ script, token: "dummy", syncExit: 1, checkExit: 1 });

    expect(res.status).toBe(1);
    expect(res.stdout).toContain("::warning::Failed to sync Paseo Registry bump PR for v0.3.5.");
  });

  it("exits 0 with missing-token warning when REGISTRY_PR_TOKEN is empty and registry:check passes", () => {
    const script = extractStepRunScript(workflow, syncStepName);
    const res = runWorkflowSnippet({ script, token: "", syncExit: 1, checkExit: 0 });

    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain("::warning::REGISTRY_PR_TOKEN is not configured");
    expect(res.stdout).not.toContain("Failed to sync Paseo Registry bump PR");
  });
});

describe("scripts/registry-pin-check.mjs", () => {
  function makeDeps(overrides: RegistryPinCheckDeps = {}) {
    const destroy = vi.fn();
    const log = vi.fn();
    const error = vi.fn();
    const request = vi.fn<NonNullable<RegistryPinCheckDeps["request"]>>(async () => ({
      status: 200,
      ok: true,
      text: JSON.stringify({
        updatedAt: "2026-12-22T00:00:00Z",
        artifact: {
          kind: "git",
          commit: MATCHING_COMMIT,
          remote: ORIGIN_URL,
        },
      }),
    }));
    const git = vi.fn((args: string[]) => {
      if (args[0] === "ls-remote") {
        return `${MATCHING_COMMIT}\trefs/tags/v0.3.5^{}`;
      }
      if (args[0] === "remote") {
        return ORIGIN_URL;
      }
      throw new Error(`Unexpected git args: ${args.join(" ")}`);
    });

    return {
      destroy,
      log,
      error,
      request,
      git,
      deps: {
        readPkg: () => ({ version: "0.3.5" }),
        git,
        createAgent: () => ({ destroy }),
        request,
        log,
        error,
        ...overrides,
      } satisfies RegistryPinCheckDeps,
    };
  }

  it("exports EXIT_PIN_LAG as 2", () => {
    expect(registryPinCheck.EXIT_PIN_LAG).toBe(2);
  });

  it("returns 0 when registry pin and remote match origin tag", async () => {
    const ctx = makeDeps();
    const code = await registryPinCheck.runRegistryPinCheck(ctx.deps);

    expect(code).toBe(0);
    expect(ctx.destroy).toHaveBeenCalledTimes(1);
    expect(ctx.error).not.toHaveBeenCalled();
    expect(ctx.log).toHaveBeenCalledWith("OK: registry pin matches v0.3.5");
  });

  it("returns EXIT_PIN_LAG (2) with registry:sync hint when pin lags", async () => {
    const ctx = makeDeps({
      request: async () => ({
        status: 200,
        ok: true,
        text: JSON.stringify({
          updatedAt: "2026-12-20T00:00:00Z",
          artifact: {
            kind: "git",
            commit: LAGGING_COMMIT,
            remote: ORIGIN_URL,
          },
        }),
      }),
    });

    const code = await registryPinCheck.runRegistryPinCheck(ctx.deps);

    expect(code).toBe(registryPinCheck.EXIT_PIN_LAG);
    expect(ctx.destroy).toHaveBeenCalledTimes(1);
    expect(ctx.error).toHaveBeenCalledWith(
      expect.stringContaining("npm run registry:sync -- --tag v0.3.5"),
    );
  });

  it("returns 1 without calling registry when tag is missing on origin", async () => {
    const ctx = makeDeps({
      git: () => "",
    });

    const code = await registryPinCheck.runRegistryPinCheck(ctx.deps);

    expect(code).toBe(1);
    expect(ctx.request).not.toHaveBeenCalled();
    expect(ctx.error).toHaveBeenCalledWith(expect.stringContaining("not pushed to origin"));
  });

  it("returns 1 with HTTP status error (not cannot reach registry) on non-2xx response", async () => {
    const ctx = makeDeps({
      request: async () => ({
        status: 500,
        ok: false,
        text: "Internal Server Error",
      }),
    });

    const code = await registryPinCheck.runRegistryPinCheck(ctx.deps);

    expect(code).toBe(1);
    expect(ctx.destroy).toHaveBeenCalledTimes(1);
    expect(ctx.error).toHaveBeenCalledWith(expect.stringContaining("HTTP 500"));
    expect(ctx.error).not.toHaveBeenCalledWith(expect.stringContaining("cannot reach registry"));
  });

  it("returns 1 with cannot reach registry message when request throws", async () => {
    const ctx = makeDeps({
      request: async () => {
        throw new Error("ECONNRESET");
      },
    });

    const code = await registryPinCheck.runRegistryPinCheck(ctx.deps);

    expect(code).toBe(1);
    expect(ctx.destroy).toHaveBeenCalledTimes(1);
    expect(ctx.error).toHaveBeenCalledWith(expect.stringContaining("cannot reach registry"));
    expect(ctx.error).toHaveBeenCalledWith(expect.stringContaining("ECONNRESET"));
  });

  it("returns 1 with invalid JSON error (not cannot reach registry) on malformed payload", async () => {
    const ctx = makeDeps({
      request: async () => ({
        status: 200,
        ok: true,
        text: "{not-json",
      }),
    });

    const code = await registryPinCheck.runRegistryPinCheck(ctx.deps);

    expect(code).toBe(1);
    expect(ctx.destroy).toHaveBeenCalledTimes(1);
    expect(ctx.error).toHaveBeenCalledWith(expect.stringContaining("invalid JSON"));
    expect(ctx.error).not.toHaveBeenCalledWith(expect.stringContaining("cannot reach registry"));
  });

  it("returns 1 when registry entry is missing artifact.commit", async () => {
    const ctx = makeDeps({
      request: async () => ({
        status: 200,
        ok: true,
        text: JSON.stringify({
          updatedAt: "2026-12-22T00:00:00Z",
          artifact: { kind: "git", remote: ORIGIN_URL },
        }),
      }),
    });

    const code = await registryPinCheck.runRegistryPinCheck(ctx.deps);

    expect(code).toBe(1);
    expect(ctx.destroy).toHaveBeenCalledTimes(1);
    expect(ctx.error).toHaveBeenCalledWith(expect.stringContaining("no artifact.commit"));
  });

  it("returns 1 when registry remote URL does not match origin", async () => {
    const ctx = makeDeps({
      request: async () => ({
        status: 200,
        ok: true,
        text: JSON.stringify({
          updatedAt: "2026-12-22T00:00:00Z",
          artifact: {
            kind: "git",
            commit: MATCHING_COMMIT,
            remote: "https://github.com/other-org/other-repo.git",
          },
        }),
      }),
    });

    const code = await registryPinCheck.runRegistryPinCheck(ctx.deps);

    expect(code).toBe(1);
    expect(ctx.destroy).toHaveBeenCalledTimes(1);
    expect(ctx.error).toHaveBeenCalledWith(expect.stringContaining("registry pins"));
  });

  it("returns 1 when git command fails", async () => {
    const ctx = makeDeps({
      git: () => {
        const err = Object.assign(new Error("exit 128"), { stderr: Buffer.from("fatal: offline") });
        throw err;
      },
    });

    const code = await registryPinCheck.runRegistryPinCheck(ctx.deps);

    expect(code).toBe(1);
    expect(ctx.request).not.toHaveBeenCalled();
    expect(ctx.error).toHaveBeenCalledWith(expect.stringContaining("git ls-remote origin"));
    expect(ctx.error).toHaveBeenCalledWith(expect.stringContaining("fatal: offline"));
  });
});

describe("scripts/prepare-release.mjs", () => {
  it("returns empty string when exec returns null for stdio inherit", () => {
    const exec = vi.fn<ExecLike>(() => null);
    const result = prepareRelease.git(
      ["push", "origin", "main", "v0.3.5"],
      { stdio: "inherit" },
      exec,
    );

    expect(result).toBe("");
    expect(exec).toHaveBeenCalledWith(
      "git",
      ["push", "origin", "main", "v0.3.5"],
      expect.objectContaining({
        cwd: pluginRoot,
        encoding: "utf8",
        stdio: "inherit",
      }),
    );
  });

  it("returns empty string without throwing for real git with stdio inherit", () => {
    const result = prepareRelease.git(["rev-parse", "--is-inside-work-tree"], { stdio: "inherit" });
    expect(result).toBe("");
  });
});
