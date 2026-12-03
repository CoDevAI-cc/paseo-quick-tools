import { useCallback, useEffect, useRef, useState } from "react";
import { useAgent, useRpc } from "@getpaseo/plugin/client";
import {
  quickToolsSkillsListRpc,
  quickToolsSkillsReadRpc,
  type QuickToolsSkillsListOutput,
  type QuickToolsSkillsReadOutput,
} from "../shared/contracts.js";

interface CacheStore<T> {
  data: Map<string, T>;
  inFlight: Map<string, Promise<T>>;
  subscribers: Map<string, Set<() => void>>;
}

function createCacheStore<T>(): CacheStore<T> {
  return {
    data: new Map<string, T>(),
    inFlight: new Map<string, Promise<T>>(),
    subscribers: new Map<string, Set<() => void>>(),
  };
}

const skillsListStore = createCacheStore<QuickToolsSkillsListOutput>();
const skillDetailStore = createCacheStore<QuickToolsSkillsReadOutput>();

export function makeSkillsListCacheKey(agentId: string, cwd?: string | null): string {
  return `${agentId}\0${cwd ?? ""}`;
}

export function makeSkillDetailCacheKey(
  agentId: string,
  skillId: string,
  cwd?: string | null,
): string {
  return `${agentId}\0${cwd ?? ""}\0${skillId}`;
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

export function clearSkillsCache(): void {
  skillsListStore.data.clear();
  skillsListStore.inFlight.clear();
  skillDetailStore.data.clear();
  skillDetailStore.inFlight.clear();
}

export function countSkillEntries(
  data?: QuickToolsSkillsListOutput | null,
  showBuiltInCommands = true,
): number {
  if (!data) return 0;
  return (
    data.skills.length +
    data.reported.skills.length +
    (showBuiltInCommands ? data.reported.commands.length : 0)
  );
}

export interface SkillsQueryResult<T> {
  data: T | undefined;
  error: Error | null;
  isLoading: boolean;
  isFetching: boolean;
  refetch: () => Promise<T | undefined>;
}

function useCachedRpcQuery<T>(
  store: CacheStore<T>,
  cacheKey: string,
  enabled: boolean,
  fetcher: () => Promise<T>,
): SkillsQueryResult<T> {
  const [data, setData] = useState<T | undefined>(() =>
    cacheKey ? store.data.get(cacheKey) : undefined,
  );
  const [error, setError] = useState<Error | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(() =>
    Boolean(enabled && cacheKey && !store.data.has(cacheKey)),
  );
  const [isFetching, setIsFetching] = useState<boolean>(false);

  const mountedRef = useRef(true);
  const latestCacheKeyRef = useRef(cacheKey);
  latestCacheKeyRef.current = cacheKey;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Sync immediate cache snapshot when cacheKey changes
  useEffect(() => {
    if (!cacheKey) {
      setData(undefined);
      setError(null);
      setIsLoading(false);
      return;
    }
    const cached = store.data.get(cacheKey);
    setData(cached);
    setError(null);
    setIsLoading(Boolean(enabled && !cached));
  }, [cacheKey, enabled, store]);

  // Subscribe to shared module-level cache updates across Popover and SkillsPanel
  useEffect(() => {
    if (!cacheKey) return;
    return subscribeToKey(store, cacheKey, () => {
      if (!mountedRef.current || latestCacheKeyRef.current !== cacheKey) return;
      setData(store.data.get(cacheKey));
      setError(null);
      setIsLoading(false);
    });
  }, [cacheKey, store]);

  const executeFetch = useCallback(
    async (force: boolean, targetKey: string): Promise<T | undefined> => {
      if (!targetKey) return undefined;

      if (!force) {
        const cached = store.data.get(targetKey);
        if (cached) {
          if (mountedRef.current && latestCacheKeyRef.current === targetKey) {
            setData(cached);
            setIsLoading(false);
          }
          return cached;
        }
      }

      let request = force ? undefined : store.inFlight.get(targetKey);
      if (!request) {
        request = fetcher()
          .then((result) => {
            store.data.set(targetKey, result);
            notifyKeySubscribers(store, targetKey);
            return result;
          })
          .finally(() => {
            if (store.inFlight.get(targetKey) === request) {
              store.inFlight.delete(targetKey);
            }
          });
        store.inFlight.set(targetKey, request);
      }

      return request;
    },
    [fetcher, store],
  );

  useEffect(() => {
    if (!enabled || !cacheKey) return;
    if (store.data.has(cacheKey)) {
      setData(store.data.get(cacheKey));
      setIsLoading(false);
      return;
    }

    let active = true;
    const targetKey = cacheKey;
    setIsLoading(true);
    setIsFetching(true);
    setError(null);

    void executeFetch(false, targetKey)
      .then((result) => {
        if (!active || !mountedRef.current || latestCacheKeyRef.current !== targetKey || !result) {
          return;
        }
        setData(result);
        setError(null);
      })
      .catch((err) => {
        if (!active || !mountedRef.current || latestCacheKeyRef.current !== targetKey) return;
        setError(err instanceof Error ? err : new Error(String(err)));
      })
      .finally(() => {
        if (!active || !mountedRef.current || latestCacheKeyRef.current !== targetKey) return;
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
    if (!store.data.has(targetKey)) {
      setIsLoading(true);
    }
    try {
      const result = await executeFetch(true, targetKey);
      if (mountedRef.current && latestCacheKeyRef.current === targetKey && result) {
        setData(result);
      }
      return result;
    } catch (err) {
      if (mountedRef.current && latestCacheKeyRef.current === targetKey) {
        const normalized = err instanceof Error ? err : new Error(String(err));
        setError(normalized);
      }
      return undefined;
    } finally {
      if (mountedRef.current && latestCacheKeyRef.current === targetKey) {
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

export function useSkillsQuery(
  agentId: string | null | undefined,
  enabled = true,
): SkillsQueryResult<QuickToolsSkillsListOutput> {
  const resolvedAgentId = agentId ?? "";
  const agent = useAgent(resolvedAgentId, (a) => ({ cwd: a.cwd }));
  const cwd = agent?.cwd ?? null;
  const cacheKey = resolvedAgentId ? makeSkillsListCacheKey(resolvedAgentId, cwd) : "";
  const listRpc = useRpc(quickToolsSkillsListRpc);

  const fetcher = useCallback(
    () => listRpc({ agentId: resolvedAgentId }),
    [listRpc, resolvedAgentId],
  );

  return useCachedRpcQuery(skillsListStore, cacheKey, enabled && Boolean(resolvedAgentId), fetcher);
}

export function useSkillDetailQuery(
  agentId: string | null | undefined,
  skillId: string | null | undefined,
  enabled = true,
): SkillsQueryResult<QuickToolsSkillsReadOutput> {
  const resolvedAgentId = agentId ?? "";
  const resolvedSkillId = skillId ?? "";
  const agent = useAgent(resolvedAgentId, (a) => ({ cwd: a.cwd }));
  const cwd = agent?.cwd ?? null;
  const cacheKey =
    resolvedAgentId && resolvedSkillId
      ? makeSkillDetailCacheKey(resolvedAgentId, resolvedSkillId, cwd)
      : "";
  const readRpc = useRpc(quickToolsSkillsReadRpc);

  const fetcher = useCallback(
    () => readRpc({ agentId: resolvedAgentId, skillId: resolvedSkillId }),
    [readRpc, resolvedAgentId, resolvedSkillId],
  );

  return useCachedRpcQuery(
    skillDetailStore,
    cacheKey,
    enabled && Boolean(resolvedAgentId && resolvedSkillId),
    fetcher,
  );
}
