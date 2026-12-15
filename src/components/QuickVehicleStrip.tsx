import {
  AVATARS,
  COLOURS,
  DEFAULT_AVATAR,
  getAvatar,
  getColourName,
  type AvatarId,
} from "@/lib/avatars";
import { hapticTap } from "@/lib/native";
import { cn } from "@/lib/utils";
import { Icon } from "./UI";

export function QuickVehicleStrip({
  value,
  onChange,
  onOpen3D,
}: {
  value: { avatarId: AvatarId; colour: string };
  onChange: (next: { avatarId: AvatarId; colour: string }) => void;
  onOpen3D: () => void;
}) {
  const selectedDef = getAvatar(value.avatarId);
  const activeColour = value.avatarId === "puck" ? DEFAULT_AVATAR.colour : value.colour;

  return (
    <div className="space-y-3 rounded-[14px] border border-outline bg-surface-dim/80 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-on-surface">
            Vehicle type:{" "}
            <span className="text-primary">
              {selectedDef.label} ({selectedDef.vehicleType === "bike" ? "Bike" : "Car"})
            </span>
          </div>
          <div className="text-[11px] text-on-surface-muted">
            Tap any car or bike below to select instantly
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            void hapticTap("light");
            onOpen3D();
          }}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-outline bg-surface px-3 text-[12px] font-medium text-primary hover:bg-primary-container/50 cursor-pointer"
        >
          <Icon name="view_in_ar" className="text-[16px]" />
          <span>3D preview</span>
        </button>
      </div>

      {/* 1-tap Car & Bike grid (all 8 vehicles visible immediately on mobile & laptop) */}
      <div
        role="listbox"
        aria-label="Choose car or bike"
        className="grid grid-cols-4 sm:grid-cols-8 gap-1.5 sm:gap-2 pb-0.5"
      >
        {AVATARS.map((av) => {
          const active = av.id === value.avatarId;
          return (
            <button
              key={av.id}
              type="button"
              role="option"
              aria-selected={active}
              onClick={() => {
                void hapticTap("light");
                onChange({
                  avatarId: av.id,
                  colour: av.id === "puck" ? DEFAULT_AVATAR.colour : activeColour,
                });
              }}
              className={cn(
                "flex flex-col items-center gap-1 rounded-[12px] px-1.5 py-2 border-2 transition-colors active:scale-[0.97] cursor-pointer min-w-0",
                active
                  ? "border-primary bg-primary-container/70 text-primary shadow-1"
                  : "border-transparent bg-surface text-on-surface hover:bg-surface-variant",
              )}
            >
              <img
                src={av.thumbUrl}
                alt={av.label}
                className="h-8 w-8 sm:h-9 sm:w-9 object-contain"
              />
              <span className="text-[10.5px] sm:text-[11px] font-medium truncate w-full text-center">
                {av.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* 1-tap Colour Swatches */}
      {value.avatarId !== "puck" && (
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className="text-[11px] font-medium text-on-surface-muted shrink-0">
            {getColourName(activeColour)}
          </span>
          <div
            role="radiogroup"
            aria-label="Vehicle colour"
            className="flex flex-wrap items-center"
          >
            {COLOURS.map((c) => {
              const selected = activeColour.toLowerCase() === c.hex.toLowerCase();
              return (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={c.name}
                  onClick={() => {
                    void hapticTap("light");
                    onChange({ avatarId: value.avatarId, colour: c.hex });
                  }}
                  className="flex h-10 w-9 items-center justify-center rounded-full cursor-pointer"
                >
                  <span
                    style={{ backgroundColor: c.hex }}
                    className={cn(
                      "h-6 w-6 rounded-full border transition-transform block",
                      selected
                        ? "ring-2 ring-offset-2 ring-primary scale-110 border-on-surface"
                        : "border-outline",
                    )}
                  />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
