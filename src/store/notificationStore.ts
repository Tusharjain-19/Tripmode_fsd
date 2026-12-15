import { create } from "zustand";
import { soundFx } from "@/lib/sound";
import type { VehicleColor } from "@/lib/trip-store";
import { isVoiceMuted, speak } from "@/lib/voice";

export type NotificationCategory = "sos" | "convoy" | "alert" | "stop" | "chat" | "system";
export type NotificationPriority = "critical" | "high" | "normal" | "low";

export type NotificationPrefs = {
  osEnabled: boolean;
  soundEnabled: boolean;
  voiceEnabled: boolean;
  quietChat: boolean;
};

export type AppNotification = {
  id: string;
  category: NotificationCategory;
  priority: NotificationPriority;
  title: string;
  body: string;
  createdAt: number;
  read: boolean;
  tag?: string | undefined;
  count?: number;
  actionUrl?: string | undefined;
  color?: VehicleColor | undefined;
  tripScoped?: boolean;
};

export type NotifyInput = {
  category: NotificationCategory;
  priority?: NotificationPriority;
  title: string;
  body?: string;
  tag?: string | undefined;
  cooldownKey?: string;
  cooldownMs?: number;
  dedupId?: string | undefined;
  actionUrl?: string | undefined;
  color?: VehicleColor | undefined;
  tripScoped?: boolean;
  forceOs?: boolean;
  skipToast?: boolean;
  skipSound?: boolean;
  speakText?: string | null;
  toastTtlMs?: number;
};

const PREFS_KEY = "tripmode.notificationPrefs";
const SEEN_DEDUP_KEY = "tripmode.seenNotifications";
const COOLDOWN_KEY = "tripmode.notifyCooldowns";
const DISMISSED_NOTICES_KEY = "tripmode.dismissedNotices";
const MAX_HISTORY = 50;
const MAX_TOASTS = 3;
const DEFAULT_TOAST_TTL = 4000;

const DEFAULT_PREFS: NotificationPrefs = {
  osEnabled: true,
  soundEnabled: true,
  voiceEnabled: true,
  quietChat: true,
};

function loadPrefs(): NotificationPrefs {
  if (typeof localStorage === "undefined") return DEFAULT_PREFS;
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    return { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<NotificationPrefs>) };
  } catch {
    return DEFAULT_PREFS;
  }
}

function savePrefs(prefs: NotificationPrefs): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

export function getNotificationPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission;
}

function loadSessionJson<T>(key: string, fallback: T): T {
  if (typeof sessionStorage === "undefined") return fallback;
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveSessionJson(key: string, value: unknown): void {
  if (typeof sessionStorage === "undefined") return;
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
}

function rememberDismissedNotice(tag?: string): void {
  if (!tag || !tag.startsWith("ann:") || typeof localStorage === "undefined") return;
  const noticeId = tag.slice(4);
  if (!noticeId) return;
  try {
    const list = JSON.parse(localStorage.getItem(DISMISSED_NOTICES_KEY) ?? "[]") as string[];
    if (!list.includes(noticeId)) {
      localStorage.setItem(DISMISSED_NOTICES_KEY, JSON.stringify([...list, noticeId].slice(-50)));
    }
  } catch {
    // ignore storage errors
  }
}

const cooldownMap = new Map<string, number>(
  Object.entries(loadSessionJson<Record<string, number>>(COOLDOWN_KEY, {})),
);
const seenDedupIds = new Set<string>(loadSessionJson<string[]>(SEEN_DEDUP_KEY, []));
const toastTimers = new Map<string, ReturnType<typeof setTimeout>>();

let osEmitter: ((n: AppNotification) => void | Promise<void>) | null = null;

export function setOsNotificationEmitter(
  fn: ((n: AppNotification) => void | Promise<void>) | null,
): void {
  osEmitter = fn;
}

function defaultEmitOs(n: AppNotification): void {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;

  const isSos = n.category === "sos";
  const options: NotificationOptions = {
    body: n.body,
    icon: "/apple-touch-icon.png",
    badge: "/favicon.svg",
    tag: n.tag || `tripmode-${n.category}`,
    requireInteraction: isSos,
    data: { url: n.actionUrl || "/", category: n.category },
  };

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.ready
      .then((reg) => {
        if (reg?.showNotification) {
          return reg.showNotification(n.title, options);
        }
        new Notification(n.title, options);
        return undefined;
      })
      .catch(() => {
        try {
          new Notification(n.title, options);
        } catch {
          // ignore if direct Notification constructor unavailable
        }
      });
    return;
  }

  try {
    new Notification(n.title, options);
  } catch {
    // ignore
  }
}

