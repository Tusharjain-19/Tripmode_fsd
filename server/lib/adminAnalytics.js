import { containsPii } from "./notifications.js";

const QUICK_ALERT_KNOWN = new Set([
  "Hazard",
  "Slow down",
  "Police",
  "Fuel stop",
  "Rest stop",
  "Regroup",
]);

/**
 * Strip street/coordinate detail down to a coarse city or locality label for aggregate route trends.
 */
export function normalizeHubLabel(raw) {
  if (!raw || typeof raw !== "string") return "";
  const cleaned = raw.trim();
  if (!cleaned || containsPii(cleaned)) return "";
  if (/^-?\d{1,3}\.\d+/.test(cleaned)) return "";
  const parts = cleaned
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p && !/^\d{5,6}$/.test(p) && !/^india$/i.test(p));
  if (parts.length === 0) return cleaned.slice(0, 28);
  const label = parts.length >= 2 ? parts[parts.length - 2] || parts[0] : parts[0];
  return label.slice(0, 28);
}

export function classifyPitstop(stop) {
  const hay = `${stop?.query || ""} ${stop?.name || ""} ${stop?.reason || ""}`.toLowerCase();
  if (/\b(ev|charg|tesla|ather|tata power|statiq)\b/.test(hay)) return "EV Charging";
  if (/\b(petrol|diesel|fuel|gas|pump|iocl|bpcl|hpcl|shell|cng)\b/.test(hay))
    return "Fuel & Petrol";
  if (/\b(food|chai|tea|coffee|cafe|dhaba|restaurant|eat|breakfast|lunch|dinner)\b/.test(hay)) {
    return "Food & Tea";
  }
  if (/\b(hospital|clinic|medical|pharmacy|doctor|aid)\b/.test(hay)) return "Medical & Aid";
  if (/\b(hotel|stay|rest|lodge|motel|toilet|restroom|wc)\b/.test(hay)) return "Rest & Stay";
  return "Other Pitstops";
}

export function toConvoyRef(tripId) {
  return `CNV-${String(tripId).slice(0, 4).toUpperCase()}`;
}

export function toConvoyLookupKey(tripId) {
  return `CNV-${String(tripId).slice(0, 8).toUpperCase()}`;
}

/**
 * Compute aggregate, zero-PII admin overview + real multi-day analytics from projected store docs.
 */
