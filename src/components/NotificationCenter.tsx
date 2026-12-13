import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Icon, VEHICLE_HEX } from "@/components/UI";
import { isNativePlatform } from "@/lib/native";
import {
  disablePushNotifications,
  sendTestDeviceNotification,
  subscribePushNotifications,
} from "@/lib/notifications";
import { cn } from "@/lib/utils";
import {
  useNotificationStore,
  type AppNotification,
  type NotificationCategory,
} from "@/store/notificationStore";

const CATEGORY_META: Record<NotificationCategory, { icon: string; accent: string; label: string }> =
  {
    sos: { icon: "emergency", accent: "#D93025", label: "SOS" },
    convoy: { icon: "directions_car", accent: "#1A73E8", label: "Convoy" },
    alert: { icon: "warning", accent: "#E37400", label: "Road Alert" },
    stop: { icon: "local_gas_station", accent: "#1E8E3E", label: "Pitstop" },
    chat: { icon: "chat", accent: "#1A73E8", label: "Chat" },
    system: { icon: "campaign", accent: "#5F6368", label: "System" },
  };

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return new Date(ts).toLocaleDateString();
}

export function NotificationBell({ variant = "header" }: { variant?: "header" | "hud" }) {
  const items = useNotificationStore((s) => s.items);
  const setDrawerOpen = useNotificationStore((s) => s.setDrawerOpen);
  const permission = useNotificationStore((s) => s.permission);
  const osEnabled = useNotificationStore((s) => s.prefs.osEnabled);

  const unread = items.filter((i) => !i.read).length;
  const isHud = variant === "hud";

  return (
    <button
      type="button"
      onClick={() => setDrawerOpen(true)}
      aria-label={unread > 0 ? `Notifications (${unread} unread)` : "Notifications"}
      className={cn(
        "relative flex items-center justify-center rounded-full transition-colors cursor-pointer",
        isHud
          ? "h-11 w-11 hover:bg-white/15 text-white"
          : "h-11 w-11 sm:h-12 sm:w-12 hover:bg-surface-variant text-on-surface-muted",
      )}
    >
      <Icon
        name={unread > 0 ? "notifications_active" : "notifications"}
        className={cn("text-[22px]", !isHud && "sm:text-[24px]")}
      />
      {unread > 0 ? (
        <span className="absolute right-1.5 top-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#D93025] text-white text-[10px] font-bold flex items-center justify-center leading-none shadow-1">
          {unread > 9 ? "9+" : unread}
        </span>
      ) : (
        permission === "granted" &&
        osEnabled && (
          <span
            aria-hidden="true"
            className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full bg-[#1E8E3E] ring-2 ring-surface"
          />
        )
      )}
    </button>
  );
}

export function NotificationToasts() {
  const toasts = useNotificationStore((s) => s.toasts);
  const dismissToast = useNotificationStore((s) => s.dismissToast);
  const markRead = useNotificationStore((s) => s.markRead);
  const navigate = useNavigate();

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-[max(env(safe-area-inset-top),10px)] z-[80] mx-auto flex max-w-md flex-col gap-2 px-3 pt-2"
    >
      {toasts.map((item) => {
        const meta = CATEGORY_META[item.category];
        const borderAccent = item.color ? VEHICLE_HEX[item.color] : meta.accent;
        return (
          <div
            key={item.id}
            role="status"
            style={{ borderLeftColor: borderAccent }}
            className="pointer-events-auto flex items-start gap-3 rounded-[14px] bg-surface/95 backdrop-blur-md border border-outline/70 border-l-4 p-3 shadow-3 animate-in fade-in slide-in-from-top-2 duration-150"
          >
            <button
              type="button"
              onClick={() => {
                markRead(item.id);
                dismissToast(item.id);
                if (item.actionUrl) navigate(item.actionUrl);
              }}
              className="flex min-w-0 flex-1 items-start gap-2.5 text-left cursor-pointer"
            >
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white mt-0.5"
                style={{ backgroundColor: borderAccent }}
              >
                <Icon name={meta.icon} className="text-[18px]" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-[13px] font-semibold text-on-surface truncate">
                    {item.title}
                  </span>
                  <span className="rounded-full bg-surface-variant px-1.5 py-0.5 text-[10px] font-medium text-on-surface-muted shrink-0">
                    {meta.label}
                  </span>
                </div>
                {item.body && (
                  <p className="text-[12px] text-on-surface-muted line-clamp-2 break-words mt-0.5">
                    {item.body}
                  </p>
                )}
              </div>
            </button>
            <button
              type="button"
              onClick={() => dismissToast(item.id)}
              aria-label="Dismiss notification"
              className="h-7 w-7 shrink-0 rounded-full flex items-center justify-center text-on-surface-muted hover:bg-surface-variant cursor-pointer"
            >
              <Icon name="close" className="text-[16px]" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function NotificationDrawer() {
  const drawerOpen = useNotificationStore((s) => s.drawerOpen);
  const setDrawerOpen = useNotificationStore((s) => s.setDrawerOpen);
  const items = useNotificationStore((s) => s.items);
  const prefs = useNotificationStore((s) => s.prefs);
  const setPrefs = useNotificationStore((s) => s.setPrefs);
  const permission = useNotificationStore((s) => s.permission);
  const pushSubscribed = useNotificationStore((s) => s.pushSubscribed);
  const markAllRead = useNotificationStore((s) => s.markAllRead);
  const clearAll = useNotificationStore((s) => s.clearAll);
  const markRead = useNotificationStore((s) => s.markRead);
  const navigate = useNavigate();

  const [busy, setBusy] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen, setDrawerOpen]);

  if (!drawerOpen) return null;

  const handleEnableOs = async () => {
    setBusy(true);
    setStatusNote(null);
    try {
      const res = await subscribePushNotifications();
      if (res.permission === "denied") {
        setStatusNote("Blocked by browser settings. Allow notifications via the site lock icon.");
      } else if (res.subscribed) {
        setStatusNote("Real-time & background push notifications enabled.");
      } else if (res.permission === "granted") {
        setStatusNote("Browser alerts enabled while Trip Mode is open or minimized.");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleToggleOs = async () => {
    if (prefs.osEnabled && permission === "granted") {
      await disablePushNotifications();
      setStatusNote("OS notifications paused.");
    } else {
      await handleEnableOs();
    }
  };

  const handleTest = async () => {
    setBusy(true);
    setStatusNote(null);
    try {
      await sendTestDeviceNotification();
      setStatusNote("Test notification triggered.");
    } catch {
      setStatusNote("Unable to send test notification right now.");
    } finally {
      setBusy(false);
    }
  };

  const onSelectItem = (item: AppNotification) => {
    markRead(item.id);
    setDrawerOpen(false);
    if (item.actionUrl) navigate(item.actionUrl);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Notification Center"
      className="fixed inset-0 z-[90] flex justify-end bg-black/45 backdrop-blur-[2px]"
      onClick={() => setDrawerOpen(false)}
    >
      <div
        className="flex h-full w-full max-w-sm flex-col bg-surface text-on-surface shadow-3 border-l border-outline pt-[max(env(safe-area-inset-top),10px)] pb-[env(safe-area-inset-bottom)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-outline px-4 py-3.5 shrink-0">
          <div className="flex items-center gap-2">
            <Icon name="notifications" className="text-[22px] text-primary" />
            <h2 className="text-[17px] font-semibold">Notifications</h2>
          </div>
          <div className="flex items-center gap-1">
            {items.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={markAllRead}
                  className="px-2.5 py-1 rounded-full text-[12px] font-medium text-primary hover:bg-primary/10 cursor-pointer"
                >
                  Mark read
                </button>
                <button
                  type="button"
                  onClick={clearAll}
                  className="px-2.5 py-1 rounded-full text-[12px] font-medium text-on-surface-muted hover:bg-surface-variant cursor-pointer"
                >
                  Clear
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close notifications"
              className="h-9 w-9 rounded-full flex items-center justify-center hover:bg-surface-variant cursor-pointer"
            >
              <Icon name="close" className="text-[20px]" />
            </button>
          </div>
        </div>

        {/* Device Notification Setup Card */}
        <div className="border-b border-outline p-4 space-y-3 bg-surface-dim/50">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[13px] font-semibold">
                <span>Real Device Alerts</span>
                {permission === "granted" && prefs.osEnabled && (
                  <span className="rounded-full bg-[#1E8E3E]/15 text-[#1E8E3E] px-2 py-0.5 text-[10px] font-semibold">
                    {pushSubscribed ? "Push Active" : "OS Active"}
                  </span>
                )}
              </div>
              <p className="text-[12px] text-on-surface-muted mt-0.5">
                {isNativePlatform()
                  ? "In-app banners, convoy chimes, and voice alerts are active on your Android device."
                  : permission === "unsupported"
                    ? "This browser supports in-app chimes and alerts only."
                    : permission === "denied"
                      ? "Browser permission is blocked. Enable notifications in browser site settings."
                      : permission === "granted"
                        ? pushSubscribed
                          ? "Receives SOS, convoy starts, and pitstops even when the tab is closed."
                          : "Receives OS alerts while Trip Mode is running in background tabs."
                        : "Get lock-screen & desktop alerts for SOS, convoy starts, and stops."}
              </p>
            </div>
            {!isNativePlatform() && permission !== "unsupported" && permission !== "denied" && (
              <div className="flex flex-col gap-1.5 shrink-0">
                {permission === "default" ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleEnableOs()}
                    className="h-9 rounded-full bg-primary px-3.5 text-[12px] font-medium text-on-primary hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                  >
                    {busy ? "Enabling..." : "Enable"}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggleOs()}
                    className={cn(
                      "h-8 rounded-full px-3 text-[12px] font-medium border cursor-pointer",
                      prefs.osEnabled
                        ? "border-outline bg-surface text-on-surface hover:bg-surface-variant"
                        : "border-primary bg-primary text-on-primary",
                    )}
                  >
                    {prefs.osEnabled ? "Pause OS" : "Resume OS"}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Toggles + Test button */}
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => setPrefs({ soundEnabled: !prefs.soundEnabled })}
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium border cursor-pointer",
                prefs.soundEnabled
                  ? "bg-primary-container/60 border-primary/40 text-primary"
                  : "bg-surface border-outline text-on-surface-muted",
              )}
            >
              <Icon
                name={prefs.soundEnabled ? "volume_up" : "volume_off"}
                className="text-[14px]"
              />
              <span>Chimes</span>
            </button>
            <button
              type="button"
              onClick={() => setPrefs({ voiceEnabled: !prefs.voiceEnabled })}
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium border cursor-pointer",
                prefs.voiceEnabled
                  ? "bg-primary-container/60 border-primary/40 text-primary"
                  : "bg-surface border-outline text-on-surface-muted",
              )}
            >
              <Icon name="record_voice_over" className="text-[14px]" />
              <span>Auto-speak</span>
            </button>
            <button
              type="button"
              onClick={() => setPrefs({ quietChat: !prefs.quietChat })}
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium border cursor-pointer",
                prefs.quietChat
                  ? "bg-primary-container/60 border-primary/40 text-primary"
                  : "bg-surface border-outline text-on-surface-muted",
              )}
            >
              <Icon name="do_not_disturb_on" className="text-[14px]" />
              <span>Quiet open chat</span>
            </button>
            {permission === "granted" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleTest()}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium border border-outline bg-surface hover:bg-surface-variant text-on-surface cursor-pointer"
              >
                <Icon name="send" className="text-[13px] text-primary" />
                <span>Test</span>
              </button>
            )}
          </div>
          {statusNote && <p className="text-[11px] text-primary font-medium">{statusNote}</p>}
        </div>

        {/* Notification Feed */}
        <div className="flex-1 overflow-y-auto divide-y divide-outline/60">
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-14 px-6 text-center text-on-surface-muted">
              <Icon name="notifications_none" className="text-[40px] opacity-50 mb-2" />
              <div className="text-[14px] font-medium text-on-surface">All caught up</div>
              <p className="text-[12px] mt-1">
                Convoy departures, road hazards, pitstops, and SOS alerts appear here automatically.
              </p>
            </div>
          ) : (
            items.map((item) => {
              const meta = CATEGORY_META[item.category];
              const accent = item.color ? VEHICLE_HEX[item.color] : meta.accent;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectItem(item)}
                  className={cn(
                    "w-full flex items-start gap-3 px-4 py-3 text-left hover:bg-surface-variant/60 transition-colors cursor-pointer",
                    !item.read && "bg-primary-container/20",
                  )}
                >
                  <span
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white mt-0.5"
                    style={{ backgroundColor: accent }}
                  >
                    <Icon name={meta.icon} className="text-[18px]" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold truncate">{item.title}</span>
                      <span className="text-[11px] text-on-surface-muted shrink-0">
                        {formatRelativeTime(item.createdAt)}
                      </span>
                    </div>
                    {item.body && (
                      <p className="text-[12px] text-on-surface-muted mt-0.5 break-words">
                        {item.body}
                      </p>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
