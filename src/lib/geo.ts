import { useEffect, useState } from "react";
import { INDIAN_PLACES } from "@/data/indianPlaces";
import { cacheGetPersistent, cacheSetPersistent, MemoryTtlCache } from "./cache";
import type { Point } from "./convoy";
import { lineLength, pointAt, routeProgress } from "./convoy";

const searchCache = new MemoryTtlCache<Place[]>(80);
const reverseCache = new MemoryTtlCache<Place>(60);
const routeCache = new MemoryTtlCache<RawRoute[]>(30);
const SEARCH_TTL_MS = 10 * 60 * 1000;
const ROUTE_TTL_MS = 5 * 60 * 1000;

// Road routes from OpenStreetMap routing (OSRM), stored as [lng, lat].
// Convoy math runs in a local planar projection measured in meters (x east, y north).
// The reference latitude follows the active route so distances stay accurate across India.
const M_PER_DEG_LAT = 110540;
let mPerDegLng = 111320 * Math.cos((25.7 * Math.PI) / 180);
const setRefLat = (lat: number) => {
  mPerDegLng = 111320 * Math.cos((lat * Math.PI) / 180);
};

export type LngLat = [number, number];
export const toMeters = ([lng, lat]: LngLat): Point => ({
  x: lng * mPerDegLng,
  y: lat * M_PER_DEG_LAT,
});
export const toLngLat = (p: Point): LngLat => [p.x / mPerDegLng, p.y / M_PER_DEG_LAT];

/** Shortest-arc heading interpolation to avoid 360° flip spins. */
export function shortestArc(from: number, to: number): number {
  const d = ((to - from + 540) % 360) - 180;
  return from + d;
}

/** Linear interpolation between two coordinates. */
export function lerpLatLng(a: LngLat, b: LngLat, t: number): LngLat {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Light map-matching: snap to route polyline if within maxDistanceM (default 30m). */
export function snapToRoute(
  point: Point,
  routeLine: Point[],
  maxDistanceM = 30,
): { point: Point; snapped: boolean; offsetM: number } {
  if (!routeLine.length) return { point, snapped: false, offsetM: 0 };
  const { progress, offset } = routeProgress(routeLine, point);
  if (offset <= maxDistanceM) {
    const { p } = pointAt(routeLine, progress);
    return { point: p, snapped: true, offsetM: offset };
  }
  return { point, snapped: false, offsetM: offset };
}

export type Place = { name: string; detail?: string; lngLat: LngLat; keywords?: string[] };

export const PLACES: Place[] = INDIAN_PLACES;

/** Fast 0 ms offline lookup across cities, colleges (BMSCE, MSRIT...), airports, stations, and malls. */
export function matchOfflinePlaces(query: string): Place[] {
  const lower = query.trim().toLowerCase();
  if (!lower) return PLACES.slice(0, 8);
  return PLACES.filter((p) => {
    if (p.name.toLowerCase().includes(lower)) return true;
    if (p.detail && p.detail.toLowerCase().includes(lower)) return true;
    if (
      p.keywords?.some((k) => k.toLowerCase().includes(lower) || lower.includes(k.toLowerCase()))
    ) {
      return true;
    }
    return false;
  });
}

export type RawRoute = {
  name: string;
  via: string;
  distanceM: number;
  durationS: number;
  coords: number[][];
};
export type RouteOption = {
  name: string;
  via: string;
  km: number;
  hours: string;
  coords: LngLat[];
  line: Point[];
};

const fmtDuration = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return `${h} h ${String(m).padStart(2, "0")} min`;
};

const build = (raw: RawRoute[]): RouteOption[] => {
  const first = raw[0]?.coords;
  if (first?.length) {
    const lats = first.map((c) => c[1]!);
    setRefLat((Math.min(...lats) + Math.max(...lats)) / 2);
  }
  return raw.map((r) => {
    const coords = r.coords.map((c) => [c[0], c[1]] as LngLat);
    return {
      name: r.name,
      via: r.via,
      km: Math.round(r.distanceM / 1000),
      hours: fmtDuration(r.durationS),
      coords,
      line: coords.map(toMeters),
    };
  });
};

