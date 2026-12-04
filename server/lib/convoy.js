import { lineString, point } from "@turf/helpers";
import nearestPointOnLine from "@turf/nearest-point-on-line";

export function haversineM(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function projectAlongRoute(routeCoords, lat, lng) {
  if (!Array.isArray(routeCoords) || routeCoords.length < 2) {
    return { alongKm: 0, offRoute: false };
  }
  const line = lineString(routeCoords);
  const snapped = nearestPointOnLine(line, point([lng, lat]), { units: "kilometers" });
  const alongKm =
    typeof snapped.properties?.location === "number" ? snapped.properties.location : 0;
  const offDistKm = typeof snapped.properties?.dist === "number" ? snapped.properties.dist : 0;
  return { alongKm, offRoute: offDistKm > 1 };
}

/**
 * Compute convoy status & gapKm for every member (BACKEND.md §9):
 * - Arrived: within 300m of destination (or arrivedAt set)
 * - Offline: no position update for > 60s
 * - Leading: highest alongKm among online, non-arrived members
 * - In formation: gap <= 0.5 * thresholdKm
 * - Drifting: 0.5 * thresholdKm < gap <= thresholdKm
 * - Separated: gap > thresholdKm
 */
export function computeConvoyStatuses(members, thresholdKm = 3, now = Date.now()) {
  const active = members.filter((m) => m.online !== false && !m.arrived);
  const leader = active.reduce(
    (best, cur) => (!best || cur.alongKm > best.alongKm ? cur : best),
    null,
  );
  const leaderKm = leader?.alongKm ?? 0;

  return members.map((m) => {
    if (m.arrived) {
      return { ...m, gapKm: 0, status: "Arrived" };
    }
    if (m.online === false || (m.lastSeenAt && now - m.lastSeenAt > 60_000)) {
      return { ...m, gapKm: Math.max(0, leaderKm - m.alongKm), status: "Offline" };
    }
    if (leader && m.userId === leader.userId) {
      return { ...m, gapKm: 0, status: "Leading" };
    }
    const gapKm = Math.max(0, leaderKm - m.alongKm);
    let status = "In formation";
    if (gapKm > thresholdKm) status = "Separated";
    else if (gapKm > thresholdKm * 0.5) status = "Drifting";
    return { ...m, gapKm: Math.round(gapKm * 100) / 100, status };
  });
}
