import { useEffect, useRef, useState } from "react";
import { generateGoogleMapsDirectionsLink } from "@/lib/sos";
import { Button, Icon } from "./UI";

/**
 * Redesigned Google Maps-grade Emergency SOS hold control:
 * Compact floating safety pill with 1.5s animated SVG progress ring around a shield/SOS beacon.
 */
export function SosButton({ onTrigger }: { onTrigger: () => void }) {
  const [holding, setHolding] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const startHold = () => {
    if (holding) return;
    setHolding(true);
    timerRef.current = setTimeout(() => {
      setHolding(false);
      onTrigger();
    }, 1500);
  };

  const cancelHold = () => {
    setHolding(false);
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => () => cancelHold(), []);

  return (
    <button
      type="button"
      aria-label="Hold 1.5 seconds to send Emergency SOS"
      onMouseDown={startHold}
      onMouseUp={cancelHold}
      onMouseLeave={cancelHold}
      onTouchStart={startHold}
      onTouchEnd={cancelHold}
      onTouchCancel={cancelHold}
      className="group relative flex h-12 items-center gap-2.5 rounded-full bg-surface border border-[#D93025]/45 pl-1.5 pr-4 shadow-2 cursor-pointer select-none transition-transform active:scale-95 hover:border-[#D93025]"
    >
      {/* Circular SOS badge with 1.5s animated SVG countdown ring */}
      <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#D93025] text-white shadow-1">
        <svg
          className="absolute -inset-1 h-11 w-11 -rotate-90 pointer-events-none"
          viewBox="0 0 44 44"
          aria-hidden="true"
        >
          <circle
            cx="22"
            cy="22"
            r="19"
            fill="none"
            stroke="#D93025"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray="119.38"
            strokeDashoffset={holding ? 0 : 119.38}
            style={{
              transition: holding
                ? "stroke-dashoffset 1500ms linear"
                : "stroke-dashoffset 150ms ease-out",
            }}
          />
        </svg>
        <Icon name="sos" filled className="text-[19px]" />
      </span>

      <span className="flex flex-col items-start leading-none">
        <span className="text-[12px] font-bold tracking-wide text-[#D93025]">
          {holding ? "Sending..." : "SOS"}
        </span>
        <span className="text-[10px] font-medium text-on-surface-muted">
          {holding ? "Keep holding" : "Hold 1.5s"}
        </span>
      </span>
    </button>
  );
}

/** Persistent pinned banner so responders never lose an active SOS location while driving. */
export function SosPinnedBanner({
  senderName,
  distanceLabel,
  onNavigateInApp,
  onViewOnMap,
  onDismiss,
}: {
  senderName: string;
  distanceLabel?: string;
  onNavigateInApp: () => void;
  onViewOnMap: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="assertive"
      className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 rounded-[14px] bg-[#D93025] text-white px-3.5 py-2.5 shadow-3"
    >
      <div className="flex items-center gap-2 min-w-0">
        <Icon name="sos" filled className="text-[22px] shrink-0 animate-pulse" />
        <div className="min-w-0">
          <div className="text-[13px] font-semibold truncate">
            SOS: {senderName} needs help{distanceLabel ? ` (${distanceLabel})` : ""}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onNavigateInApp}
          className="h-8 rounded-full bg-white text-[#D93025] px-3 text-[12px] font-semibold hover:bg-white/90 cursor-pointer flex items-center gap-1"
        >
          <Icon name="directions" className="text-[16px]" />
          <span>Go in app</span>
        </button>
        <button
          type="button"
          onClick={onViewOnMap}
          className="h-8 rounded-full bg-white/20 text-white px-2.5 text-[12px] font-medium hover:bg-white/30 cursor-pointer"
        >
          Locate
        </button>
        <button
          type="button"
          aria-label="Clear SOS banner"
          onClick={onDismiss}
          className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-white/20 cursor-pointer"
        >
          <Icon name="close" className="text-[16px]" />
        </button>
      </div>
    </div>
  );
}

/** Full-screen high-urgency SOS receiver overlay (design.md §4.12) with in-app navigation. */
export function SosOverlay({
  senderName,
  body,
  coords,
  distanceLabel,
  onNavigateInApp,
  onViewOnMap,
  onAcknowledge,
}: {
  senderName: string;
  body: string;
  coords: { lat: number; lng: number } | null;
  distanceLabel?: string;
  onNavigateInApp?: (coords: { lat: number; lng: number }) => void;
  onViewOnMap?: (coords: { lat: number; lng: number }) => void;
  onAcknowledge: () => void;
}) {
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-live="assertive"
      aria-label="Emergency SOS Alert"
      className="fixed inset-0 z-[70] flex flex-col items-center justify-center bg-[#D93025]/95 p-6 text-center text-white"
    >
      <div className="max-w-sm w-full space-y-5">
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-white/20 animate-pulse">
          <Icon name="sos" filled className="text-[44px]" />
        </div>
        <h2 className="text-[28px] font-medium">Emergency SOS from {senderName}</h2>
        {distanceLabel && <p className="text-[16px] font-medium tabular-nums">{distanceLabel}</p>}
        <p className="text-[14px] opacity-95 leading-relaxed">{body}</p>
        {coords && (
          <div className="inline-flex items-center gap-1.5 rounded-full bg-black/25 px-3 py-1 font-mono text-[12px]">
            <Icon name="my_location" className="text-[14px]" />
            <span>
              {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
            </span>
          </div>
        )}

        <div className="flex flex-col gap-3 pt-2">
          {coords && onNavigateInApp && (
            <Button
              onClick={() => onNavigateInApp(coords)}
              className="w-full bg-white text-[#D93025] hover:bg-white/90 font-semibold"
            >
              <Icon name="directions" />
              Navigate to {senderName} in app
            </Button>
          )}
          {coords && onViewOnMap && (
            <Button
              variant="outlined"
              onClick={() => onViewOnMap(coords)}
              className="w-full border-white text-white hover:bg-white/15"
            >
              <Icon name="location_on" />
              View location on map
            </Button>
          )}
          {coords && (
            <a
              href={generateGoogleMapsDirectionsLink(coords.lat, coords.lng)}
              target="_blank"
              rel="noreferrer"
              className="w-full"
            >
              <Button variant="text" className="w-full text-white/90 hover:bg-white/10">
                <Icon name="open_in_new" />
                Open in external Google Maps
              </Button>
            </a>
          )}
          <Button
            variant="outlined"
            onClick={onAcknowledge}
            className="w-full border-white/60 text-white hover:bg-white/15"
          >
            Acknowledge (pin to top)
          </Button>
        </div>
      </div>
    </div>
  );
}
