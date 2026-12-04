import along from "@turf/along";
import { lineString, point } from "@turf/helpers";
import length from "@turf/length";
import nearestPointOnLine from "@turf/nearest-point-on-line";
import { useEffect } from "react";
import type { LngLat } from "./geo";

/** Advance a simulated vehicle along a route polyline using @turf/along. */
export function stepTurfDemo(
  coords: LngLat[],
  currentKm: number,
  speedKmh: number,
  dtSec: number,
): { lng: number; lat: number; alongKm: number; totalKm: number; heading: number } {
  if (coords.length < 2) {
    const fallback = coords[0] ?? [75.7873, 26.9124];
    return { lng: fallback[0], lat: fallback[1], alongKm: 0, totalKm: 0, heading: 0 };
  }

  const line = lineString(coords);
  const totalKm = Math.max(0.1, length(line, { units: "kilometers" }));
  const deltaKm = (Math.max(0, speedKmh) / 3600) * dtSec;
  const nextKm = currentKm + deltaKm >= totalKm ? 0 : currentKm + deltaKm;

  const pt = along(line, nextKm, { units: "kilometers" });
  const ahead = along(line, Math.min(totalKm, nextKm + 0.05), { units: "kilometers" });
  const [lng, lat] = pt.geometry.coordinates as LngLat;
  const [lng2, lat2] = ahead.geometry.coordinates as LngLat;
  const heading = (Math.atan2(lng2 - lng, lat2 - lat) * 180) / Math.PI;

  return { lng, lat, alongKm: nextKm, totalKm, heading: (heading + 360) % 360 };
}

/** Project any [lng, lat] onto the route to get alongKm distance from start. */
export function projectAlongKm(coords: LngLat[], pos: LngLat): number {
  if (coords.length < 2) return 0;
  const line = lineString(coords);
  const snapped = nearestPointOnLine(line, point(pos), { units: "kilometers" });
  return typeof snapped.properties.location === "number" ? snapped.properties.location : 0;
}

/** Keep mobile screen awake while navigating on /trip, re-acquiring on visibilitychange. */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;

    let sentinel: WakeLockSentinel | null = null;
    let disposed = false;

    const acquire = async () => {
      if (disposed || document.visibilityState !== "visible") return;
      try {
        sentinel = await navigator.wakeLock.request("screen");
      } catch {
        // Ignore if battery saver / browser denies wake lock
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") void acquire();
    };

    void acquire();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      void sentinel?.release().catch(() => undefined);
    };
  }, [active]);
}
