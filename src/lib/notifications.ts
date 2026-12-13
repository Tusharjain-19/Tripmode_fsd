import { useEffect } from "react";
import { apiFetch, getAuthToken, isNativeApp } from "@/lib/api";
import { useSession } from "@/lib/auth";
import { getSocket, subscribeTripRoom } from "@/lib/socket";
import { getNotificationPermission, useNotificationStore } from "@/store/notificationStore";
import { useTripStore } from "@/store/tripStore";

type JoinWatchMember = {
  user_id?: string;
  userId?: string;
  display_name?: string;
  displayName?: string;
  vehicle_label?: string;
  vehicleLabel?: string;
  approved?: boolean;
};

type AnnouncementItem = {
  id: string;
  title: string;
  body: string;
  tone: "info" | "caution" | "alert" | string;
  source?: "manual" | "auto";
};

const DISMISSED_SYS_KEY = "tripmode.dismissedNotices";
const SEEN_ANN_KEY = "tripmode.seenAnnouncements";

function readStorageIds(key: string): string[] {
  if (typeof localStorage === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(key) ?? "[]") as string[];
  } catch {
    return [];
  }
}

function rememberSeenAnnouncement(id: string): void {
  if (typeof localStorage === "undefined") return;
  try {
    const cur = readStorageIds(SEEN_ANN_KEY);
    if (!cur.includes(id)) {
      localStorage.setItem(SEEN_ANN_KEY, JSON.stringify([...cur, id].slice(-100)));
    }
  } catch {
    // ignore storage errors
  }
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window
  );
}

let swPromise: Promise<ServiceWorkerRegistration | null> | null = null;

export function registerNotificationWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === "undefined" || isNativeApp() || !("serviceWorker" in navigator)) {
    return Promise.resolve(null);
  }
  if (!swPromise) {
    swPromise = navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => reg)
      .catch(() => null);
  }
  return swPromise;
}

export async function subscribePushNotifications(): Promise<{
  ok: boolean;
  permission: NotificationPermission | "unsupported";
  subscribed: boolean;
  reason?: string;
}> {
  const store = useNotificationStore.getState();
  const currentPerm = getNotificationPermission();
  if (currentPerm === "unsupported") {
    store.refreshPermission();
    return { ok: false, permission: "unsupported", subscribed: false, reason: "Not supported" };
  }

  let permission: NotificationPermission = currentPerm;
  if (permission === "default") {
    permission = await Notification.requestPermission();
  }
  store.refreshPermission();

  if (permission !== "granted") {
    store.setPushSubscribed(false);
    return { ok: false, permission, subscribed: false, reason: "Permission not granted" };
  }

  store.setPrefs({ osEnabled: true });

  if (!getAuthToken() || !isPushSupported()) {
    return { ok: true, permission, subscribed: false };
  }

  try {
    const reg = await registerNotificationWorker();
    if (!reg) return { ok: true, permission, subscribed: false };

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const { publicKey } = await apiFetch<{ publicKey: string }>(
        "/api/notifications/vapid-public-key",
      );
      if (publicKey) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        });
      }
    }

    if (sub) {
      await apiFetch("/api/notifications/subscribe", {
        method: "POST",
        body: JSON.stringify(sub.toJSON()),
      });
      store.setPushSubscribed(true);
      return { ok: true, permission, subscribed: true };
    }
  } catch (err) {
    return {
      ok: true,
      permission,
      subscribed: false,
      reason: err instanceof Error ? err.message : "Push registration failed",
    };
  }

  return { ok: true, permission, subscribed: false };
}

export async function disablePushNotifications(): Promise<void> {
  const store = useNotificationStore.getState();
  store.setPrefs({ osEnabled: false });

  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      const sub = await reg?.pushManager?.getSubscription();
      if (sub) {
        const endpoint = sub.endpoint;
        await sub.unsubscribe().catch(() => undefined);
        if (getAuthToken()) {
          await apiFetch("/api/notifications/unsubscribe", {
            method: "DELETE",
            body: JSON.stringify({ endpoint }),
          }).catch(() => undefined);
        }
      }
    }
  } finally {
    store.setPushSubscribed(false);
  }
}

export async function syncExistingPushSubscription(): Promise<void> {
  const store = useNotificationStore.getState();
  store.refreshPermission();
  if (getNotificationPermission() !== "granted") {
    store.setPushSubscribed(false);
    return;
  }

  const reg = await registerNotificationWorker();
  if (!reg || !("pushManager" in reg)) return;

  try {
    const sub = await reg.pushManager.getSubscription();
    if (sub && getAuthToken() && store.prefs.osEnabled) {
      await apiFetch("/api/notifications/subscribe", {
        method: "POST",
        body: JSON.stringify(sub.toJSON()),
      }).catch(() => undefined);
      store.setPushSubscribed(true);
    } else if (!sub && getAuthToken() && store.prefs.osEnabled) {
      await subscribePushNotifications();
    } else {
      store.setPushSubscribed(Boolean(sub));
    }
  } catch {
    // ignore background sync failures
  }
}

export async function sendTestDeviceNotification(): Promise<void> {
  const store = useNotificationStore.getState();
  if (getAuthToken() && store.pushSubscribed) {
    await apiFetch("/api/notifications/test", { method: "POST" });
    return;
  }

  store.notify({
    category: "system",
    priority: "normal",
    title: "Trip Mode Notifications Ready",
    body: "You'll receive convoy alerts, SOS signals, and pitstop updates right when needed.",
    actionUrl: window.location.pathname,
    forceOs: true,
    tripScoped: false,
  });
}

