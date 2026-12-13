import { Network } from "@capacitor/network";
import { useEffect, useState, useCallback } from "react";
import { isNativePlatform } from "./native";

/**
 * Reactive hook to track online/offline connectivity status
 * with native Capacitor Network listener + active ping verification.
 */
export function useNetworkStatus() {
  // Always default to online on startup to prevent false-positive offline banners
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [isChecking, setIsChecking] = useState(false);
  const [wasOffline, setWasOffline] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    // Synchronize with real browser status once DOM has mounted
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setIsOnline(false);
      setWasOffline(true);
    }

    let recoverTimer: ReturnType<typeof setTimeout> | null = null;
    const handleOnline = () => {
      setIsOnline(true);
      if (recoverTimer) clearTimeout(recoverTimer);
      recoverTimer = setTimeout(() => setWasOffline(false), 3000);
    };

    const handleOffline = () => {
      setIsOnline(false);
      setWasOffline(true);
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    let nativeHandle: { remove: () => Promise<void> } | null = null;
    if (isNativePlatform()) {
      void Network.getStatus()
        .then((s) => {
          if (!s.connected) handleOffline();
        })
        .catch(() => undefined);
      void Network.addListener("networkStatusChange", (s) => {
        if (s.connected) handleOnline();
        else handleOffline();
      })
        .then((h) => {
          nativeHandle = h;
        })
        .catch(() => undefined);
    }

    return () => {
      if (recoverTimer) clearTimeout(recoverTimer);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      void nativeHandle?.remove().catch(() => undefined);
    };
  }, []);

  const checkConnection = useCallback(async (): Promise<boolean> => {
    if (typeof window === "undefined") return true;
    setIsChecking(true);
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);

      // High-reliability global connectivity endpoint (returns HTTP 204 immediately worldwide)
      await fetch("https://connectivitycheck.gstatic.com/generate_204", {
        mode: "no-cors",
        cache: "no-store",
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      setIsOnline(true);
      setWasOffline(false);
      return true;
    } catch {
      // Secondary fallback to origin
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 2500);
        await fetch("/", { method: "HEAD", signal: controller.signal });
        clearTimeout(timeoutId);
        setIsOnline(true);
        setWasOffline(false);
        return true;
      } catch {
        setIsOnline(false);
        setWasOffline(true);
        return false;
      }
    } finally {
      setIsChecking(false);
    }
  }, []);

  return { isOnline, isChecking, wasOffline, checkConnection };
}
