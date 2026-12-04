import { useCallback, useEffect, useRef, useState } from "react";
import {
  useRpc,
  type PluginComposer,
  type PluginHostNavigationActions,
} from "@getpaseo/plugin/client";
import {
  quickToolsAgentsContextListRpc,
  quickToolsAgentsDispatchCreateRpc,
  quickToolsAgentsMessageSendRpc,
  quickToolsAgentsSnapshotGetRpc,
  type AgentSnapshotTier,
  type QuickToolsAgentsContextListOutput,
  type QuickToolsAgentsDispatchCreateInput,
  type QuickToolsAgentsDispatchCreateOutput,
  type QuickToolsAgentsMessageSendInput,
  type QuickToolsAgentsMessageSendOutput,
  type QuickToolsAgentsSnapshotGetOutput,
} from "../shared/contracts.js";

export type AgentsPanelMode = "review" | "handoff" | "dispatch";

export interface AgentsPanelIntent {
  mode?: AgentsPanelMode;
  query?: string;
}

export interface RecentDispatchEntry {
  id: string;
  workspaceId: string;
  workspaceName: string;
  agentId: string;
  title: string;
  createdWorkspace: boolean;
  createdAt: number;
}

export interface WorkspaceLayoutLike {
  open?: (target: unknown) => void;
}

export interface OpenTargetAgentOptions {
  agentId: string;
  workspaceId?: string | null;
  navigation?: Pick<PluginHostNavigationActions, "openAgent" | "openWorkspace"> | null;
  workspaceLayout?: WorkspaceLayoutLike | null;
}

const MAX_RECENT_DISPATCHES = 10;
const CACHE_TTL_MS = 10_000;
const CACHE_MAX_ENTRIES = 100;

const enableAgentsSubscribers = new Set<(enabled: boolean) => void>();

export function notifyEnableAgentsChanged(enabled: boolean): void {
  for (const listener of enableAgentsSubscribers) {
    listener(enabled);
  }
}

export function subscribeEnableAgentsSetting(listener: (enabled: boolean) => void): () => void {
  enableAgentsSubscribers.add(listener);
  return () => {
    enableAgentsSubscribers.delete(listener);
  };
}

// Module-level intent store so slash commands and Command Center actions can preselect mode/query.
const pendingIntents = new Map<string, AgentsPanelIntent>();
const intentSubscribers = new Map<string, Set<() => void>>();

export function setPendingAgentsPanelIntent(agentId: string, intent: AgentsPanelIntent): void {
  if (!agentId) return;
  pendingIntents.set(agentId, { ...intent });
  const listeners = intentSubscribers.get(agentId);
  if (!listeners) return;
  for (const listener of listeners) {
    listener();
  }
}

export function consumePendingAgentsPanelIntent(agentId: string): AgentsPanelIntent | null {
  if (!agentId) return null;
  const intent = pendingIntents.get(agentId) ?? null;
  if (intent) {
    pendingIntents.delete(agentId);
  }
  return intent;
}

export function subscribeAgentsPanelIntent(agentId: string, listener: () => void): () => void {
  if (!agentId) return () => {};
  let listeners = intentSubscribers.get(agentId);
  if (!listeners) {
    listeners = new Set();
    intentSubscribers.set(agentId, listeners);
  }
  listeners.add(listener);
  return () => {
    const current = intentSubscribers.get(agentId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      intentSubscribers.delete(agentId);
    }
  };
}

export function clearPendingAgentsPanelIntents(): void {
  pendingIntents.clear();
}

// Module-level recent dispatches store (latest 10 dispatches).
let recentDispatchesStore: RecentDispatchEntry[] = [];
const recentDispatchListeners = new Set<() => void>();

function notifyRecentDispatchListeners(): void {
  for (const listener of recentDispatchListeners) {
    listener();
  }
}

export function getRecentDispatches(): readonly RecentDispatchEntry[] {
  return recentDispatchesStore;
}

export function recordRecentDispatch(entry: RecentDispatchEntry): void {
  const deduplicated = recentDispatchesStore.filter((item) => item.agentId !== entry.agentId);
  recentDispatchesStore = [entry, ...deduplicated].slice(0, MAX_RECENT_DISPATCHES);
  notifyRecentDispatchListeners();
}

