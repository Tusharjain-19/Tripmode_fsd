// Backend sync for trips: create/join/load, live members, live positions and messages via Express + Socket.IO.
import { useEffect, useRef, useState } from "react";
import { ApiError, apiFetch } from "./api";
import type { AvatarId } from "./avatars";
import { fetchRoutes, setRoutes, type RawRoute } from "./geo";
import { getSocket, rejoinTripRoom, subscribeTripRoom } from "./socket";
import { tripStore, type Me, type TripConfig, type VehicleColor } from "./trip-store";

export type Member = {
  userId: string;
  letter: string;
  displayName: string;
  vehicleLabel: string;
  vehicleType: "car" | "bike";
  color: VehicleColor;
  avatar?: { id: AvatarId; colour: string };
  role: "driver" | "passenger";
  ready: boolean;
  approved: boolean;
};

export type TripStop = {
  id: string;
  name: string;
  reason: string;
  query: string;
  lng: number | null;
  lat: number | null;
  status: "suggested" | "confirmed" | "dismissed";
  at: number;
};

export type Position = {
  userId: string;
  lng: number;
  lat: number;
  speedMs: number | null;
  heading: number | null;
  at: number;
};

export type TripMessage = {
  id: string;
  userId: string;
  kind: "chat" | "quick" | "sos";
  body: string;
  at: number;
};

type ApiTrip = {
  id: string;
  host_id: string;
  invite_code: string;
  invite_revoked: boolean;
  name: string;
  origin: string;
  destination: string;
  routes: RawRoute[];
  route_index: number;
  threshold_km: number;
  alerts_by: string;
  auto_end: boolean;
  require_approval: boolean;
  status: string;
};

type ApiMember = {
  user_id: string;
  letter: string;
  display_name: string;
  vehicle_label: string;
  vehicle_type: string;
  color: string;
  avatar?: { id: AvatarId; colour: string };
  role: string;
  ready: boolean;
  approved: boolean;
};

type ApiPosition = {
  user_id: string;
  lng: number;
  lat: number;
  speed_ms: number | null;
  heading: number | null;
  updated_at: string;
};

type ApiMessage = {
  id: string;
  user_id: string;
  kind: string;
  body: string;
  created_at: string;
};

type ApiStop = {
  id: string;
  name: string;
  reason: string;
  query: string;
  lng: number | null;
  lat: number | null;
  status: string;
  created_at: string;
};

