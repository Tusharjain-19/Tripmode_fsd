import { App } from "@capacitor/app";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { Haptics, ImpactStyle, NotificationType } from "@capacitor/haptics";
import { Share } from "@capacitor/share";
import { SplashScreen } from "@capacitor/splash-screen";
import { StatusBar, Style } from "@capacitor/status-bar";
import { getAuthToken, hydrateNativeAuthToken } from "./api";
import { getSocket } from "./socket";

type TripModeNativeBridge = {
  setSecureToken(opts: { token: string | null }): Promise<void>;
  getSecureToken(): Promise<{ token: string | null }>;
  setKeepAwake(opts: { enabled: boolean }): Promise<void>;
  ensureCameraPermission(): Promise<{ granted: boolean }>;
  startConvoyService(opts: { tripName?: string }): Promise<void>;
  stopConvoyService(): Promise<void>;
};

const TripModeNative = registerPlugin<TripModeNativeBridge>("TripModeNative");

export async function getNativeSecureToken(): Promise<string | null> {
  if (!isNativePlatform()) return null;
  try {
    const res = await TripModeNative.getSecureToken();
    return res?.token ?? null;
  } catch {
    return null;
  }
}

export async function setNativeSecureToken(token: string | null): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await TripModeNative.setSecureToken({ token });
  } catch {
    // ignore native bridge failures
  }
}

export async function setNativeKeepAwake(enabled: boolean): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await TripModeNative.setKeepAwake({ enabled });
  } catch {
    // ignore
  }
}

export async function ensureNativeCameraPermission(): Promise<boolean> {
  if (!isNativePlatform()) return true;
  try {
    const res = await TripModeNative.ensureCameraPermission();
    return Boolean(res?.granted);
  } catch {
    return true;
  }
}

export async function startNativeConvoyService(tripName?: string): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await TripModeNative.startConvoyService({ tripName: tripName ?? "" });
  } catch {
    // ignore
  }
}

export async function stopNativeConvoyService(): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await TripModeNative.stopConvoyService();
  } catch {
    // ignore
  }
}

export function isNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export async function hapticTap(
  kind: "light" | "medium" | "heavy" | "success" | "warning" = "light",
): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    if (kind === "success") {
      await Haptics.notification({ type: NotificationType.Success });
    } else if (kind === "warning") {
      await Haptics.notification({ type: NotificationType.Warning });
    } else if (kind === "heavy") {
      await Haptics.impact({ style: ImpactStyle.Heavy });
    } else if (kind === "medium") {
      await Haptics.impact({ style: ImpactStyle.Medium });
    } else {
      await Haptics.impact({ style: ImpactStyle.Light });
    }
  } catch {
    // Ignore haptics errors on unsupported devices
  }
}

export async function syncNativeStatusBar(dark: boolean): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light });
    await StatusBar.setBackgroundColor({ color: dark ? "#202124" : "#FFFFFF" });
  } catch {
    // Ignore status bar errors in non-supported environments
  }
}

export async function nativeShare(payload: {
  title: string;
  text: string;
  url: string;
}): Promise<boolean> {
  if (isNativePlatform()) {
    try {
      await Share.share({
        title: payload.title,
        text: payload.text,
        url: payload.url,
        dialogTitle: "Share convoy invite",
      });
      return true;
    } catch {
      return false;
    }
  }
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share(payload);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Parse incoming HTTPS App Links or custom-scheme deep links into in-app React Router paths.
 * Examples:
 * - https://tripmode.app/join/AB12CD -> /join/AB12CD
 * - tripmode://join/AB12CD -> /join/AB12CD
 * - https://tripmode.app/lobby/trip-1 -> /lobby/trip-1
 * - https://tripmode.app/trip/trip-1 -> /trip/trip-1
 */
export function extractDeepLinkRoute(rawUrl: string): string | null {
  const clean = rawUrl.trim();
  if (!clean) return null;

  try {
    const parsed = new URL(clean);
    const protocol = parsed.protocol.toLowerCase();
    const isHttp = protocol === "http:" || protocol === "https:";
    const isCustom = protocol === "tripmode:" || protocol === "com.tripmode.app:";
    if (!isHttp && !isCustom) return null;

    // For custom scheme `tripmode://join/ABC123`, host is `join` and pathname is `/ABC123`
    const fullPath = isCustom
      ? `/${[parsed.host, parsed.pathname].filter(Boolean).join("/")}`.replace(/\/+/g, "/")
      : parsed.pathname.replace(/\/+/g, "/");

    const joinMatch = fullPath.match(/^\/join\/([A-Za-z0-9_-]{4,32})\/?$/i);
    if (joinMatch?.[1]) {
      return `/join/${encodeURIComponent(joinMatch[1].toUpperCase())}`;
    }

    const codeQuery = parsed.searchParams.get("code");
    if (codeQuery && /^[A-Za-z0-9_-]{4,32}$/.test(codeQuery.trim())) {
      return `/join/${encodeURIComponent(codeQuery.trim().toUpperCase())}`;
    }

    const lobbyMatch = fullPath.match(/^\/lobby\/([A-Za-z0-9_-]+)\/?$/);
    if (lobbyMatch?.[1]) {
      return `/lobby/${encodeURIComponent(lobbyMatch[1])}`;
    }

    const tripMatch = fullPath.match(/^\/trip\/([A-Za-z0-9_-]+)\/?$/);
    if (tripMatch?.[1]) {
      return `/trip/${encodeURIComponent(tripMatch[1])}`;
    }

    if (fullPath === "/create") return "/create";
  } catch {
    return null;
  }
  return null;
}

let initialized = false;

export function initNativeApp(onDeepLink: (route: string) => void): void {
  if (initialized || !isNativePlatform()) return;
  initialized = true;

  void hydrateNativeAuthToken();

  const initialDark =
    typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  void syncNativeStatusBar(initialDark);
  void SplashScreen.hide().catch(() => undefined);

  const handleIncomingUrl = (url?: string) => {
    if (!url) return;
    const route = extractDeepLinkRoute(url);
    if (route) {
      onDeepLink(route);
    }
  };

  void App.getLaunchUrl()
    .then((res) => handleIncomingUrl(res?.url))
    .catch(() => undefined);

  void App.addListener("appUrlOpen", (event) => {
    handleIncomingUrl(event.url);
  });

  void App.addListener("appStateChange", ({ isActive }) => {
    if (isActive && getAuthToken()) {
      const sock = getSocket();
      if (!sock.connected) sock.connect();
    }
  });

  void App.addListener("backButton", ({ canGoBack }) => {
    // Close an open modal dialog first if one is visible
    const closeBtn = document.querySelector<HTMLButtonElement>(
      '[role="dialog"] button[aria-label="Close dialog"]',
    );
    if (closeBtn) {
      closeBtn.click();
      return;
    }

    const path = typeof window !== "undefined" ? window.location.pathname : "/";
    if (canGoBack && path !== "/") {
      window.history.back();
    } else {
      void App.minimizeApp().catch(() => undefined);
    }
  });
}