function makeId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `n-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

type NotificationStoreState = {
  items: AppNotification[];
  toasts: AppNotification[];
  prefs: NotificationPrefs;
  permission: NotificationPermission | "unsupported";
  pushSubscribed: boolean;
  chatOpen: boolean;
  drawerOpen: boolean;

  refreshPermission: () => void;
  setPushSubscribed: (subscribed: boolean) => void;
  setChatOpen: (open: boolean) => void;
  setDrawerOpen: (open: boolean) => void;
  setPrefs: (patch: Partial<NotificationPrefs>) => void;
  notify: (input: NotifyInput) => AppNotification | null;
  markRead: (id: string) => void;
  markAllRead: () => void;
  dismissToast: (id: string) => void;
  clearAll: () => void;
  clearTripNotifications: () => void;
  resetTestState: () => void;
};

export const useNotificationStore = create<NotificationStoreState>((set, get) => ({
  items: [],
  toasts: [],
  prefs: loadPrefs(),
  permission: getNotificationPermission(),
  pushSubscribed: false,
  chatOpen: false,
  drawerOpen: false,

  refreshPermission: () => set({ permission: getNotificationPermission() }),

  setPushSubscribed: (pushSubscribed) => set({ pushSubscribed }),

  setChatOpen: (chatOpen) => set({ chatOpen }),

  setDrawerOpen: (drawerOpen) =>
    set((state) => ({
      drawerOpen,
      items: drawerOpen ? state.items.map((item) => ({ ...item, read: true })) : state.items,
    })),

  setPrefs: (patch) =>
    set((state) => {
      const next = { ...state.prefs, ...patch };
      savePrefs(next);
      return { prefs: next };
    }),

  notify: (input) => {
    const state = get();
    const priority: NotificationPriority =
      input.priority ?? (input.category === "sos" ? "critical" : "normal");
    const isCritical = priority === "critical";
    const tabHidden = typeof document !== "undefined" ? document.hidden : false;
    const now = Date.now();

    if (input.dedupId) {
      if (seenDedupIds.has(input.dedupId)) return null;
      seenDedupIds.add(input.dedupId);
      if (seenDedupIds.size > 200) {
        const first = seenDedupIds.values().next().value;
        if (first) seenDedupIds.delete(first);
      }
      saveSessionJson(SEEN_DEDUP_KEY, Array.from(seenDedupIds));
    }

    if (input.cooldownKey) {
      const ttl = input.cooldownMs ?? 180_000;
      const last = cooldownMap.get(input.cooldownKey);
      if (last !== undefined && now - last < ttl) {
        return null;
      }
      cooldownMap.set(input.cooldownKey, now);
      saveSessionJson(COOLDOWN_KEY, Object.fromEntries(cooldownMap));
    }

    if (input.category === "chat" && state.prefs.quietChat && state.chatOpen && !tabHidden) {
      if (input.speakText && state.prefs.voiceEnabled && !isVoiceMuted()) {
        speak(input.speakText, "convoy");
      }
      return null;
    }

    const body = (input.body ?? "").trim();
    let created: AppNotification;

    const existingTagIdx = input.tag
      ? state.items.findIndex((item) => item.tag === input.tag && !item.read)
      : -1;

    if (existingTagIdx >= 0 && input.category === "chat") {
      const prev = state.items[existingTagIdx]!;
      const nextCount = (prev.count ?? 1) + 1;
      created = {
        ...prev,
        title: `${nextCount} new convoy messages`,
        body: body ? `${input.title}: ${body}` : prev.body,
        createdAt: now,
        read: state.drawerOpen,
        count: nextCount,
      };
      set((cur) => {
        const filtered = cur.items.filter((i) => i.id !== prev.id);
        const nextToasts = input.skipToast
          ? cur.toasts
          : [created, ...cur.toasts.filter((t) => t.id !== prev.id)].slice(0, MAX_TOASTS);
        return {
          items: [created, ...filtered].slice(0, MAX_HISTORY),
          toasts: nextToasts,
        };
      });
    } else {
      created = {
        id: makeId(),
        category: input.category,
        priority,
        title: input.title,
        body,
        createdAt: now,
        read: state.drawerOpen,
        tag: input.tag,
        count: 1,
        actionUrl: input.actionUrl,
        color: input.color,
        tripScoped: input.tripScoped ?? input.category !== "system",
      };
      set((cur) => ({
        items: [created, ...cur.items].slice(0, MAX_HISTORY),
        toasts: input.skipToast ? cur.toasts : [created, ...cur.toasts].slice(0, MAX_TOASTS),
      }));
    }

    if (!input.skipToast) {
      const existingTimer = toastTimers.get(created.id);
      if (existingTimer) clearTimeout(existingTimer);
      const ttlMs = input.toastTtlMs ?? (isCritical ? 6_000 : DEFAULT_TOAST_TTL);
      const timer = setTimeout(() => {
        toastTimers.delete(created.id);
        get().dismissToast(created.id);
      }, ttlMs);
      toastTimers.set(created.id, timer);
    }

    // Sound feedback
    if (!input.skipSound && (isCritical || state.prefs.soundEnabled)) {
      if (input.category === "sos") {
        soundFx.sosSiren();
        if (typeof navigator !== "undefined") navigator.vibrate?.([220, 90, 220, 90, 280]);
      } else if (input.category === "alert" || input.category === "stop") {
        soundFx.alertChime();
        if (input.category === "alert" && typeof navigator !== "undefined") {
          navigator.vibrate?.([100, 50, 100]);
        }
      } else if (input.category === "convoy") {
        soundFx.departChime();
      } else {
        soundFx.navChime();
      }
    }

    // Optional hands-free speech
    if (input.speakText) {
      const allowSpeech = isCritical || (state.prefs.voiceEnabled && !isVoiceMuted());
      if (allowSpeech) {
        speak(input.speakText, isCritical ? "sos" : "convoy");
      }
    }

    // Real OS / Browser notification when tab is backgrounded or explicitly requested
    const canOs =
      (isCritical || state.prefs.osEnabled) &&
      getNotificationPermission() === "granted" &&
      (tabHidden || Boolean(input.forceOs));
    if (canOs) {
      const emitter = osEmitter ?? defaultEmitOs;
      void emitter(created);
    }

    return created;
  },

  markRead: (id) =>
    set((state) => ({
      items: state.items.map((item) => (item.id === id ? { ...item, read: true } : item)),
    })),

  markAllRead: () =>
    set((state) => ({
      items: state.items.map((item) => ({ ...item, read: true })),
    })),

  dismissToast: (id) => {
    const timer = toastTimers.get(id);
    if (timer) {
      clearTimeout(timer);
      toastTimers.delete(id);
    }
    const target = get().toasts.find((t) => t.id === id) ?? get().items.find((i) => i.id === id);
    rememberDismissedNotice(target?.tag);
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    }));
  },

  clearAll: () => {
    for (const timer of toastTimers.values()) clearTimeout(timer);
    toastTimers.clear();
    for (const item of get().items) {
      rememberDismissedNotice(item.tag);
    }
    set({ items: [], toasts: [] });
  },

  clearTripNotifications: () => {
    for (const key of cooldownMap.keys()) {
      if (key.startsWith("trip:")) cooldownMap.delete(key);
    }
    saveSessionJson(COOLDOWN_KEY, Object.fromEntries(cooldownMap));
    set((state) => {
      const remainingToasts = state.toasts.filter((t) => !t.tripScoped);
      return {
        items: state.items.filter((i) => !i.tripScoped),
        toasts: remainingToasts,
      };
    });
  },

  resetTestState: () => {
    cooldownMap.clear();
    seenDedupIds.clear();
    if (typeof sessionStorage !== "undefined") {
      try {
        sessionStorage.removeItem(SEEN_DEDUP_KEY);
        sessionStorage.removeItem(COOLDOWN_KEY);
      } catch {
        // ignore
      }
    }
    for (const timer of toastTimers.values()) clearTimeout(timer);
    toastTimers.clear();
    set({
      items: [],
      toasts: [],
      prefs: DEFAULT_PREFS,
      permission: getNotificationPermission(),
      pushSubscribed: false,
      chatOpen: false,
      drawerOpen: false,
    });
  },
}));
