import { lazy, type ComponentType } from "react";

const RELOAD_STORAGE_KEY = "tripmode.chunkReloadAt";
const RELOAD_COOLDOWN_MS = 30_000;
let chunkFailureFlag = false;

export function hasChunkLoadFailure(): boolean {
  return chunkFailureFlag;
}

/**
 * React.lazy that survives a stale module URL (e.g. after a production deploy):
 * retries once, reloads at most once per 30s in production, and never reload-loops in dev.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyRetry<T extends ComponentType<any>>(
  load: () => Promise<{ default: T }>,
  _key: string,
) {
  return lazy(async () => {
    try {
      return await load();
    } catch {
      await new Promise((r) => setTimeout(r, 400));
      try {
        return await load();
      } catch (err) {
        chunkFailureFlag = true;
        if (!import.meta.env.DEV && typeof sessionStorage !== "undefined") {
          const lastReload = Number(sessionStorage.getItem(RELOAD_STORAGE_KEY) || "0");
          if (Date.now() - lastReload > RELOAD_COOLDOWN_MS) {
            sessionStorage.setItem(RELOAD_STORAGE_KEY, String(Date.now()));
            window.location.reload();
            return new Promise<never>(() => undefined);
          }
        }
        throw err;
      }
    }
  });
}
