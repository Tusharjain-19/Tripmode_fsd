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
  onDismiss,
}: {
  senderName: string;
  color: VehicleColor;
  text: string;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      style={{ borderLeftColor: VEHICLE_HEX[color] }}
      className="flex items-center justify-between gap-3 rounded-[12px] bg-surface border-l-4 px-3.5 py-2.5 shadow-2"
    >
      <div className="flex items-center gap-2 min-w-0">
        <Icon name="notifications_active" className="text-primary" />
        <span className="text-[13px] font-medium text-on-surface truncate">
          <span className="font-semibold">{senderName}:</span> {text}
        </span>
      </div>
      <button
        type="button"
        aria-label="Dismiss alert"
        onClick={onDismiss}
        className="h-7 w-7 rounded-full flex items-center justify-center hover:bg-surface-variant cursor-pointer shrink-0"
      >
        <Icon name="close" className="text-[16px]" />
      </button>
    </div>
  );
}
