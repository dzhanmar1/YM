export const DEFAULT_TTL_MS = 5 * 60 * 1000; // 5 minutes fresh
export const DEFAULT_STALE_MS = 30 * 60 * 1000; // 30 minutes stale-while-revalidate
const MAX_CACHE_ENTRIES = 250;

export interface CacheEntry<T> {
  data: T;
  updatedAt: number;
  ttlMs: number;
  staleMs: number;
}

export interface CachedEntryState<T> {
  data: T;
  updatedAt: number;
  isFresh: boolean;
  isStale: boolean;
}

export interface CachedFetchOptions<T = unknown> {
  /** Fresh window in ms (default 5 min). Within this window no network request is made. */
  ttlMs?: number;
  /** Stale window in ms (default 30 min). Within this window cached data is returned immediately while revalidating in background. */
  staleMs?: number;
  /** Bypass fresh/stale cache and force a network request. */
  force?: boolean;
  /** Called when a background SWR revalidation resolves with fresh data. */
  onRevalidate?: (freshData: T) => void;
}

const cacheStore = new Map<string, CacheEntry<unknown>>();
const inflightRequests = new Map<string, Promise<unknown>>();

function evictIfNeeded(): void {
  if (cacheStore.size <= MAX_CACHE_ENTRIES) return;
  const overflow = cacheStore.size - MAX_CACHE_ENTRIES;
  let removed = 0;
  for (const key of cacheStore.keys()) {
    cacheStore.delete(key);
    removed += 1;
    if (removed >= overflow) break;
  }
}

export function getCachedEntry<T>(key: string): CachedEntryState<T> | null {
  const entry = cacheStore.get(key) as CacheEntry<T> | undefined;
  if (!entry) return null;

  const age = Date.now() - entry.updatedAt;
  if (age > entry.staleMs) {
    cacheStore.delete(key);
    return null;
  }

  // Touch for LRU order
  cacheStore.delete(key);
  cacheStore.set(key, entry);

  const isFresh = age < entry.ttlMs;
  return {
    data: entry.data,
    updatedAt: entry.updatedAt,
    isFresh,
    isStale: !isFresh,
  };
}

export function getCached<T>(key: string): T | null {
  const entry = getCachedEntry<T>(key);
  return entry ? entry.data : null;
}

export function setCached<T>(
  key: string,
  data: T,
  ttlMs = DEFAULT_TTL_MS,
  staleMs = DEFAULT_STALE_MS
): void {
  const effectiveStale = Math.max(staleMs, ttlMs);
  cacheStore.delete(key);
  cacheStore.set(key, {
    data,
    updatedAt: Date.now(),
    ttlMs,
    staleMs: effectiveStale,
  });
  evictIfNeeded();
}

export function invalidateCache(prefix?: string): void {
  if (!prefix) {
    cacheStore.clear();
    return;
  }
  for (const key of Array.from(cacheStore.keys())) {
    if (key.startsWith(prefix)) {
      cacheStore.delete(key);
    }
  }
}

function runDedupedFetch<T>(
  key: string,
  fetcher: () => Promise<T>,
  ttlMs: number,
  staleMs: number
): Promise<T> {
  const existing = inflightRequests.get(key) as Promise<T> | undefined;
  if (existing) return existing;

  const promise = Promise.resolve()
    .then(() => fetcher())
    .then((data) => {
      setCached(key, data, ttlMs, staleMs);
      return data;
    })
    .finally(() => {
      if (inflightRequests.get(key) === promise) {
        inflightRequests.delete(key);
      }
    });

  inflightRequests.set(key, promise);
  return promise;
}

/**
 * Stale-While-Revalidate typed fetch with in-flight deduplication.
 * - Fresh hit: resolves immediately with cached data.
 * - Stale hit: resolves immediately with cached data and revalidates in background (calling `onRevalidate`).
 * - Miss or `force: true`: awaits deduplicated fetcher and populates cache.
 */
export async function cachedFetch<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: CachedFetchOptions<T> = {}
): Promise<T> {
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const staleMs = Math.max(options.staleMs ?? DEFAULT_STALE_MS, ttlMs);
  const force = options.force ?? false;

  if (!force) {
    const entry = getCachedEntry<T>(key);
    if (entry) {
      if (entry.isFresh) {
        return entry.data;
      }
      // Stale: revalidate silently in background and return cached data immediately
      runDedupedFetch(key, fetcher, ttlMs, staleMs)
        .then((fresh) => {
          options.onRevalidate?.(fresh);
        })
        .catch(() => {
          // Silent background revalidation failure keeps stale data usable
        });
      return entry.data;
    }
  }

  return runDedupedFetch(key, fetcher, ttlMs, staleMs);
}