export function clearRecentDispatches(): void {
  recentDispatchesStore = [];
  notifyRecentDispatchListeners();
}

export function useRecentDispatches(): readonly RecentDispatchEntry[] {
  const [entries, setEntries] = useState<readonly RecentDispatchEntry[]>(
    () => recentDispatchesStore,
  );

  useEffect(() => {
    setEntries(recentDispatchesStore);
    const listener = () => setEntries(recentDispatchesStore);
    recentDispatchListeners.add(listener);
    return () => {
      recentDispatchListeners.delete(listener);
    };
  }, []);

  return entries;
}

export function openTargetAgent(options: OpenTargetAgentOptions): boolean {
  const { agentId, workspaceId, navigation, workspaceLayout } = options;
  if (typeof navigation?.openAgent === "function") {
    try {
      navigation.openAgent({ agentId });
      return true;
    } catch {
      // Fall through to older/alternative host mechanisms
    }
  }
  if (typeof workspaceLayout?.open === "function") {
    try {
      workspaceLayout.open({ panelId: "paseo/agent", params: { agentId } });
      return true;
    } catch {
      // Fall through to workspace navigation
    }
  }
  if (workspaceId && typeof navigation?.openWorkspace === "function") {
    try {
      navigation.openWorkspace({ workspaceId });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export type ComposerInsertTarget = Pick<
  PluginComposer,
  "prompt" | "setPrompt" | "insertText" | "focus"
>;

export function insertPromptToComposer(composer: ComposerInsertTarget, text: string): boolean {
  if (!text) return false;
  if (!composer.prompt) {
    composer.setPrompt(text);
    try {
      void Promise.resolve(
        composer.focus({ selection: { start: text.length, end: text.length } }),
      ).catch(() => {});
    } catch {
      // Ignore focus failures
    }
    return true;
  }
  composer.insertText(text);
  try {
    void Promise.resolve(composer.focus()).catch(() => {});
  } catch {
    // Ignore focus failures
  }
  return true;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface CacheStore<T> {
  data: Map<string, CacheEntry<T>>;
  inFlight: Map<string, { seq: number; promise: Promise<T> }>;
  latestSeqByKey: Map<string, number>;
  subscribers: Map<string, Set<() => void>>;
  seqCounter: number;
}

function createCacheStore<T>(): CacheStore<T> {
  return {
    data: new Map<string, CacheEntry<T>>(),
    inFlight: new Map<string, { seq: number; promise: Promise<T> }>(),
    latestSeqByKey: new Map<string, number>(),
    subscribers: new Map<string, Set<() => void>>(),
    seqCounter: 0,
  };
}

function readCacheEntry<T>(store: CacheStore<T>, key: string): T | undefined {
  const entry = store.data.get(key);
  if (!entry) return undefined;
  if (Date.now() >= entry.expiresAt) {
    store.data.delete(key);
    return undefined;
  }
  store.data.delete(key);
  store.data.set(key, entry);
  return entry.value;
}

function writeCacheEntry<T>(store: CacheStore<T>, key: string, value: T): void {
  const now = Date.now();
  store.data.delete(key);
  for (const [existingKey, existingEntry] of store.data) {
    if (now >= existingEntry.expiresAt) {
      store.data.delete(existingKey);
    }
  }
  while (store.data.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = store.data.keys().next().value;
    if (oldestKey === undefined) break;
    store.data.delete(oldestKey);
  }
  store.data.set(key, { value, expiresAt: now + CACHE_TTL_MS });
}

const agentsContextStore = createCacheStore<QuickToolsAgentsContextListOutput>();
const agentSnapshotStore = createCacheStore<QuickToolsAgentsSnapshotGetOutput>();

export function clearAgentsHubCache(): void {
  agentsContextStore.data.clear();
  agentsContextStore.inFlight.clear();
  agentsContextStore.latestSeqByKey.clear();
  agentSnapshotStore.data.clear();
  agentSnapshotStore.inFlight.clear();
  agentSnapshotStore.latestSeqByKey.clear();
}

function subscribeToKey<T>(store: CacheStore<T>, key: string, listener: () => void): () => void {
  let listeners = store.subscribers.get(key);
  if (!listeners) {
    listeners = new Set();
    store.subscribers.set(key, listeners);
  }
  listeners.add(listener);
  return () => {
    const current = store.subscribers.get(key);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      store.subscribers.delete(key);
    }
  };
}

function notifyKeySubscribers<T>(store: CacheStore<T>, key: string): void {
  const listeners = store.subscribers.get(key);
  if (!listeners) return;
  for (const listener of listeners) {
    listener();
  }
}

export interface AgentsQueryResult<T> {
  data: T | undefined;
  error: Error | null;
  isLoading: boolean;
  isFetching: boolean;
  refetch: () => Promise<T | undefined>;
}

function useCachedQuery<T>(
  store: CacheStore<T>,
  cacheKey: string,
  enabled: boolean,
  fetcher: () => Promise<T>,
): AgentsQueryResult<T> {
  const [data, setData] = useState<T | undefined>(() =>
    cacheKey ? readCacheEntry(store, cacheKey) : undefined,
  );
  const [error, setError] = useState<Error | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(() =>
    Boolean(enabled && cacheKey && !readCacheEntry(store, cacheKey)),
  );
  const [isFetching, setIsFetching] = useState<boolean>(false);

  const mountedRef = useRef(true);
  const latestKeyRef = useRef(cacheKey);
  latestKeyRef.current = cacheKey;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!cacheKey) {
      setData(undefined);
      setError(null);
      setIsLoading(false);
      setIsFetching(false);
      return;
    }
    const cached = readCacheEntry(store, cacheKey);
    setData(cached);
    setError(null);
    setIsLoading(Boolean(enabled && !cached));
  }, [cacheKey, enabled, store]);

  useEffect(() => {
    if (!cacheKey) return;
    return subscribeToKey(store, cacheKey, () => {
      if (!mountedRef.current || latestKeyRef.current !== cacheKey) return;
      setData(readCacheEntry(store, cacheKey));
      setError(null);
      setIsLoading(false);
    });
  }, [cacheKey, store]);

  const executeFetch = useCallback(
    async (force: boolean, targetKey: string): Promise<T | undefined> => {
      if (!targetKey) return undefined;

      if (!force) {
        const cached = readCacheEntry(store, targetKey);
        if (cached) {
          if (mountedRef.current && latestKeyRef.current === targetKey) {
            setData(cached);
            setIsLoading(false);
            setIsFetching(false);
          }
          return cached;
        }
      }

      const existing = force ? undefined : store.inFlight.get(targetKey);
      if (existing) {
        return existing.promise;
      }

      const seq = ++store.seqCounter;
      store.latestSeqByKey.set(targetKey, seq);

      const promise = fetcher()
        .then((result) => {
          if (store.latestSeqByKey.get(targetKey) === seq) {
            writeCacheEntry(store, targetKey, result);
            notifyKeySubscribers(store, targetKey);
          }
          return result;
        })
        .finally(() => {
          const current = store.inFlight.get(targetKey);
          if (current?.seq === seq) {
            store.inFlight.delete(targetKey);
          }
        });

      store.inFlight.set(targetKey, { seq, promise });
      return promise;
    },
    [fetcher, store],
  );

  useEffect(() => {
    if (!enabled || !cacheKey) return;
    const cached = readCacheEntry(store, cacheKey);
    if (cached) {
      setData(cached);
      setIsLoading(false);
      setIsFetching(false);
      return;
    }

    let active = true;
    const targetKey = cacheKey;
    setIsLoading(true);
    setIsFetching(true);
    setError(null);

    void executeFetch(false, targetKey)
      .then((result) => {
        if (!active || !mountedRef.current || latestKeyRef.current !== targetKey || !result) {
          return;
        }
        setData(result);
        setError(null);
      })
      .catch((err) => {
        if (!active || !mountedRef.current || latestKeyRef.current !== targetKey) return;
        setError(err instanceof Error ? err : new Error(String(err)));
      })
      .finally(() => {
        if (!active || !mountedRef.current || latestKeyRef.current !== targetKey) return;
        setIsLoading(false);
        setIsFetching(false);
      });

    return () => {
      active = false;
    };
  }, [cacheKey, enabled, executeFetch, store]);

  const refetch = useCallback(async () => {
    const targetKey = cacheKey;
    if (!targetKey) return undefined;
    setIsFetching(true);
    setError(null);
    if (!readCacheEntry(store, targetKey)) {
      setIsLoading(true);
    }
    try {
      const result = await executeFetch(true, targetKey);
      if (mountedRef.current && latestKeyRef.current === targetKey && result) {
        setData(result);
      }
      return result;
    } catch (err) {
      if (mountedRef.current && latestKeyRef.current === targetKey) {
        setError(err instanceof Error ? err : new Error(String(err)));
      }
      return undefined;
    } finally {
      if (mountedRef.current && latestKeyRef.current === targetKey) {
        setIsLoading(false);
        setIsFetching(false);
      }
    }
  }, [cacheKey, executeFetch, store]);

  return {
    data,
    error,
    isLoading,
    isFetching,
    refetch,
  };
}