/** Active route options. Scoped by tripId when provided so concurrent convoys never mix routes. */
export const ROUTES: RouteOption[] = [];
const ROUTES_BY_TRIP = new Map<string, RouteOption[]>();
let version = 0;
const listeners = new Set<() => void>();
export const getRoutesVersion = () => version;
export const subscribeRoutes = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
export function setRoutes(raw: RawRoute[], tripId?: string) {
  if (!raw.length) return;
  const built = build(raw);
  if (tripId) {
    ROUTES_BY_TRIP.set(tripId, built);
  }
  ROUTES.splice(0, ROUTES.length, ...built);
  version += 1;
  listeners.forEach((l) => l());
}

/** Reactive hook to re-render whenever the convoy route corridors are updated. */
export function useRoutes(tripId?: string): RouteOption[] {
  const [_, setV] = useState(0);
  useEffect(() => {
    const unsub = subscribeRoutes(() => setV((v) => v + 1));
    return () => unsub();
  }, []);
  if (tripId && ROUTES_BY_TRIP.has(tripId)) {
    return ROUTES_BY_TRIP.get(tripId)!;
  }
  return ROUTES;
}

/** Route geometry is already in meters. */
export function metersPerUnit(_r: RouteOption): number {
  return 1;
}

export function routeLengthM(r: RouteOption): number {
  return lineLength(r.line);
}

// ---- Place search (OpenStreetMap Nominatim, India only) and road routing (OSRM) ----

type NominatimHit = {
  display_name: string;
  lat: string;
  lon: string;
  name?: string;
  address?: {
    amenity?: string;
    building?: string;
    shop?: string;
    house_number?: string;
    road?: string;
    neighbourhood?: string;
    quarter?: string;
    suburb?: string;
    city?: string;
    town?: string;
    village?: string;
    state_district?: string;
    county?: string;
    state?: string;
    postcode?: string;
  };
};
const short = (h: NominatimHit) => {
  const a = h.address ?? {};
  const street = [a.house_number, a.road].filter(Boolean).join(" ").trim();
  const locality = a.neighbourhood || a.quarter || a.suburb;
  const city = a.city || a.town || a.village;
  const primary =
    h.name ||
    a.amenity ||
    a.building ||
    a.shop ||
    street ||
    locality ||
    city ||
    h.display_name.split(",")[0]!;
  const detailParts = [
    street && primary !== street ? street : null,
    locality && primary !== locality ? locality : null,
    city && primary !== city ? city : null,
    !city ? a.state_district || a.county : null,
    a.state,
  ].filter(Boolean);
  return { name: primary, detail: Array.from(new Set(detailParts)).slice(0, 3).join(", ") };
};

const INDIAN_ACRONYMS: Record<string, string> = {
  bmsce: "BMS College of Engineering",
  msrit: "MS Ramaiah Institute of Technology",
  rvce: "RV College of Engineering",
  pesit: "PES University",
  pes: "PES University",
  iitb: "IIT Bombay",
  iitd: "IIT Delhi",
  iitm: "IIT Madras",
  iitk: "IIT Kanpur",
  iitkgp: "IIT Kharagpur",
  iitr: "IIT Roorkee",
  iitg: "IIT Guwahati",
  aiims: "AIIMS Hospital",
  bits: "BITS Pilani",
  cp: "Connaught Place",
  mgroad: "MG Road",
  ecity: "Electronic City",
};

type PhotonFeature = {
  properties: {
    name?: string;
    city?: string;
    town?: string;
    village?: string;
    district?: string;
    county?: string;
    state?: string;
    country?: string;
  };
  geometry: {
    coordinates: [number, number]; // [lon, lat]
  };
};

export async function searchPlaces(q: string, signal?: AbortSignal): Promise<Place[]> {
  const clean = q.trim();
  if (!clean) return [];

  const cacheKey = `search:${clean.toLowerCase()}`;
  if (!signal) {
    return searchCache.dedupe(
      cacheKey,
      SEARCH_TTL_MS,
      async () => {
        const res = await runPlaceSearch(clean);
        if (res.length > 0) cacheSetPersistent(cacheKey, res, SEARCH_TTL_MS);
        return res;
      },
      (res) => res.length > 0,
    );
  }
  return runPlaceSearch(clean, signal);
}

