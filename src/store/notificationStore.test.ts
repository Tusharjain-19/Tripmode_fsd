import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  setOsNotificationEmitter,
  useNotificationStore,
  type AppNotification,
} from "./notificationStore";

describe("notificationStore", () => {
  beforeEach(() => {
    useNotificationStore.getState().resetTestState();
    setOsNotificationEmitter(null);
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    vi.stubGlobal("Notification", {
      permission: "granted",
    });
  });

  afterEach(() => {
    setOsNotificationEmitter(null);
    vi.unstubAllGlobals();
  });

  it("deduplicates by dedupId and enforces cooldown windows", () => {
    const store = useNotificationStore.getState();

    const first = store.notify({
      category: "system",
      title: "Notice",
      body: "System notice",
      dedupId: "ann:1",
    });
    const dup = store.notify({
      category: "system",
      title: "Notice",
      body: "System notice",
      dedupId: "ann:1",
    });

    expect(first).not.toBeNull();
    expect(dup).toBeNull();
    expect(useNotificationStore.getState().items).toHaveLength(1);

    const drift1 = store.notify({
      category: "convoy",
      title: "Arjun fell behind",
      cooldownKey: "trip:sep:u2",
      cooldownMs: 180_000,
    });
    const drift2 = store.notify({
      category: "convoy",
      title: "Arjun fell behind",
      cooldownKey: "trip:sep:u2",
      cooldownMs: 180_000,
    });

    expect(drift1).not.toBeNull();
    expect(drift2).toBeNull();
  });

  it("groups unread chat notifications by tag and suppresses noisy chat when chat sheet is open", () => {
    const store = useNotificationStore.getState();

    store.notify({
      category: "chat",
      title: "Rohan",
      body: "Turning left",
      tag: "chat-t1",
    });
    store.notify({
      category: "chat",
      title: "Karan",
      body: "Got it",
      tag: "chat-t1",
    });

    const items = useNotificationStore.getState().items;
    expect(items).toHaveLength(1);
    expect(items[0]?.count).toBe(2);
    expect(items[0]?.title).toBe("2 new convoy messages");
    expect(items[0]?.body).toBe("Karan: Got it");

    store.setChatOpen(true);
    const suppressed = store.notify({
      category: "chat",
      title: "Karan",
      body: "See you at toll",
      tag: "chat-t1",
    });
    expect(suppressed).toBeNull();
  });

  it("fires OS notification when tab is backgrounded and clears trip-scoped alerts on end", () => {
    const emitted: AppNotification[] = [];
    setOsNotificationEmitter((n) => {
      emitted.push(n);
    });

    const store = useNotificationStore.getState();
    store.notify({
      category: "system",
      title: "System Maintenance",
      body: "Planned tonight",
      tripScoped: false,
    });
    expect(emitted).toHaveLength(0);

    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    store.notify({
      category: "sos",
      priority: "critical",
      title: "Emergency SOS",
      body: "Driver needs help",
    });
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.category).toBe("sos");

    store.clearTripNotifications();
    const remaining = useNotificationStore.getState().items;
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.tripScoped).toBe(false);
  });

  it("auto-dismisses notification toasts after 4 seconds", () => {
    vi.useFakeTimers();
    try {
      const store = useNotificationStore.getState();
      store.notify({
        category: "convoy",
        title: "Alex joined convoy",
        body: "Motorbike is now in your convoy",
      });
      expect(useNotificationStore.getState().toasts).toHaveLength(1);

      vi.advanceTimersByTime(3900);
      expect(useNotificationStore.getState().toasts).toHaveLength(1);

      vi.advanceTimersByTime(150);
      expect(useNotificationStore.getState().toasts).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("triggers sosSiren on SOS alerts and speaks incoming chat even when chat sheet is open", async () => {
    const soundMod = await import("@/lib/sound");
    const voiceMod = await import("@/lib/voice");
    const sirenSpy = vi.spyOn(soundMod.soundFx, "sosSiren").mockImplementation(() => {});
    const speakSpy = vi.spyOn(voiceMod, "speak").mockImplementation(() => {});

    try {
      const store = useNotificationStore.getState();
      store.setChatOpen(true);
      const suppressed = store.notify({
        category: "chat",
        title: "Asha",
        body: "Stopping for chai",
        speakText: "Asha: Stopping for chai",
      });
      expect(suppressed).toBeNull();
      expect(speakSpy).toHaveBeenCalledWith("Asha: Stopping for chai", "convoy");

      store.notify({
        category: "sos",
        priority: "critical",
        title: "Emergency SOS from Rohan",
        body: "Tap to view location",
        speakText: "Emergency S O S alert from Rohan",
      });
      expect(sirenSpy).toHaveBeenCalledTimes(1);
      expect(speakSpy).toHaveBeenCalledWith("Emergency S O S alert from Rohan", "sos");
    } finally {
      sirenSpy.mockRestore();
      speakSpy.mockRestore();
    }
  });
});
