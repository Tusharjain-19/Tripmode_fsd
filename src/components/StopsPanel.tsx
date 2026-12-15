import { useState } from "react";
import { CATEGORIES, type PlaceCategory } from "@/lib/places";
import type { TripStop } from "@/lib/trip-sync";
import { cn } from "@/lib/utils";
import { Button, Icon } from "./UI";

export function StopsPanel({
  stops,
  isHost,
  activeCategory,
  activeViaStopLabel,
  onResumeMainRoute,
  onStartStop,
  onSelectCategory,
  onAddStop,
  onSuggestFromChat,
  onConfirm,
  onDismiss,
}: {
  stops: TripStop[];
  isHost: boolean;
  activeCategory?: PlaceCategory | null;
  activeViaStopLabel?: string | null;
  onResumeMainRoute?: () => void;
  onStartStop?: (stop: TripStop) => void;
  onSelectCategory?: (cat: PlaceCategory) => void;
  onAddStop: (name: string) => Promise<void>;
  onSuggestFromChat: () => Promise<void>;
  onConfirm: (stop: TripStop) => Promise<void>;
  onDismiss: (stop: TripStop) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      await onAddStop(name.trim());
      setName("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {activeViaStopLabel && onResumeMainRoute && (
        <div className="flex items-center justify-between gap-2 rounded-[12px] bg-primary-container/60 border border-primary/30 px-3 py-2.5">
          <div className="min-w-0">
            <div className="text-[11px] font-medium uppercase tracking-wide text-primary">
              Active detour stop
            </div>
            <div className="text-[13px] font-medium text-on-surface truncate">
              Via {activeViaStopLabel}
            </div>
          </div>
          <Button onClick={onResumeMainRoute} className="h-8 px-3 text-[12px] shrink-0">
            Resume main route
          </Button>
        </div>
      )}

      {onSelectCategory && (
        <div className="space-y-1.5">
          <div className="text-[12px] font-medium text-on-surface-muted">
            Find nearby places on map
          </div>
          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map((c) => {
              const selected = activeCategory === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectCategory(c.id)}
                  className={cn(
                    "inline-flex h-8 items-center gap-1 rounded-full border px-3 text-[12px] font-medium transition-colors cursor-pointer",
                    selected
                      ? "bg-primary border-primary text-on-primary"
                      : "bg-surface border-outline text-on-surface hover:bg-surface-variant",
                  )}
                >
                  <Icon name={c.icon} className="text-[15px]" />
                  <span>{c.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <form onSubmit={submit} className="flex gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Suggest stop at current area..."
          className="flex-1 h-11 rounded-full bg-surface-dim px-4 text-[14px] outline-none border border-outline focus:border-primary"
        />
        <Button type="submit" disabled={!name.trim() || busy} className="h-11 px-4">
          Add
        </Button>
      </form>

      <Button
        variant="tonal"
        onClick={() => void onSuggestFromChat()}
        className="w-full h-10 text-[13px]"
      >
        <Icon name="manage_search" className="text-[18px]" />
        Suggest stops from chat
      </Button>

      {stops.length === 0 ? (
        <div className="py-8 text-center space-y-2">
          <Icon
            name="local_gas_station"
            className="text-[48px] text-on-surface-muted/40 mx-auto block"
          />
          <p className="text-[13px] text-on-surface-muted">No pitstops planned yet.</p>
        </div>
      ) : (
        <ul className="divide-y divide-outline">
          {stops.map((s) => (
            <li key={s.id} className="py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[14px] font-medium text-on-surface truncate">{s.name}</div>
                <div className="text-[12px] text-on-surface-muted">
                  {s.reason || "Convoy pitstop"} · {s.status}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {onStartStop && s.lng != null && s.lat != null && (
                  <Button
                    variant="tonal"
                    className="h-8 px-3 text-[12px]"
                    onClick={() => onStartStop(s)}
                  >
                    <Icon name="navigation" className="text-[14px]" />
                    Start
                  </Button>
                )}
                {isHost && s.status === "suggested" && (
                  <>
                    <Button className="h-8 px-3 text-[12px]" onClick={() => void onConfirm(s)}>
                      Accept
                    </Button>
                    <Button
                      variant="text"
                      className="h-8 px-2 text-[12px] text-on-surface-muted"
                      onClick={() => void onDismiss(s)}
                    >
                      Dismiss
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