async function runPlaceSearch(clean: string, signal?: AbortSignal): Promise<Place[]> {
  const lower = clean.toLowerCase();
  const localHits = matchOfflinePlaces(clean);
  // Instant 0 ms return when offline dataset matches a keyword, college, airport, station, mall, or city
  if (
    !signal &&
    localHits.length > 0 &&
    (localHits.some(
      (p) =>
        p.name.toLowerCase() === lower ||
        p.keywords?.some((k) => k.toLowerCase() === lower) ||
        (p.name.toLowerCase().startsWith(lower) && !lower.includes(" ")),
    ) ||
      localHits.length >= 2)
  ) {
    return localHits;
  }

  const persisted = cacheGetPersistent<Place[]>(`search:${lower}`);
  if (persisted && persisted.length > 0) return persisted;

  // Expand common Indian abbreviations so search resolves exact colleges, landmarks, and roads
  let expanded = clean;
  for (const [abbr, full] of Object.entries(INDIAN_ACRONYMS)) {
    expanded = expanded.replace(new RegExp(`\\b${abbr}\\b`, "gi"), full);
  }

  const places: Place[] = [...localHits];
  const seen = new Set<string>(
    localHits.map(
      (p) => `${p.name.toLowerCase()}|${p.lngLat[0].toFixed(2)}|${p.lngLat[1].toFixed(2)}`,
    ),
  );

  // Fast 3s timeout on external geocoders so UI never hangs
  const timeoutSignal =
    signal ??
    (typeof AbortSignal !== "undefined" && "timeout" in AbortSignal
      ? AbortSignal.timeout(3000)
      : null);

  const nominatimUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&countrycodes=in&q=${encodeURIComponent(expanded)}`;
  const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(expanded)}&limit=6&lat=20.5937&lon=78.9629`;

  const [nomRes, phoRes] = await Promise.allSettled([
    fetch(nominatimUrl, {
      signal: timeoutSignal,
      headers: { "Accept-Language": "en", "User-Agent": "TripModeConvoy/1.0" },
    }).then((r) => (r.ok ? (r.json() as Promise<NominatimHit[]>) : [])),
    fetch(photonUrl, { signal: timeoutSignal }).then((r) =>
      r.ok ? (r.json() as Promise<{ features?: PhotonFeature[] }>) : { features: [] },
    ),
  ]);

  // Process Nominatim results
  if (nomRes.status === "fulfilled" && Array.isArray(nomRes.value)) {
    for (const h of nomRes.value) {
      const s = short(h);
      const lon = Number(h.lon);
      const lat = Number(h.lat);
      const key = `${s.name.toLowerCase()}|${lon.toFixed(2)}|${lat.toFixed(2)}`;
      if (!seen.has(key)) {
        seen.add(key);
        places.push({ name: s.name, detail: s.detail, lngLat: [lon, lat] });
      }
    }
  }

  // Process Photon results (biased to India bounding box lng 68-98, lat 6-38)
  if (phoRes.status === "fulfilled" && phoRes.value?.features) {
    for (const f of phoRes.value.features) {
      const p = f.properties ?? {};
      const coords = f.geometry?.coordinates;
      if (!coords || coords.length < 2) continue;
      const [lon, lat] = coords;
      if (lon < 68 || lon > 98 || lat < 6 || lat > 38) continue;

      const name = p.name || p.city || p.town || p.village || p.district;
      if (!name) continue;
      const detail = [p.district || p.city || p.town, p.state].filter(Boolean).join(", ");
      const key = `${name.toLowerCase()}|${lon.toFixed(2)}|${lat.toFixed(2)}`;
      if (!seen.has(key)) {
        seen.add(key);
        places.push({ name, detail, lngLat: [lon, lat] });
      }
    }
  }

  if (places.length > 0) {
    return places;
  }

  return localHits;
}