/** Subscribe once at root to live server announcements and active convoy join events. */
export function useGlobalNotifications(): void {
  const activeMeta = useTripStore((s) => s.activeMeta);
  const session = useSession();

  useEffect(() => {
    if (!import.meta.env.DEV || getNotificationPermission() === "granted") {
      void registerNotificationWorker();
    }
    void syncExistingPushSubscription();

    let alive = true;
    const syncAnnouncements = async (livePush: boolean) => {
      try {
        const items = await apiFetch<AnnouncementItem[]>("/api/announcements");
        if (!alive || !Array.isArray(items)) return;
        const dismissed = readStorageIds(DISMISSED_SYS_KEY);
        const alreadySeen = readStorageIds(SEEN_ANN_KEY);
        const store = useNotificationStore.getState();
        const seenContent = new Set<string>();

        for (const item of items) {
          if (dismissed.includes(item.id)) continue;
          const contentKey = `${item.title.trim().toLowerCase()}|${item.body.trim().toLowerCase()}`;
          if (seenContent.has(contentKey)) continue;
          seenContent.add(contentKey);

          const isAlert = item.tone === "alert";
          const isCaution = item.tone === "caution";
          const wasNotifiedBefore = alreadySeen.includes(item.id);
          const shouldAlertUser =
            !wasNotifiedBefore && (livePush || isAlert || (isCaution && item.source === "manual"));

          const created = store.notify({
            category: "system",
            priority: isAlert ? "high" : "normal",
            title: item.title,
            body: item.body,
            dedupId: `ann:${item.id}`,
            tag: `ann:${item.id}`,
            actionUrl: "/",
            tripScoped: false,
            skipToast: !shouldAlertUser,
            skipSound: !shouldAlertUser,
            toastTtlMs: 4000,
            speakText:
              shouldAlertUser && (isAlert || isCaution)
                ? item.body
                  ? `${item.title}. ${item.body}`
                  : item.title
                : null,
          });
          if (created && wasNotifiedBefore) {
            store.markRead(created.id);
          }
          if (!wasNotifiedBefore) {
            rememberSeenAnnouncement(item.id);
          }
        }
      } catch {
        // ignore offline errors
      }
    };

    void syncAnnouncements(false);

    const sock = getSocket();
    const onAnnouncementsChanged = () => void syncAnnouncements(true);
    sock.on("announcements:changed", onAnnouncementsChanged);

    return () => {
      alive = false;
      sock.off("announcements:changed", onAnnouncementsChanged);
    };
  }, []);

  // Watch active convoy members across all screens (including Home) so new joins trigger instant notifications
  const activeTripId = activeMeta?.tripId;
  const activeTripName = activeMeta?.tripName;
  const activeTripStatus = activeMeta?.status;
  const myUserId = session?.user?.id;

  useEffect(() => {
    if (!activeTripId || !myUserId || activeTripStatus === "ended") return;

    let alive = true;
    let seeded = false;
    const knownIds = new Set<string>();

    const checkMembers = async (notifyNew: boolean) => {
      try {
        const list = await apiFetch<JoinWatchMember[]>(
          `/api/trips/${encodeURIComponent(activeTripId)}/members`,
        );
        if (!alive || !Array.isArray(list)) return;
        const store = useNotificationStore.getState();

        for (const m of list) {
          const uid = m.userId ?? m.user_id;
          if (!uid) continue;
          const alreadyKnown = knownIds.has(uid);
          knownIds.add(uid);

          if (!seeded || !notifyNew || alreadyKnown || uid === myUserId) continue;

          const name = m.displayName ?? m.display_name ?? "A driver";
          const vehicle = m.vehicleLabel ?? m.vehicle_label ?? "Vehicle";
          const isApproved = Boolean(m.approved);
          const targetUrl =
            !isApproved || activeTripStatus !== "live"
              ? `/lobby/${activeTripId}`
              : `/trip/${activeTripId}`;

          store.notify({
            category: "convoy",
            priority: isApproved ? "normal" : "high",
            title: isApproved ? `${name} joined convoy` : `Join request: ${name}`,
            body: isApproved
              ? `${vehicle} is now in ${activeTripName || "your convoy"}`
              : `${vehicle} is waiting for host approval · Tap to open lobby`,
            dedupId: `${isApproved ? "join-ok" : "join-req"}:${activeTripId}:${uid}`,
            actionUrl: targetUrl,
            toastTtlMs: 4000,
            speakText: isApproved
              ? `${name} joined the convoy`
              : `${name} requested to join the convoy`,
          });
        }
        seeded = true;
      } catch {
        // ignore transient fetch errors
      }
    };

    void checkMembers(false);
    const unsubRoom = subscribeTripRoom(activeTripId);
    const sock = getSocket();
    const onMembersChanged = (p: { tripId?: string }) => {
      if (p?.tripId === activeTripId) {
        void checkMembers(true);
      }
    };
    sock.on("members:changed", onMembersChanged);

    return () => {
      alive = false;
      sock.off("members:changed", onMembersChanged);
      unsubRoom();
    };
  }, [activeTripId, activeTripName, activeTripStatus, myUserId]);
}
