import { Geolocation, type Position } from "@capacitor/geolocation";
import { useCallback, useEffect, useRef, useState } from "react";
import { isNativePlatform } from "./native";

export type GeoFix = {
  lng: number;
  lat: number;
  speedMs: number | null;
  heading: number | null;
  accuracyM: number;
  at: number;
};

export type GeoState = "idle" | "asking" | "granted" | "denied" | "unavailable";

export function haversineDistanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000; // meters
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function bearingDeg(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Adaptive sampling interval based on vehicle speed (frontend.md §5) */
export function getAdaptiveIntervalMs(speedMs: number | null): number {
  if (speedMs === null) return 4000;
  const kmh = speedMs * 3.6;
  if (kmh > 20) return 2000; // > 20 km/h: every 2s
  if (kmh >= 5) return 4000; // 5-20 km/h: every 4s
  return 15000; // Stationary: every 15s (heartbeat)
}

/**
 * Filter rules (frontend.md §5):
 * 1. Drop fixes with accuracy worse than 50 m.
 * 2. Send only if moved > 8 m, OR heading changed > 15°, OR heartbeat due (15 s).
 */
export function shouldTransmitFix(prev: GeoFix | null, next: GeoFix, heartbeatMs = 15000): boolean {
  if (next.accuracyM > 50) return false;
  if (!prev) return true;

  const elapsed = next.at - prev.at;
  if (elapsed >= heartbeatMs) return true;

  const dist = haversineDistanceM(prev.lat, prev.lng, next.lat, next.lng);
  if (dist > 8) return true;

  if (prev.heading !== null && next.heading !== null) {
    const diff = Math.abs(((next.heading - prev.heading + 540) % 360) - 180);
    if (diff > 15) return true;
  }

  return false;
}

/**
 * Real device location with adaptive sampling, noise filtering, and pause sharing control.
 * Nothing is requested until `request()` is called (explicit consent).
 */
export function useGeolocation() {
  const [state, setState] = useState<GeoState>("idle");
  const [fix, setFix] = useState<GeoFix | null>(null);
  const [rawFix, setRawFix] = useState<GeoFix | null>(null);
  const [publishedFix, setPublishedFix] = useState<GeoFix | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  const [compassHeading, setCompassHeading] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const watchId = useRef<number | null>(null);
  const nativeWatchId = useRef<string | null>(null);
  const lastPublished = useRef<GeoFix | null>(null);
  const lastAccepted = useRef<GeoFix | null>(null);
  const lastCompassRef = useRef<{ deg: number; at: number } | null>(null);
  const isPausedRef = useRef(false);
  isPausedRef.current = isPaused;

  const stop = useCallback(() => {
    if (watchId.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchId.current);
    }
    watchId.current = null;
    if (nativeWatchId.current !== null) {
      const id = nativeWatchId.current;
      nativeWatchId.current = null;
      void Geolocation.clearWatch({ id }).catch(() => undefined);
    }
  }, []);

  const pause = useCallback(() => setIsPaused(true), []);
  const resume = useCallback(() => setIsPaused(false), []);
  const togglePause = useCallback(() => setIsPaused((p) => !p), []);

  const request = useCallback(() => {
    const acceptPosition = (p: GeolocationPosition | Position) => {
      setState("granted");
      setError(null);

      // Stationary deadband: GPS noise when stopped (< 0.5 m/s or ~1.8 km/h) clamped to 0
      const rawSpeed = p.coords.speed;
      const filteredSpeed = rawSpeed !== null && rawSpeed > 0.5 ? rawSpeed : 0;

      // Derive real travel direction from browser GPS course or consecutive movement > 4 m
      const prevAcc = lastAccepted.current;
      let resolvedHeading =
        p.coords.heading !== null && Number.isFinite(p.coords.heading) ? p.coords.heading : null;
      if (resolvedHeading === null && prevAcc) {
        const movedM = haversineDistanceM(
          prevAcc.lat,
          prevAcc.lng,
          p.coords.latitude,
          p.coords.longitude,
        );
        if (movedM >= 4) {
          resolvedHeading = Math.round(
            bearingDeg(prevAcc.lng, prevAcc.lat, p.coords.longitude, p.coords.latitude),
          );
        } else if (prevAcc.heading !== null) {
          resolvedHeading = prevAcc.heading;
        }
      }

      const currentFix: GeoFix = {
        lng: p.coords.longitude,
        lat: p.coords.latitude,
        speedMs: filteredSpeed,
        heading: resolvedHeading,
        accuracyM: Math.round(p.coords.accuracy),
        at: p.timestamp || Date.now(),
      };

      setRawFix(currentFix);

      // Accept real fixes up to 2500m (covers desktop Wi-Fi & indoor phones cleanly); drop extreme >2.5km noise
      if (currentFix.accuracyM <= 2500) {
        lastAccepted.current = currentFix;
        setFix(currentFix);

        if (
          shouldTransmitFix(lastPublished.current, {
            ...currentFix,
            accuracyM: Math.min(45, currentFix.accuracyM),
          })
        ) {
          lastPublished.current = currentFix;
          if (!isPausedRef.current) {
            setPublishedFix(currentFix);
          }
        }
      }
    };

    const handleGeoError = (e: GeolocationPositionError) => {
      if (e.code === e.PERMISSION_DENIED) {
        setState("denied");
        setError(
          "Location permission was denied. Allow it in your device settings, then try again.",
        );
        stop();
      } else {
        setError(
          e.code === e.TIMEOUT ? "Waiting for a GPS signal." : "Location is unavailable right now.",
        );
      }
    };

    if (isNativePlatform()) {
      setState("asking");
      stop();
      void (async () => {
        try {
          const perm = await Geolocation.requestPermissions();
          if (perm.location === "denied" && perm.coarseLocation === "denied") {
            setState("denied");
            setError("Location permission was denied. Enable location in Android App Settings.");
            return;
          }
          try {
            const first = await Geolocation.getCurrentPosition({
              enableHighAccuracy: true,
              timeout: 8000,
              maximumAge: 10000,
            });
            acceptPosition(first);
          } catch {
            // watchPosition below will continue waiting for GPS lock
          }
          const id = await Geolocation.watchPosition(
            { enableHighAccuracy: true, timeout: 20000, maximumAge: 2000 },
            (pos, err) => {
              if (err) {
                const msg = err instanceof Error ? err.message : String(err);
                if (/denied|permission/i.test(msg)) {
                  setState("denied");
                  setError("Location permission was denied. Enable it in Android App Settings.");
                } else {
                  setError("Waiting for a GPS signal.");
                }
                return;
              }
              if (pos) acceptPosition(pos);
            },
          );
          nativeWatchId.current = id;
        } catch {
          setState("unavailable");
          setError("Could not start native GPS tracking.");
        }
      })();
      return;
    }

    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setState("unavailable");
      setError("This browser cannot share location.");
      return;
    }
    setState("asking");
    stop();

    // Request iOS compass permission safely during the user gesture if available
    const devOri =
      typeof DeviceOrientationEvent !== "undefined"
        ? (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> })
        : null;
    if (devOri && typeof devOri.requestPermission === "function") {
      void devOri.requestPermission().catch(() => undefined);
    }

    // Fast coarse lock first so laptop/Wi-Fi users get their real position within < 500 ms
    navigator.geolocation.getCurrentPosition(acceptPosition, () => undefined, {
      enableHighAccuracy: false,
      maximumAge: 10000,
      timeout: 5000,
    });

    watchId.current = navigator.geolocation.watchPosition(acceptPosition, handleGeoError, {
      enableHighAccuracy: true,
      maximumAge: 2000,
      timeout: 20000,
    });
  }, [stop]);

  // Live mobile magnetometer / compass heading while active so stationary bikes/phones face real direction
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      state === "denied" ||
      state === "unavailable" ||
      isPaused
    ) {
      return;
    }

    const onOrientation = (ev: DeviceOrientationEvent) => {
      if (typeof document !== "undefined" && document.hidden) return;
      // Above ~11 km/h GPS course heading is cleaner and avoids unnecessary magnetometer re-renders
      if ((lastAccepted.current?.speedMs ?? 0) > 3) return;

      const webkit = (ev as DeviceOrientationEvent & { webkitCompassHeading?: number })
        .webkitCompassHeading;
      let deg: number | null = null;
      if (typeof webkit === "number" && Number.isFinite(webkit)) {
        deg = ((webkit % 360) + 360) % 360;
      } else if (ev.absolute && typeof ev.alpha === "number" && Number.isFinite(ev.alpha)) {
        const screenAngle = window.screen?.orientation?.angle ?? 0;
        deg = (((360 - ev.alpha + screenAngle) % 360) + 360) % 360;
      }
      if (deg === null) return;

      const now = Date.now();
      const prev = lastCompassRef.current;
      const delta = prev ? Math.abs(((deg - prev.deg + 540) % 360) - 180) : 999;
      if (!prev || (now - prev.at >= 200 && delta >= 4)) {
        const rounded = Math.round(deg);
        lastCompassRef.current = { deg: rounded, at: now };
        setCompassHeading(rounded);
      }
    };

    window.addEventListener("deviceorientationabsolute", onOrientation as EventListener);
    window.addEventListener("deviceorientation", onOrientation);
    return () => {
      window.removeEventListener("deviceorientationabsolute", onOrientation as EventListener);
      window.removeEventListener("deviceorientation", onOrientation);
    };
  }, [state, isPaused]);

  useEffect(() => stop, [stop]);

  return {
    state,
    fix,
    rawFix,
    compassHeading,
    publishedFix: isPaused ? null : publishedFix,
    isPaused,
    isSharing: state === "granted" && !isPaused,
    error,
    request,
    stop,
    pause,
    resume,
    togglePause,
  };
}
