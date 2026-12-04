import { formatKm } from "@/lib/convoy";
import type { VehicleColor } from "@/lib/trip-store";
import { Badge, VEHICLE_HEX, VehicleChip, type ConvoyStatus } from "./UI";

export type RailVehicle = {
  userId: string;
  letter: string;
  name: string;
  vehicleLabel: string;
  color: VehicleColor;
  vehicleType: "car" | "bike";
  alongKm: number;
  gapM: number;
  speedKmh: number;
  status: ConvoyStatus;
  isMe: boolean;
};

export function ConvoyRail({
  vehicles,
  totalKm,
  onSelect,
}: {
  vehicles: RailVehicle[];
  totalKm: number;
  onSelect: (userId: string) => void;
}) {
  const safeTotal = Math.max(1, totalKm);

  return (
    <div className="space-y-4">
      {/* Horizontal Route Progress Bar (0 -> totalKm) */}
      <div className="space-y-1.5 pt-1">
        <div className="relative h-2.5 rounded-full bg-surface-variant">
          {vehicles.map((v) => {
            const pct = Math.max(2, Math.min(98, (v.alongKm / safeTotal) * 100));
            return (
              <button
                key={v.userId}
                type="button"
                aria-label={`Focus ${v.name}`}
                onClick={() => onSelect(v.userId)}
                style={{ left: `${pct}%`, backgroundColor: VEHICLE_HEX[v.color] }}
                className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 h-5 w-5 rounded-full border-2 border-white text-[10px] font-mono font-bold text-white shadow-1 cursor-pointer flex items-center justify-center"
              >
                {v.letter}
              </button>
            );
          })}
        </div>
        <div className="flex justify-between text-[11px] text-on-surface-muted tabular-nums">
          <span>Start</span>
          <span>{Math.round(safeTotal)} km</span>
        </div>
      </div>

      {/* Vehicle List */}
      <ul className="divide-y divide-outline">
        {vehicles.map((v) => (
          <li key={v.userId}>
            <button
              type="button"
              onClick={() => onSelect(v.userId)}
              className="w-full py-2.5 flex items-center justify-between gap-2 text-left hover:bg-surface-variant/40 rounded-[8px] px-1 cursor-pointer"
            >
              <VehicleChip
                letter={v.letter}
                color={v.color}
                type={v.vehicleType}
                name={`${v.name}${v.isMe ? " (You)" : ""}`}
                vehicleLabel={v.vehicleLabel}
              />
              <div className="flex items-center gap-2 shrink-0">
                <Badge status={v.status} />
                <div className="text-right tabular-nums min-w-[60px]">
                  <div className="text-[12px] font-medium text-on-surface">
                    {v.gapM > 0 ? `−${formatKm(v.gapM)}` : "Lead"}
                  </div>
                  <div className="text-[11px] text-on-surface-muted">{v.speedKmh} km/h</div>
                </div>
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