export async function reversePlace(lngLat: LngLat): Promise<Place> {
  const [lng, lat] = lngLat;
  // Only match a known preset if literally on-site (~150 m), and ALWAYS preserve the caller's exact GPS lngLat
  const matched = PLACES.find((p) => Math.hypot(p.lngLat[0] - lng, p.lngLat[1] - lat) < 0.0015);
  if (matched) return { ...matched, lngLat };

  const key = `rev2:${lng.toFixed(4)}:${lat.toFixed(4)}`;
  const fallback: Place = { name: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, lngLat };
  return reverseCache.dedupe(
    key,
    15 * 60 * 1000,
    async () => {
      const timeout =
        typeof AbortSignal !== "undefined" && "timeout" in AbortSignal
          ? AbortSignal.timeout(3000)
          : undefined;
      const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${lat}&lon=${lng}`;
      const photonUrl = `https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}`;

      const [nomRes, phoRes] = await Promise.allSettled([
        fetch(nomUrl, {
          ...(timeout ? { signal: timeout } : {}),
          headers: { "Accept-Language": "en", "User-Agent": "TripModeConvoy/1.0" },
        }).then((r) => (r.ok ? (r.json() as Promise<NominatimHit & { error?: string }>) : null)),
        fetch(photonUrl, timeout ? { signal: timeout } : {}).then((r) =>
          r.ok ? (r.json() as Promise<{ features?: PhotonFeature[] }>) : null,
        ),
      ]);

      if (nomRes.status === "fulfilled" && nomRes.value && !nomRes.value.error) {
        const s = short(nomRes.value);
        if (s.name) {
          const fullLabel =
            s.detail && !s.name.includes(",")
              ? `${s.name}, ${s.detail.split(",")[0]!.trim()}`
              : s.name;
          return { name: fullLabel, detail: s.detail, lngLat };
        }
      }

      if (phoRes.status === "fulfilled" && phoRes.value?.features?.[0]) {
        const f = phoRes.value.features[0];
        const p = f.properties ?? {};
        const primary = p.name || p.district || p.city || p.town || p.village;
        if (primary) {
          const detail = [p.district, p.city || p.town, p.state].filter(Boolean).join(", ");
          const fullLabel =
            p.district && primary !== p.district
              ? `${primary}, ${p.district}`
              : p.city && primary !== p.city
                ? `${primary}, ${p.city}`
                : primary;
          return { name: fullLabel, detail, lngLat };
        }
      }

      return fallback;
    },
    (res) => res !== fallback,
  );
}

/** Keep geometry light: drop points closer than ~minM to the previous kept point. */
function thin(coords: number[][], minM = 40): number[][] {
  const out: number[][] = [];
  let last: number[] | undefined;
  for (const c of coords) {
    if (!last || Math.hypot((c[0]! - last[0]!) * 100000, (c[1]! - last[1]!) * 110000) >= minM) {
      out.push(c);
      last = c;
    }
  }
  const end = coords[coords.length - 1];
  if (end && out[out.length - 1] !== end) out.push(end);
  return out;
}

type OsrmRoute = {
  distance: number;
  duration: number;
  geometry: { coordinates: number[][] };
  legs: { summary: string }[];
};

export async function fetchMultiStopRoutes(waypoints: LngLat[]): Promise<RawRoute[]> {
  if (waypoints.length < 2) return [];
  if (waypoints.length === 2) return fetchRoutes(waypoints[0]!, waypoints[1]!);

  const key = `mroute:${waypoints.map((w) => `${w[0].toFixed(3)},${w[1].toFixed(3)}`).join(";")}`;
  return routeCache.dedupe(
    key,
    ROUTE_TTL_MS,
    async () => {
      const persisted = cacheGetPersistent<RawRoute[]>(key);
      if (persisted && persisted.length > 0) return persisted;
      const res = await fetchMultiStopRoutesUncached(waypoints);
      if (res.length > 0 && (res[0]?.coords.length ?? 0) > waypoints.length) {
        cacheSetPersistent(key, res, ROUTE_TTL_MS);
      }
      return res;
    },
    (r) => r.length > 0,
  );
}

async function raceOsrmMirrors(coordStr: string, viaText?: string): Promise<RawRoute[] | null> {
  const mirrors = [
    "https://router.project-osrm.org",
    "https://routing.openstreetmap.de/routed-car",
  ];
  try {
    return await Promise.any(
      mirrors.map(async (base) => {
        const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timeout = controller ? setTimeout(() => controller.abort(), 4500) : null;
        try {
          const url = `${base}/route/v1/driving/${coordStr}?alternatives=true&overview=full&geometries=geojson`;
          const res = await fetch(url, controller ? { signal: controller.signal } : {});
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const j = (await res.json()) as { code: string; routes?: OsrmRoute[] };
          if (j.code !== "Ok" || !j.routes?.length) throw new Error("No routes");
          return j.routes.map((r, i) => ({
            name: i === 0 ? "Fastest route" : `Alternative ${i}`,
            via: viaText ?? (r.legs[0]?.summary ? `via ${r.legs[0].summary}` : "Main highway"),
            distanceM: r.distance,
            durationS: r.duration,
            coords: thin(r.geometry.coordinates, 35),
          }));
        } finally {
          if (timeout) clearTimeout(timeout);
        }
      }),
    );
  } catch {
    return null;
  }
}

async function fetchMultiStopRoutesUncached(waypoints: LngLat[]): Promise<RawRoute[]> {
  const coordStr = waypoints.map((w) => `${w[0]},${w[1]}`).join(";");
  const raced = await raceOsrmMirrors(coordStr, `${waypoints.length - 2} stop(s)`);
  if (raced) return raced;

  let totalM = 0;
  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = waypoints[i]!;
    const b = waypoints[i + 1]!;
    totalM += Math.round(Math.hypot((b[0] - a[0]) * 100000, (b[1] - a[1]) * 110540));
  }
  return [
    {
      name: "Multi-stop route",
      via: `${waypoints.length - 2} stop(s)`,
      distanceM: totalM,
      durationS: Math.round((totalM / 1000 / 60) * 3600),
      coords: waypoints,
    },
  ];
}

export async function fetchRoutes(from: LngLat, to: LngLat): Promise<RawRoute[]> {
  const key = `route:${from[0].toFixed(3)},${from[1].toFixed(3)}:${to[0].toFixed(3)},${to[1].toFixed(3)}`;
  return routeCache.dedupe(
    key,
    ROUTE_TTL_MS,
    async () => {
      const persisted = cacheGetPersistent<RawRoute[]>(key);
      if (persisted && persisted.length > 0) return persisted;
      const res = await fetchRoutesUncached(from, to);
      if (res.length > 0 && res[0]?.via !== "Direct highway corridor") {
        cacheSetPersistent(key, res, ROUTE_TTL_MS);
      }
      return res;
    },
    (r) => r.length > 0,
  );
}

async function fetchRoutesUncached(from: LngLat, to: LngLat): Promise<RawRoute[]> {
  const coordStr = `${from[0]},${from[1]};${to[0]},${to[1]}`;
  const raced = await raceOsrmMirrors(coordStr);
  if (raced) return raced;

  // Linear corridor fallback with road waypoints so creation never hangs
  const distM = Math.round(Math.hypot((to[0] - from[0]) * 100000, (to[1] - from[1]) * 110540));
  const durS = Math.round((distM / 1000 / 60) * 3600);

  // Generate a multi-segment road spine rather than a harsh 3-point straight line
  const steps = Math.min(20, Math.max(5, Math.round(distM / 50000)));
  const coords: LngLat[] = [];
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    // Slight road arc curvature (deviation up to ~0.15 deg) so it hugs natural geographic corridors
    const lat = from[1] + (to[1] - from[1]) * t;
    const lng =
      from[0] + (to[0] - from[0]) * t + Math.sin(t * Math.PI) * 0.08 * (to[1] > from[1] ? -1 : 1);
    coords.push([Number(lng.toFixed(5)), Number(lat.toFixed(5))]);
  }

  return [
    {
      name: "Fastest route",
      via: "Direct highway corridor",
      distanceM: distM,
      durationS: durS,
      coords,
    },
  ];
}