const ACTIVE_KEY = "tripmode.activeTrip";
export const rememberTrip = (id: string | null) => {
  if (typeof window === "undefined") return;
  try {
    if (id) {
      sessionStorage.setItem(ACTIVE_KEY, id);
      localStorage.setItem(ACTIVE_KEY, id);
    } else {
      sessionStorage.removeItem(ACTIVE_KEY);
      localStorage.removeItem(ACTIVE_KEY);
    }
  } catch {
    // ignore storage errors
  }
};
export const rememberedTrip = () => {
  if (typeof window === "undefined") return null;
  try {
    return sessionStorage.getItem(ACTIVE_KEY) ?? localStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
};

const toMember = (r: ApiMember): Member => ({
  userId: r.user_id,
  letter: r.letter || "A",
  displayName: (r.display_name || "Driver").trim() || "Driver",
  vehicleLabel: (r.vehicle_label || "Vehicle").trim() || "Vehicle",
  vehicleType: r.vehicle_type === "bike" ? "bike" : "car",
  color: (r.color || "v1") as VehicleColor,
  avatar: r.avatar ?? { id: "puck", colour: "#1E9BFF" },
  role: r.role === "passenger" ? "passenger" : "driver",
  ready: Boolean(r.ready),
  approved: Boolean(r.approved),
});

/** Create the trip in the backend and automatically enroll host as approved Member A. */
export async function createTripRemote(
  trip: TripConfig,
  routes: RawRoute[],
  userId: string,
  hostMe?: Me,
) {
  const me = hostMe || tripStore.get().me;
  const created = await apiFetch<ApiTrip>("/api/trips", {
    method: "POST",
    body: JSON.stringify({
      ...trip,
      routes,
      host: {
        displayName: (me.displayName || "Host").trim().slice(0, 40) || "Host",
        vehicleLabel: (me.vehicleLabel || "Lead Vehicle").trim().slice(0, 40) || "Lead Vehicle",
        vehicleType: me.vehicleType === "bike" ? "bike" : "car",
        color: me.color || "v1",
        avatar: me.avatar ?? { id: "puck", colour: "#1E9BFF" },
      },
    }),
  });

  tripStore.setTrip({ ...trip, id: created.id, hostId: userId, inviteCode: created.invite_code });
  rememberTrip(created.id);
  setRoutes(routes, created.id);
  return created.id;
}

const INVITE_CODE_REGEX = /^[A-Za-z0-9_-]{4,32}$/;

export async function joinTripRemote(code: string, me: Me) {
  const clean = code.trim();
  if (!INVITE_CODE_REGEX.test(clean)) {
    throw new Error("Invalid invite code format.");
  }

  const res = await apiFetch<{ tripId: string }>("/api/trips/join", {
    method: "POST",
    body: JSON.stringify({
      code: clean,
      displayName: (me.displayName || "Driver").trim().slice(0, 40) || "Driver",
      vehicleLabel: (me.vehicleLabel || "My car").trim().slice(0, 40) || "My car",
      vehicleType: me.vehicleType === "bike" ? "bike" : "car",
      color: me.color,
      avatar: me.avatar ?? { id: "puck", colour: "#1E9BFF" },
      role: me.role === "passenger" ? "passenger" : "driver",
    }),
  });

  await loadTrip(res.tripId);
  rememberTrip(res.tripId);
  return res.tripId;
}

/** Load a trip the user belongs to into the local store, including its routes. */
export async function loadTrip(id: string) {
  let data: ApiTrip | null = null;
  try {
    data = await apiFetch<ApiTrip>(`/api/trips/${encodeURIComponent(id)}`);
  } catch (err) {
    if (
      err instanceof ApiError &&
      (err.status === 403 || err.status === 404 || err.status === 410)
    ) {
      rememberTrip(null);
    }
    return null;
  }
  if (!data) {
    rememberTrip(null);
    return null;
  }

  const rawRoutes = data.routes || [];
  setRoutes(rawRoutes, data.id);

  // If routes only have straight-line fallback (<= 2 coords), enrich with real highway geometry in background
  if (
    rawRoutes.length > 0 &&
    rawRoutes[0]?.coords &&
    rawRoutes[0].coords.length <= 2 &&
    rawRoutes[0].coords[0] &&
    rawRoutes[0].coords[1]
  ) {
    const from = rawRoutes[0].coords[0] as [number, number];
    const to = rawRoutes[0].coords[rawRoutes[0].coords.length - 1] as [number, number];
    void fetchRoutes(from, to).then((enriched) => {
      if (enriched.length > 0 && enriched[0]!.coords.length > 2) {
        setRoutes(enriched, data.id);
        void apiFetch(`/api/trips/${encodeURIComponent(id)}`, {
          method: "PATCH",
          body: JSON.stringify({ routes: enriched }),
        }).catch(() => undefined);
      }
    });
  }

  const trip: TripConfig = {
    id: data.id,
    hostId: data.host_id,
    name: data.name,
    origin: data.origin,
    destination: data.destination,
    routeIndex: data.route_index,
    thresholdKm: (data.threshold_km as 2 | 3 | 5) ?? 3,
    alertsBy: data.alerts_by === "host" ? "host" : "everyone",
    autoEnd: data.auto_end,
    approval: data.require_approval,
    inviteCode: data.invite_code,
    inviteRevoked: data.invite_revoked,
  };
  tripStore.setTrip(trip);
  return trip;
}

export async function updateTripRemote(
  id: string,
  p: {
    invite_code?: string;
    invite_revoked?: boolean;
    status?: string;
    route_index?: number;
    routes?: RawRoute[];
  },
) {
  await apiFetch(`/api/trips/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(p),
  });
}

export async function updateMemberRemote(
  tripId: string,
  userId: string,
  p: {
    ready?: boolean;
    vehicle_type?: "car" | "bike";
    vehicle_label?: string;
    display_name?: string;
    color?: VehicleColor;
    role?: "driver" | "passenger";
  },
) {
  if (Object.keys(p).length === 0) return;
  await apiFetch(`/api/trips/${encodeURIComponent(tripId)}/members/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    body: JSON.stringify(p),
  });
}

