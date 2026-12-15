import bbox from "@turf/bbox";
import { lineString } from "@turf/helpers";
import * as maplibregl from "maplibre-gl";
import { setWorkerUrl, type GeoJSONSource, type Map as MLMap, type Marker } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import { Component, memo, useEffect, useRef, useState, type ReactNode } from "react";
import type { AvatarId } from "@/lib/avatars";
import type { LngLat } from "@/lib/geo";
import type { TrafficFeature } from "@/lib/traffic";
import type { VehicleColor } from "@/lib/trip-store";
import { cn } from "@/lib/utils";
import { VehicleLayer2D } from "./map/VehicleLayer2D";
import type { VehicleLayer3D, VehicleState3D } from "./map/VehicleLayer3D";
import { Icon, VEHICLE_HEX, type ConvoyStatus } from "./UI";

setWorkerUrl(workerUrl);

const LIGHT_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const DARK_STYLE = "https://tiles.openfreemap.org/styles/dark";

export type VehicleMarker = {
  id: string;
  lat: number;
  lng: number;
  heading?: number | null;
  speedKmh?: number;
  color: VehicleColor;
  avatarId?: AvatarId;
  avatarColour?: string;
  vehicleType?: "car" | "bike";
  status: ConvoyStatus;
  label: string;
  vehicleLabel?: string;
  gapText?: string;
  isMe?: boolean;
  accuracyM?: number;
  online?: boolean;
  onClick?: () => void;
};

export type MapStop = {
  id: string;
  name: string;
  lat: number;
  lng: number;
};

export type MapWaypoint = {
  id: string;
  name: string;
  lat: number;
  lng: number;
};

export type PreviewPin = {
  id: string;
  role: "start" | "stop" | "end";
  label: string;
  lng: number;
  lat: number;
};

export type MapPoi = {
  id: string;
  name: string;
  category: string;
  icon: string;
  lat: number;
  lng: number;
  distanceM: number;
};

export type SosMarker = {
  lng: number;
  lat: number;
  label: string;
};

export type AlternativeCallout = {
  index: number;
  label: string;
  tone?: "faster" | "similar" | "slower";
  hasTolls?: boolean;
  coord: LngLat;
};

export type AlternativePath = LngLat[] | { index: number; coords: LngLat[] };

export type CameraMode = "follow" | "overview" | "free";
export type QualityPref = "auto" | "on" | "off";

function isNightNow(): boolean {
  return typeof document !== "undefined" && document.documentElement.classList.contains("dark");
}

function isLowEndDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (navigator as unknown as { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData) return true;
  if (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  ) {
    return true;
  }
  const cores = navigator.hardwareConcurrency ?? 8;
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 8;
  const isTouch =
    typeof window !== "undefined" && (window.matchMedia?.("(pointer: coarse)").matches ?? false);
  if (isTouch && mem <= 4) return true;
  return cores <= 4 && mem <= 4;
}

let cachedHasWebGL2: boolean | null = null;
function hasWebGL2(): boolean {
  if (cachedHasWebGL2 !== null) return cachedHasWebGL2;
  if (typeof document === "undefined") return false;
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2");
    cachedHasWebGL2 = Boolean(gl);
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return cachedHasWebGL2;
  } catch {
    cachedHasWebGL2 = false;
    return false;
  }
}

type MapErrorBoundaryProps = {
  children: (force2D: boolean) => ReactNode;
  className?: string | undefined;
};

type MapErrorBoundaryState = {
  hasError: boolean;
  force2D: boolean;
  retryKey: number;
};

class MapErrorBoundary extends Component<MapErrorBoundaryProps, MapErrorBoundaryState> {
  override state: MapErrorBoundaryState = { hasError: false, force2D: false, retryKey: 0 };

  static getDerivedStateFromError(): Partial<MapErrorBoundaryState> {
    return { hasError: true };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div
          className={cn(
            "relative w-full h-full flex flex-col items-center justify-center bg-surface-variant p-6 text-center text-on-surface",
            this.props.className,
          )}
        >
          <div className="max-w-xs space-y-3 rounded-[16px] bg-surface p-5 shadow-2 border border-outline">
            <Icon name="map" className="text-[36px] text-primary mx-auto block" />
            <p className="text-[15px] font-medium">Map display interrupted</p>
            <p className="text-[12px] text-on-surface-muted">
              Graphics memory was reset on this device. Switch to lightweight 2D mode to keep
              navigating.
            </p>
            <button
              type="button"
              onClick={() =>
                this.setState((prev) => ({
                  hasError: false,
                  force2D: true,
                  retryKey: prev.retryKey + 1,
                }))
              }
              className="h-10 w-full rounded-full bg-primary text-on-primary text-[13px] font-medium hover:bg-primary-hover cursor-pointer"
            >
              Restore Map (2D)
            </button>
          </div>
        </div>
      );
    }

    return (
      <div key={this.state.retryKey} className="w-full h-full">
        {this.props.children(this.state.force2D)}
      </div>
    );
  }
}

