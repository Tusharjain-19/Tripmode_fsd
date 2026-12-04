/**
 * Client-side memory LRU + TTL cache, in-flight request deduplication,
 * and quota-safe localStorage management for routes, places, and guidance.
 */

export const CACHE_PREFIX = "tm.c1.";
const DEFAULT_MAX_PERSISTED = 24;

type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

type StoredEnvelope<T> = {
  v: T;
  exp: number;
  touched: number;
};

/** Bounded in-memory LRU + TTL cache with in-flight request coalescing. */
export class MemoryTtlCache<V> {
  private readonly store = new Map<string, CacheEntry<V>>();
  private readonly inflight = new Map<string, Promise<V>>();
  private readonly maxEntries: number;

  constructor(maxEntries = 120) {
    this.maxEntries = Math.max(8, maxEntries);
  }

  get(key: string, now = Date.now()): V | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (now > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    // Promote to most-recently-used
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, ttlMs: number, now = Date.now()): void {
    if (this.store.has(key)) this.store.delete(key);
    while (this.store.size >= this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest === undefined) break;
      this.store.delete(oldest);
    }
    this.store.set(key, { value, expiresAt: now + Math.max(1000, ttlMs) });
  }

  delete(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
    this.inflight.clear();
  }

  get size(): number {
    return this.store.size;
  }

  /**
   * Return cached value if fresh; otherwise coalesce concurrent calls under `key`
   * onto a single Promise. Optional `shouldCache` skips storing empty fallbacks.
   */
  async dedupe(
    key: string,
    ttlMs: number,
    fetcher: () => Promise<V>,
    shouldCache: (val: V) => boolean = () => true,
  ): Promise<V> {
    const hit = this.get(key);
    if (hit !== undefined) return hit;

    const pending = this.inflight.get(key);
    if (pending) return pending;

    const run = fetcher()
      .then((val) => {
        if (shouldCache(val)) {
          this.set(key, val, ttlMs);
        }
        return val;
      })
      .finally(() => {
        this.inflight.delete(key);
      });

    this.inflight.set(key, run);
    return run;
  }
}

function getLocalStorage(): Storage | null {
  try {
    const ls =
      typeof window !== "undefined" && window.localStorage
        ? window.localStorage
        : typeof localStorage !== "undefined"
          ? localStorage
          : null;
    if (
      ls &&
      typeof ls.getItem === "function" &&
      typeof ls.setItem === "function" &&
      typeof ls.removeItem === "function" &&
      typeof ls.key === "function"
    ) {
      return ls;
    }
  } catch {
    // storage disabled (e.g., strict private mode or non-DOM test env)
  }
  return null;
}

/**
 * Remove expired cache entries and trim oldest LRU `tm.c1.*` entries down to `maxKeep`.
 * Returns number of removed keys.
 */
export function pruneCacheStorage(maxKeep = DEFAULT_MAX_PERSISTED, now = Date.now()): number {
  const ls = getLocalStorage();
  if (!ls) return 0;

  let removed = 0;
  const active: Array<{ key: string; touched: number }> = [];

  const keys: string[] = [];
  for (let i = 0; i < ls.length; i++) {
    const k = ls.key(i);
    if (k && k.startsWith(CACHE_PREFIX)) keys.push(k);
  }

  for (const k of keys) {
    try {
      const raw = ls.getItem(k);
      if (!raw) {
        ls.removeItem(k);
        removed++;
        continue;
      }
      const env = JSON.parse(raw) as Partial<StoredEnvelope<unknown>>;
      if (typeof env.exp !== "number" || now > env.exp) {
        ls.removeItem(k);
        removed++;
      } else {
        active.push({ key: k, touched: typeof env.touched === "number" ? env.touched : 0 });
      }
    } catch {
      ls.removeItem(k);
      removed++;
    }
  }

  if (active.length > maxKeep) {
    active.sort((a, b) => a.touched - b.touched);
    const toDrop = active.length - maxKeep;
    for (let i = 0; i < toDrop; i++) {
      ls.removeItem(active[i]!.key);
      removed++;
    }
  }

  return removed;
}

/** Safe JSON write with automatic cache pruning retry if QuotaExceededError hits. */
export function storageSetJson(key: string, value: unknown): boolean {
  const ls = getLocalStorage();
  if (!ls) return false;
  if (value === null) {
    ls.removeItem(key);
    return true;
  }
  const serialized = JSON.stringify(value);
  try {
    ls.setItem(key, serialized);
    return true;
  } catch {
    // Free cache entries and retry once so essential state/history succeeds
    pruneCacheStorage(4);
    try {
      ls.setItem(key, serialized);
      return true;
    } catch {
      return false;
    }
  }
}

export function storageGetJson<T>(key: string, fallback: T): T {
  const ls = getLocalStorage();
  if (!ls) return fallback;
  try {
    const raw = ls.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function cacheGetPersistent<T>(key: string, now = Date.now()): T | null {
  const ls = getLocalStorage();
  if (!ls) return null;
  const fullKey = `${CACHE_PREFIX}${key}`;
  try {
    const raw = ls.getItem(fullKey);
    if (!raw) return null;
    const env = JSON.parse(raw) as StoredEnvelope<T>;
    if (typeof env.exp !== "number" || now > env.exp) {
      ls.removeItem(fullKey);
      return null;
    }
    return env.v;
  } catch {
    ls.removeItem(fullKey);
    return null;
  }
}

export function cacheSetPersistent<T>(
  key: string,
  value: T,
  ttlMs: number,
  now = Date.now(),
): void {
  const ls = getLocalStorage();
  if (!ls) return;
  pruneCacheStorage(DEFAULT_MAX_PERSISTED - 1, now);
  const env: StoredEnvelope<T> = {
    v: value,
    exp: now + Math.max(1000, ttlMs),
    touched: now,
  };
  storageSetJson(`${CACHE_PREFIX}${key}`, env);
}

/** Clear volatile per-trip route/guidance caches without touching user auth or saved history. */
export function clearTransientTripCaches(): void {
  const ls = getLocalStorage();
  if (!ls) return;
  try {
    ls.removeItem("tripmode.cachedGuidance");
    ls.removeItem("tripmode.activeTrip");
    const keys: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k && k.startsWith(`${CACHE_PREFIX}route:`)) keys.push(k);
    }
    keys.forEach((k) => ls.removeItem(k));
  } catch {
    // ignore storage errors
  }
}
