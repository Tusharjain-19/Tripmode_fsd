import { useEffect, useState } from "react";
import { apiFetch, getAuthToken, setAuthToken } from "./api";
import { reconnectSocket } from "./socket";

export type SessionUser = {
  id: string;
  email?: string | null;
  is_anonymous?: boolean;
  is_admin?: boolean;
};

export type Session = {
  user: SessionUser;
};

type AuthResponse = {
  token: string;
  user: {
    id: string;
    email?: string | null;
    isAnonymous?: boolean;
    isAdmin?: boolean;
  };
};

let currentSession: Session | null | undefined = undefined;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((l) => l());
}

function toSession(u: AuthResponse["user"]): Session {
  return {
    user: {
      id: u.id,
      email: u.email ?? null,
      is_anonymous: Boolean(u.isAnonymous),
      is_admin: Boolean(u.isAdmin),
    },
  };
}

let initPromise: Promise<void> | null = null;
function initSessionOnce() {
  if (typeof window === "undefined") return;
  if (initPromise) return;
  initPromise = (async () => {
    const token = getAuthToken();
    if (!token) {
      currentSession = null;
      notify();
      return;
    }
    try {
      const data = await apiFetch<{ user: AuthResponse["user"] }>("/api/auth/me");
      currentSession = toSession(data.user);
    } catch {
      setAuthToken(null);
      currentSession = null;
    }
    notify();
  })();
}

/** Current session; `undefined` while loading on the client. */
export function useSession(): Session | null | undefined {
  const [session, setSession] = useState<Session | null | undefined>(() => currentSession);

  useEffect(() => {
    const listener = () => setSession(currentSession);
    listeners.add(listener);
    if (currentSession === undefined) {
      initSessionOnce();
    } else {
      setSession(currentSession);
    }
    return () => {
      listeners.delete(listener);
    };
  }, []);

  return session;
}

/** Guests get a hidden per-device JWT so trip access rules still apply. No sign-in screen. */
let guestPromise: Promise<void> | null = null;
export function ensureGuest(): Promise<void> {
  if (currentSession?.user) return Promise.resolve();
  guestPromise ??= (async () => {
    const token = getAuthToken();
    if (token) {
      try {
        const me = await apiFetch<{ user: AuthResponse["user"] }>("/api/auth/me");
        currentSession = toSession(me.user);
        notify();
        return;
      } catch {
        setAuthToken(null);
      }
    }

    const res = await apiFetch<AuthResponse>("/api/auth/guest", { method: "POST" });
    setAuthToken(res.token);
    currentSession = toSession(res.user);
    reconnectSocket();
    notify();
  })().finally(() => {
    guestPromise = null;
  });
  return guestPromise;
}

/** Sign in as admin for the Admin Console (token stored in sessionStorage per FRONTEND.md F7). */
export async function signInAdmin(email: string, password: string): Promise<void> {
  const res = await apiFetch<AuthResponse>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: email.trim(), password }),
  });
  setAuthToken(res.token, true);
  currentSession = toSession(res.user);
  reconnectSocket();
  notify();
}

export async function signOut(): Promise<void> {
  if (getAuthToken()) {
    await apiFetch("/api/notifications/unsubscribe", {
      method: "DELETE",
      body: "{}",
    }).catch(() => undefined);
  }
  setAuthToken(null);
  currentSession = null;
  reconnectSocket();
  notify();
}

/** True when the signed-in account has the admin role. */
export async function isAdmin(_userId: string): Promise<boolean> {
  if (currentSession?.user?.is_admin) return true;
  try {
    const res = await apiFetch<{ user: AuthResponse["user"] }>("/api/auth/me");
    return Boolean(res.user?.isAdmin);
  } catch {
    return false;
  }
}
