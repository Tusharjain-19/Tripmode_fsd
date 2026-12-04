import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { getSocket } from "@/lib/socket";
import { cn } from "@/lib/utils";
import { Icon } from "./UI";

type Item = { id: string; title: string; body: string; tone: string };
const DISMISSED_KEY = "tripmode.dismissedNotices";

export function AnnouncementBar() {
  const [items, setItems] = useState<Item[]>([]);
  const [dismissed, setDismissed] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]") as string[];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const data = await apiFetch<Item[]>("/api/announcements");
        if (alive && Array.isArray(data)) setItems(data);
      } catch {
        // ignore if server is offline
      }
    };
    void load();

    const sock = getSocket();
    const onChanged = () => void load();
    sock.on("announcements:changed", onChanged);
    return () => {
      alive = false;
      sock.off("announcements:changed", onChanged);
    };
  }, []);

  const item = items.find((i) => !dismissed.includes(i.id));
  if (!item) return null;

  const dismiss = () => {
    const next = [...dismissed, item.id].slice(-50);
    setDismissed(next);
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "fixed inset-x-0 top-0 z-[50] mx-auto max-w-xl flex items-start gap-3 rounded-b-[16px] p-3 text-white shadow-3",
        item.tone === "alert"
          ? "bg-[#D93025]"
          : item.tone === "caution"
            ? "bg-[#E37400]"
            : "bg-[#1A73E8]",
      )}
    >
      <Icon name={item.tone === "alert" ? "warning" : "campaign"} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-medium">{item.title}</div>
        {item.body && <div className="text-[12px] opacity-90">{item.body}</div>}
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss notice"
        className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-black/15 cursor-pointer"
      >
        <Icon name="close" className="text-[18px]" />
      </button>
    </div>
  );
}
