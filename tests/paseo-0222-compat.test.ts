import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import contribute from "../index.server.js";
import * as contracts from "../shared/contracts.js";
import {
  PASEO_DAEMON_PERMISSIONS,
  definePermittedRpc,
  type PaseoDaemonPermission,
} from "../shared/rpc-permissions.js";

const EXPECTED_RPC_PERMISSIONS: Readonly<Record<string, readonly PaseoDaemonPermission[]>> = {
  "quick_tools.prompts.global.get.request": ["daemon.read", "workspace.read"],
  "quick_tools.prompts.global.set.request": ["daemon.manage"],
  "quick_tools.prompts.project.get.request": ["workspace.read"],
  "quick_tools.prompts.project.set.request": ["workspace.write"],
  "quick_tools.workspace_labels.sync.request": ["workspace.write"],
  "quick_tools.skills.list.request": ["workspace.read"],
  "quick_tools.skills.read.request": ["workspace.read"],
  "quick_tools.agents.context.list.request": ["workspace.read"],
  "quick_tools.agents.snapshot.get.request": ["workspace.read"],
  "quick_tools.agents.attachment.search.request": ["workspace.read"],
  "quick_tools.agents.message.send.request": ["workspace.write"],
  "quick_tools.agents.dispatch.create.request": ["workspace.write"],
};

const RPC_NAME_PATTERN = /^[a-z][a-z0-9._-]*$/;

interface SyncResult {
  tagged: number;
  skipped: number;
}

interface WorkspaceListResult {
  requestId: string;
  entries: Array<{ id: string; workspaceKind: string; labels: string[] }>;
  pageInfo: { hasMore: boolean; nextCursor: string | null; prevCursor: string | null };
}

type SyncHandler = (
  input: contracts.QuickPromptsWorkspaceLabelsSyncInput,
  context: { paseo: { workspaces: MockWorkspaces } },
) => Promise<SyncResult>;

interface MockWorkspaces {
  list: ReturnType<typeof vi.fn<() => Promise<WorkspaceListResult>>>;
  ref: ReturnType<typeof vi.fn<() => { setLabel: ReturnType<typeof vi.fn> }>>;
}

function createMockWorkspaces(entries: WorkspaceListResult["entries"]): {
  workspaces: MockWorkspaces;
  setLabel: ReturnType<typeof vi.fn>;
} {
  const setLabel = vi.fn().mockResolvedValue({ labels: ["Local"] });
  const list = vi.fn<() => Promise<WorkspaceListResult>>().mockResolvedValue({
    requestId: "req-1",
    entries,
    pageInfo: { hasMore: false, nextCursor: null, prevCursor: null },
  });
  const ref = vi.fn(() => ({ setLabel }));
  return { workspaces: { list, ref }, setLabel };
}

function createMockServer(hostPaseo?: { workspaces: MockWorkspaces }) {
  const handlers = new Map<string, SyncHandler>();
  const baseServer = {
    registerSettings: vi.fn(() => ({
      read: vi.fn().mockResolvedValue({
        status: "ready",
        revision: "rev-1",
        values: contracts.quickPromptsSettings.schema.parse({
          autoLabelWorkspaces: true,
        }),
      }),
      subscribe: vi.fn(() => () => {}),
    })),
    handle: vi.fn((contract: { name: string }, handler: SyncHandler) => {
      handlers.set(contract.name, handler);
    }),
    addHook: vi.fn(() => () => {}),
  };

  const server = (hostPaseo
    ? { ...baseServer, paseo: hostPaseo }
    : baseServer) as unknown as PluginServerContext & {
    readonly paseo?: PluginHandlerContext["paseo"];
  };

  return { server, handlers };
}

describe("Paseo 0.22.2 RPC permissions compatibility", () => {
  it("exports the exact 9-item Paseo daemon permission allowlist", () => {
    expect(PASEO_DAEMON_PERMISSIONS).toEqual([
      "daemon.read",
      "daemon.manage",
      "tunnel.manage",
      "access.manage",
      "workspace.read",
      "workspace.write",
      "workspace.manage",
      "automation.manage",
      "hub.execute",
    ]);
  });

  it("annotates all 12 exported RPC contracts with valid, non-empty permissions", () => {
    const allowed = new Set<string>(PASEO_DAEMON_PERMISSIONS);
    const rpcExports = Object.entries(contracts).filter(
      ([key, value]) => key.endsWith("Rpc") && value !== null && typeof value === "object",
    );

    expect(rpcExports).toHaveLength(12);

    const actualMap: Record<string, readonly string[]> = {};
    for (const [exportKey, value] of rpcExports) {
      const contract = value as {
        name?: unknown;
        input?: unknown;
        output?: unknown;
        permissions?: unknown;
      };

      expect(typeof contract.name, `${exportKey}.name`).toBe("string");
      const name = contract.name as string;
      expect(RPC_NAME_PATTERN.test(name), `${exportKey}.name format`).toBe(true);
      expect(contract.input instanceof z.ZodType, `${exportKey}.input`).toBe(true);
      expect(contract.output instanceof z.ZodType, `${exportKey}.output`).toBe(true);

      expect(Array.isArray(contract.permissions), `${exportKey}.permissions`).toBe(true);
      const permissions = contract.permissions as string[];
      expect(permissions.length, `${exportKey}.permissions non-empty`).toBeGreaterThan(0);
      expect(new Set(permissions).size, `${exportKey}.permissions unique`).toBe(permissions.length);
      for (const permission of permissions) {
        expect(allowed.has(permission), `${exportKey} invalid permission "${permission}"`).toBe(
          true,
        );
      }

      actualMap[name] = permissions;
    }

    expect(actualMap).toEqual(EXPECTED_RPC_PERMISSIONS);
  });

  it("preserves name trimming, validation, schemas, and defensive permission copying in definePermittedRpc", () => {
    const inputSchema = z.object({ id: z.string() });
    const outputSchema = z.object({ ok: z.boolean() });
    const sourcePermissions: [PaseoDaemonPermission, ...PaseoDaemonPermission[]] = [
      "workspace.read",
    ];

    const contract = definePermittedRpc({
      name: "  quick_tools.sample.request  ",
      input: inputSchema,
      output: outputSchema,
      permissions: sourcePermissions,
    });

    sourcePermissions.push("daemon.manage");

    expect(contract.name).toBe("quick_tools.sample.request");
    expect(contract.input).toBe(inputSchema);
    expect(contract.output).toBe(outputSchema);
    expect(contract.permissions).toEqual(["workspace.read"]);

    expect(() =>
      definePermittedRpc({
        name: "Invalid Name",
        input: inputSchema,
        output: outputSchema,
        permissions: ["workspace.read"],
      }),
    ).toThrow(/Invalid plugin RPC method/);
  });
});