export function useAgentsContextQuery(options: {
  sourceAgentId?: string | null;
  sourceWorkspaceId?: string | null;
  enabled?: boolean;
}): AgentsQueryResult<QuickToolsAgentsContextListOutput> {
  const { sourceAgentId, sourceWorkspaceId, enabled = true } = options;
  const listRpc = useRpc(quickToolsAgentsContextListRpc);
  const cacheKey = `${sourceAgentId ?? ""}\0${sourceWorkspaceId ?? ""}`;

  const fetcher = useCallback(
    () =>
      listRpc({
        sourceAgentId: sourceAgentId || undefined,
        sourceWorkspaceId: sourceWorkspaceId || undefined,
      }),
    [listRpc, sourceAgentId, sourceWorkspaceId],
  );

  return useCachedQuery(agentsContextStore, cacheKey, enabled, fetcher);
}

export function useAgentSnapshotQuery(options: {
  agentId?: string | null;
  tier?: AgentSnapshotTier;
  enabled?: boolean;
}): AgentsQueryResult<QuickToolsAgentsSnapshotGetOutput> {
  const { agentId, tier = "compact", enabled = true } = options;
  const snapshotRpc = useRpc(quickToolsAgentsSnapshotGetRpc);
  const resolvedAgentId = agentId ?? "";
  const cacheKey = resolvedAgentId ? `${resolvedAgentId}\0${tier}` : "";

  const fetcher = useCallback(
    () =>
      snapshotRpc({
        agentId: resolvedAgentId,
        tier,
      }),
    [resolvedAgentId, snapshotRpc, tier],
  );

  return useCachedQuery(agentSnapshotStore, cacheKey, enabled && Boolean(resolvedAgentId), fetcher);
}

export function useAgentsMessageSend() {
  const sendRpc = useRpc(quickToolsAgentsMessageSendRpc);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sendMessage = useCallback(
    async (input: QuickToolsAgentsMessageSendInput): Promise<QuickToolsAgentsMessageSendOutput> => {
      setSending(true);
      setError(null);
      try {
        return await sendRpc(input);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setError(message);
        throw err;
      } finally {
        setSending(false);
      }
    },
    [sendRpc],
  );

  return { sendMessage, sending, error };
}

export function useAgentsDispatchCreate() {
  const dispatchRpc = useRpc(quickToolsAgentsDispatchCreateRpc);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const createDispatch = useCallback(
    async (
      input: QuickToolsAgentsDispatchCreateInput,
    ): Promise<QuickToolsAgentsDispatchCreateOutput> => {
      setCreating(true);
      setError(null);
      try {
        const res = await dispatchRpc(input);
        if (!res.success && res.error) {
          setError(res.error);
        }
        return res;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setError(message);
        throw err;
      } finally {
        setCreating(false);
      }
    },
    [dispatchRpc],
  );

  return { createDispatch, creating, error };
}