export type ConvoyMapProps = {
  mode?: "preview" | "live";
  route: LngLat[];
  agreedRoute?: LngLat[];
  trafficFeatures?: TrafficFeature[];
  alternatives?: AlternativePath[];
  alternativeCallouts?: AlternativeCallout[];
  onSelectAlternative?: (index: number) => void;
  vehicles?: VehicleMarker[];
  onVehicleSelect?: (vehicle: VehicleMarker) => void;
  stops?: MapStop[];
  waypoints?: MapWaypoint[];
  previewPins?: PreviewPin[];
  pickMode?: boolean;
  onMapPick?: (lngLat: LngLat) => void;
  pois?: MapPoi[];
  onSelectPoi?: (poi: MapPoi) => void;
  sosMarker?: SosMarker | null;
  focusTarget?: { lng: number; lat: number; key: number } | null;
  routeFitTrigger?: number;
  recenterTrigger?: number;
  camera?: CameraMode;
  onCameraChange?: (next: CameraMode) => void;
  meId?: string;
  interactive?: boolean;
  showRecenter?: boolean;
  qualityPref?: QualityPref;
  onQualityDowngrade?: () => void;
  className?: string;
};

export const ConvoyMap = memo(function ConvoyMap(props: ConvoyMapProps) {
  return (
    <MapErrorBoundary className={props.className}>
      {(force2D) => <ConvoyMapInner {...props} force2D={force2D} />}
    </MapErrorBoundary>
  );
});

