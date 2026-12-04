import type { LngLat } from "./geo";
import { haversineM } from "./nav";

export type TrafficLevel = "fast" | "moderate" | "heavy";
export type TrafficSpan = [number, number, TrafficLevel];
export type TrafficOverlayMode = "incidents" | "full" | "off";

export type TrafficFeature = {
  type: "Feature";
  properties: {
    level: TrafficLevel;
    color: string;
  };
  geometry: {
    type: "LineString";
    coordinates: LngLat[];
  };
};

export type TrafficProbe = {
  lng: number;
  lat: number;
  speedKmh: number;
  isJamReported?: boolean;
};

export type AltEval = {
  index: number;
  diffMin: number;
  tone: "faster" | "similar" | "slower";
  label: string;
  hasTolls: boolean;
  coord: LngLat;
};

export const TRAFFIC_COLORS: Record<TrafficLevel, string> = {
  fast: "#1E8E3E",
  moderate: "#F9AB00",
  heavy: "#D93025",
};

/** Unwrap GeoJSON LineString or raw LngLat[] into LngLat[]. */
export function extractCoords(
  geom: LngLat[] | { type?: string; coordinates?: number[][] } | undefined | null,
): LngLat[] {
  if (!geom) return [];
  if (Array.isArray(geom)) return geom;
  if (Array.isArray(geom.coordinates)) {
    return geom.coordinates
      .filter((c): c is number[] => Array.isArray(c) && c.length >= 2)
      .map((c) => [Number(c[0]), Number(c[1])] as LngLat);
  }
  return [];
}

/** Merge OSRM speed spans + live slow convoy probes + simulated bottleneck into MapLibre GeoJSON lines. */
export function buildTrafficFeatures(
  coords: LngLat[],
  spans: TrafficSpan[] | undefined,
  probes: TrafficProbe[] = [],
  mode: TrafficOverlayMode = "full",
  simulatedJam = false,
): TrafficFeature[] {
  if (mode === "off" || coords.length < 2) return [];

  // Initialize edge levels along coords[0..coords.length - 2]
  const edgeCount = coords.length - 1;
  const levels: TrafficLevel[] = new Array(edgeCount).fill("fast");

  if (Array.isArray(spans) && spans.length > 0) {
    for (const [startIdx, endIdx, lvl] of spans) {
      const s = Math.max(0, startIdx);
      const e = Math.min(edgeCount, endIdx);
      for (let i = s; i < e; i++) levels[i] = lvl;
    }
  } else {
    // Baseline road profile for static fallback polylines: highlight natural city approaches
    const leadEdge = Math.min(edgeCount, Math.max(1, Math.round(edgeCount * 0.08)));
    for (let i = 0; i < leadEdge; i++) levels[i] = "moderate";
  }

  // Upgrade levels near stopped/slow convoy members or incident locations
  for (const probe of probes) {
    const isHeavy = probe.isJamReported || probe.speedKmh < 15;
    const isMod = !isHeavy && probe.speedKmh < 35;
    if (!isHeavy && !isMod) continue;

    let closestIdx = -1;
    let closestDist = Infinity;
    for (let i = 0; i < coords.length; i++) {
      const d = haversineM([probe.lng, probe.lat], coords[i]!);
      if (d < closestDist) {
        closestDist = d;
        closestIdx = i;
      }
    }

    if (closestIdx >= 0 && closestDist < 1200) {
      const pad = Math.max(2, Math.round(edgeCount * 0.04));
      const from = Math.max(0, closestIdx - pad);
      const to = Math.min(edgeCount, closestIdx + pad);
      for (let i = from; i < to; i++) {
        levels[i] = isHeavy ? "heavy" : levels[i] === "heavy" ? "heavy" : "moderate";
      }
    }
  }

  // Optional demo traffic jam ahead on route (~20% to ~34% along corridor)
  if (simulatedJam && edgeCount >= 4) {
    const modStart = Math.max(1, Math.floor(edgeCount * 0.16));
    const jamStart = Math.max(modStart + 1, Math.floor(edgeCount * 0.22));
    const jamEnd = Math.min(edgeCount, Math.ceil(edgeCount * 0.34));
    for (let i = modStart; i < jamStart; i++) levels[i] = "moderate";
    for (let i = jamStart; i < jamEnd; i++) levels[i] = "heavy";
  }

  // Group contiguous edges with same level into minimal LineString features
  const features: TrafficFeature[] = [];
  let segStart = 0;
  let cur = levels[0]!;

  const pushSeg = (fromEdge: number, toEdgeExclusive: number, lvl: TrafficLevel) => {
    if (mode === "incidents" && lvl === "fast") return;
    const slice = coords.slice(fromEdge, toEdgeExclusive + 1);
    if (slice.length < 2) return;
    features.push({
      type: "Feature",
      properties: { level: lvl, color: TRAFFIC_COLORS[lvl] },
      geometry: { type: "LineString", coordinates: slice },
    });
  };

  for (let i = 1; i < edgeCount; i++) {
    if (levels[i] !== cur) {
      pushSeg(segStart, i, cur);
      segStart = i;
      cur = levels[i]!;
    }
  }
  pushSeg(segStart, edgeCount, cur);

  return features;
}

/** Pick divergent coordinate midpoint & classify alternatives as faster / similar ETA / slower. */
export function evaluateAlternatives(
  routes: Array<{ durationMin: number; hasTolls?: boolean; coords: LngLat[] }>,
  selectedIdx: number,
  jamDelayMin = 0,
): { callouts: AltEval[]; recommendedSwitch: AltEval | null } {
  if (routes.length <= 1) return { callouts: [], recommendedSwitch: null };
  const active = routes[selectedIdx];
  const activeDur = (active?.durationMin ?? 0) + jamDelayMin;

  const callouts: AltEval[] = [];
  let recommendedSwitch: AltEval | null = null;

  routes.forEach((r, i) => {
    if (i === selectedIdx || r.coords.length < 2) return;
    const diffMin = Math.round(r.durationMin - activeDur);
    let tone: AltEval["tone"] = "slower";
    let baseText = `+${diffMin} min`;

    if (diffMin <= -3) {
      tone = "faster";
      baseText = `Save ${Math.abs(diffMin)} min`;
    } else if (Math.abs(diffMin) <= 3) {
      tone = "similar";
      baseText =
        diffMin === 0 ? "Similar ETA" : `Similar ETA (${diffMin > 0 ? `+${diffMin}` : diffMin}m)`;
    }

    const label = r.hasTolls === false ? `${baseText} · No tolls` : baseText;
    const midCoord = r.coords[Math.floor(r.coords.length * 0.5)] ?? r.coords[0]!;
    const item: AltEval = {
      index: i,
      diffMin,
      tone,
      label,
      hasTolls: Boolean(r.hasTolls),
      coord: midCoord,
    };
    callouts.push(item);

    if (tone === "faster" && (!recommendedSwitch || item.diffMin < recommendedSwitch.diffMin)) {
      recommendedSwitch = item;
    } else if (
      jamDelayMin >= 4 &&
      tone === "similar" &&
      (!recommendedSwitch || item.diffMin < recommendedSwitch.diffMin)
    ) {
      recommendedSwitch = item;
    }
  });

  return { callouts, recommendedSwitch };
}