export function computeAdminOverview(
  { trips, members, messages, positions, stops, pushCount },
  { rangeDays = 7, nowMs = Date.now() } = {},
) {
  const daysWindow = [1, 7, 14, 30].includes(Number(rangeDays)) ? Number(rangeDays) : 7;
  const activeCutoff = nowMs - 2 * 60_000;
  const dayAgoMs = nowMs - 24 * 3600_000;
  const sevenDaysAgoMs = nowMs - 7 * 24 * 3600_000;

  const memberCountByTrip = new Map();
  const vehicleMixByTrip = new Map();
  const userTripsMap = new Map();
  const userFirstSeenMs = new Map();

  let cars = 0;
  let bikes = 0;
  let drivers = 0;
  let passengers = 0;
  const avatarCounts = new Map();

  const recordUser = (userId, tripId, createdAt) => {
    if (!userId) return;
    if (!userTripsMap.has(userId)) userTripsMap.set(userId, new Set());
    if (tripId) userTripsMap.get(userId).add(tripId);
    const ts = createdAt ? Date.parse(createdAt) : NaN;
    if (Number.isFinite(ts)) {
      const prev = userFirstSeenMs.get(userId);
      if (prev === undefined || ts < prev) userFirstSeenMs.set(userId, ts);
    }
  };

  for (const t of trips) {
    recordUser(t.host_id, t.id, t.createdAt || t.started_at);
  }

  for (const m of members) {
    recordUser(m.user_id, m.trip_id, m.createdAt || m.consent_at);
    memberCountByTrip.set(m.trip_id, (memberCountByTrip.get(m.trip_id) || 0) + 1);

    if (!vehicleMixByTrip.has(m.trip_id)) {
      vehicleMixByTrip.set(m.trip_id, { cars: 0, bikes: 0 });
    }
    const mix = vehicleMixByTrip.get(m.trip_id);
    if (m.vehicle_type === "bike") {
      bikes++;
      mix.bikes++;
    } else {
      cars++;
      mix.cars++;
    }

    if (m.role === "passenger") passengers++;
    else drivers++;

    const avId = m.avatar?.id || "puck";
    avatarCounts.set(avId, (avatarCounts.get(avId) || 0) + 1);
  }

  const uniqueUsersTotal = userTripsMap.size;
  let repeatUsers = 0;
  let newUsers24h = 0;
  for (const [uid, tripSet] of userTripsMap.entries()) {
    if (tripSet.size >= 2) repeatUsers++;
    const firstTs = userFirstSeenMs.get(uid);
    if (firstTs !== undefined && firstTs >= dayAgoMs) newUsers24h++;
  }

  const activeUsersSet = new Set();
  const activeTripsSet = new Set();
  const endedTripIds = new Set(trips.filter((t) => t.status === "ended").map((t) => t.id));
  let endedTripsStaleGps = 0;
  let offRouteNow = 0;

  for (const p of positions) {
    if (endedTripIds.has(p.trip_id)) endedTripsStaleGps++;
    const updMs = p.updated_at ? Date.parse(p.updated_at) : NaN;
    if (Number.isFinite(updMs) && updMs >= activeCutoff) {
      activeUsersSet.add(p.user_id);
      activeTripsSet.add(p.trip_id);
      if (p.off_route) offRouteNow++;
    }
  }

  // Daily buckets [today - (daysWindow - 1) .. today]
  const dayBuckets = [];
  const dayBucketMap = new Map();
  for (let i = daysWindow - 1; i >= 0; i--) {
    const d = new Date(nowMs - i * 86_400_000);
    const key = d.toISOString().slice(0, 10);
    const entry = {
      day: key,
      trips: 0,
      live_trips: 0,
      unique_users: new Set(),
      messages: 0,
      sos: 0,
    };
    dayBuckets.push(entry);
    dayBucketMap.set(key, entry);
  }

  const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, trips: 0 }));
  let trips7d = 0;
  let liveTripsCount = 0;
  let lobbyTripsCount = 0;
  let endedTripsCount = 0;

  const corridorMap = new Map();
  const originMap = new Map();
  const destinationMap = new Map();

  for (const t of trips) {
    if (t.status === "live") liveTripsCount++;
    else if (t.status === "ended") endedTripsCount++;
    else lobbyTripsCount++;

    const createdMs = t.createdAt ? Date.parse(t.createdAt) : nowMs;
    if (Number.isFinite(createdMs)) {
      if (createdMs >= sevenDaysAgoMs) trips7d++;
      const dt = new Date(createdMs);
      const bucket = dayBucketMap.get(dt.toISOString().slice(0, 10));
      if (bucket) {
        bucket.trips++;
        if (t.status === "live") bucket.live_trips++;
        if (t.host_id) bucket.unique_users.add(t.host_id);
      }
      byHour[dt.getUTCHours()].trips++;
    }

    const orig = normalizeHubLabel(t.origin);
    const dest = normalizeHubLabel(t.destination);
    if (orig) originMap.set(orig, (originMap.get(orig) || 0) + 1);
    if (dest) destinationMap.set(dest, (destinationMap.get(dest) || 0) + 1);
    if (orig && dest) {
      const key = `${orig} -> ${dest}`;
      if (!corridorMap.has(key)) {
        corridorMap.set(key, {
          corridor: key,
          origin: orig,
          destination: dest,
          trip_count: 0,
          vehicle_sum: 0,
          ended_count: 0,
          dist_sum: 0,
          dist_count: 0,
          dur_sum: 0,
          dur_count: 0,
        });
      }
      const c = corridorMap.get(key);
      c.trip_count++;
      c.vehicle_sum += memberCountByTrip.get(t.id) || 0;
      if (t.status === "ended") c.ended_count++;
      const distKm = Number(t.summary?.distance_km ?? t.summary?.distanceKm);
      if (Number.isFinite(distKm) && distKm > 0) {
        c.dist_sum += distKm;
        c.dist_count++;
      }
      if (t.started_at && t.ended_at) {
        const durMin = Math.round((Date.parse(t.ended_at) - Date.parse(t.started_at)) / 60_000);
        if (Number.isFinite(durMin) && durMin > 0 && durMin < 48 * 60) {
          c.dur_sum += durMin;
          c.dur_count++;
        }
      }
    }
  }

  for (const m of members) {
    const ts = m.createdAt || m.consent_at;
    if (ts) {
      const bucket = dayBucketMap.get(new Date(ts).toISOString().slice(0, 10));
      if (bucket && m.user_id) bucket.unique_users.add(m.user_id);
    }
  }

  // Messages, SOS & quick hazards (never expose chat body text)
  let sosTotal = 0;
  let sos24h = 0;
  let quickTotal = 0;
  const quickCounts = new Map();
  const tripHasSos = new Set();

  for (const msg of messages) {
    const ts = msg.created_at ? Date.parse(msg.created_at) : nowMs;
    const bucket = Number.isFinite(ts)
      ? dayBucketMap.get(new Date(ts).toISOString().slice(0, 10))
      : null;
    if (bucket) {
      bucket.messages++;
      if (msg.kind === "sos") bucket.sos++;
    }
    if (msg.kind === "sos") {
      sosTotal++;
      tripHasSos.add(msg.trip_id);
      if (Number.isFinite(ts) && ts >= dayAgoMs) sos24h++;
    } else if (msg.kind === "quick") {
      quickTotal++;
      const label = QUICK_ALERT_KNOWN.has(msg.body) ? msg.body : "Custom Quick Alert";
      quickCounts.set(label, (quickCounts.get(label) || 0) + 1);
    }
  }

  // Pitstops breakdown
  const pitstopCounts = new Map();
  for (const s of stops) {
    if (s.status === "dismissed") continue;
    const cat = classifyPitstop(s);
    pitstopCounts.set(cat, (pitstopCounts.get(cat) || 0) + 1);
  }

  const popularRoutes = Array.from(corridorMap.values())
    .sort((a, b) => b.trip_count - a.trip_count || b.vehicle_sum - a.vehicle_sum)
    .slice(0, 8)
    .map((c) => ({
      corridor: c.corridor,
      origin: c.origin,
      destination: c.destination,
      trip_count: c.trip_count,
      avg_vehicles: Number((c.vehicle_sum / c.trip_count).toFixed(1)),
      completion_rate: Math.round((c.ended_count / c.trip_count) * 100),
      avg_distance_km: c.dist_count ? Number((c.dist_sum / c.dist_count).toFixed(1)) : null,
      avg_duration_min: c.dur_count ? Math.round(c.dur_sum / c.dur_count) : null,
    }));

  const mapTop = (m, limit = 5) =>
    Array.from(m.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([label, count]) => ({ label, count }));

  return {
    trips: trips.length,
    live_trips: liveTripsCount,
    lobby_trips: lobbyTripsCount,
    ended_trips: endedTripsCount,
    members: members.length,
    unique_users_total: uniqueUsersTotal,
    active_users_now: activeUsersSet.size,
    new_users_24h: newUsers24h,
    repeat_users: repeatUsers,
    repeat_users_pct: uniqueUsersTotal > 0 ? Math.round((repeatUsers / uniqueUsersTotal) * 100) : 0,
    push_subscribers: pushCount,
    messages: messages.length,
    active_gps_records: positions.length,
    ended_trips_stale_gps: endedTripsStaleGps,
    trips_7d: trips7d,
    range_days: daysWindow,
    daily: dayBuckets.map((b) => ({
      day: b.day,
      trips: b.trips,
      live_trips: b.live_trips,
      unique_users: b.unique_users.size,
      messages: b.messages,
      sos: b.sos,
    })),
    by_hour: byHour,
    fleet: {
      cars,
      bikes,
      drivers,
      passengers,
      avatars: mapTop(avatarCounts, 8),
    },
    safety: {
      sos_total: sosTotal,
      sos_24h: sos24h,
      quick_alerts_total: quickTotal,
      quick_breakdown: mapTop(quickCounts, 6),
      off_route_now: offRouteNow,
    },
    popular_routes: popularRoutes,
    top_origins: mapTop(originMap, 5),
    top_destinations: mapTop(destinationMap, 5),
    popular_pitstops: mapTop(pitstopCounts, 6),
    privacy: {
      coordinates_exposed: false,
      driver_names_exposed: false,
      chat_content_exposed: false,
      routes_exposed: false,
    },
    // Anonymized aggregate rows only — never expose driver names, routes, or GPS coords.
    list: trips.slice(0, 15).map((t) => ({
      ref: toConvoyRef(t.id),
      lookup: toConvoyLookupKey(t.id),
      status: t.status || "lobby",
      invite_revoked: Boolean(t.invite_revoked),
      created_at: t.createdAt || new Date(nowMs).toISOString(),
      members: memberCountByTrip.get(t.id) || 0,
      cars: vehicleMixByTrip.get(t.id)?.cars || 0,
      bikes: vehicleMixByTrip.get(t.id)?.bikes || 0,
      active_now: activeTripsSet.has(t.id),
      has_sos: tripHasSos.has(t.id),
    })),
  };
}

