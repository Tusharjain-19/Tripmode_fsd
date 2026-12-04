import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CACHE_PREFIX,
  MemoryTtlCache,
  cacheGetPersistent,
  cacheSetPersistent,
  clearTransientTripCaches,
  pruneCacheStorage,
} from "./cache";

describe("MemoryTtlCache", () => {
  it("evicts least recently used entry when capacity is reached and expires stale TTL", () => {
    const c = new MemoryTtlCache<string>(8);
    for (let i = 0; i < 8; i++) c.set(`k${i}`, `v${i}`, 10_000, 1000);
    // Access k0 so k1 becomes least recently used
    expect(c.get("k0", 1500)).toBe("v0");
    c.set("k8", "v8", 10_000, 1500);
    expect(c.get("k0", 1600)).toBe("v0");
    expect(c.get("k1", 1600)).toBeUndefined();
    expect(c.get("k0", 20_000)).toBeUndefined();
  });

  it("coalesces concurrent in-flight requests onto one fetch call", async () => {
    const c = new MemoryTtlCache<number>(16);
    const spy = vi.fn(async () => 42);
    const [a, b, d] = await Promise.all([
      c.dedupe("route:a", 5000, spy),
      c.dedupe("route:a", 5000, spy),
      c.dedupe("route:a", 5000, spy),
    ]);
    expect(a).toBe(42);
    expect(b).toBe(42);
    expect(d).toBe(42);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe("persistent localStorage cache & pruning", () => {
  beforeEach(() => {
    const bag = new Map<string, string>();
    const memStorage: Storage = {
      get length() {
        return bag.size;
      },
      clear: () => bag.clear(),
      getItem: (k) => bag.get(k) ?? null,
      key: (i) => Array.from(bag.keys())[i] ?? null,
      removeItem: (k) => {
        bag.delete(k);
      },
      setItem: (k, v) => {
        bag.set(k, String(v));
      },
    };
    vi.stubGlobal("localStorage", memStorage);
    if (typeof window !== "undefined") {
      Object.defineProperty(window, "localStorage", { value: memStorage, configurable: true });
    }
  });

  it("prunes expired entries, caps LRU count, and preserves auth/saved keys", () => {
    localStorage.setItem("tripmode.authToken", "keep-me");
    cacheSetPersistent("stale", { ok: true }, 1000, 1000);
    expect(cacheGetPersistent("stale", 5000)).toBeNull();

    for (let i = 0; i < 6; i++) {
      cacheSetPersistent(`item-${i}`, { i }, 60_000, 1000 + i);
    }
    const removed = pruneCacheStorage(3, 2000);
    expect(removed).toBe(3);
    expect(localStorage.getItem("tripmode.authToken")).toBe("keep-me");

    let count = 0;
    for (let i = 0; i < localStorage.length; i++) {
      if (localStorage.key(i)?.startsWith(CACHE_PREFIX)) count++;
    }
    expect(count).toBe(3);
  });

  it("clears transient route/guidance caches cleanly", () => {
    localStorage.setItem("tripmode.cachedGuidance", "{}");
    cacheSetPersistent("route:test", [1, 2], 60_000);
    clearTransientTripCaches();
    expect(localStorage.getItem("tripmode.cachedGuidance")).toBeNull();
    expect(cacheGetPersistent("route:test")).toBeNull();
  });
});