export async function setMemberApproval(tripId: string, userId: string, approved: boolean) {
  await apiFetch(`/api/trips/${encodeURIComponent(tripId)}/members/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    body: JSON.stringify({ approved }),
  });
}

export async function removeMemberRemote(tripId: string, userId: string) {
  await apiFetch(`/api/trips/${encodeURIComponent(tripId)}/members/${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
}

/** Host ends the trip: the backend drops every shared position and blocks new ones. */
export async function endTripRemote(tripId: string) {
  await apiFetch(`/api/trips/${encodeURIComponent(tripId)}/end`, { method: "POST" });
}

/** Live trip status ("lobby", "live", "ended") + automatic host handoff sync. */
export function useTripStatus(
  tripId: string | undefined,
  onHostChange?: (hostId: string, hostName?: string) => void,
) {
  const [status, setStatus] = useState<string | null>(null);
  const hostCbRef = useRef(onHostChange);
  hostCbRef.current = onHostChange;

  useEffect(() => {
    if (!tripId) return;
    let alive = true;

    apiFetch<ApiTrip>(`/api/trips/${encodeURIComponent(tripId)}`)
      .then((d) => {
        if (!alive || !d) return;
        if (d.status) setStatus(d.status);
        if (d.host_id && tripStore.get().trip?.hostId !== d.host_id) {
          tripStore.updateTrip({ hostId: d.host_id });
        }
      })
      .catch(() => undefined);

    const unsubRoom = subscribeTripRoom(tripId);
    const sock = getSocket();
    const onStatus = (p: { tripId: string; status: string }) => {
      if (p.tripId === tripId) setStatus(p.status);
    };
    const onHostChanged = (p: { tripId: string; hostId: string; hostName?: string }) => {
      if (p.tripId !== tripId || !p.hostId) return;
      tripStore.updateTrip({ hostId: p.hostId });
      hostCbRef.current?.(p.hostId, p.hostName);
    };
    const onRouteChanged = (p: { tripId: string; route_index?: number; routes?: RawRoute[] }) => {
      if (p.tripId !== tripId) return;
      if (Array.isArray(p.routes) && p.routes.length > 0) {
        setRoutes(p.routes, tripId);
      }
      if (typeof p.route_index === "number") {
        tripStore.updateTrip({ routeIndex: p.route_index });
      }
    };
    sock.on("trip:status", onStatus);
    sock.on("trip:host_changed", onHostChanged);
    sock.on("trip:route", onRouteChanged);

    return () => {
      alive = false;
      sock.off("trip:status", onStatus);
      sock.off("trip:host_changed", onHostChanged);
      sock.off("trip:route", onRouteChanged);
      unsubRoom();
    };
  }, [tripId]);
  return status;
}

/** Stops: the host sees suggestions and confirmed stops; members see confirmed only. */
export function useStops(tripId: string | undefined, onNewStop?: (stop: TripStop) => void) {
  const [stops, setStops] = useState<TripStop[]>([]);
  const onNewRef = useRef(onNewStop);
  onNewRef.current = onNewStop;

  useEffect(() => {
    if (!tripId) {
      setStops([]);
      return;
    }
    setStops([]);
    let alive = true;
    let initialLoaded = false;
    const seenIds = new Set<string>();

    const load = async () => {
      try {
        const data = await apiFetch<ApiStop[]>(`/api/trips/${encodeURIComponent(tripId)}/stops`);
        if (alive && Array.isArray(data)) {
          const mapped: TripStop[] = data.map((r) => ({
            id: r.id,
            name: r.name,
            reason: r.reason,
            query: r.query,
            lng: r.lng,
            lat: r.lat,
            status: r.status as TripStop["status"],
            at: new Date(r.created_at).getTime(),
          }));

          if (!initialLoaded) {
            initialLoaded = true;
            for (const s of mapped) seenIds.add(s.id);
          } else {
            for (const s of mapped) {
              if (!seenIds.has(s.id)) {
                seenIds.add(s.id);
                onNewRef.current?.(s);
              }
            }
          }
          setStops(mapped);
        }
      } catch {
        // ignore transient fetch errors
      }
    };
    void load();

    const unsubRoom = subscribeTripRoom(tripId);
    const sock = getSocket();
    const onChanged = (p: { tripId: string }) => {
      if (p.tripId === tripId) void load();
    };
    sock.on("stops:changed", onChanged);

    return () => {
      alive = false;
      sock.off("stops:changed", onChanged);
      unsubRoom();
    };
  }, [tripId]);
  return stops;
}

export async function createStopRemote(
  tripId: string,
  name: string,
  lngLat: [number, number] | null,
) {
  await apiFetch(`/api/trips/${encodeURIComponent(tripId)}/stops`, {
    method: "POST",
    body: JSON.stringify({
      name,
      query: name,
      lng: lngLat?.[0] ?? null,
      lat: lngLat?.[1] ?? null,
    }),
  });
}

export async function confirmStopRemote(
  tripId: string,
  stopId: string,
  lngLat: [number, number] | null,
) {
  await apiFetch(`/api/trips/${encodeURIComponent(tripId)}/stops/${encodeURIComponent(stopId)}`, {
    method: "PATCH",
    body: JSON.stringify({
      status: "confirmed",
      lng: lngLat?.[0] ?? null,
      lat: lngLat?.[1] ?? null,
    }),
  });
}

export async function dismissStopRemote(tripId: string, stopId: string) {
  await apiFetch(`/api/trips/${encodeURIComponent(tripId)}/stops/${encodeURIComponent(stopId)}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "dismissed" }),
  });
}

export async function suggestStopsRemote(
  tripId: string,
): Promise<{ ok: boolean; added?: number; error?: string }> {
  return apiFetch(`/api/trips/${encodeURIComponent(tripId)}/stops/suggest`, { method: "POST" });
}

export function emitAvatarChange(tripId: string, avatarId: AvatarId, colour: string): void {
  const sock = getSocket();
  sock.emit("member:avatar", { tripId, avatarId, colour });
}

export async function leaveTripRemote(tripId: string, userId: string) {
  await removeMemberRemote(tripId, userId);
  rememberTrip(null);
}

export async function invitePreview(code: string) {
  const clean = code.trim();
  if (!INVITE_CODE_REGEX.test(clean)) {
    throw new Error("Invalid invite code format.");
  }
  return apiFetch<{
    name: string;
    destination: string;
    status?: "lobby" | "live" | "ended";
    members: number;
    takenColors?: VehicleColor[];
    revoked: boolean;
  } | null>(`/api/invites/${encodeURIComponent(clean)}`);
}

/** Restore the remembered or URL-scoped trip after reload/navigation. */
export function useRestoreTrip(enabled: boolean, targetTripId?: string): boolean {
  const [restoring, setRestoring] = useState(() => {
    if (!enabled) return false;
    const desiredId = targetTripId || rememberedTrip();
    return Boolean(desiredId && tripStore.get().trip?.id !== desiredId);
  });

  useEffect(() => {
    if (!enabled) {
      setRestoring(false);
      return;
    }
    const desiredId = targetTripId || rememberedTrip();
    if (!desiredId || tripStore.get().trip?.id === desiredId) {
      setRestoring(false);
      return;
    }
    let alive = true;
    setRestoring(true);
    void loadTrip(desiredId)
      .then((loaded) => {
        if (loaded?.id && targetTripId) rememberTrip(loaded.id);
      })
      .finally(() => {
        if (alive) setRestoring(false);
      });
    return () => {
      alive = false;
    };
  }, [enabled, targetTripId]);

  return restoring;
}

/** Live member list + initial loading flag, strictly scoped to `tripId`. */
export function useMembersState(tripId: string | undefined): {
  members: Member[];
  loading: boolean;
} {
  const [members, setMembers] = useState<Member[]>([]);
  const [loadedTripId, setLoadedTripId] = useState<string | null>(null);
  useEffect(() => {
    if (!tripId) {
      setMembers([]);
      setLoadedTripId(null);
      return;
    }
    setMembers([]);
    let alive = true;
    const load = async () => {
      try {
        const data = await apiFetch<ApiMember[]>(
          `/api/trips/${encodeURIComponent(tripId)}/members`,
        );
        if (alive && Array.isArray(data)) setMembers(data.map(toMember));
      } catch {
        // ignore transient error
      } finally {
        if (alive) setLoadedTripId(tripId);
      }
    };
    void load();

    const unsubRoom = subscribeTripRoom(tripId);
    const sock = getSocket();
    const onChanged = (p: { tripId?: string }) => {
      if (p.tripId === tripId) void load();
    };
    const onMemberUpdated = (p: {
      tripId?: string;
      user_id?: string;
      userId?: string;
      avatar?: { id: AvatarId; colour: string };
    }) => {
      if (p.tripId && p.tripId !== tripId) return;
      const uid = p.userId ?? p.user_id;
      const nextAvatar = p.avatar;
      if (!uid || !nextAvatar) return;
      setMembers((prev) => prev.map((m) => (m.userId === uid ? { ...m, avatar: nextAvatar } : m)));
    };
    const onApproved = (p: { tripId?: string }) => {
      if (p.tripId !== tripId) return;
      rejoinTripRoom(tripId);
      void loadTrip(tripId);
      void load();
    };
    const onKicked = (p: { tripId?: string }) => {
      if (p.tripId !== tripId) return;
      rememberTrip(null);
      tripStore.setTrip(null);
      setMembers([]);
    };
    sock.on("members:changed", onChanged);
    sock.on("member:updated", onMemberUpdated);
    sock.on("member:approved", onApproved);
    sock.on("member:kicked", onKicked);

    return () => {
      alive = false;
      sock.off("members:changed", onChanged);
      sock.off("member:updated", onMemberUpdated);
      sock.off("member:approved", onApproved);
      sock.off("member:kicked", onKicked);
      unsubRoom();
    };
  }, [tripId]);
  return { members, loading: Boolean(tripId && loadedTripId !== tripId) };
}

/** Live member list. */
export function useMembers(tripId: string | undefined) {
  return useMembersState(tripId).members;
}

/** Live positions of every member, strictly scoped & reset per `tripId`. */
export function usePositions(tripId: string | undefined) {
  const [positions, setPositions] = useState<Record<string, Position>>({});
  useEffect(() => {
    if (!tripId) {
      setPositions({});
      return;
    }
    setPositions({});
    let alive = true;

    const put = (r: ApiPosition & { trip_id?: string }) => {
      if (!alive) return;
      if (r.trip_id && r.trip_id !== tripId) return;
      setPositions((p) => ({
        ...p,
        [r.user_id]: {
          userId: r.user_id,
          lng: r.lng,
          lat: r.lat,
          speedMs: r.speed_ms,
          heading: r.heading,
          at: new Date(r.updated_at).getTime(),
        },
      }));
    };

    apiFetch<ApiPosition[]>(`/api/trips/${encodeURIComponent(tripId)}/positions`)
      .then((data) => data.forEach(put))
      .catch(() => undefined);

    const unsubRoom = subscribeTripRoom(tripId);
    const sock = getSocket();
    const onRemoved = ({ tripId: evTripId, userId }: { tripId?: string; userId: string }) => {
      if (evTripId && evTripId !== tripId) return;
      setPositions((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== userId)));
    };
    sock.on("position:updated", put);
    sock.on("position:removed", onRemoved);

    return () => {
      alive = false;
      sock.off("position:updated", put);
      sock.off("position:removed", onRemoved);
      unsubRoom();
    };
  }, [tripId]);
  return positions;
}

const MAX_SPEED_MS = 69.44; // 250 km/h threshold

function haversineApproxM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a = Math.cos(((lat1 + lat2) * Math.PI) / 360);
  return Math.hypot(dLng * a, dLat) * R;
}

/** Publish own position, at most every `everyMs` with plausibility & teleportation checks. */
export function usePublishPosition(
  tripId: string | undefined,
  userId: string | undefined,
  fix: {
    lng: number;
    lat: number;
    speedMs: number | null;
    heading: number | null;
    accuracyM: number;
  } | null,
  everyMs = 3000,
) {
  const lastTime = useRef(0);
  const prevFix = useRef<{ lng: number; lat: number; at: number } | null>(null);
  const queuedFix = useRef<{
    tripId: string;
    fix: {
      lng: number;
      lat: number;
      speedMs: number | null;
      heading: number | null;
      accuracyM: number;
    };
  } | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const flushQueue = () => {
      const q = queuedFix.current;
      if (q) {
        queuedFix.current = null;
        void apiFetch(`/api/trips/${encodeURIComponent(q.tripId)}/positions`, {
          method: "PUT",
          body: JSON.stringify(q.fix),
        }).catch(() => undefined);
      }
    };
    window.addEventListener("online", flushQueue);
    return () => window.removeEventListener("online", flushQueue);
  }, []);

  useEffect(() => {
    if (!tripId || !userId || !fix) return;

    if (
      !Number.isFinite(fix.lat) ||
      !Number.isFinite(fix.lng) ||
      fix.lat < -90 ||
      fix.lat > 90 ||
      fix.lng < -180 ||
      fix.lng > 180
    ) {
      return;
    }

    if (
      fix.speedMs !== null &&
      (fix.speedMs > MAX_SPEED_MS || fix.speedMs < 0 || !Number.isFinite(fix.speedMs))
    ) {
      return;
    }

    const now = Date.now();
    const minInterval = Math.max(1000, everyMs);
    if (now - lastTime.current < minInterval) return;

    if (prevFix.current) {
      const deltaSec = (now - prevFix.current.at) / 1000;
      const dist = haversineApproxM(prevFix.current.lat, prevFix.current.lng, fix.lat, fix.lng);
      if (deltaSec > 0 && deltaSec < 60 && dist / deltaSec > MAX_SPEED_MS) return;
      // Stationary battery guard: skip redundant network writes when parked (< 5 m & < 0.5 m/s) until 12s heartbeat
      if (dist < 5 && (fix.speedMs ?? 0) < 0.5 && now - lastTime.current < 12000) {
        return;
      }
    }

    lastTime.current = now;
    prevFix.current = { lat: fix.lat, lng: fix.lng, at: now };

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      queuedFix.current = { tripId, fix };
      return;
    }

    void apiFetch(`/api/trips/${encodeURIComponent(tripId)}/positions`, {
      method: "PUT",
      body: JSON.stringify(fix),
    }).catch(() => undefined);
  }, [tripId, userId, fix, everyMs]);
}

export function useMessages(tripId: string | undefined, onNew?: (m: TripMessage) => void) {
  const [messages, setMessages] = useState<TripMessage[]>([]);
  const cb = useRef(onNew);
  cb.current = onNew;

  useEffect(() => {
    if (!tripId) {
      setMessages([]);
      return;
    }
    setMessages([]);
    let alive = true;
    const map = (r: ApiMessage): TripMessage => ({
      id: r.id,
      userId: r.user_id,
      kind: r.kind as TripMessage["kind"],
      body: r.body,
      at: new Date(r.created_at).getTime(),
    });

    apiFetch<ApiMessage[]>(`/api/trips/${encodeURIComponent(tripId)}/messages`)
      .then((data) => {
        if (alive) setMessages(data.map(map));
      })
      .catch(() => undefined);

    const unsubRoom = subscribeTripRoom(tripId);
    const sock = getSocket();
    const onMsg = (row: ApiMessage & { trip_id?: string }) => {
      if (row.trip_id && row.trip_id !== tripId) return;
      const m = map(row);
      setMessages((ms) => (ms.some((x) => x.id === m.id) ? ms : [...ms, m]));
      cb.current?.(m);
    };
    sock.on("message:new", onMsg);

    return () => {
      alive = false;
      sock.off("message:new", onMsg);
      unsubRoom();
    };
  }, [tripId]);

  return messages;
}

const chatRateLimitBuffer: number[] = [];
let lastQuickAlertTime = 0;

export async function sendMessage(
  tripId: string,
  _userId: string,
  kind: TripMessage["kind"],
  rawBody: string,
) {
  const now = Date.now();
  const cleanBody = rawBody
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, 500);
  if (!cleanBody) return;

  if (kind === "quick") {
    if (now - lastQuickAlertTime < 5000) {
      throw new Error("Quick alert rate limit: please wait 5 seconds.");
    }
    lastQuickAlertTime = now;
  } else if (kind === "chat") {
    while (chatRateLimitBuffer.length > 0 && now - chatRateLimitBuffer[0]! > 10000) {
      chatRateLimitBuffer.shift();
    }
    if (chatRateLimitBuffer.length >= 10) {
      throw new Error("Chat message rate limit: please slow down.");
    }
    chatRateLimitBuffer.push(now);
  }

  await apiFetch(`/api/trips/${encodeURIComponent(tripId)}/messages`, {
    method: "POST",
    body: JSON.stringify({ kind, body: cleanBody }),
  });
}