export function filterAdminConvoys(
  { trips, members, positions, messages },
  { status = "all", q = "", limit = 25 } = {},
) {
  const memberCountByTrip = new Map();
  const mixByTrip = new Map();
  for (const m of members) {
    memberCountByTrip.set(m.trip_id, (memberCountByTrip.get(m.trip_id) || 0) + 1);
    if (!mixByTrip.has(m.trip_id)) mixByTrip.set(m.trip_id, { cars: 0, bikes: 0 });
    if (m.vehicle_type === "bike") mixByTrip.get(m.trip_id).bikes++;
    else mixByTrip.get(m.trip_id).cars++;
  }

  const activeCut = Date.now() - 2 * 60_000;
  const activeSet = new Set();
  for (const p of positions) {
    if (p.updated_at && Date.parse(p.updated_at) >= activeCut) {
      activeSet.add(p.trip_id);
    }
  }
  const sosSet = new Set(messages.filter((m) => m.kind === "sos").map((m) => m.trip_id));

  const cleanQ = String(q || "")
    .trim()
    .toUpperCase();
  const rows = [];
  for (const t of trips) {
    const st = t.status || "lobby";
    if (status !== "all" && st !== status) continue;
    const ref = toConvoyRef(t.id);
    const lookup = toConvoyLookupKey(t.id);
    if (cleanQ && !ref.includes(cleanQ) && !lookup.includes(cleanQ)) continue;
    rows.push({
      ref,
      lookup,
      status: st,
      invite_revoked: Boolean(t.invite_revoked),
      created_at: t.createdAt || new Date().toISOString(),
      started_at: t.started_at || null,
      ended_at: t.ended_at || null,
      members: memberCountByTrip.get(t.id) || 0,
      cars: mixByTrip.get(t.id)?.cars || 0,
      bikes: mixByTrip.get(t.id)?.bikes || 0,
      active_now: activeSet.has(t.id),
      has_sos: sosSet.has(t.id),
    });
    if (rows.length >= limit) break;
  }
  return rows;
}
