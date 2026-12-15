import { useEffect, useState } from "react";
import { isNativeApp } from "./api";

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

const DISMISS_KEY = "tripmode.installBannerDismissedAt";
const DISMISS_TTL_MS = 24 * 60 * 60 * 1000;

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installed = false;
let initialized = false;
const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((cb) => cb());
}

export function isStandalonePwa(): boolean {
  if (typeof window === "undefined") return false;
  if (isNativeApp()) return true;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  const mq =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(display-mode: standalone)").matches;
  return Boolean(mq || nav.standalone === true);
}

export function isIosSafari(): boolean {
  if (typeof window === "undefined") return false;
  const ua = window.navigator.userAgent || "";
  const isIos =
    /iPad|iPhone|iPod/i.test(ua) ||
    (window.navigator.platform === "MacIntel" && window.navigator.maxTouchPoints > 1);
  return isIos && !isStandalonePwa();
}

export function isMobileWeb(): boolean {
  if (typeof window === "undefined" || isNativeApp()) return false;
  const ua = window.navigator.userAgent || "";
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
}

function isBannerDismissed(): boolean {
  try {
    if (typeof localStorage === "undefined" || typeof localStorage.getItem !== "function") {
      return false;
    }
    const raw = localStorage.getItem(DISMISS_KEY);
    if (!raw) return false;
    const at = Number(raw);
    return Number.isFinite(at) && Date.now() - at < DISMISS_TTL_MS;
  } catch {
    return false;
  }
}

export function dismissInstallBanner(): void {
  try {
    if (typeof localStorage !== "undefined" && typeof localStorage.setItem === "function") {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    }
  } catch {
    // ignore storage errors
  }
  notify();
}

/**
 * Registers global PWA `beforeinstallprompt` & `appinstalled` listeners once.
 * Call during app bootstrap so early browser prompts are never missed.
 */
export function initPwaInstall(): void {
  if (typeof window === "undefined" || initialized) return;
  initialized = true;

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    notify();
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    installed = true;
    notify();
  });
}

export async function promptPwaInstall(): Promise<"accepted" | "dismissed" | "manual"> {
  if (!deferredPrompt) return "manual";
  try {
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === "accepted") {
      deferredPrompt = null;
      installed = true;
    }
    notify();
    return outcome;
  } catch {
    return "manual";
  }
}

export function usePwaInstall() {
  const [, setTick] = useState(0);

  useEffect(() => {
    initPwaInstall();
    const onUpdate = () => setTick((t) => t + 1);
    listeners.add(onUpdate);
    return () => {
      listeners.delete(onUpdate);
    };
  }, []);

  const standalone = isStandalonePwa() || installed;
  const nativePromptReady = Boolean(deferredPrompt);
  const ios = isIosSafari();
  const mobile = isMobileWeb();
  const canShowInstallButton = !standalone && (nativePromptReady || ios || mobile);
  const showMobileBanner = canShowInstallButton && mobile && !isBannerDismissed();

  return {
    standalone,
    nativePromptReady,
    isIos: ios,
    isMobile: mobile,
    canShowInstallButton,
    showMobileBanner,
    install: promptPwaInstall,
    dismissBanner: dismissInstallBanner,
  };
}
