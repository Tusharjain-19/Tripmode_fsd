import { Capacitor } from "@capacitor/core";
import { getNativeSecureToken, setNativeSecureToken } from "./native";

const TOKEN_KEY = "tripmode.authToken";
const API_OVERRIDE_KEY = "tripmode.apiUrl";
const DEFAULT_REMOTE_API = "https://tripmode-fsd.onrender.com";

let nativeTokenMemory: string | null = null;

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, message: string, code = "API_ERROR") {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getApiBase(): string {
  const isDev = typeof import.meta !== "undefined" && Boolean(import.meta.env?.DEV);
  if (typeof window !== "undefined" && isNativeApp() && isDev) {
    try {
      const override = localStorage.getItem(API_OVERRIDE_KEY);
      if (override) return override.trim().replace(/\/$/, "");
    } catch {
      // ignore storage errors
    }
  }
  if (typeof import.meta !== "undefined" && import.meta.env?.["VITE_API_URL"]) {
    return String(import.meta.env["VITE_API_URL"]).replace(/\/$/, "");
  }
  if (typeof window !== "undefined") {
    if (isNativeApp() || window.location.hostname.endsWith(".vercel.app")) {
      return DEFAULT_REMOTE_API;
    }
  }
  return "";
}

export function setApiBaseOverride(url: string): void {
  const isDev = typeof import.meta !== "undefined" && Boolean(import.meta.env?.DEV);
  if (typeof window === "undefined" || !isDev) return;
  try {
    const clean = url.trim().replace(/\/$/, "");
    if (!clean) {
      localStorage.removeItem(API_OVERRIDE_KEY);
    } else {
      localStorage.setItem(API_OVERRIDE_KEY, clean);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Canonical public website base used when generating shareable convoy links & QR codes.
 * Prevents Capacitor native builds from sharing `https://localhost/join/...` or LAN IPs.
 */
export function getPublicWebBase(): string {
  if (typeof import.meta !== "undefined" && import.meta.env?.["VITE_PUBLIC_WEB_URL"]) {
    return String(import.meta.env["VITE_PUBLIC_WEB_URL"]).replace(/\/$/, "");
  }
  if (typeof window !== "undefined" && !isNativeApp()) {
    const origin = window.location.origin;
    if (origin && !origin.startsWith("capacitor://")) {
      return origin;
    }
  }
  const apiBase = getApiBase();
  if (
    apiBase &&
    /^https:\/\//i.test(apiBase) &&
    !/^https:\/\/(localhost|127\.|10\.|192\.168\.)/i.test(apiBase)
  ) {
    return apiBase;
  }
  return DEFAULT_REMOTE_API;
}

export async function hydrateNativeAuthToken(): Promise<void> {
  if (!isNativeApp()) return;
  const secure = await getNativeSecureToken();
  if (secure) {
    nativeTokenMemory = secure;
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {
      // ignore
    }
    return;
  }
  // Migrate any legacy plaintext token into Android Keystore-backed storage
  try {
    const legacy = localStorage.getItem(TOKEN_KEY);
    if (legacy) {
      nativeTokenMemory = legacy;
      await setNativeSecureToken(legacy);
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // ignore
  }
}

export function getAuthToken(): string | null {
  if (typeof window === "undefined") return null;
  if (isNativeApp()) {
    if (nativeTokenMemory) return nativeTokenMemory;
    try {
      return sessionStorage.getItem(TOKEN_KEY) ?? localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  }
  try {
    return sessionStorage.getItem(TOKEN_KEY) ?? localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string | null, sessionOnly = false): void {
  if (typeof window === "undefined") return;
  if (isNativeApp()) {
    nativeTokenMemory = sessionOnly ? null : token;
    if (!sessionOnly) {
      void setNativeSecureToken(token);
      try {
        localStorage.removeItem(TOKEN_KEY);
        sessionStorage.removeItem(TOKEN_KEY);
      } catch {
        // ignore
      }
      return;
    }
  }
  try {
    if (!token) {
      sessionStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_KEY);
    } else if (sessionOnly) {
      sessionStorage.setItem(TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(TOKEN_KEY);
      localStorage.setItem(TOKEN_KEY, token);
    }
  } catch {
    // ignore storage errors
  }
}

async function refreshGuestToken(): Promise<string | null> {
  const base = getApiBase();
  if (isNativeApp() && !base) return null;
  try {
    const res = await fetch(`${base}/api/auth/guest`, { method: "POST" });
    if (!res.ok) return null;
    const data = (await res.json()) as { token?: string };
    if (data.token) {
      setAuthToken(data.token);
      return data.token;
    }
    return null;
  } catch {
    return null;
  }
}

/** Fetch wrapper with Bearer token, structured ApiError, and automatic 401 guest retry (once). */
export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  _retried = false,
): Promise<T> {
  const base = getApiBase();
  if (isNativeApp() && !base) {
    throw new ApiError(
      0,
      "Set your Trip Mode backend server URL below (e.g. your Render URL or local Wi-Fi IP).",
      "NO_API_URL",
    );
  }
  const token = getAuthToken();
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const res = await fetch(`${base}${path}`, { ...init, headers });

  // On 401, clear expired token, mint a fresh guest token once, and retry once
  if (res.status === 401 && !_retried && !path.startsWith("/api/auth/")) {
    setAuthToken(null);
    const nextToken = await refreshGuestToken();
    if (nextToken) {
      return apiFetch<T>(path, init, true);
    }
  }

  const text = await res.text();
  let data: (T & { error?: string; code?: string }) | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as T & { error?: string; code?: string };
    } catch {
      const looksHtml = text.trimStart().startsWith("<");
      throw new ApiError(
        res.status || 502,
        looksHtml
          ? `Server returned an unexpected response (${res.status || "offline"}). Is the API server running?`
          : `Invalid JSON response from server (${res.status}).`,
        "INVALID_JSON",
      );
    }
  }

  if (!res.ok) {
    throw new ApiError(res.status, data?.error || `Request failed (${res.status})`, data?.code);
  }
  return (data ?? {}) as T;
}