function ConvoyMapInner({
  mode = "preview",
  route,
  agreedRoute = [],
  trafficFeatures = [],
  alternatives = [],
  alternativeCallouts = [],
  onSelectAlternative,
  vehicles = [],
  onVehicleSelect,
  stops = [],
  waypoints = [],
  previewPins = [],
  pickMode = false,
  onMapPick,
  pois = [],
  onSelectPoi,
  sosMarker = null,
  focusTarget = null,
  routeFitTrigger = 0,
  recenterTrigger = 0,
  camera = "overview",
  onCameraChange,
  meId,
  interactive = true,
  showRecenter = true,
  qualityPref = "auto",
  onQualityDowngrade,
  className,
  force2D = false,
}: ConvoyMapProps & { force2D?: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const styleReadyRef = useRef(false);
  const layer3dRef = useRef<VehicleLayer3D | null>(null);
  const layer2dRef = useRef<VehicleLayer2D | null>(null);
  const stopMarkersRef = useRef<Map<string, Marker>>(new Map());
  const poiMarkersRef = useRef<Map<string, Marker>>(new Map());
  const sosMarkerRef = useRef<Marker | null>(null);
  const calloutMarkersRef = useRef<Marker[]>([]);
  const endpointMarkersRef = useRef<{
    origin?: Marker;
    dest?: Marker;
    waypoints: Marker[];
    preview: Marker[];
  }>({
    waypoints: [],
    preview: [],
  });
  const [fpsLow, setFpsLow] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const onVehicleSelectRef = useRef(onVehicleSelect);
  onVehicleSelectRef.current = onVehicleSelect;
  const altClickBoundRef = useRef(false);
  const lastCameraSyncRef = useRef<{
    camera: CameraMode;
    lng: number;
    lat: number;
    bearing: number;
    zoom: number;
    recenter: number;
    routeLen: number;
    previewLen: number;
  } | null>(null);

  const pickRef = useRef({ pickMode, onMapPick });
  pickRef.current = { pickMode, onMapPick };

  const dataRef = useRef({
    route,
    agreedRoute,
    trafficFeatures,
    alternatives,
    onSelectAlternative,
  });
  dataRef.current = { route, agreedRoute, trafficFeatures, alternatives, onSelectAlternative };

  const shouldUse3D =
    mode === "live" &&
    qualityPref !== "off" &&
    !force2D &&
    !fpsLow &&
    !contextLost &&
    hasWebGL2() &&
    (qualityPref === "on" || !isLowEndDevice());

  const syncRouteLayers = () => {
    const m = mapRef.current;
    if (!m || !styleReadyRef.current) return;

    let styleObj: ReturnType<MLMap["getStyle"]> | undefined;
    try {
      styleObj = m.getStyle();
    } catch {
      return;
    }
    if (!styleObj) return;

    const {
      route: curRoute,
      agreedRoute: curAgreed,
      trafficFeatures: curTraffic,
      alternatives: curAlts,
    } = dataRef.current;

    try {
      for (const layer of styleObj.layers ?? []) {
        if (layer.type === "fill-extrusion") {
          try {
            m.setLayoutProperty(layer.id, "visibility", "none");
          } catch {
            // ignore
          }
        } else if (layer.id.includes("poi")) {
          try {
            m.setLayerZoomRange(layer.id, 14, 24);
          } catch {
            // ignore
          }
        }
      }

      // Keep map tiles crisp flat 2D (no 3D extruded buildings); only cars & bikes render in 3D.

      if (!m.getSource("agreed-route")) {
        m.addSource("agreed-route", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
      }
      if (!m.getLayer("agreed-route-line")) {
        m.addLayer({
          id: "agreed-route-line",
          type: "line",
          source: "agreed-route",
          paint: {
            "line-color": "#9AA0A6",
            "line-width": 4,
            "line-dasharray": [2, 2],
            "line-opacity": 0.55,
          },
        });
      }

      if (!m.getSource("alt-routes")) {
        m.addSource("alt-routes", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
      }
      if (!m.getLayer("alt-routes-casing")) {
        m.addLayer({
          id: "alt-routes-casing",
          type: "line",
          source: "alt-routes",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": "#9AA0A6", "line-width": 9 },
        });
      }
      if (!m.getLayer("alt-routes-line")) {
        m.addLayer({
          id: "alt-routes-line",
          type: "line",
          source: "alt-routes",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": "#BDC1C6", "line-width": 6 },
        });
      }
      if (!altClickBoundRef.current) {
        altClickBoundRef.current = true;
        m.on("click", "alt-routes-line", (e) => {
          const idx = e.features?.[0]?.properties?.["idx"];
          if (typeof idx === "number") dataRef.current.onSelectAlternative?.(idx);
        });
      }

      if (!m.getSource("main-route")) {
        m.addSource("main-route", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
      }
      if (!m.getLayer("main-route-casing")) {
        m.addLayer({
          id: "main-route-casing",
          type: "line",
          source: "main-route",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": "#0F4C81", "line-width": 11 },
        });
      }
      if (!m.getLayer("main-route-line")) {
        const darkMode = document.documentElement.classList.contains("dark");
        m.addLayer({
          id: "main-route-line",
          type: "line",
          source: "main-route",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": darkMode ? "#4285F4" : "#1A73E8", "line-width": 7 },
        });
      }

      if (!m.getSource("route-traffic")) {
        m.addSource("route-traffic", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
      }
      if (!m.getLayer("route-traffic-line")) {
        m.addLayer({
          id: "route-traffic-line",
          type: "line",
          source: "route-traffic",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": ["get", "color"], "line-width": 4.5 },
        });
      }

      const agreedSrc = m.getSource("agreed-route") as GeoJSONSource | undefined;
      if (agreedSrc) {
        agreedSrc.setData(
          curAgreed.length >= 2
            ? {
                type: "Feature",
                properties: {},
                geometry: { type: "LineString", coordinates: curAgreed },
              }
            : { type: "FeatureCollection", features: [] },
        );
      }

      const altSrc = m.getSource("alt-routes") as GeoJSONSource | undefined;
      if (altSrc) {
        altSrc.setData({
          type: "FeatureCollection",
          features: curAlts
            .map((item, idx) =>
              Array.isArray(item)
                ? { index: idx, coords: item }
                : { index: item.index, coords: item.coords },
            )
            .filter((item) => item.coords.length >= 2)
            .map((item) => ({
              type: "Feature" as const,
              properties: { idx: item.index },
              geometry: { type: "LineString" as const, coordinates: item.coords },
            })),
        });
      }

      const mainSrc = m.getSource("main-route") as GeoJSONSource | undefined;
      if (mainSrc) {
        mainSrc.setData(
          curRoute.length >= 2
            ? {
                type: "Feature",
                properties: {},
                geometry: { type: "LineString", coordinates: curRoute },
              }
            : { type: "FeatureCollection", features: [] },
        );
      }

      const trafficSrc = m.getSource("route-traffic") as GeoJSONSource | undefined;
      if (trafficSrc) {
        trafficSrc.setData({
          type: "FeatureCollection",
          features: curTraffic,
        });
      }
    } catch {
      // Ignore transient MapLibre style/GL state errors during style reload or context recovery
    }
  };

  // Initialize MapLibre once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const useDark =
      mode === "live" ? isNightNow() : document.documentElement.classList.contains("dark");
    const lowEnd = isLowEndDevice();
    const isCoarsePointer =
      typeof window !== "undefined" && (window.matchMedia?.("(pointer: coarse)").matches ?? false);

    const m = new maplibregl.Map({
      container: containerRef.current,
      style: useDark ? DARK_STYLE : LIGHT_STYLE,
      center: route[0] ?? [75.7873, 26.9124],
      zoom: mode === "live" ? 17 : 6,
      pitch: mode === "live" ? (lowEnd || isCoarsePointer ? 38 : 48) : 0,
      pixelRatio:
        typeof window !== "undefined"
          ? Math.min(window.devicePixelRatio || 1, lowEnd || isCoarsePointer ? 1.5 : 2)
          : 1,
      fadeDuration: 0,
      maxTileCacheSize: lowEnd ? 30 : 55,
      interactive,
      attributionControl: false,
    });

    // OpenFreeMap vector tiles reference some OSM POI icon names absent from its sprite sheet.
    const emptySpritePixel = { width: 1, height: 1, data: new Uint8Array(4) };
    m.setMissingStyleImageResolver((id) => {
      if (!id || m.hasImage(id)) return;
      m.addImage(id, emptySpritePixel);
    });

    m.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-left");

    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            m.resize();
          })
        : null;
    ro?.observe(containerRef.current);

    m.on("load", () => {
      styleReadyRef.current = true;
      syncRouteLayers();
    });

    m.on("styledata", () => {
      try {
        if (m.isStyleLoaded()) {
          styleReadyRef.current = true;
          if (!m.getSource("main-route")) {
            syncRouteLayers();
          }
        }
      } catch {
        // ignore transient style state during unmount
      }
    });

    m.on("style.load", () => {
      styleReadyRef.current = true;
      syncRouteLayers();
      if (layer3dRef.current && !m.getLayer("vehicles-3d")) {
        try {
          m.addLayer(layer3dRef.current);
        } catch {
          // ignore
        }
      }
    });

    const markFreeIfUserGesture = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent) onCameraChange?.("free");
    };
    m.on("dragstart", markFreeIfUserGesture);
    m.on("zoomstart", markFreeIfUserGesture);
    m.on("rotatestart", markFreeIfUserGesture);
    m.on("pitchstart", markFreeIfUserGesture);

    m.on("click", (e) => {
      if (pickRef.current.pickMode) {
        pickRef.current.onMapPick?.([e.lngLat.lng, e.lngLat.lat]);
        return;
      }
      layer3dRef.current?.handleMapClick(e.point);
    });

    m.on("mousemove", (e) => {
      if (pickRef.current.pickMode) return;
      const hit = layer3dRef.current?.hitTest(e.point) ?? false;
      m.getCanvas().style.cursor = hit ? "pointer" : "";
    });

    let lastDark = useDark;
    const observer = new MutationObserver(() => {
      const darkNow = document.documentElement.classList.contains("dark");
      if (darkNow === lastDark) return;
      lastDark = darkNow;
      styleReadyRef.current = false;
      try {
        m.setStyle(darkNow ? DARK_STYLE : LIGHT_STYLE);
      } catch {
        // ignore if map is disposing
      }
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    const canvas = m.getCanvas();
    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      styleReadyRef.current = false;
      layer3dRef.current = null;
      setContextLost(true);
      onQualityDowngrade?.();
    };
    const onContextRestored = () => {
      try {
        if (m.isStyleLoaded()) {
          styleReadyRef.current = true;
          syncRouteLayers();
        }
      } catch {
        // ignore
      }
    };
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

    mapRef.current = m;
    const stopMarkers = stopMarkersRef.current;
    const poiMarkers = poiMarkersRef.current;
    const endpoints = endpointMarkersRef.current;

    return () => {
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      ro?.disconnect();
      observer.disconnect();
      layer2dRef.current?.dispose();
      layer2dRef.current = null;
      try {
        if (layer3dRef.current && m.getStyle() && m.getLayer("vehicles-3d")) {
          m.removeLayer("vehicles-3d");
        }
      } catch {
        // ignore teardown errors if style never finished loading
      }
      layer3dRef.current = null;
      stopMarkers.forEach((mk) => mk.remove());
      stopMarkers.clear();
      poiMarkers.forEach((mk) => mk.remove());
      poiMarkers.clear();
      sosMarkerRef.current?.remove();
      sosMarkerRef.current = null;
      calloutMarkersRef.current.forEach((mk) => mk.remove());
      calloutMarkersRef.current = [];
      endpoints.origin?.remove();
      endpoints.dest?.remove();
      endpoints.waypoints.forEach((w) => w.remove());
      endpoints.preview.forEach((p) => p.remove());
      try {
        m.remove();
      } catch {
        // ignore WebGL teardown errors if context was already lost
      }
      mapRef.current = null;
      styleReadyRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Bounded FPS Monitor: pauses when tab is hidden & stops once stable to save phone battery
  useEffect(() => {
    if (!shouldUse3D || qualityPref === "on") return;
    let frames = 0;
    let lowSeconds = 0;
    let healthySeconds = 0;
    let lastCheck = performance.now();
    let rafId = 0;
    let stopped = false;

    const tick = (now: number) => {
      if (stopped || document.hidden) return;
      frames += 1;
      if (now - lastCheck >= 1000) {
        const fps = (frames * 1000) / (now - lastCheck);
        frames = 0;
        lastCheck = now;
        if (fps < 25) {
          lowSeconds += 1;
          healthySeconds = 0;
        } else {
          lowSeconds = 0;
          healthySeconds += 1;
        }
        if (lowSeconds >= 4) {
          stopped = true;
          setFpsLow(true);
          onQualityDowngrade?.();
          return;
        }
        if (healthySeconds >= 6) {
          stopped = true;
          return;
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      if (stopped) return;
      if (document.hidden) {
        cancelAnimationFrame(rafId);
      } else {
        frames = 0;
        lastCheck = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    if (!document.hidden) rafId = requestAnimationFrame(tick);
    return () => {
      stopped = true;
      cancelAnimationFrame(rafId);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [shouldUse3D, qualityPref, onQualityDowngrade]);

  // Sync vehicles via lazy-loaded VehicleLayer3D or VehicleLayer2D fallback
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    let cancelled = false;

    const mapped: VehicleState3D[] = vehicles.map((v) => {
      const clickHandler =
        v.onClick ??
        (onVehicleSelectRef.current ? () => onVehicleSelectRef.current?.(v) : undefined);
      return {
        id: v.id,
        avatar: v.avatarId ?? "puck",
        colour: v.avatarColour ?? VEHICLE_HEX[v.color],
        lng: v.lng,
        lat: v.lat,
        headingDeg: v.heading ?? 0,
        status: v.status,
        label: v.label,
        ...(v.vehicleLabel ? { vehicleLabel: v.vehicleLabel } : {}),
        ...(v.speedKmh !== undefined ? { speedKmh: v.speedKmh } : {}),
        ...(v.gapText ? { gapText: v.gapText } : {}),
        isMe: Boolean(v.isMe || v.id === meId),
        online: v.online !== false,
        ...(v.accuracyM != null ? { accuracyM: v.accuracyM } : {}),
        ...(clickHandler ? { onClick: clickHandler } : {}),
      };
    });

    const use3dNow = shouldUse3D && (mode === "live" || m.getZoom() >= 13);
    const followNow = mode === "live" && camera === "follow";

    if (use3dNow) {
      // Keep 2D vehicle pins visible until 3D models finish loading so mobile never shows an empty map
      if (!layer3dRef.current) {
        if (!layer2dRef.current) layer2dRef.current = new VehicleLayer2D(m);
        layer2dRef.current.syncAll(mapped);
        void import("./map/VehicleLayer3D").then(({ VehicleLayer3D }) => {
          if (cancelled || !mapRef.current) return;
          const layer = new VehicleLayer3D();
          layer3dRef.current = layer;
          const add = () => {
            if (cancelled || !mapRef.current) return;
            try {
              layer2dRef.current?.dispose();
              layer2dRef.current = null;
              if (!mapRef.current.getLayer("vehicles-3d")) {
                mapRef.current.addLayer(layer);
              }
              layer.syncAll(mapped, { followMode: followNow });
            } catch {
              // Fall back cleanly if WebGL context is unavailable
              layer3dRef.current = null;
            }
          };
          if (styleReadyRef.current) add();
          else mapRef.current.once("style.load", add);
        });
      } else {
        layer2dRef.current?.dispose();
        layer2dRef.current = null;
        layer3dRef.current.syncAll(mapped, { followMode: followNow });
      }
    } else {
      try {
        if (layer3dRef.current && m.getStyle() && m.getLayer("vehicles-3d")) {
          m.removeLayer("vehicles-3d");
        }
      } catch {
        // ignore if style/context already gone
      }
      layer3dRef.current = null;
      if (!layer2dRef.current) layer2dRef.current = new VehicleLayer2D(m);
      layer2dRef.current.syncAll(mapped);
    }

    return () => {
      cancelled = true;
    };
  }, [vehicles, meId, shouldUse3D, mode, camera]);

  // Sync route lines, waypoints, origin/dest, and alternative route callout bubbles
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    if (!styleReadyRef.current) {
      try {
        if (m.isStyleLoaded()) {
          styleReadyRef.current = true;
        }
      } catch {
        // ignore
      }
    }
    syncRouteLayers();
    let cleanupStyleRetry: (() => void) | undefined;
    if (!styleReadyRef.current) {
      const retry = () => {
        styleReadyRef.current = true;
        syncRouteLayers();
      };
      m.on("load", retry);
      m.on("styledata", retry);
      cleanupStyleRetry = () => {
        m.off("load", retry);
        m.off("styledata", retry);
      };
    }

    endpointMarkersRef.current.origin?.remove();
    endpointMarkersRef.current.dest?.remove();
    endpointMarkersRef.current.waypoints.forEach((w) => w.remove());
    endpointMarkersRef.current.preview.forEach((p) => p.remove());
    endpointMarkersRef.current = { waypoints: [], preview: [] };

    if (mode === "preview" && previewPins.length > 0 && route.length < 2) {
      previewPins.forEach((pin, idx) => {
        const el = document.createElement("div");
        if (pin.role === "start") {
          el.className =
            "h-4 w-4 rounded-full bg-[#1E8E3E] border-[3px] border-white shadow-lg ring-4 ring-[#1E8E3E]/25";
        } else if (pin.role === "end") {
          el.className =
            "h-7 w-7 rounded-full bg-[#D93025] border-2 border-white text-white flex items-center justify-center shadow-lg";
          el.innerHTML =
            '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/></svg>';
        } else {
          el.className =
            "h-6 w-6 rounded-full bg-surface border-2 border-primary text-primary text-[11px] font-bold flex items-center justify-center shadow-md";
          el.textContent = String(idx);
        }
        el.title = pin.label;
        endpointMarkersRef.current.preview.push(
          new maplibregl.Marker({ element: el }).setLngLat([pin.lng, pin.lat]).addTo(m),
        );
      });
    }

    if (route.length >= 2) {
      const start = route[0]!;
      const end = route[route.length - 1]!;

      if (mode === "preview") {
        const oEl = document.createElement("div");
        oEl.className = "h-3.5 w-3.5 rounded-full bg-white border-[3px] border-[#202124] shadow-md";
        endpointMarkersRef.current.origin = new maplibregl.Marker({ element: oEl })
          .setLngLat(start)
          .addTo(m);
      }

      waypoints.forEach((wp, idx) => {
        const wEl = document.createElement("div");
        wEl.className =
          "h-6 w-6 rounded-full bg-surface border-2 border-primary text-primary text-[11px] font-bold flex items-center justify-center shadow-md";
        wEl.textContent = String(idx + 1);
        wEl.title = wp.name;
        endpointMarkersRef.current.waypoints.push(
          new maplibregl.Marker({ element: wEl }).setLngLat([wp.lng, wp.lat]).addTo(m),
        );
      });

      const dEl = document.createElement("div");
      dEl.className =
        "h-6 w-6 rounded-full bg-[#D93025] border-2 border-white text-white flex items-center justify-center shadow-md";
      dEl.innerHTML =
        '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/></svg>';
      endpointMarkersRef.current.dest = new maplibregl.Marker({ element: dEl })
        .setLngLat(end)
        .addTo(m);
    }

    calloutMarkersRef.current.forEach((mk) => mk.remove());
    calloutMarkersRef.current = alternativeCallouts.map((c) => {
      const el = document.createElement("button");
      el.type = "button";
      const toneClass =
        c.tone === "faster"
          ? "bg-[#1E8E3E] text-white border-[#1E8E3E]"
          : c.tone === "similar"
            ? "bg-surface text-primary border-primary/50"
            : "bg-surface text-on-surface border-outline";
      el.className = `rounded-full border px-2.5 py-1 text-[11px] font-semibold shadow-2 flex items-center gap-1 cursor-pointer hover:scale-105 transition-transform whitespace-nowrap ${toneClass}`;
      if (c.hasTolls) {
        const tollIc = document.createElement("span");
        tollIc.className = "inline-flex items-center shrink-0";
        tollIc.innerHTML =
          '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v10M9 9.5h4.5a2 2 0 0 1 0 4H9"/></svg>';
        el.append(tollIc);
      } else if (c.tone === "similar" || c.tone === "faster") {
        const routeIc = document.createElement("span");
        routeIc.className = "inline-flex items-center shrink-0";
        routeIc.innerHTML =
          '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/></svg>';
        el.append(routeIc);
      }
      const txt = document.createElement("span");
      txt.textContent = c.label;
      el.append(txt);
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        onSelectAlternative?.(c.index);
      });
      return new maplibregl.Marker({ element: el }).setLngLat(c.coord).addTo(m);
    });
    return cleanupStyleRetry;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    route,
    agreedRoute,
    trafficFeatures,
    alternatives,
    waypoints,
    alternativeCallouts,
    previewPins,
    mode,
  ]);

  // Update crosshair cursor while interactive map pick mode is active
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    m.getCanvas().style.cursor = pickMode ? "crosshair" : "";
  }, [pickMode]);

  // Camera modes (NAV_3D.md §1.4: pitch 56, dynamic zoom 17.5 -> 15.5, lower-third padding)
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    layer3dRef.current?.setFollowMode(mode === "live" && camera === "follow");
    if (camera === "free") {
      if (lastCameraSyncRef.current) lastCameraSyncRef.current.camera = "free";
      return;
    }

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const prev = lastCameraSyncRef.current;

    if (camera === "follow") {
      const me = vehicles.find((v) => v.id === meId || v.isMe);
      if (me) {
        const speedKmh = me.speedKmh ?? 0;
        const targetZoom = speedKmh >= 60 ? 15.5 : speedKmh >= 25 ? 16.5 : 17.5;
        const nextBearing = me.heading ?? 0;
        const bearingDiff = prev ? Math.abs(((nextBearing - prev.bearing + 540) % 360) - 180) : 999;
        const movedEnough =
          !prev ||
          prev.camera !== "follow" ||
          prev.recenter !== recenterTrigger ||
          Math.hypot(me.lng - prev.lng, me.lat - prev.lat) > 0.000015 ||
          bearingDiff > 2 ||
          Math.abs(targetZoom - prev.zoom) > 0.1;

        if (!movedEnough) return;

        lastCameraSyncRef.current = {
          camera: "follow",
          lng: me.lng,
          lat: me.lat,
          bearing: nextBearing,
          zoom: targetZoom,
          recenter: recenterTrigger,
          routeLen: route.length,
          previewLen: previewPins.length,
        };

        const containerH = containerRef.current?.clientHeight ?? 600;
        m.easeTo({
          center: [me.lng, me.lat],
          bearing: nextBearing,
          pitch: mode === "live" ? 56 : 0,
          zoom: targetZoom,
          padding:
            mode === "live"
              ? { top: Math.round(containerH * 0.36), bottom: 48, left: 0, right: 0 }
              : { top: 0, bottom: 0, left: 0, right: 0 },
          duration: reducedMotion ? 0 : 450,
          easing: (t) => 1 - (1 - t) * (1 - t),
        });
        return;
      }
    }

    const shouldRefitOverview =
      !prev ||
      prev.camera !== "overview" ||
      prev.recenter !== recenterTrigger ||
      prev.routeLen !== route.length ||
      prev.previewLen !== previewPins.length;

    if (!shouldRefitOverview) return;

    const coords: LngLat[] = [
      ...route,
      ...vehicles.map((v) => [v.lng, v.lat] as LngLat),
      ...previewPins.map((p) => [p.lng, p.lat] as LngLat),
    ];
    if (coords.length === 1) {
      lastCameraSyncRef.current = {
        camera: "overview",
        lng: coords[0]![0],
        lat: coords[0]![1],
        bearing: 0,
        zoom: Math.max(m.getZoom(), 11.5),
        recenter: recenterTrigger,
        routeLen: route.length,
        previewLen: previewPins.length,
      };
      m.flyTo({
        center: coords[0]!,
        zoom: Math.max(m.getZoom(), 11.5),
        pitch: 0,
        bearing: 0,
        duration: reducedMotion ? 0 : 450,
      });
    } else if (coords.length >= 2) {
      lastCameraSyncRef.current = {
        camera: "overview",
        lng: 0,
        lat: 0,
        bearing: 0,
        zoom: 0,
        recenter: recenterTrigger,
        routeLen: route.length,
        previewLen: previewPins.length,
      };
      const [minX, minY, maxX, maxY] = bbox(lineString(coords));
      m.fitBounds(
        [
          [minX, minY],
          [maxX, maxY],
        ],
        {
          padding: mode === "preview" ? 56 : { top: 108, bottom: 136, left: 48, right: 48 },
          pitch: 0,
          bearing: 0,
          maxZoom: 15,
          duration: reducedMotion ? 0 : 400,
        },
      );
    }
  }, [camera, mode, route, vehicles, previewPins, meId, recenterTrigger]);

  // Sync pitstop pins
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;

    const activeIds = new Set(stops.map((s) => s.id));
    for (const [id, mk] of stopMarkersRef.current.entries()) {
      if (!activeIds.has(id)) {
        mk.remove();
        stopMarkersRef.current.delete(id);
      }
    }

    for (const s of stops) {
      let mk = stopMarkersRef.current.get(s.id);
      if (!mk) {
        const el = document.createElement("div");
        el.className =
          "rounded-full bg-surface text-on-surface border border-outline px-2.5 py-1 text-[11px] font-medium shadow-2 flex items-center gap-1";
        const iconSpan = document.createElement("span");
        iconSpan.className = "ms text-[14px] text-primary";
        iconSpan.textContent = "local_gas_station";
        const nameSpan = document.createElement("span");
        nameSpan.textContent = s.name;
        el.append(iconSpan, nameSpan);
        mk = new maplibregl.Marker({ element: el }).setLngLat([s.lng, s.lat]).addTo(m);
        stopMarkersRef.current.set(s.id, mk);
      } else {
        mk.setLngLat([s.lng, s.lat]);
      }
    }
  }, [stops]);

  // Filtered Google Maps category POIs (Petrol pumps, Food, Hospitals, etc.)
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;

    const poiBg: Record<string, string> = {
      fuel: "#E8710A",
      food: "#1E8E3E",
      hotel: "#1A73E8",
      toilets: "#00897B",
      hospital: "#D93025",
      ev: "#12B5CB",
    };

    const activeIds = new Set(pois.map((p) => p.id));
    for (const [id, mk] of poiMarkersRef.current.entries()) {
      if (!activeIds.has(id)) {
        mk.remove();
        poiMarkersRef.current.delete(id);
      }
    }

    for (const p of pois) {
      let mk = poiMarkersRef.current.get(p.id);
      if (!mk) {
        const el = document.createElement("button");
        el.type = "button";
        el.className =
          "flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-white shadow-2 border border-white/80 cursor-pointer hover:scale-105 transition-transform max-w-[160px]";
        el.style.backgroundColor = poiBg[p.category] ?? "#1A73E8";
        const ic = document.createElement("span");
        ic.className = "ms text-[14px]";
        ic.textContent = p.icon;
        const lbl = document.createElement("span");
        lbl.className = "truncate";
        lbl.textContent = p.name;
        el.append(ic, lbl);
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          onSelectPoi?.(p);
        });
        mk = new maplibregl.Marker({ element: el }).setLngLat([p.lng, p.lat]).addTo(m);
        poiMarkersRef.current.set(p.id, mk);
      } else {
        mk.setLngLat([p.lng, p.lat]);
      }
    }
  }, [pois, onSelectPoi]);

  // Pulsing SOS emergency marker on the map
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    sosMarkerRef.current?.remove();
    sosMarkerRef.current = null;
    if (!sosMarker) return;

    const el = document.createElement("div");
    el.className = "flex flex-col items-center pointer-events-none";
    const pulse = document.createElement("div");
    pulse.className =
      "flex h-10 w-10 items-center justify-center rounded-full bg-[#D93025] text-white border-2 border-white shadow-3 animate-bounce";
    const ic = document.createElement("span");
    ic.className = "ms-filled text-[20px]";
    ic.textContent = "sos";
    pulse.append(ic);
    const tag = document.createElement("div");
    tag.className =
      "mt-1 rounded-full bg-[#D93025] px-2.5 py-0.5 text-[11px] font-bold text-white shadow-2 whitespace-nowrap";
    tag.textContent = sosMarker.label;
    el.append(pulse, tag);
    sosMarkerRef.current = new maplibregl.Marker({ element: el })
      .setLngLat([sosMarker.lng, sosMarker.lat])
      .addTo(m);
  }, [sosMarker]);

  // Smooth pan to requested target (SOS pin or selected Petrol Pump)
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !focusTarget) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    m.easeTo({
      center: [focusTarget.lng, focusTarget.lat],
      zoom: Math.max(m.getZoom(), 15),
      pitch: 32,
      duration: reduced ? 0 : 400,
    });
  }, [focusTarget]);

  // Fit bounds to compare alternate / similar-ETA routes side by side
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !routeFitTrigger) return;
    const allPts: LngLat[] = [
      ...route,
      ...alternatives.flatMap((item) => (Array.isArray(item) ? item : item.coords)),
    ];
    if (allPts.length < 2) return;
    const [minLng, minLat, maxLng, maxLat] = bbox(lineString(allPts));
    m.fitBounds(
      [
        [minLng, minLat],
        [maxLng, maxLat],
      ],
      { padding: { top: 140, bottom: 130, left: 48, right: 72 }, pitch: 0, duration: 500 },
    );
  }, [routeFitTrigger, route, alternatives]);

  return (
    <div className={cn("relative w-full h-full overflow-hidden bg-surface-variant", className)}>
      <div ref={containerRef} className="w-full h-full" />

      {/* Re-centre Pill when user pans/zooms away from active camera mode */}
      {showRecenter && mode === "live" && camera !== "follow" && onCameraChange && (
        <button
          type="button"
          aria-label="Re-centre map"
          onClick={() => onCameraChange("follow")}
          className="absolute left-4 bottom-24 z-[20] inline-flex h-11 items-center gap-1.5 rounded-full bg-surface border border-outline/70 px-4 text-[13px] font-semibold text-primary shadow-2 hover:bg-surface-variant cursor-pointer"
        >
          <Icon name="my_location" className="text-[18px]" />
          <span>Re-centre</span>
        </button>
      )}
    </div>
  );
}