describe("Paseo 0.22.2 server.paseo lifetime boundary", () => {
  const previousPaseoHome = process.env.PASEO_HOME;
  let tempHome: string;

  beforeEach(() => {
    tempHome = mkdtempSync(path.join(tmpdir(), "paseo-qt-0222-compat-"));
    process.env.PASEO_HOME = tempHome;
  });

  afterEach(() => {
    if (previousPaseoHome !== undefined) {
      process.env.PASEO_HOME = previousPaseoHome;
    } else {
      delete process.env.PASEO_HOME;
    }
    rmSync(tempHome, { recursive: true, force: true });
  });

  it("prefers server.paseo.workspaces over short-lived ctx.paseo.workspaces, including concurrent inFlightSync", async () => {
    let resolveList!: (value: WorkspaceListResult) => void;
    const deferredList = new Promise<WorkspaceListResult>((resolve) => {
      resolveList = resolve;
    });

    const hostMock = createMockWorkspaces([]);
    hostMock.workspaces.list.mockReturnValueOnce(deferredList);

    const ctxMock1 = createMockWorkspaces([
      { id: "ws-ctx-1", workspaceKind: "local_checkout", labels: [] },
    ]);
    const ctxMock2 = createMockWorkspaces([
      { id: "ws-ctx-2", workspaceKind: "local_checkout", labels: [] },
    ]);

    const { server, handlers } = createMockServer({ workspaces: hostMock.workspaces });
    const cleanup = contribute(server);
    try {
      const syncHandler = handlers.get(contracts.quickPromptsWorkspaceLabelsSyncRpc.name);
      expect(syncHandler).toBeDefined();

      const firstPromise = syncHandler!({}, { paseo: { workspaces: ctxMock1.workspaces } });
      const secondPromise = syncHandler!({}, { paseo: { workspaces: ctxMock2.workspaces } });

      resolveList({
        requestId: "req-host-1",
        entries: [{ id: "ws-host-1", workspaceKind: "local_checkout", labels: [] }],
        pageInfo: { hasMore: false, nextCursor: null, prevCursor: null },
      });

      const [firstResult, secondResult] = await Promise.all([firstPromise, secondPromise]);
      expect(firstResult).toEqual({ tagged: 1, skipped: 0 });
      expect(secondResult).toEqual({ tagged: 1, skipped: 0 });

      expect(hostMock.workspaces.list).toHaveBeenCalledTimes(1);
      expect(hostMock.setLabel).toHaveBeenCalledTimes(1);
      expect(hostMock.setLabel).toHaveBeenCalledWith("Local", { assigned: true, color: "sky" });

      expect(ctxMock1.workspaces.list).not.toHaveBeenCalled();
      expect(ctxMock1.workspaces.ref).not.toHaveBeenCalled();
      expect(ctxMock2.workspaces.list).not.toHaveBeenCalled();
      expect(ctxMock2.workspaces.ref).not.toHaveBeenCalled();
    } finally {
      await cleanup?.();
    }
  });

  it("falls back to ctx.paseo.workspaces when server.paseo is absent (Paseo 0.22.1)", async () => {
    const ctxMock = createMockWorkspaces([
      { id: "ws-fallback-1", workspaceKind: "local_checkout", labels: [] },
    ]);

    const { server, handlers } = createMockServer();
    const cleanup = contribute(server);
    try {
      const syncHandler = handlers.get(contracts.quickPromptsWorkspaceLabelsSyncRpc.name);
      expect(syncHandler).toBeDefined();

      const result = await syncHandler!({}, { paseo: { workspaces: ctxMock.workspaces } });
      expect(result).toEqual({ tagged: 1, skipped: 0 });
      expect(ctxMock.workspaces.list).toHaveBeenCalledTimes(1);
      expect(ctxMock.setLabel).toHaveBeenCalledWith("Local", { assigned: true, color: "sky" });
    } finally {
      await cleanup?.();
    }
  });
});
