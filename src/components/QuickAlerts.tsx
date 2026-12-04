import type { VehicleColor } from "@/lib/trip-store";
import { Chip, Icon, VEHICLE_HEX } from "./UI";

export const QUICK_ALERT_PRESETS = [
  { label: "Hazard", icon: "warning" },
  { label: "Police", icon: "local_police" },
  { label: "Slow down", icon: "speed" },
  { label: "Need fuel", icon: "local_gas_station" },
  { label: "Break", icon: "airline_seat_recline_normal" },
  { label: "Food stop", icon: "restaurant" },
  { label: "Wait for me", icon: "hourglass_top" },
];

export function QuickAlertsRow({ onSend }: { onSend: (label: string) => void }) {
  return (
    <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1">
      {QUICK_ALERT_PRESETS.map((a) => (
        <Chip
          key={a.label}
          icon={a.icon}
          onClick={() => onSend(a.label)}
          className="shadow-1 border-0"
        >
          {a.label}
        </Chip>
      ))}
    </div>
  );
}

export function IncomingAlertBanner({
  senderName,
  color,
  text,
  autoSpoken = false,
  onSpeakAgain,
  onDismiss,
}: {
  senderName: string;
  color: VehicleColor;
  text: string;
  autoSpoken?: boolean;
  onSpeakAgain?: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      style={{ borderLeftColor: VEHICLE_HEX[color] }}
      className="flex items-center justify-between gap-2.5 rounded-[14px] bg-surface/95 backdrop-blur-md border border-outline/60 border-l-4 px-3.5 py-2.5 shadow-3 animate-in fade-in slide-in-from-top-2 duration-150"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white"
          style={{ backgroundColor: VEHICLE_HEX[color] }}
        >
          <Icon name={autoSpoken ? "volume_up" : "notifications_active"} className="text-[18px]" />
        </span>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[12px] font-semibold text-on-surface truncate">{senderName}</span>
            {autoSpoken && (
              <span className="rounded-full bg-primary-container px-1.5 py-0.5 text-[10px] font-medium text-primary">
                Auto-spoken
              </span>
            )}
          </div>
          <div className="text-[13px] font-medium text-on-surface break-words line-clamp-2">
            {text}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {onSpeakAgain && (
          <button
            type="button"
            aria-label="Speak message again"
            onClick={onSpeakAgain}
            className="h-8 w-8 rounded-full flex items-center justify-center text-primary hover:bg-primary-container/60 cursor-pointer"
          >
            <Icon name="record_voice_over" className="text-[17px]" />
          </button>
        )}
        <button
          type="button"
          aria-label="Dismiss alert"
          onClick={onDismiss}
          className="h-8 w-8 rounded-full flex items-center justify-center text-on-surface-muted hover:bg-surface-variant cursor-pointer"
        >
          <Icon name="close" className="text-[16px]" />
        </button>
      </div>
    </div>
  );
}
