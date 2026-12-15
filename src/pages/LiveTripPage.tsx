import { QRCodeSVG } from "qrcode.react";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { BottomSheet, type SheetSnap } from "@/components/BottomSheet";
import { ChatPanel } from "@/components/ChatPanel";
import {
  ConvoyMap,
  type AlternativeCallout,
  type AlternativePath,
  type CameraMode,
  type MapPoi,
  type QualityPref,
  type SosMarker,
  type VehicleMarker,
} from "@/components/ConvoyMap";
import { ConvoyRail, type RailVehicle } from "@/components/ConvoyRail";
import { Layout } from "@/components/Layout";
import { NotificationBell } from "@/components/NotificationCenter";
import { IncomingAlertBanner, QuickAlertsRow } from "@/components/QuickAlerts";
import { SosButton, SosOverlay, SosPinnedBanner } from "@/components/SosControls";
import { StopsPanel } from "@/components/StopsPanel";
import {
  Button,
  Card,
  Icon,
  LoadingScreen,
  Modal,
  RequireAuth,
  Toast,
  VEHICLE_HEX,
  VehicleChip,
  type ConvoyStatus,
} from "@/components/UI";
import { apiFetch, getPublicWebBase } from "@/lib/api";
import { DEFAULT_AVATAR, type AvatarId } from "@/lib/avatars";
import { findConvoyMergePlan } from "@/lib/convoy";
import { projectAlongKm, stepTurfDemo, useWakeLock } from "@/lib/demo-nav";
import { matchOfflinePlaces, searchPlaces, useRoutes, type LngLat, type Place } from "@/lib/geo";
import { lazyRetry } from "@/lib/lazy-retry";
import {
  hapticTap,
  nativeShare,
  setNativeKeepAwake,
  startNativeConvoyService,
  stopNativeConvoyService,
  syncNativeStatusBar,
} from "@/lib/native";
import { fetchGuidance, formatDistance, haversineM } from "@/lib/nav";
import {
  NavigationEngine,
  type NavInputLeg,
  type NavRouteInput,
  type NavState,
} from "@/lib/navigation";
import { CATEGORIES, searchNearby, type NearbyPlace, type PlaceCategory } from "@/lib/places";
import { formatSosPacket, parseSosCoords } from "@/lib/sos";
import { soundFx } from "@/lib/sound";
import {
  buildTrafficFeatures,
  evaluateAlternatives,
  extractCoords,
  type TrafficOverlayMode,
  type TrafficSpan,
} from "@/lib/traffic";
import { tripStore, useTrip, type VehicleColor } from "@/lib/trip-store";
import {
  confirmStopRemote,
  createStopRemote,
  dismissStopRemote,
  emitAvatarChange,
  endTripRemote,
  leaveTripRemote,
  removeMemberRemote,
  sendMessage,
  setMemberApproval,
  suggestStopsRemote,
  updateTripRemote,
  useMembers,
  useMembersState,
  useMessages,
  usePositions,
  usePublishPosition,
  useRestoreTrip,
  useStops,
  useTripStatus,
  type Member,
} from "@/lib/trip-sync";
import { bearingDeg, useGeolocation } from "@/lib/use-geolocation";
import { cn } from "@/lib/utils";
import {
  VOICE_LANG_OPTIONS,
  cycleVoiceLang,
  formatIncomingSpeech,
  getVoiceLang,
  isAutoSpeakMessages,
  isVoiceMuted,
  setAutoSpeakMessages,
  setVoiceLang,
  speak,
  toggleVoiceMuted,
  unlockVoice,
  type VoiceLangMode,
} from "@/lib/voice";
import { useNotificationStore } from "@/store/notificationStore";
import { useTripStore } from "@/store/tripStore";

const QrScannerModal = lazyRetry(
  () => import("@/components/QrScannerModal").then((m) => ({ default: m.QrScannerModal })),
  "qr-scanner-trip",
);

const AvatarPicker = lazyRetry(
  () => import("@/components/AvatarPicker").then((m) => ({ default: m.AvatarPicker })),
  "avatar-picker-trip",
);

function routeTangentHeading(coords: LngLat[], lng: number, lat: number): number | null {
  if (coords.length < 2) return null;
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < coords.length; i += 1) {
    const pt = coords[i]!;
    const dx = pt[0] - lng;
    const dy = pt[1] - lat;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDist) {
      bestDist = d2;
      bestIdx = i;
    }
  }
  const a = bestIdx < coords.length - 1 ? coords[bestIdx]! : coords[bestIdx - 1]!;
  const b = bestIdx < coords.length - 1 ? coords[bestIdx + 1]! : coords[bestIdx]!;
  return Math.round(bearingDeg(a[0], a[1], b[0], b[1]));
}

type GeoRoutePayload = {
  geometry: LngLat[] | { type?: string; coordinates?: number[][] };
  distanceKm: number;
  durationMin: number;
  hasTolls?: boolean;
  traffic?: TrafficSpan[];
  legs?: NavInputLeg[];
};

function fmtTimeRemaining(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`;
}

function fmtArrivalClock(eta: Date): string {
  return eta.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function LiveTripPage() {
  return <RequireAuth>{(session) => <LiveTripGate uid={session.user.id} />}</RequireAuth>;
}

function LiveTripGate({ uid }: { uid: string }) {
  const { tripId: paramTripId } = useParams();
  const restoring = useRestoreTrip(true, paramTripId);
  const trip = useTrip((s) => s.trip);
  const effectiveTripId =
    paramTripId && trip?.id === paramTripId ? trip.id : paramTripId ? undefined : trip?.id;
  const { members, loading: membersLoading } = useMembersState(effectiveTripId ?? trip?.id);
  const routes = useRoutes(trip?.id);
  const mine = members.find((m) => m.userId === uid);
  const isHost = trip?.hostId === uid;

  if (restoring || (Boolean(trip?.id) && !isHost && membersLoading && !mine)) {
    return <LoadingScreen message="Reconnecting to convoy..." />;
  }

  if (!trip?.id || (paramTripId && trip.id !== paramTripId) || (!mine && !isHost)) {
    return (
      <Layout title="Live Convoy" back="/">
        <Card className="p-6 text-center space-y-4">
          <Icon name="location_off" className="text-[48px] text-on-surface-muted mx-auto block" />
          <h2 className="text-[22px] font-medium">No active convoy</h2>
          <p className="text-[14px] text-on-surface-muted">
            Create or join a convoy before opening live navigation.
          </p>
          <div className="flex justify-center gap-3">
            <Link to="/create">
              <Button>Start Convoy</Button>
            </Link>
            <Link to="/">
              <Button variant="tonal">Home</Button>
            </Link>
          </div>
        </Card>
      </Layout>
    );
  }

  if (!isHost && mine && !mine.approved) {
    return (
      <Layout title="Waiting for Host" back="/">
        <Card className="p-6 text-center space-y-4">
          <Icon name="hourglass_top" className="text-[48px] text-primary mx-auto block" />
          <h2 className="text-[22px] font-medium">Waiting for host approval</h2>
          <p className="text-[14px] text-on-surface-muted">
            The convoy host must approve your vehicle before you can access the live route and
            drivers.
          </p>
          <div className="flex justify-center gap-3">
            <Link to={`/lobby/${trip.id}`}>
              <Button>Open Lobby</Button>
            </Link>
          </div>
        </Card>
      </Layout>
    );
  }

  if (routes.length === 0) {
    return <LoadingScreen message="Loading convoy route..." />;
  }

  const meState = tripStore.get().me;
  const fallbackMe: Member = mine ?? {
    userId: uid,
    letter: "A",
    displayName: meState.displayName || "Host",
    vehicleLabel: meState.vehicleLabel || "Lead Car",
    vehicleType: meState.vehicleType,
    color: meState.color,
    avatar: meState.avatar ?? {
      id: DEFAULT_AVATAR.avatarId,
      colour: VEHICLE_HEX[meState.color] ?? DEFAULT_AVATAR.colour,
    },
    role: "driver",
    ready: true,
    approved: true,
  };

  return (
    <LiveTrip
      key={trip.id}
      uid={uid}
      members={members.length ? members : [fallbackMe]}
      mine={fallbackMe}
    />
  );
}

function LiveTrip({ uid, members, mine }: { uid: string; members: Member[]; mine: Member }) {
  const trip = useTrip((s) => s.trip)!;
  const routes = useRoutes(trip.id);
  const navigate = useNavigate();
  const isHost = trip.hostId === uid;
  const baseRoute = routes[trip.routeIndex] ?? routes[0]!;
  const thresholdKm = trip.thresholdKm;

  const mode = useTripStore((s) => s.mode);
  const setMode = useTripStore((s) => s.setMode);
  const demoSpeedKmh = useTripStore((s) => s.demoSpeedKmh);
  const setDemoSpeedKmh = useTripStore((s) => s.setDemoSpeedKmh);
  const connState = useTripStore((s) => s.connectionState);
  const setStoreSummary = useTripStore((s) => s.setSummary);
  const setActiveStatus = useTripStore((s) => s.setActiveStatus);
  const clearActive = useTripStore((s) => s.clearActive);

  useWakeLock(true);

  useEffect(() => {
    void setNativeKeepAwake(true);
    void startNativeConvoyService(trip.name);
    return () => {
      void setNativeKeepAwake(false);
      void stopNativeConvoyService();
    };
  }, [trip.name]);

  const [snap, setSnap] = useState<SheetSnap>("peek");
  const [tab, setTab] = useState<"convoy" | "chat" | "stops">("convoy");
  const [camera, setCamera] = useState<CameraMode>("follow");
  const [recenterKey, setRecenterKey] = useState(0);
  const [qualityPref, setQualityPref] = useState<QualityPref>(() => {
    try {
      const saved = localStorage.getItem("tripmode.3dQuality");
      if (saved === "auto" || saved === "on" || saved === "off") return saved;
    } catch {
      // ignore storage errors
    }
    return "auto";
  });
  const [voiceMuted, setVoiceMutedState] = useState<boolean>(() => isVoiceMuted());
  const [autoSpeakMessages, setAutoSpeakState] = useState<boolean>(() => isAutoSpeakMessages());
  const [voiceLang, setVoiceLangState] = useState<VoiceLangMode>(() => getVoiceLang());
  const voiceMutedRef = useRef(voiceMuted);
  voiceMutedRef.current = voiceMuted;
  const autoSpeakRef = useRef(autoSpeakMessages);
  autoSpeakRef.current = autoSpeakMessages;
  const voiceLangRef = useRef(voiceLang);
  voiceLangRef.current = voiceLang;

  const [menuOpen, setMenuOpen] = useState(false);
  const [demoToolsOpen, setDemoToolsOpen] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [routeSearchOpen, setRouteSearchOpen] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [endConfirmOpen, setEndConfirmOpen] = useState(false);
  const [isRerouting, setIsRerouting] = useState(false);
  const [mergingToConvoy, setMergingToConvoy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [incomingBanner, setIncomingBanner] = useState<{
    sender: string;
    color: VehicleColor;
    text: string;
    autoSpoken?: boolean;
  } | null>(null);
  const [activeSos, setActiveSos] = useState<{
    senderName: string;
    body: string;
    coords: { lat: number; lng: number } | null;
  } | null>(null);
  const [pinnedSos, setPinnedSos] = useState<{
    senderName: string;
    body: string;
    coords: { lat: number; lng: number } | null;
  } | null>(null);
  const [diversionTarget, setDiversionTarget] = useState<{
    label: string;
    isSos?: boolean;
    viaStop?: boolean;
    coord?: LngLat;
  } | null>(null);
  const [focusTarget, setFocusTarget] = useState<{
    lng: number;
    lat: number;
    key: number;
  } | null>(null);
  const [unreadChat, setUnreadChat] = useState(0);

  const [activeCategory, setActiveCategory] = useState<PlaceCategory | null>(null);
  const [nearbyPois, setNearbyPois] = useState<NearbyPlace[]>([]);
  const [poiLoading, setPoiLoading] = useState(false);
  const [selectedPoi, setSelectedPoi] = useState<NearbyPlace | null>(null);
  const [placeQuery, setPlaceQuery] = useState("");
  const [placeHits, setPlaceHits] = useState<Place[]>([]);
  const [placeSearching, setPlaceSearching] = useState(false);

  const [trafficMode, setTrafficMode] = useState<TrafficOverlayMode>("full");
  const [simulatedJam, setSimulatedJam] = useState(false);
  const [routeFitTrigger, setRouteFitTrigger] = useState(0);
  const [dismissedSwitchIdx, setDismissedSwitchIdx] = useState<number | null>(null);
  const [jamLocations, setJamLocations] = useState<Array<{ lng: number; lat: number }>>([]);

  const [activeCoords, setActiveCoords] = useState<LngLat[]>(baseRoute.coords);
  const [activeSpans, setActiveSpans] = useState<TrafficSpan[] | undefined>(undefined);
  const [altRoutes, setAltRoutes] = useState<GeoRoutePayload[]>([]);
  const [selectedAltIdx, setSelectedAltIdx] = useState(0);
  const [navState, setNavState] = useState<NavState | null>(null);

  const navEngineRef = useRef<NavigationEngine | null>(null);
  const baseGuidanceRef = useRef<{ coords: LngLat[]; input: NavRouteInput } | null>(null);
  const lastRerouteAtRef = useRef(0);
  const initialGpsRouteRef = useRef(false);
  const startTimeRef = useRef(Date.now());
  const longestGapKmRef = useRef(0);
  const audioUnlockedRef = useRef(false);

  const [demoState, setDemoState] = useState(() => ({
    alongKm: 0,
    lng: baseRoute.coords[0]?.[0] ?? 75.7873,
    lat: baseRoute.coords[0]?.[1] ?? 26.9124,
    heading: 0,
  }));

  const totalKm = useMemo(() => Math.max(1, baseRoute.km), [baseRoute.km]);

  // Keep activeCoords aligned if route corridor updates before reroute
  useEffect(() => {
    setActiveCoords(baseRoute.coords);
    if (!navEngineRef.current) {
      navEngineRef.current = new NavigationEngine({
        geometry: baseRoute.coords,
        distanceKm: baseRoute.km,
        destinationName: trip.destination,
      });
    }
  }, [baseRoute.coords, baseRoute.km, trip.destination]);

  // Fetch detailed TBT steps + alternative routes on mount (backend /api/geo/route -> OSRM fallback)
  useEffect(() => {
    const start = baseRoute.coords[0];
    const end = baseRoute.coords[baseRoute.coords.length - 1];
    if (!start || !end) return;

    let cancelled = false;
    const wps = (trip.waypoints ?? []).map((w) => [w.lng, w.lat] as LngLat);

    const loadDetailedGuidance = async () => {
      const qs = new URLSearchParams();
      if (wps.length > 0) {
        qs.set("waypoints", [start, ...wps, end].map((p) => `${p[0]},${p[1]}`).join(";"));
      } else {
        qs.set("from", `${start[0]},${start[1]}`);
        qs.set("to", `${end[0]},${end[1]}`);
      }

      // Race backend geo proxy & direct OSRM guidance so the route path appears as fast as possible
      const backendPromise = apiFetch<GeoRoutePayload[]>(`/api/geo/route?${qs}`).then((list) => {
        const firstCoords = extractCoords(list?.[0]?.geometry);
        if (!Array.isArray(list) || list.length === 0 || firstCoords.length < 2) {
          throw new Error("Empty route list");
        }
        return { kind: "backend" as const, list, firstCoords };
      });

      const directPromise = fetchGuidance(start, end, wps).then((g) => {
        if (g.geometry.length < 2) throw new Error("Empty guidance geometry");
        return { kind: "direct" as const, g };
      });

      try {
        const winner = await Promise.any([backendPromise, directPromise]);
        if (cancelled) return;
        if (winner.kind === "backend") {
          // Align to the exact road corridor selected by the convoy host
          const midTarget = baseRoute.coords[Math.floor(baseRoute.coords.length / 2)];
          let matchedIdx = 0;
          if (midTarget && winner.list.length > 1) {
            let bestDist = Infinity;
            winner.list.forEach((item, idx) => {
              const c = extractCoords(item.geometry);
              const cMid = c[Math.floor(c.length / 2)];
              if (cMid) {
                const d = haversineM(midTarget, cMid);
                if (d < bestDist) {
                  bestDist = d;
                  matchedIdx = idx;
                }
              }
            });
          }
          const picked = winner.list[matchedIdx] ?? winner.list[0]!;
          const pickedCoords = extractCoords(picked.geometry);
          const engineInput: NavRouteInput = {
            ...picked,
            geometry: pickedCoords,
            destinationName: trip.destination,
          };
          baseGuidanceRef.current = { coords: pickedCoords, input: engineInput };
          setAltRoutes(winner.list);
          setSelectedAltIdx(matchedIdx);
          setActiveCoords(pickedCoords);
          setActiveSpans(picked.traffic);
          navEngineRef.current = new NavigationEngine(engineInput);
        } else {
          const engineInput: NavRouteInput = {
            geometry: winner.g.geometry,
            distanceM: winner.g.distanceM,
            durationS: winner.g.durationS,
            legs: winner.g.legs,
            destinationName: trip.destination,
          };
          baseGuidanceRef.current = { coords: winner.g.geometry, input: engineInput };
          setActiveCoords(winner.g.geometry);
          setActiveSpans(undefined);
          navEngineRef.current = new NavigationEngine(engineInput);
          // Still hydrate traffic/alternatives from backend if it finishes shortly after
          void backendPromise
            .then((b) => {
              if (cancelled) return;
              setAltRoutes(b.list);
              setActiveSpans(b.list[0]!.traffic);
            })
            .catch(() => undefined);
        }
      } catch {
        // Keep base route engine if offline
      }
    };

    void loadDetailedGuidance();
    return () => {
      cancelled = true;
    };
  }, [baseRoute.coords, trip.destination, trip.waypoints]);

  // Unlock sound effects and Web Speech API on first tap
  useEffect(() => {
    const unlock = () => {
      if (audioUnlockedRef.current) return;
      audioUnlockedRef.current = true;
      soundFx.navChime();
      unlockVoice();
    };
    window.addEventListener("pointerdown", unlock, { once: true });
    return () => window.removeEventListener("pointerdown", unlock);
  }, []);

  // Real GPS watcher
  const gps = useGeolocation();
  const requestGps = gps.request;
  const stopGps = gps.stop;
  useEffect(() => {
    if (mode !== "gps") return;
    requestGps();
    return () => stopGps();
  }, [mode, requestGps, stopGps]);

  // @turf/along Demo simulator
  useEffect(() => {
    if (mode !== "demo") return;
    const id = setInterval(() => {
      setDemoState((prev) => {
        const noise = 1 + (Math.random() - 0.5) * 0.1;
        const next = stepTurfDemo(activeCoords, prev.alongKm, demoSpeedKmh * noise, 2);
        return { alongKm: next.alongKm, lng: next.lng, lat: next.lat, heading: next.heading };
      });
    }, 2000);
    return () => clearInterval(id);
  }, [mode, activeCoords, demoSpeedKmh]);

  const activeFix = useMemo(() => {
    if (mode === "demo") {
      return {
        lng: demoState.lng,
        lat: demoState.lat,
        speedMs: demoSpeedKmh / 3.6,
        heading: demoState.heading,
        accuracyM: 8,
      };
    }
    const candidate = gps.fix ?? (gps.rawFix && gps.rawFix.accuracyM <= 5000 ? gps.rawFix : null);
    if (!candidate) return null;
    const effectiveHeading =
      candidate.heading ?? ((candidate.speedMs ?? 0) < 1 ? gps.compassHeading : null);
    return {
      ...candidate,
      heading: effectiveHeading,
      accuracyM: Math.min(5000, Math.max(1, Math.round(candidate.accuracyM))),
    };
  }, [mode, demoState, demoSpeedKmh, gps.fix, gps.rawFix, gps.compassHeading]);

  // Merge off-corridor / joining devices smoothly onto the shared convoy road
  const triggerReroute = useCallback(
    async (origin: LngLat, force = false, silent = false) => {
      const dest = baseRoute.coords[baseRoute.coords.length - 1];
      if (!dest) return;
      const now = Date.now();
      if (!force && now - lastRerouteAtRef.current < 30_000) return;
      lastRerouteAtRef.current = now;
      setIsRerouting(true);
      try {
        const mergePlan = findConvoyMergePlan(baseRoute.coords, origin, 350);
        const shouldMergeOntoConvoy =
          Boolean(mergePlan) && !mergePlan!.nearDestination && mergePlan!.distToCorridorM > 120;
        const routeTarget = shouldMergeOntoConvoy ? mergePlan!.mergeCoord : dest;

        const buildMergedPayload = (
          approachCoords: LngLat[],
          approachDistM: number,
          approachDurS: number,
          approachLegs?: NavInputLeg[],
        ): { coords: LngLat[]; input: NavRouteInput } => {
          if (!shouldMergeOntoConvoy || !mergePlan) {
            return {
              coords: approachCoords,
              input: {
                geometry: approachCoords,
                distanceM: approachDistM,
                durationS: approachDurS,
                legs: approachLegs,
                destinationName: trip.destination,
              },
            };
          }
          const tail = mergePlan.tailCoords;
          let tailDistM = 0;
          for (let i = 1; i < tail.length; i++) {
            tailDistM += haversineM(tail[i - 1]!, tail[i]!);
          }
          const tailDurS = Math.round(tailDistM / 13.5);
          const mergedCoords = [...approachCoords, ...tail.slice(1)];
          const tailLeg: NavInputLeg = {
            distanceM: tailDistM,
            durationS: tailDurS,
            summary: trip.name,
            steps: [
              {
                instruction: `Continue on convoy road to ${trip.destination}`,
                distanceM: tailDistM,
                durationS: tailDurS,
                location: mergePlan.mergeCoord,
                type: "continue",
              },
            ],
          };
          return {
            coords: mergedCoords,
            input: {
              geometry: mergedCoords,
              distanceM: approachDistM + tailDistM,
              durationS: approachDurS + tailDurS,
              legs: [...(approachLegs ?? []), tailLeg],
              destinationName: trip.destination,
            },
          };
        };

        try {
          const qs = new URLSearchParams({
            from: `${origin[0]},${origin[1]}`,
            to: `${routeTarget[0]},${routeTarget[1]}`,
          });
          const altList = await apiFetch<GeoRoutePayload[]>(`/api/geo/route?${qs}`).catch(() => []);
          const firstAlt = altList?.[0];
          const firstAltCoords = extractCoords(firstAlt?.geometry);
          if (firstAlt && firstAltCoords.length > 1) {
            const merged = buildMergedPayload(
              firstAltCoords,
              firstAlt.distanceKm * 1000,
              firstAlt.durationMin * 60,
              firstAlt.legs,
            );
            setActiveCoords(merged.coords);
            setActiveSpans(shouldMergeOntoConvoy ? undefined : firstAlt.traffic);
            setMergingToConvoy(shouldMergeOntoConvoy);
            if (!shouldMergeOntoConvoy) setAltRoutes(altList);
            navEngineRef.current = new NavigationEngine(merged.input);
            if (mode === "demo") {
              setDemoState((prev) => ({ ...prev, alongKm: 0 }));
            }
            if (!silent) {
              speak(
                shouldMergeOntoConvoy ? "Merging onto shared convoy road" : "Route updated",
                "maneuver",
              );
              setToast(
                shouldMergeOntoConvoy
                  ? "Merging onto the shared convoy road"
                  : "Updated route from your current location",
              );
            }
            return;
          }
        } catch {
          // Fallback to OSRM direct client guidance
        }

        try {
          const g = await fetchGuidance(origin, routeTarget);
          if (g.geometry.length > 1) {
            const merged = buildMergedPayload(g.geometry, g.distanceM, g.durationS, g.legs);
            setActiveCoords(merged.coords);
            setActiveSpans(undefined);
            setMergingToConvoy(shouldMergeOntoConvoy);
            navEngineRef.current = new NavigationEngine(merged.input);
            if (mode === "demo") {
              setDemoState((prev) => ({ ...prev, alongKm: 0 }));
            }
            if (!silent) {
              speak(
                shouldMergeOntoConvoy ? "Merging onto shared convoy road" : "Route updated",
                "maneuver",
              );
              setToast(
                shouldMergeOntoConvoy
                  ? "Merging onto the shared convoy road"
                  : "Rerouted cleanly from your current location",
              );
            }
            return;
          }
        } catch {
          if (shouldMergeOntoConvoy && mergePlan) {
            const offlineMerged = [origin, ...mergePlan.tailCoords];
            setActiveCoords(offlineMerged);
            setMergingToConvoy(true);
            navEngineRef.current = new NavigationEngine({
              geometry: offlineMerged,
              destinationName: trip.destination,
            });
          } else {
            setToast("Could not reroute right now, keeping agreed route");
          }
        }
      } finally {
        setIsRerouting(false);
      }
    },
    [baseRoute.coords, mode, trip.destination, trip.name],
  );

  // Feed active GPS/demo fix into NavigationEngine
  useEffect(() => {
    if (!activeFix || !navEngineRef.current) return;
    const next = navEngineRef.current.update({
      lng: activeFix.lng,
      lat: activeFix.lat,
      speedMs: activeFix.speedMs,
      heading: activeFix.heading,
    });
    setNavState(next);

    if (next.voicePrompt) {
      speak(next.voicePrompt.text, next.voicePrompt.priority);
    }

    // Once a merging vehicle joins within 80m of the shared convoy corridor, lock onto base guidance
    if (mergingToConvoy) {
      const mergeCheck = findConvoyMergePlan(baseRoute.coords, [activeFix.lng, activeFix.lat], 0);
      if (mergeCheck && mergeCheck.distToCorridorM <= 80) {
        setMergingToConvoy(false);
        const restored = baseGuidanceRef.current;
        if (restored) {
          setActiveCoords(restored.coords);
          navEngineRef.current = new NavigationEngine(restored.input);
        } else {
          setActiveCoords(baseRoute.coords);
        }
        setToast("Joined shared convoy road");
      }
    }

    // When live GPS lock starts away from route corridor (> 120 m), merge onto shared convoy road
    if (
      mode === "gps" &&
      !initialGpsRouteRef.current &&
      next.snappedFix.offsetM > 120 &&
      !isRerouting
    ) {
      initialGpsRouteRef.current = true;
      void triggerReroute([activeFix.lng, activeFix.lat], true, true);
      return;
    }

    if (next.offRoute && !isRerouting) {
      void triggerReroute([activeFix.lng, activeFix.lat], false);
    }
  }, [activeFix, baseRoute.coords, isRerouting, mergingToConvoy, mode, triggerReroute]);

  usePublishPosition(trip.id, uid, activeFix, 2000);

  const positions = usePositions(trip.id);
  const stops = useStops(trip.id, (stop) => {
    if (stop.status === "dismissed") return;
    useNotificationStore.getState().notify({
      category: "stop",
      priority: "normal",
      title:
        stop.status === "confirmed"
          ? `Pitstop added: ${stop.name}`
          : `Pitstop suggested: ${stop.name}`,
      body: stop.reason || "Check the Stops tab on your convoy sheet.",
      dedupId: `stop:${stop.id}`,
      actionUrl: "/trip",
    });
  });
  const tripStatus = useTripStatus(trip.id, (newHostId, hostName) => {
    const label =
      newHostId === uid
        ? "You are now the convoy host"
        : `${hostName || "Next member"} is now the host`;
    setToast(label);
    useNotificationStore.getState().notify({
      category: "convoy",
      priority: "high",
      title: "Host updated",
      body: label,
      actionUrl: "/trip",
      skipToast: true,
    });
  });

  // Compute alongKm, gap to leader, semantic ConvoyStatus, and 3D avatar props
  const { railVehicles, mapVehicles } = useMemo(() => {
    const approved = members.filter((m) => m.approved);
    const now = Date.now();
    const destCoord = activeCoords[activeCoords.length - 1];

    const base = approved.map((m) => {
      const pos = positions[m.userId];
      const hasFix = m.userId === uid ? Boolean(activeFix || pos) : Boolean(pos);
      let lng =
        m.userId === uid && activeFix ? activeFix.lng : (pos?.lng ?? activeCoords[0]?.[0] ?? 75.78);
      let lat =
        m.userId === uid && activeFix ? activeFix.lat : (pos?.lat ?? activeCoords[0]?.[1] ?? 26.91);
      let heading =
        m.userId === uid && activeFix
          ? (activeFix.heading ?? pos?.heading ?? null)
          : (pos?.heading ?? null);

      // Apply light route-snapped display position for smooth road hugging on my vehicle
      if (m.userId === uid && navState?.snappedFix.snapped) {
        lng = navState.snappedFix.lng;
        lat = navState.snappedFix.lat;
        heading = heading ?? navState.snappedFix.heading ?? null;
      }
      if (heading === null) {
        heading = routeTangentHeading(activeCoords, lng, lat);
      }

      const alongKm = hasFix ? projectAlongKm(activeCoords, [lng, lat]) : 0;
      const speedKmh =
        m.userId === uid && activeFix?.speedMs != null
          ? Math.round(activeFix.speedMs * 3.6)
          : pos?.speedMs != null
            ? Math.round(pos.speedMs * 3.6)
            : 0;
      const online = hasFix ? (pos ? now - pos.at <= 60_000 : true) : false;
      const distToDestM = hasFix && destCoord ? haversineM([lng, lat], destCoord) : 9999;

      return { m, lng, lat, heading, alongKm, speedKmh, online, hasFix, distToDestM };
    });

    const maxAlong = Math.max(0, ...base.map((b) => b.alongKm));
    const leaderId = base.reduce(
      (best, cur) => (cur.alongKm >= best.alongKm ? cur : best),
      base[0]!,
    )?.m.userId;

    const rail: RailVehicle[] = [];
    const markers: VehicleMarker[] = [];

    for (const b of base) {
      const gapKm = Math.max(0, maxAlong - b.alongKm);
      if (gapKm > longestGapKmRef.current) longestGapKmRef.current = gapKm;

      let status: ConvoyStatus = "In formation";
      if (!b.online) status = "Offline";
      else if (b.distToDestM <= 300) status = "Arrived";
      else if (b.m.userId === leaderId) status = "Leading";
      else if (gapKm > thresholdKm) status = "Separated";
      else if (gapKm > thresholdKm * 0.5) status = "Drifting";

      const avatarId = b.m.avatar?.id ?? DEFAULT_AVATAR.avatarId;
      const avatarColour = b.m.avatar?.colour ?? VEHICLE_HEX[b.m.color] ?? DEFAULT_AVATAR.colour;

      rail.push({
        userId: b.m.userId,
        letter: b.m.letter,
        name: b.m.displayName,
        vehicleLabel: b.m.vehicleLabel,
        color: b.m.color,
        vehicleType: b.m.vehicleType,
        alongKm: b.alongKm,
        gapM: gapKm * 1000,
        speedKmh: b.speedKmh,
        status,
        isMe: b.m.userId === uid,
      });

      if (b.hasFix) {
        const gapText =
          b.m.userId === leaderId ? "Leader" : gapKm > 0.05 ? `${gapKm.toFixed(1)} km` : "";
        markers.push({
          id: b.m.userId,
          lat: b.lat,
          lng: b.lng,
          heading: b.heading,
          speedKmh: b.speedKmh,
          color: b.m.color,
          vehicleType: b.m.vehicleType,
          avatarId,
          avatarColour,
          gapText,
          status,
          label: b.m.displayName,
          vehicleLabel: b.m.vehicleLabel,
          isMe: b.m.userId === uid,
          accuracyM: 15,
          online: b.online,
        });
      }
    }

    return { railVehicles: rail, mapVehicles: markers };
  }, [activeCoords, activeFix, members, navState, positions, thresholdKm, uid]);

  const mapStops = useMemo(
    () =>
      stops
        .filter((s) => s.status === "confirmed" && s.lng !== null && s.lat !== null)
        .map((s) => ({ id: s.id, name: s.name, lng: s.lng!, lat: s.lat! })),
    [stops],
  );

  const alternativeGeometries = useMemo<AlternativePath[]>(
    () =>
      altRoutes
        .map((r, index) => ({ index, coords: extractCoords(r.geometry) }))
        .filter((item) => item.index !== selectedAltIdx && item.coords.length >= 2),
    [altRoutes, selectedAltIdx],
  );

  const { callouts: alternativeCallouts, recommendedSwitch } = useMemo(() => {
    const parsed = altRoutes.map((r) => ({
      durationMin: r.durationMin,
      ...(typeof r.hasTolls === "boolean" ? { hasTolls: r.hasTolls } : {}),
      coords: extractCoords(r.geometry),
    }));
    const jamDelay = simulatedJam || jamLocations.length > 0 ? 7 : 0;
    const res = evaluateAlternatives(parsed, selectedAltIdx, jamDelay);
    const callouts: AlternativeCallout[] = res.callouts.map((c) => ({
      index: c.index,
      label: c.label,
      tone: c.tone,
      hasTolls: c.hasTolls,
      coord: c.coord,
    }));
    return { callouts, recommendedSwitch: res.recommendedSwitch };
  }, [altRoutes, selectedAltIdx, simulatedJam, jamLocations.length]);

  const trafficFeatures = useMemo(() => {
    const probes = [
      ...mapVehicles
        .filter((v) => v.online && (v.speedKmh ?? 0) > 0)
        .map((v) => ({ lng: v.lng, lat: v.lat, speedKmh: v.speedKmh ?? 0 })),
      ...jamLocations.map((j) => ({ lng: j.lng, lat: j.lat, speedKmh: 5, isJamReported: true })),
    ];
    return buildTrafficFeatures(activeCoords, activeSpans, probes, trafficMode, simulatedJam);
  }, [activeCoords, activeSpans, mapVehicles, jamLocations, trafficMode, simulatedJam]);

  // Sync open-chat state + emit smart convoy separation & new-pitstop notifications
  useEffect(() => {
    const store = useNotificationStore.getState();
    store.setChatOpen(tab === "chat" && snap !== "peek");
    return () => store.setChatOpen(false);
  }, [tab, snap]);

  useEffect(() => {
    const store = useNotificationStore.getState();
    for (const v of railVehicles) {
      if (!v.isMe && v.status === "Separated") {
        const gapKm = (v.gapM / 1000).toFixed(1);
        store.notify({
          category: "convoy",
          priority: "high",
          title: `${v.name} fell behind convoy`,
          body: `${gapKm} km behind the leader.`,
          cooldownKey: `trip:sep:${v.userId}`,
          cooldownMs: 180_000,
          actionUrl: "/trip",
          color: v.color,
          speakText: `${v.name} has separated, ${gapKm} kilometers back`,
        });
      }
    }
  }, [railVehicles]);

  // Clear unread badge whenever chat tab becomes visible
  useEffect(() => {
    if (tab === "chat" && snap !== "peek") {
      setUnreadChat(0);
    }
  }, [tab, snap]);

  // Incoming alerts, chat, and SOS
  const messages = useMessages(trip.id, (msg) => {
    if (msg.userId === uid) return;
    const sender = members.find((m) => m.userId === msg.userId);
    const senderName = sender?.displayName ?? "Convoy";
    const notifier = useNotificationStore.getState();

    if (msg.kind === "sos") {
      notifier.notify({
        category: "sos",
        priority: "critical",
        title: `Emergency SOS from ${senderName}`,
        body: "Tap to view their location on the live convoy map.",
        tag: `sos-${trip.id}`,
        dedupId: `msg:${msg.id}`,
        actionUrl: "/trip",
        color: sender?.color ?? "v1",
        speakText: formatIncomingSpeech("sos", senderName, msg.body, voiceLangRef.current),
        skipToast: true,
      });
      const packet = {
        senderName,
        body: msg.body,
        coords: parseSosCoords(msg.body),
      };
      setActiveSos(packet);
      setPinnedSos(packet);
    } else if (msg.kind === "quick") {
      if (msg.body === "Hazard" || msg.body === "Slow down") {
        const senderPos = positions[msg.userId];
        if (senderPos) {
          setJamLocations((prev) => [
            ...prev.slice(-4),
            { lng: senderPos.lng, lat: senderPos.lat },
          ]);
        }
      }
      const shouldSpeak = autoSpeakRef.current && !voiceMutedRef.current;
      notifier.notify({
        category: "alert",
        priority: "high",
        title: senderName,
        body: msg.body,
        tag: `quick-${trip.id}`,
        dedupId: `msg:${msg.id}`,
        actionUrl: "/trip",
        color: sender?.color ?? "v1",
        speakText: shouldSpeak
          ? formatIncomingSpeech("quick", senderName, msg.body, voiceLangRef.current)
          : null,
        skipToast: true,
      });
      setIncomingBanner({
        sender: senderName,
        color: sender?.color ?? "v1",
        text: msg.body,
        autoSpoken: shouldSpeak,
      });
    } else if (msg.kind === "chat") {
      if (snap === "peek" || tab !== "chat") {
        setUnreadChat((c) => c + 1);
      }
      const shouldSpeak = autoSpeakRef.current && !voiceMutedRef.current;
      notifier.notify({
        category: "chat",
        priority: "low",
        title: senderName,
        body: msg.body,
        tag: `chat-${trip.id}`,
        dedupId: `msg:${msg.id}`,
        actionUrl: "/trip",
        color: sender?.color ?? "v1",
        speakText: shouldSpeak
          ? formatIncomingSpeech("chat", senderName, msg.body, voiceLangRef.current)
          : null,
        skipToast: true,
      });
      setIncomingBanner({
        sender: senderName,
        color: sender?.color ?? "v1",
        text: msg.body,
        autoSpoken: shouldSpeak,
      });
    }
  });

  useEffect(() => {
    if (!incomingBanner) return;
    const t = setTimeout(() => setIncomingBanner(null), 6000);
    return () => clearTimeout(t);
  }, [incomingBanner]);

  const finishAndGoSummary = useCallback(() => {
    const durationMin = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 60000));
    const summary = {
      distanceKm: baseRoute.km,
      durationMin,
      longestGapKm: Math.round(longestGapKmRef.current * 10) / 10,
      stops: stops.filter((s) => s.status === "confirmed").length,
      arrivals: railVehicles.map((v, i) => ({
        name: v.name,
        color: v.color,
        minutes: i === 0 ? 0 : i * 2,
      })),
    };
    useNotificationStore.getState().clearTripNotifications();
    tripStore.finish(summary);
    setStoreSummary(summary);
    setActiveStatus("ended");
    navigate("/summary");
  }, [baseRoute.km, navigate, railVehicles, setActiveStatus, setStoreSummary, stops]);

  useEffect(() => {
    if (tripStatus === "ended") finishAndGoSummary();
  }, [tripStatus, finishAndGoSummary]);

  const handleEndTrip = async () => {
    setEndConfirmOpen(false);
    if (trip.id) await endTripRemote(trip.id).catch(() => undefined);
    finishAndGoSummary();
  };

  const handleLeave = async () => {
    if (trip.id) await leaveTripRemote(trip.id, uid).catch(() => undefined);
    tripStore.leave();
    tripStore.setTrip(null);
    clearActive();
    navigate("/");
  };

  const sendQuickAlert = async (label: string) => {
    unlockVoice();
    try {
      await sendMessage(trip.id!, uid, "quick", label);
      setToast(`Sent "${label}" to all phones`);
      setReportOpen(false);
    } catch (e) {
      setToast(e instanceof Error ? e.message : "Alert rate limited");
    }
  };

  const handleToggleAutoSpeak = () => {
    unlockVoice();
    const next = !autoSpeakMessages;
    setAutoSpeakMessages(next);
    setAutoSpeakState(next);
    setToast(next ? "Auto-speak incoming messages ON" : "Auto-speak incoming messages OFF");
  };

  const handleChangeVoiceLang = (next: VoiceLangMode) => {
    unlockVoice();
    setVoiceLang(next);
    setVoiceLangState(next);
    const label = VOICE_LANG_OPTIONS.find((o) => o.value === next)?.label ?? next;
    setToast(`Speech language: ${label}`);
  };

  const handleCycleVoiceLang = () => {
    unlockVoice();
    const next = cycleVoiceLang();
    setVoiceLangState(next);
    const label = VOICE_LANG_OPTIONS.find((o) => o.value === next)?.label ?? next;
    setToast(`Speech language: ${label}`);
  };

  const triggerSos = async () => {
    const lng = activeFix?.lng ?? activeCoords[0]?.[0] ?? 75.7873;
    const lat = activeFix?.lat ?? activeCoords[0]?.[1] ?? 26.9124;
    const pkt = formatSosPacket({ lat, lng, driverName: mine.displayName, tripName: trip.name });
    await sendMessage(trip.id!, uid, "sos", pkt.body);
    setToast("Emergency SOS sent to convoy");
  };

  const simulateWrongTurn = () => {
    setMenuOpen(false);
    const curLng = activeFix?.lng ?? activeCoords[0]?.[0] ?? 75.7873;
    const curLat = activeFix?.lat ?? activeCoords[0]?.[1] ?? 26.9124;
    // Shift ~120 m off corridor
    const shifted: LngLat = [curLng + 0.0012, curLat + 0.0005];
    setMode("demo");
    setDemoState((prev) => ({
      ...prev,
      lng: shifted[0],
      lat: shifted[1],
      heading: 90,
    }));
    if (navEngineRef.current) {
      for (let i = 0; i < 3; i++) {
        navEngineRef.current.update({
          lng: shifted[0] + i * 0.0001,
          lat: shifted[1],
          speedMs: 12,
          heading: 90,
        });
      }
    }
    void triggerReroute(shifted, true);
  };

  const handleSelectAlternative = (altIdx: number) => {
    const picked = altRoutes[altIdx];
    const pickedCoords = extractCoords(picked?.geometry);
    if (!picked || pickedCoords.length < 2) return;
    setSelectedAltIdx(altIdx);
    setDismissedSwitchIdx(null);
    setSimulatedJam(false);
    setActiveCoords(pickedCoords);
    setActiveSpans(picked.traffic);
    navEngineRef.current = new NavigationEngine({
      ...picked,
      geometry: pickedCoords,
      destinationName: trip.destination,
    });
    if (mode === "demo") {
      setDemoState((prev) => ({ ...prev, alongKm: 0 }));
    }
    setMergingToConvoy(false);
    if (isHost && trip.id) {
      void updateTripRemote(trip.id, {
        route_index: 0,
        routes: [
          {
            name: "Shared convoy route",
            via: picked.hasTolls ? "Via toll road" : "Main road",
            distanceM: Math.round(picked.distanceKm * 1000),
            durationS: Math.round(picked.durationMin * 60),
            coords: pickedCoords,
          },
        ],
      }).catch(() => undefined);
    }
    setToast(
      isHost
        ? `Synced shared route across convoy (${picked.durationMin} min)`
        : `Switched route (${picked.durationMin} min)`,
    );
  };

  const cycleTrafficMode = () => {
    const next: TrafficOverlayMode =
      trafficMode === "full" ? "incidents" : trafficMode === "incidents" ? "off" : "full";
    setTrafficMode(next);
    const label =
      next === "full"
        ? "Full traffic colors (Green/Amber/Red)"
        : next === "incidents"
          ? "Slowdowns only (Amber/Red)"
          : "Traffic overlay off";
    setToast(label);
  };

  const toggleSimTraffic = () => {
    setMenuOpen(false);
    setSimulatedJam((prev) => {
      const next = !prev;
      setDismissedSwitchIdx(null);
      if (next) {
        if (trafficMode === "off") setTrafficMode("full");
        setToast("Simulated heavy red traffic jam ahead (+7 min)");
        speak("Heavy traffic ahead on route", "maneuver");
      } else {
        setToast("Cleared simulated traffic");
      }
      return next;
    });
  };

  const showAlternateRoutes = () => {
    setCamera("free");
    setRouteFitTrigger((k) => k + 1);
    setToast(
      alternativeCallouts.length > 0
        ? `Comparing ${alternativeCallouts.length + 1} routes and ETAs`
        : "Showing route overview",
    );
  };

  const cycleQuality = () => {
    const next: QualityPref = qualityPref === "auto" ? "on" : qualityPref === "on" ? "off" : "auto";
    setQualityPref(next);
    try {
      localStorage.setItem("tripmode.3dQuality", next);
    } catch {
      // ignore storage errors
    }
    const label = next === "auto" ? "Auto" : next === "on" ? "On" : "Off (2D)";
    setToast(`3D vehicles: ${label}`);
  };

  const handleToggleVoice = () => {
    const muted = toggleVoiceMuted();
    setVoiceMutedState(muted);
    setToast(muted ? "Voice guidance muted" : "Voice guidance active");
  };

  const handleAddQuickStop = async (label: string, overrideCoord?: LngLat | null) => {
    setRouteSearchOpen(false);
    const coord =
      overrideCoord ??
      (activeFix ? ([activeFix.lng, activeFix.lat] as LngLat) : (activeCoords[0] ?? null));
    try {
      await createStopRemote(trip.id!, label, coord);
      setToast(`Added stop suggestion: ${label}`);
    } catch {
      setToast("Could not add stop");
    }
  };

  /**
   * Route directly inside Trip Mode to a target coordinate:
   * - For stops (EV charger, petrol pump, searched place): 2-leg route
   *   `currentLocation -> stop -> originalDestination`.
   * - For SOS emergencies: direct `currentLocation -> SOS person`.
   */
  const navigateToInApp = useCallback(
    async (target: LngLat, label: string, isSos = false) => {
      const origin: LngLat = activeFix
        ? [activeFix.lng, activeFix.lat]
        : (activeCoords[0] ?? [75.7873, 26.9124]);
      const mainDest = baseRoute.coords[baseRoute.coords.length - 1];
      const isViaStop = !isSos && Boolean(mainDest) && haversineM(target, mainDest!) > 120;
      const finalDest = isViaStop && mainDest ? mainDest : target;
      const viaWaypoints = isViaStop ? [target] : [];

      setMergingToConvoy(false);
      setDiversionTarget({ label, isSos, viaStop: isViaStop, coord: target });
      setActiveSos(null);
      setRouteSearchOpen(false);
      setFocusTarget({ lng: target[0], lat: target[1], key: Date.now() });

      const qs = new URLSearchParams();
      if (isViaStop && mainDest) {
        qs.set("waypoints", [origin, target, mainDest].map((p) => `${p[0]},${p[1]}`).join(";"));
      } else {
        qs.set("from", `${origin[0]},${origin[1]}`);
        qs.set("to", `${target[0]},${target[1]}`);
      }

      const backendPromise = apiFetch<GeoRoutePayload[]>(`/api/geo/route?${qs}`).then((list) => {
        const picked = list?.[0];
        const pickedCoords = extractCoords(picked?.geometry);
        if (!picked || pickedCoords.length < 2) throw new Error("No backend route");
        return { kind: "backend" as const, picked, pickedCoords };
      });

      const directPromise = fetchGuidance(origin, finalDest, viaWaypoints).then((g) => {
        if (g.geometry.length < 2) throw new Error("No OSRM guidance");
        return { kind: "direct" as const, g };
      });

      const destLabel = isViaStop ? trip.destination : label;
      const spokenMsg = isViaStop
        ? `Routing via ${label} to ${trip.destination}`
        : `Navigating to ${label}`;
      const toastMsg = isViaStop
        ? `Stop added: ${label} → ${trip.destination}`
        : `Navigating inside app to ${label}`;

      try {
        const winner = await Promise.any([backendPromise, directPromise]);
        if (winner.kind === "backend") {
          setActiveCoords(winner.pickedCoords);
          setActiveSpans(winner.picked.traffic);
          navEngineRef.current = new NavigationEngine({
            ...winner.picked,
            geometry: winner.pickedCoords,
            destinationName: destLabel,
          });
        } else {
          setActiveCoords(winner.g.geometry);
          setActiveSpans(undefined);
          navEngineRef.current = new NavigationEngine({
            geometry: winner.g.geometry,
            distanceM: winner.g.distanceM,
            durationS: winner.g.durationS,
            legs: winner.g.legs,
            destinationName: destLabel,
          });
        }
        if (mode === "demo") {
          setDemoState((prev) => ({ ...prev, alongKm: 0 }));
        }
        setCamera("follow");
        speak(spokenMsg, isSos ? "sos" : "maneuver");
        setToast(toastMsg);
        return;
      } catch {
        // Straight-line vector fallback when offline
      }

      const fallbackGeom: LngLat[] =
        isViaStop && mainDest ? [origin, target, mainDest] : [origin, target];
      setActiveCoords(fallbackGeom);
      navEngineRef.current = new NavigationEngine({
        geometry: fallbackGeom,
        destinationName: destLabel,
      });
      setCamera("follow");
      setToast(
        isViaStop
          ? `Direct heading set via ${label} → ${trip.destination}`
          : `Direct heading set to ${label}`,
      );
    },
    [activeCoords, activeFix, baseRoute.coords, mode, trip.destination],
  );

  const resumeMainRoute = useCallback(() => {
    setDiversionTarget(null);
    const activeAlt = altRoutes[selectedAltIdx];
    const altCoords = extractCoords(activeAlt?.geometry);
    const coords = altCoords.length > 1 ? altCoords : baseRoute.coords;
    setActiveCoords(coords);
    setActiveSpans(activeAlt?.traffic);
    navEngineRef.current = new NavigationEngine({
      geometry: coords,
      distanceKm: activeAlt?.distanceKm ?? baseRoute.km,
      destinationName: trip.destination,
    });
    if (mode === "demo") {
      setDemoState((prev) => ({ ...prev, alongKm: 0 }));
    }
    setCamera("follow");
    setToast(`Resumed convoy route to ${trip.destination}`);
  }, [altRoutes, baseRoute.coords, baseRoute.km, mode, selectedAltIdx, trip.destination]);

  const handleCategoryFilter = useCallback(
    async (category: PlaceCategory) => {
      if (activeCategory === category) {
        setActiveCategory(null);
        setNearbyPois([]);
        setSelectedPoi(null);
        return;
      }

      setActiveCategory(category);
      setSelectedPoi(null);
      setPoiLoading(true);
      const center: LngLat = activeFix
        ? [activeFix.lng, activeFix.lat]
        : (activeCoords[0] ?? [75.7873, 26.9124]);

      try {
        const list = await searchNearby(center, category, 8000);
        setNearbyPois(list);
        if (list[0]) {
          setSelectedPoi(list[0]);
          setFocusTarget({ lng: list[0].lngLat[0], lat: list[0].lngLat[1], key: Date.now() });
        }
      } catch {
        setNearbyPois([]);
      } finally {
        setPoiLoading(false);
      }
    },
    [activeCategory, activeCoords, activeFix],
  );

  const handlePlaceSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = placeQuery.trim();
    if (!q) return;
    const offline = matchOfflinePlaces(q);
    if (offline.length > 0) setPlaceHits(offline);
    setPlaceSearching(true);
    try {
      const center = activeFix ? ([activeFix.lng, activeFix.lat] as LngLat) : activeCoords[0];
      try {
        const qs = new URLSearchParams({
          q,
          ...(center ? { lat: String(center[1]), lng: String(center[0]) } : {}),
        });
        const rows = await apiFetch<
          Array<{ name: string; address?: string; lng: number; lat: number }>
        >(`/api/geo/search?${qs}`);
        if (Array.isArray(rows) && rows.length > 0) {
          const merged = [
            ...offline,
            ...rows.map((r) => ({
              name: r.name,
              ...(r.address ? { detail: r.address } : {}),
              lngLat: [r.lng, r.lat] as LngLat,
            })),
          ];
          setPlaceHits(merged.slice(0, 10));
          return;
        }
      } catch {
        // Fallback to direct geocoder helper
      }
      if (offline.length === 0) {
        const hits = await searchPlaces(q);
        setPlaceHits(hits);
      }
    } finally {
      setPlaceSearching(false);
    }
  };

  const mapPois = useMemo<MapPoi[]>(() => {
    const iconByCat = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.icon]));
    return nearbyPois.map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category,
      icon: iconByCat[p.category] ?? "place",
      lng: p.lngLat[0],
      lat: p.lngLat[1],
      distanceM: p.distanceM,
    }));
  }, [nearbyPois]);

  const sosMarker = useMemo<SosMarker | null>(() => {
    const src = activeSos ?? pinnedSos;
    if (!src?.coords) return null;
    return {
      lng: src.coords.lng,
      lat: src.coords.lat,
      label: `SOS · ${src.senderName}`,
    };
  }, [activeSos, pinnedSos]);

  const sosDistanceLabel = useMemo(() => {
    const src = activeSos ?? pinnedSos;
    if (!src?.coords || !activeFix) return undefined;
    const dKm = haversineM([activeFix.lng, activeFix.lat], [src.coords.lng, src.coords.lat]) / 1000;
    return `${dKm.toFixed(1)} km away`;
  }, [activeSos, pinnedSos, activeFix]);

  const toggleTheme = () => {
    void hapticTap("light");
    const nextDark = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", nextDark);
    localStorage.setItem("tripmode-theme", nextDark ? "dark" : "light");
    void syncNativeStatusBar(nextDark);
  };

  const pendingMembers = useMemo(() => members.filter((m) => !m.approved), [members]);
  const inviteUrl = `${getPublicWebBase()}/join/${trip.inviteCode}`;
  const myAvatarValue: { avatarId: AvatarId; colour: string } = {
    avatarId: mine.avatar?.id ?? DEFAULT_AVATAR.avatarId,
    colour: mine.avatar?.colour ?? VEHICLE_HEX[mine.color] ?? DEFAULT_AVATAR.colour,
  };

  const remainingTimeText = navState
    ? navState.arrived
      ? "Arrived"
      : fmtTimeRemaining(navState.remainingDurationS)
    : baseRoute.hours;
  const remainingDistText = navState
    ? `${(navState.remainingDistanceM / 1000).toFixed(navState.remainingDistanceM < 10000 ? 1 : 0)} km`
    : `${baseRoute.km} km`;
  const arrivalClockText = navState
    ? fmtArrivalClock(navState.eta)
    : fmtArrivalClock(new Date(Date.now() + Math.max(15, baseRoute.km) * 60_000));

  const nearbyPoisRef = useRef(nearbyPois);
  nearbyPoisRef.current = nearbyPois;

  const handleVehicleSelect = useCallback(
    (v: VehicleMarker) => {
      if (v.isMe || v.id === uid) {
        setAvatarOpen(true);
        return;
      }
      setCamera("free");
      setFocusTarget({ lng: v.lng, lat: v.lat, key: Date.now() });
      setToast(`${v.label} · ${v.vehicleLabel ?? ""} · ${v.speedKmh ?? 0} km/h (${v.status})`);
    },
    [uid],
  );

  const handleSelectPoi = useCallback((poi: MapPoi) => {
    const match = nearbyPoisRef.current.find((n) => n.id === poi.id);
    if (match) setSelectedPoi(match);
    setFocusTarget({ lng: poi.lng, lat: poi.lat, key: Date.now() });
  }, []);

  const handleQualityDowngrade = useCallback(() => {
    setToast("Switched to 2D vehicle icons for smoother frame rate");
  }, []);

  const mapWaypoints = useMemo(() => {
    if (!trip.waypoints?.length && !diversionTarget?.viaStop) return undefined;
    return [
      ...(diversionTarget?.viaStop && diversionTarget.coord
        ? [
            {
              id: "via-stop",
              name: diversionTarget.label,
              lng: diversionTarget.coord[0],
              lat: diversionTarget.coord[1],
            },
          ]
        : []),
      ...(trip.waypoints ?? []).map((w, i) => ({
        id: String(i + 1),
        name: w.name,
        lng: w.lng,
        lat: w.lat,
      })),
    ];
  }, [diversionTarget, trip.waypoints]);

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden bg-surface-dim">
      {/* Full-viewport Map Canvas */}
      <div className="h-full w-full sm:[@media(orientation:landscape)_and_(max-height:560px)]:pl-[320px] lg:pl-[408px]">
        <ConvoyMap
          mode="live"
          route={activeCoords}
          agreedRoute={baseRoute.coords}
          trafficFeatures={trafficFeatures}
          alternatives={alternativeGeometries}
          alternativeCallouts={alternativeCallouts}
          onSelectAlternative={handleSelectAlternative}
          vehicles={mapVehicles}
          onVehicleSelect={handleVehicleSelect}
          stops={mapStops}
          pois={mapPois}
          onSelectPoi={handleSelectPoi}
          sosMarker={sosMarker}
          focusTarget={focusTarget}
          routeFitTrigger={routeFitTrigger}
          recenterTrigger={recenterKey}
          {...(mapWaypoints ? { waypoints: mapWaypoints } : {})}
          camera={camera}
          onCameraChange={setCamera}
          meId={uid}
          showRecenter={false}
          qualityPref={qualityPref}
          onQualityDowngrade={handleQualityDowngrade}
        />
      </div>

      {/* Click-outside scrim for open HUD popovers */}
      {(menuOpen || layersOpen || reportOpen || routeSearchOpen) && (
        <div
          aria-hidden="true"
          onClick={() => {
            setMenuOpen(false);
            setLayersOpen(false);
            setReportOpen(false);
            setRouteSearchOpen(false);
          }}
          className="fixed inset-0 z-[34]"
        />
      )}

      {/* Top Google Maps Turn-by-Turn Maneuver Banner (#0B5D56) */}
      <div className="fixed top-[max(env(safe-area-inset-top),12px)] inset-x-3 sm:inset-x-4 sm:[@media(orientation:landscape)_and_(max-height:560px)]:left-[336px] lg:left-[424px] z-[35] space-y-2 pointer-events-none">
        <div className="pointer-events-auto rounded-[16px] bg-[#0B5D56] text-white shadow-2 px-3.5 py-3 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] bg-white/10">
              <Icon name={navState?.icon ?? "navigation"} className="text-[32px] text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex items-baseline gap-2">
                <span className="text-[22px] font-bold leading-none tabular-nums">
                  {navState
                    ? navState.arrived
                      ? "Arrived"
                      : formatDistance(navState.distanceToManeuverM)
                    : `${baseRoute.km} km`}
                </span>
                <span
                  className={cn(
                    "h-2 w-2 rounded-full shrink-0",
                    connState === "connected"
                      ? "bg-[#81C995]"
                      : connState === "reconnecting"
                        ? "bg-[#FDD663] animate-pulse"
                        : "bg-[#F28B82]",
                  )}
                  title={`Connection: ${connState}`}
                />
                {mode === "demo" && (
                  <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide">
                    Demo
                  </span>
                )}
              </div>
              <div className="text-[16px] font-semibold leading-snug truncate">
                {navState?.primaryText || trip.destination}
              </div>
              {navState?.instruction &&
                navState.instruction.toLowerCase() !== navState.primaryText.toLowerCase() && (
                  <div className="text-[12px] text-white/80 truncate">{navState.instruction}</div>
                )}
            </div>
          </div>

          <div className="relative flex items-center gap-0.5 shrink-0">
            <NotificationBell variant="hud" />
            <button
              type="button"
              aria-label="Trip options"
              aria-expanded={menuOpen}
              onClick={() => {
                setLayersOpen(false);
                setReportOpen(false);
                setRouteSearchOpen(false);
                setMenuOpen((o) => !o);
              }}
              className="h-11 w-11 rounded-full flex items-center justify-center hover:bg-white/15 cursor-pointer"
            >
              <Icon name="more_vert" className="text-[22px] text-white" />
            </button>

            {menuOpen && (
              <div className="absolute right-0 top-12 w-64 max-w-[calc(100vw-24px)] rounded-[14px] bg-surface text-on-surface shadow-3 border border-outline p-2 space-y-1 z-[50]">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setAvatarOpen(true);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-[8px] text-[13px] hover:bg-surface-variant cursor-pointer"
                >
                  <Icon name="directions_car" className="text-[18px] text-primary" />
                  <span>Change 3D driving avatar</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setInviteOpen(true);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-[8px] text-[13px] hover:bg-surface-variant cursor-pointer"
                >
                  <Icon name="share" className="text-[18px] text-primary" />
                  <span>Invite / Share QR code</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setScanOpen(true);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-[8px] text-[13px] hover:bg-surface-variant cursor-pointer"
                >
                  <Icon name="qr_code_scanner" className="text-[18px] text-primary" />
                  <span>Scan QR to join another</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    toggleTheme();
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-[8px] text-[13px] hover:bg-surface-variant cursor-pointer"
                >
                  <Icon name="contrast" className="text-[18px] text-on-surface-muted" />
                  <span>Toggle light / dark</span>
                </button>

                <div className="border-t border-outline my-1" />
                <button
                  type="button"
                  onClick={() => setDemoToolsOpen((o) => !o)}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-[8px] text-[12px] font-medium text-on-surface-muted hover:bg-surface-variant cursor-pointer"
                >
                  <span>Demo &amp; testing tools</span>
                  <Icon
                    name={demoToolsOpen ? "expand_less" : "expand_more"}
                    className="text-[18px]"
                  />
                </button>
                {demoToolsOpen && (
                  <div className="space-y-1 rounded-[8px] bg-surface-dim/70 p-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setMode(mode === "demo" ? "gps" : "demo");
                        setMenuOpen(false);
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-[6px] text-[12px] hover:bg-surface-variant cursor-pointer"
                    >
                      <span>Location source</span>
                      <span className="font-semibold text-primary uppercase">{mode}</span>
                    </button>
                    {mode === "demo" && (
                      <div className="px-2.5 py-1.5 space-y-1">
                        <div className="flex justify-between text-[11px] text-on-surface-muted tabular-nums">
                          <span>Demo speed</span>
                          <span>{demoSpeedKmh} km/h</span>
                        </div>
                        <input
                          type="range"
                          min={20}
                          max={110}
                          step={5}
                          value={demoSpeedKmh}
                          onChange={(e) => setDemoSpeedKmh(Number(e.target.value))}
                          className="w-full accent-primary"
                        />
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={simulateWrongTurn}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-[6px] text-[12px] hover:bg-surface-variant cursor-pointer"
                    >
                      <Icon name="alt_route" className="text-[16px] text-drifting" />
                      <span>Simulate wrong turn</span>
                    </button>
                    <button
                      type="button"
                      onClick={toggleSimTraffic}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[6px] text-[12px] hover:bg-surface-variant cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Icon name="traffic" className="text-[16px] text-separated" />
                        <span>Simulate traffic</span>
                      </span>
                      <span className="text-[11px] font-semibold text-primary">
                        {simulatedJam ? "ON" : "OFF"}
                      </span>
                    </button>
                  </div>
                )}

                <div className="border-t border-outline my-1" />
                {isHost ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        void handleLeave();
                      }}
                      className="w-full text-left px-3 py-2.5 rounded-[8px] text-[13px] font-medium text-on-surface hover:bg-surface-variant cursor-pointer"
                    >
                      {members.filter((m) => m.userId !== uid).length > 0
                        ? "Leave convoy (pass host)"
                        : "Leave & end convoy"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setEndConfirmOpen(true);
                      }}
                      className="w-full text-left px-3 py-2.5 rounded-[8px] text-[13px] font-medium text-separated hover:bg-separated/10 cursor-pointer"
                    >
                      End trip for everyone
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setEndConfirmOpen(true);
                    }}
                    className="w-full text-left px-3 py-2.5 rounded-[8px] text-[13px] font-medium text-separated hover:bg-separated/10 cursor-pointer"
                  >
                    Leave convoy
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Conditional Next Step ("Then ...") / Rerouting / Diversion Pill */}
        <div className="flex flex-wrap items-center gap-2 pointer-events-auto">
          {isRerouting && (
            <div className="inline-flex items-center gap-1.5 rounded-full bg-drifting px-3 py-1.5 text-[12px] font-semibold text-white shadow-2">
              <Icon name="sync" className="text-[16px] animate-spin" />
              <span>Rerouting...</span>
            </div>
          )}
          {!isRerouting && mergingToConvoy && !diversionTarget && (
            <div className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-[12px] font-semibold text-on-primary shadow-2">
              <Icon name="merge" className="text-[16px]" />
              <span>Merging onto shared convoy road</span>
            </div>
          )}
          {diversionTarget && (
            <div className="pointer-events-auto inline-flex flex-wrap items-center gap-2 rounded-full bg-surface border border-primary/40 px-3 py-1.5 text-[12px] font-medium text-on-surface shadow-2">
              <Icon
                name={diversionTarget.isSos ? "sos" : "directions"}
                className={cn(
                  "text-[16px]",
                  diversionTarget.isSos ? "text-separated" : "text-primary",
                )}
              />
              <span className="truncate max-w-[200px]">
                {diversionTarget.viaStop
                  ? `Via ${diversionTarget.label} → ${trip.destination}`
                  : `To ${diversionTarget.label}`}
              </span>
              <button
                type="button"
                onClick={resumeMainRoute}
                className="rounded-full bg-primary-container text-primary px-2.5 py-0.5 font-semibold hover:brightness-95 cursor-pointer"
              >
                Resume main route
              </button>
            </div>
          )}
          {!isRerouting && !diversionTarget && navState?.nextInstruction && !navState.arrived && (
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#084742] px-3 py-1.5 text-[12px] font-medium text-white shadow-2">
              <span className="text-white/75">Then</span>
              <span className="truncate max-w-[260px]">{navState.nextInstruction}</span>
            </div>
          )}
          {alternativeCallouts.length > 0 && !diversionTarget && (
            <button
              type="button"
              onClick={showAlternateRoutes}
              className="inline-flex items-center gap-1.5 rounded-full bg-surface border border-outline px-3 py-1.5 text-[12px] font-medium text-primary shadow-2 hover:bg-surface-variant cursor-pointer"
            >
              <Icon name="alt_route" className="text-[16px]" />
              <span>Compare {alternativeCallouts.length + 1} ETA paths</span>
            </button>
          )}
        </div>

        {/* Live Convoy Friends Strip — shown when multiple vehicles are in convoy */}
        {railVehicles.length > 1 && (
          <div className="pointer-events-auto flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
            {railVehicles.map((rv) => {
              const mv = mapVehicles.find((v) => v.id === rv.userId);
              const statusDot =
                rv.status === "Separated"
                  ? "bg-[#D93025]"
                  : rv.status === "Drifting"
                    ? "bg-[#E37400]"
                    : rv.status === "Leading"
                      ? "bg-[#1A73E8]"
                      : rv.status === "Offline"
                        ? "bg-[#80868B]"
                        : "bg-[#1E8E3E]";
              return (
                <button
                  key={rv.userId}
                  type="button"
                  onClick={() => {
                    if (rv.isMe) {
                      unlockVoice();
                      setFocusTarget(null);
                      setCamera("follow");
                      setRecenterKey((k) => k + 1);
                    } else if (mv) {
                      setCamera("free");
                      setFocusTarget({ lng: mv.lng, lat: mv.lat, key: Date.now() });
                      setToast(
                        `${rv.name} · ${rv.vehicleLabel} · ${rv.speedKmh} km/h (${rv.status})`,
                      );
                    }
                  }}
                  className={cn(
                    "shrink-0 inline-flex items-center gap-2 rounded-full bg-surface/95 backdrop-blur-sm border px-2.5 py-1.5 shadow-1 hover:bg-surface-variant transition-colors cursor-pointer",
                    rv.isMe ? "border-primary/50" : "border-outline/70",
                  )}
                >
                  <span
                    className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-mono font-bold text-white"
                    style={{ backgroundColor: mv?.avatarColour ?? VEHICLE_HEX[rv.color] }}
                  >
                    {rv.letter}
                    <span
                      className={cn(
                        "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white",
                        statusDot,
                      )}
                    />
                  </span>
                  <div className="text-left leading-tight">
                    <div className="text-[12px] font-semibold text-on-surface whitespace-nowrap">
                      {rv.name}
                      {rv.isMe ? " (You)" : ""}
                    </div>
                    <div className="text-[10px] text-on-surface-muted tabular-nums whitespace-nowrap">
                      {rv.vehicleLabel} · {rv.speedKmh} km/h
                      {rv.gapM > 50 ? ` · ${(rv.gapM / 1000).toFixed(1)} km` : ""}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Proactive Traffic / Faster / Similar ETA Reroute Suggestion Card */}
        {recommendedSwitch &&
          dismissedSwitchIdx !== recommendedSwitch.index &&
          !diversionTarget && (
            <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 rounded-[14px] bg-surface border border-primary/40 px-3.5 py-2.5 shadow-3">
              <div className="flex items-center gap-2 min-w-0">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-formation/15 text-formation">
                  <Icon name="alt_route" className="text-[18px]" />
                </span>
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-on-surface truncate">
                    {simulatedJam || jamLocations.length > 0
                      ? "Heavy traffic ahead on current route"
                      : "Alternate route available"}
                  </div>
                  <div className="text-[11px] text-on-surface-muted truncate">
                    {recommendedSwitch.label}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleSelectAlternative(recommendedSwitch.index)}
                  className="h-8 rounded-full bg-primary text-on-primary px-3 text-[12px] font-medium hover:bg-primary-hover cursor-pointer"
                >
                  Switch
                </button>
                <button
                  type="button"
                  aria-label="Keep current route"
                  onClick={() => setDismissedSwitchIdx(recommendedSwitch.index)}
                  className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-surface-variant cursor-pointer"
                >
                  <Icon name="close" className="text-[16px]" />
                </button>
              </div>
            </div>
          )}

        {/* Active Category POI Results Carousel (Petrol Pumps / Restaurants / Hospitals) */}
        {activeCategory && (
          <div className="pointer-events-auto space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              {poiLoading ? (
                <div className="inline-flex items-center gap-2 rounded-full bg-surface px-3.5 py-2 text-[12px] text-on-surface shadow-2">
                  <Icon
                    name="progress_activity"
                    className="text-[16px] animate-spin text-primary"
                  />
                  <span>
                    Finding nearby {CATEGORIES.find((c) => c.id === activeCategory)?.label}...
                  </span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleCategoryFilter(activeCategory)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 text-[11px] font-medium text-on-primary shadow-1 cursor-pointer"
                >
                  <span>{CATEGORIES.find((c) => c.id === activeCategory)?.label}</span>
                  <Icon name="close" className="text-[14px]" />
                </button>
              )}
            </div>
            {!poiLoading && nearbyPois.length > 0 ? (
              <div className="flex items-stretch gap-2 overflow-x-auto no-scrollbar pb-1">
                {nearbyPois.slice(0, 8).map((poi) => {
                  const isSelected = selectedPoi?.id === poi.id;
                  return (
                    <div
                      key={poi.id}
                      onClick={() => {
                        setSelectedPoi(poi);
                        setFocusTarget({ lng: poi.lngLat[0], lat: poi.lngLat[1], key: Date.now() });
                      }}
                      className={cn(
                        "shrink-0 w-56 rounded-[14px] bg-surface p-2.5 shadow-2 border transition-colors cursor-pointer flex flex-col justify-between gap-2",
                        isSelected ? "border-primary bg-primary-container/30" : "border-outline",
                      )}
                    >
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-on-surface truncate">
                          {poi.name}
                        </div>
                        <div className="text-[11px] text-on-surface-muted tabular-nums">
                          {formatDistance(poi.distanceM)} away
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void navigateToInApp(poi.lngLat, poi.name);
                          }}
                          className="flex-1 h-8 rounded-full bg-primary text-on-primary text-[11px] font-medium hover:bg-primary-hover cursor-pointer flex items-center justify-center gap-1"
                        >
                          <Icon name="directions" className="text-[14px]" />
                          <span>Start</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleAddQuickStop(poi.name, poi.lngLat);
                          }}
                          className="h-8 rounded-full bg-surface-dim text-on-surface px-2.5 text-[11px] font-medium hover:bg-surface-variant cursor-pointer"
                        >
                          + Stop
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        )}

        {/* Pinned SOS Bar (stays visible until cleared even after overlay acknowledge) */}
        {pinnedSos && !activeSos && (
          <SosPinnedBanner
            senderName={pinnedSos.senderName}
            {...(sosDistanceLabel ? { distanceLabel: sosDistanceLabel } : {})}
            onNavigateInApp={() => {
              if (pinnedSos.coords) {
                void navigateToInApp(
                  [pinnedSos.coords.lng, pinnedSos.coords.lat],
                  `${pinnedSos.senderName} (SOS)`,
                  true,
                );
              }
            }}
            onViewOnMap={() => {
              if (pinnedSos.coords) {
                setFocusTarget({
                  lng: pinnedSos.coords.lng,
                  lat: pinnedSos.coords.lat,
                  key: Date.now(),
                });
              }
            }}
            onDismiss={() => setPinnedSos(null)}
          />
        )}

        {/* Google Maps Search Popover (search petrol pumps, hotels, places, or quick stops) */}
        {routeSearchOpen && (
          <div className="pointer-events-auto rounded-[16px] bg-surface shadow-3 border border-outline p-3 space-y-2.5 max-w-sm">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium text-on-surface">
                Search places or add convoy stop
              </span>
              <button
                type="button"
                aria-label="Close stop search"
                onClick={() => setRouteSearchOpen(false)}
                className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-surface-variant cursor-pointer"
              >
                <Icon name="close" className="text-[18px]" />
              </button>
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {CATEGORIES.map((cat) => {
                const active = activeCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      void handleCategoryFilter(cat.id);
                      setRouteSearchOpen(false);
                    }}
                    className={cn(
                      "shrink-0 inline-flex h-8 items-center gap-1 rounded-full px-3 text-[11px] font-medium transition-colors cursor-pointer",
                      active
                        ? "bg-primary text-on-primary"
                        : "bg-surface-dim text-on-surface hover:bg-surface-variant",
                    )}
                  >
                    <Icon
                      name={cat.icon}
                      className={cn("text-[15px]", !active && "text-primary")}
                    />
                    <span>{cat.label}</span>
                  </button>
                );
              })}
            </div>
            <form onSubmit={(e) => void handlePlaceSearchSubmit(e)} className="flex gap-1.5">
              <input
                value={placeQuery}
                onChange={(e) => setPlaceQuery(e.target.value)}
                placeholder="Search petrol pump, dhaba, hotel..."
                className="flex-1 h-10 rounded-full bg-surface-dim px-3.5 text-[13px] outline-none border border-outline focus:border-primary"
              />
              <Button type="submit" disabled={placeSearching} className="h-10 px-3.5 text-[12px]">
                {placeSearching ? "..." : "Find"}
              </Button>
            </form>
            {placeHits.length > 0 && (
              <div className="max-h-40 overflow-y-auto divide-y divide-outline">
                {placeHits.map((hit, idx) => (
                  <div
                    key={`${hit.name}-${idx}`}
                    className="py-2 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-[12px] font-medium text-on-surface truncate">
                        {hit.name}
                      </div>
                      {hit.detail && (
                        <div className="text-[11px] text-on-surface-muted truncate">
                          {hit.detail}
                        </div>
                      )}
                    </div>
                    <div className="flex gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void navigateToInApp(hit.lngLat, hit.name)}
                        className="h-7 rounded-full bg-primary px-2.5 text-[11px] font-medium text-on-primary cursor-pointer"
                      >
                        Start
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAddQuickStop(hit.name, hit.lngLat)}
                        className="h-7 rounded-full bg-surface-dim px-2.5 text-[11px] font-medium text-on-surface cursor-pointer"
                      >
                        + Stop
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-1.5 pt-1 border-t border-outline">
              {["Fuel station", "Highway dhaba", "Coffee break", "Rest area"].map((lbl) => (
                <Button
                  key={lbl}
                  variant="tonal"
                  className="h-8 px-2.5 text-[11px]"
                  onClick={() => void handleAddQuickStop(lbl)}
                >
                  {lbl}
                </Button>
              ))}
            </div>
          </div>
        )}

        {/* Quick Alerts Drawer (opened from Report pill) */}
        {reportOpen && (
          <div className="pointer-events-auto rounded-[14px] bg-surface/95 backdrop-blur-sm px-3 py-2 shadow-2 border border-outline">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] font-medium uppercase tracking-wide text-on-surface-muted">
                Send convoy alert
              </span>
              <button
                type="button"
                aria-label="Close report alerts"
                onClick={() => setReportOpen(false)}
                className="h-6 w-6 rounded-full flex items-center justify-center hover:bg-surface-variant cursor-pointer"
              >
                <Icon name="close" className="text-[16px]" />
              </button>
            </div>
            <QuickAlertsRow onSend={(lbl) => void sendQuickAlert(lbl)} />
          </div>
        )}

        {incomingBanner && (
          <div className="pointer-events-auto">
            <IncomingAlertBanner
              senderName={incomingBanner.sender}
              color={incomingBanner.color}
              text={incomingBanner.text}
              autoSpoken={Boolean(incomingBanner.autoSpoken)}
              onSpeakAgain={() => {
                unlockVoice();
                speak(
                  formatIncomingSpeech(
                    "chat",
                    incomingBanner.sender,
                    incomingBanner.text,
                    voiceLangRef.current,
                  ),
                  "convoy",
                );
              }}
              onDismiss={() => setIncomingBanner(null)}
            />
          </div>
        )}
      </div>

      {/* Right-Edge Compact Floating Stack (Compass, Search, Layers, Report) */}
      <div
        className={cn(
          "fixed right-3 sm:right-4 flex flex-col items-end gap-2 transition-all",
          layersOpen ? "z-[40]" : "z-[20]",
          snap === "peek"
            ? "bottom-28 sm:[@media(orientation:landscape)_and_(max-height:560px)]:bottom-6 lg:bottom-8"
            : "hidden sm:[@media(orientation:landscape)_and_(max-height:560px)]:flex lg:flex lg:bottom-8 sm:[@media(orientation:landscape)_and_(max-height:560px)]:bottom-6",
        )}
      >
        <button
          type="button"
          aria-label={
            camera === "follow" ? "Switch to route overview" : "Re-centre to 3D navigation"
          }
          onClick={() => {
            unlockVoice();
            setCamera((c) => (c === "follow" ? "overview" : "follow"));
          }}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-surface/95 text-on-surface border border-outline/70 shadow-2 hover:bg-surface-variant cursor-pointer"
          title={camera === "follow" ? "Route overview" : "Re-centre"}
        >
          <span
            className="flex flex-col items-center justify-center transition-transform"
            style={{
              transform:
                camera === "follow" && activeFix?.heading != null
                  ? `rotate(${-Math.round(activeFix.heading)}deg)`
                  : "rotate(0deg)",
            }}
          >
            <Icon
              name={camera === "follow" ? "explore" : "my_location"}
              className={cn("text-[21px]", camera === "follow" ? "text-[#D93025]" : "text-primary")}
            />
          </span>
        </button>

        <button
          type="button"
          aria-label="Search stops along route"
          onClick={() => {
            setMenuOpen(false);
            setLayersOpen(false);
            setReportOpen(false);
            setRouteSearchOpen((o) => !o);
          }}
          className={cn(
            "flex h-11 w-11 items-center justify-center rounded-full shadow-2 border cursor-pointer transition-colors",
            routeSearchOpen
              ? "bg-primary text-on-primary border-primary"
              : "bg-surface/95 text-on-surface border-outline/70 hover:bg-surface-variant",
          )}
        >
          <Icon name="search" className="text-[21px]" />
        </button>

        <div className="relative">
          <button
            type="button"
            aria-label="Map layers and sound settings"
            aria-expanded={layersOpen}
            onClick={() => {
              setMenuOpen(false);
              setReportOpen(false);
              setRouteSearchOpen(false);
              setLayersOpen((o) => !o);
            }}
            className={cn(
              "flex h-11 w-11 items-center justify-center rounded-full shadow-2 border cursor-pointer transition-colors",
              layersOpen
                ? "bg-primary text-on-primary border-primary"
                : "bg-surface/95 text-on-surface border-outline/70 hover:bg-surface-variant",
            )}
          >
            <Icon name="layers" className="text-[21px]" />
          </button>

          {layersOpen && (
            <div className="absolute right-13 bottom-0 w-56 rounded-[14px] bg-surface text-on-surface shadow-3 border border-outline p-2 space-y-1">
              <button
                type="button"
                onClick={cycleTrafficMode}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-[8px] text-[13px] hover:bg-surface-variant cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Icon name="traffic" className="text-[18px] text-formation" />
                  <span>Traffic</span>
                </span>
                <span className="text-[11px] font-semibold uppercase text-primary">
                  {trafficMode}
                </span>
              </button>
              <button
                type="button"
                onClick={cycleQuality}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-[8px] text-[13px] hover:bg-surface-variant cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Icon name="view_in_ar" className="text-[18px] text-primary" />
                  <span>3D vehicles</span>
                </span>
                <span className="text-[11px] font-semibold uppercase text-primary">
                  {qualityPref}
                </span>
              </button>
              <button
                type="button"
                onClick={handleToggleVoice}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-[8px] text-[13px] hover:bg-surface-variant cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Icon
                    name={voiceMuted ? "volume_off" : "volume_up"}
                    className={cn("text-[18px]", voiceMuted ? "text-[#D93025]" : "text-primary")}
                  />
                  <span>Voice guidance</span>
                </span>
                <span className="text-[11px] font-semibold uppercase text-primary">
                  {voiceMuted ? "Muted" : "On"}
                </span>
              </button>
              <button
                type="button"
                onClick={handleToggleAutoSpeak}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-[8px] text-[13px] hover:bg-surface-variant cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Icon
                    name={autoSpeakMessages ? "campaign" : "volume_off"}
                    className={cn(
                      "text-[18px]",
                      autoSpeakMessages ? "text-primary" : "text-on-surface-muted",
                    )}
                  />
                  <span>Auto-speak chat</span>
                </span>
                <span className="text-[11px] font-semibold uppercase text-primary">
                  {autoSpeakMessages ? "On" : "Off"}
                </span>
              </button>
              <button
                type="button"
                onClick={handleCycleVoiceLang}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-[8px] text-[13px] hover:bg-surface-variant cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Icon name="language" className="text-[18px] text-primary" />
                  <span>Speech lang</span>
                </span>
                <span className="text-[11px] font-semibold uppercase text-primary">
                  {VOICE_LANG_OPTIONS.find((o) => o.value === voiceLang)?.shortLabel ?? "HI+EN"}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Report pill */}
        <button
          type="button"
          aria-label="Report road hazard or convoy alert"
          onClick={() => {
            setMenuOpen(false);
            setLayersOpen(false);
            setRouteSearchOpen(false);
            setReportOpen((o) => !o);
          }}
          className="flex h-11 items-center gap-1.5 rounded-full bg-surface text-on-surface px-3.5 shadow-2 border border-outline hover:bg-surface-variant cursor-pointer"
        >
          <Icon name="add_alert" className="text-[19px] text-primary" />
          <span className="text-[12px] font-medium">Report</span>
        </button>
      </div>

      {/* Bottom-Left Google Maps Stack: Conditional Re-centre Pill + Live Speedometer + SOS */}
      <div
        className={cn(
          "fixed left-3 sm:left-4 sm:[@media(orientation:landscape)_and_(max-height:560px)]:left-[336px] lg:left-[424px] z-[20] flex flex-col items-start gap-2.5 transition-all",
          snap === "peek"
            ? "bottom-28 sm:[@media(orientation:landscape)_and_(max-height:560px)]:bottom-8 lg:bottom-10"
            : "hidden sm:[@media(orientation:landscape)_and_(max-height:560px)]:flex lg:flex lg:bottom-10 sm:[@media(orientation:landscape)_and_(max-height:560px)]:bottom-8",
        )}
      >
        {camera !== "follow" ? (
          <button
            type="button"
            aria-label="Re-centre map to my vehicle"
            onClick={() => {
              unlockVoice();
              setFocusTarget(null);
              setCamera("follow");
              setRecenterKey((k) => k + 1);
            }}
            className="inline-flex h-11 items-center gap-1.5 rounded-full border border-primary/50 bg-surface px-4 text-[13px] font-semibold text-primary ring-2 ring-primary/25 shadow-3 hover:bg-surface-variant active:scale-[0.97] cursor-pointer transition-colors"
          >
            <Icon name="my_location" className="text-[19px] text-primary" />
            <span>Re-centre</span>
          </button>
        ) : (
          (railVehicles.length > 1 || activeCoords.length >= 2) && (
            <button
              type="button"
              aria-label="Show all convoy vehicles on map"
              onClick={() => {
                unlockVoice();
                setFocusTarget(null);
                setCamera("overview");
                setRecenterKey((k) => k + 1);
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-outline bg-surface/95 px-3.5 text-[12px] font-medium text-on-surface shadow-2 hover:bg-surface-variant active:scale-[0.97] cursor-pointer transition-colors"
            >
              <Icon name="groups" className="text-[17px] text-primary" />
              <span>Fit all ({railVehicles.length})</span>
            </button>
          )
        )}

        <div className="flex items-center gap-2">
          <div
            aria-label="Current speed"
            className="flex h-12 min-w-[54px] flex-col items-center justify-center rounded-full bg-surface/95 border border-outline/70 px-3 shadow-2"
          >
            <span className="text-[15px] font-bold leading-none tabular-nums text-on-surface">
              {activeFix?.speedMs != null ? Math.max(0, Math.round(activeFix.speedMs * 3.6)) : 0}
            </span>
            <span className="text-[9px] font-medium uppercase tracking-wide text-on-surface-muted mt-0.5">
              km/h
            </span>
          </div>

          <SosButton onTrigger={() => void triggerSos()} />
        </div>
      </div>

      {/* BottomSheet (Mobile Google Maps Trip Bar in peek, expands to Convoy/Chat/Stops) + Side Panel (Desktop/Landscape) */}
      <BottomSheet
        snap={snap}
        onSnapChange={setSnap}
        header={
          <div className="space-y-2.5">
            {/* Google Maps Collapsed / Sticky Trip Bar */}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                aria-label={isHost ? "Leave or end convoy" : "Leave convoy"}
                onClick={() => setEndConfirmOpen(true)}
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-surface-dim text-on-surface hover:bg-surface-variant cursor-pointer"
              >
                <Icon name="close" className="text-[22px]" />
              </button>

              <button
                type="button"
                onClick={() => {
                  if (snap === "peek") {
                    setTab("convoy");
                    setSnap("half");
                  } else {
                    setSnap("peek");
                  }
                }}
                className="flex-1 min-w-0 text-left px-1 cursor-pointer"
              >
                <div className="text-[19px] font-semibold leading-tight text-formation tabular-nums truncate">
                  {remainingTimeText}
                </div>
                <div className="text-[12px] text-on-surface-muted tabular-nums truncate">
                  {remainingDistText} · {arrivalClockText} · {railVehicles.length} in convoy
                </div>
              </button>

              <button
                type="button"
                aria-label="Open convoy chat"
                onClick={() => {
                  setTab("chat");
                  setUnreadChat(0);
                  if (snap === "peek") setSnap("half");
                }}
                className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-surface-dim hover:bg-surface-variant text-on-surface cursor-pointer"
              >
                <Icon name="chat" className="text-[20px] text-primary" />
                {unreadChat > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#D93025] px-1 text-[10px] font-bold text-white">
                    {unreadChat > 9 ? "9+" : unreadChat}
                  </span>
                )}
              </button>

              <button
                type="button"
                aria-label={snap === "peek" ? "Expand convoy panel" : "Collapse convoy panel"}
                onClick={() => setSnap(snap === "peek" ? "half" : "peek")}
                className="lg:hidden sm:[@media(orientation:landscape)_and_(max-height:560px)]:hidden flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-surface-dim text-on-surface hover:bg-surface-variant cursor-pointer"
              >
                <Icon name={snap === "peek" ? "keyboard_arrow_up" : "keyboard_arrow_down"} />
              </button>
            </div>

            {diversionTarget && (
              <div className="flex items-center justify-between gap-2 rounded-[10px] bg-primary-container/60 border border-primary/25 px-3 py-1.5 text-[12px]">
                <span className="font-medium text-on-surface truncate">
                  {diversionTarget.viaStop
                    ? `Via ${diversionTarget.label} → ${trip.destination}`
                    : `Detour to ${diversionTarget.label}`}
                </span>
                <button
                  type="button"
                  onClick={resumeMainRoute}
                  className="shrink-0 font-semibold text-primary hover:underline cursor-pointer"
                >
                  Resume main route
                </button>
              </div>
            )}

            {/* Convoy / Chat / Stops Tabs (collapsed on mobile peek so the Google Maps trip bar stays compact) */}
            <div
              className={cn(
                "grid grid-cols-3 gap-1 rounded-full bg-surface-dim p-1",
                snap === "peek" &&
                  "hidden sm:[@media(orientation:landscape)_and_(max-height:560px)]:grid lg:grid",
              )}
            >
              {(["convoy", "chat", "stops"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setTab(t);
                    if (snap === "peek") setSnap("half");
                  }}
                  className={cn(
                    "h-9 rounded-full text-[13px] font-medium capitalize transition-colors cursor-pointer",
                    tab === t ? "bg-surface text-primary shadow-1" : "text-on-surface-muted",
                  )}
                >
                  {t}
                  {t === "convoy" && isHost && pendingMembers.length > 0 && (
                    <span className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-drifting px-1 text-[10px] font-bold text-white">
                      {pendingMembers.length}
                    </span>
                  )}
                  {t === "chat" && unreadChat > 0 && (
                    <span className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#D93025] px-1 text-[10px] font-bold text-white">
                      {unreadChat}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        }
      >
        {tab === "convoy" && (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <Button
                variant="tonal"
                className="flex-1 h-10 text-[12px]"
                onClick={() => setAvatarOpen(true)}
              >
                <Icon name="directions_car" className="text-[17px]" />
                <span>Change 3D avatar</span>
              </Button>
              <Button
                variant="outlined"
                className="flex-1 h-10 text-[12px]"
                onClick={() => setInviteOpen(true)}
              >
                <Icon name="qr_code_2" className="text-[17px]" />
                <span>Invite QR</span>
              </Button>
            </div>
            {isHost && pendingMembers.length > 0 && (
              <div className="rounded-[12px] border border-drifting/50 bg-drifting/10 p-3 space-y-2">
                <div className="text-[12px] font-medium text-drifting">
                  Waiting to join mid-trip ({pendingMembers.length})
                </div>
                {pendingMembers.map((pm) => (
                  <div key={pm.userId} className="flex items-center justify-between gap-2">
                    <VehicleChip
                      letter={pm.letter}
                      color={pm.color}
                      type={pm.vehicleType}
                      name={pm.displayName}
                      vehicleLabel={pm.vehicleLabel}
                      size="sm"
                    />
                    <div className="flex gap-1 shrink-0">
                      <Button
                        className="h-8 px-3 text-[12px]"
                        onClick={() => trip.id && void setMemberApproval(trip.id, pm.userId, true)}
                      >
                        Approve
                      </Button>
                      <Button
                        variant="text"
                        className="h-8 px-2 text-[12px] text-separated"
                        onClick={() => trip.id && void removeMemberRemote(trip.id, pm.userId)}
                      >
                        Deny
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <ConvoyRail
              vehicles={railVehicles}
              totalKm={totalKm}
              onSelect={(selectedId) => {
                const mv = mapVehicles.find((v) => v.id === selectedId);
                if (!mv) {
                  setCamera("overview");
                  return;
                }
                if (mv.isMe) {
                  unlockVoice();
                  setFocusTarget(null);
                  setCamera("follow");
                  setRecenterKey((k) => k + 1);
                } else {
                  setCamera("free");
                  setFocusTarget({ lng: mv.lng, lat: mv.lat, key: Date.now() });
                  setToast(`${mv.label} · ${mv.vehicleLabel ?? ""} · ${mv.speedKmh ?? 0} km/h`);
                }
                if (snap !== "peek") setSnap("peek");
              }}
            />
          </div>
        )}
        {tab === "chat" && (
          <ChatPanel
            messages={messages}
            members={members}
            myId={uid}
            autoSpeak={autoSpeakMessages}
            onToggleAutoSpeak={handleToggleAutoSpeak}
            voiceLang={voiceLang}
            onChangeVoiceLang={handleChangeVoiceLang}
            onSpeakMessage={(text) => {
              unlockVoice();
              speak(text, "convoy", { lang: voiceLang });
            }}
            onSend={async (text) => {
              unlockVoice();
              await sendMessage(trip.id!, uid, "chat", text);
              setToast("Message sent to all phones");
            }}
            onNavigateCoords={(coords, senderName) =>
              void navigateToInApp([coords.lng, coords.lat], `${senderName} (SOS)`, true)
            }
          />
        )}
        {tab === "stops" && (
          <StopsPanel
            stops={stops}
            isHost={isHost}
            activeCategory={activeCategory}
            activeViaStopLabel={diversionTarget?.viaStop ? diversionTarget.label : null}
            onResumeMainRoute={resumeMainRoute}
            onStartStop={(s) => {
              if (s.lng != null && s.lat != null) {
                void navigateToInApp([s.lng, s.lat], s.name);
              }
            }}
            onSelectCategory={(cat) => void handleCategoryFilter(cat)}
            onAddStop={(name) =>
              createStopRemote(
                trip.id!,
                name,
                activeFix ? [activeFix.lng, activeFix.lat] : (activeCoords[0] ?? null),
              )
            }
            onSuggestFromChat={async () => {
              const r = await suggestStopsRemote(trip.id!);
              setToast(r.added ? `Added ${r.added} suggested stop(s)` : "No new stops in chat");
            }}
            onConfirm={(s) =>
              confirmStopRemote(
                trip.id!,
                s.id,
                activeFix ? [activeFix.lng, activeFix.lat] : (activeCoords[0] ?? null),
              )
            }
            onDismiss={(s) => dismissStopRemote(trip.id!, s.id)}
          />
        )}
      </BottomSheet>

      {/* Lazy-Loaded 3D Driving Avatar Picker Modal */}
      {avatarOpen && (
        <Suspense fallback={null}>
          <AvatarPicker
            open={avatarOpen}
            value={myAvatarValue}
            onClose={() => setAvatarOpen(false)}
            onDone={(next) => {
              setAvatarOpen(false);
              if (trip.id) {
                emitAvatarChange(trip.id, next.avatarId, next.colour);
              }
              tripStore.updateMe({
                avatar: { id: next.avatarId, colour: next.colour },
                vehicleType:
                  next.avatarId === "scooter" || next.avatarId === "motorbike" ? "bike" : "car",
              });
              setToast("Driving avatar updated");
            }}
          />
        </Suspense>
      )}

      {/* Leave / End Convoy Confirmation Modal */}
      <Modal
        open={endConfirmOpen}
        onClose={() => setEndConfirmOpen(false)}
        title={isHost ? "Leave or end convoy?" : "Leave convoy?"}
        actions={
          isHost ? (
            <>
              <Button variant="text" onClick={() => setEndConfirmOpen(false)}>
                Cancel
              </Button>
              {members.filter((m) => m.userId !== uid).length > 0 && (
                <Button
                  variant="tonal"
                  onClick={() => {
                    setEndConfirmOpen(false);
                    void handleLeave();
                  }}
                >
                  Leave & pass host
                </Button>
              )}
              <Button variant="danger" onClick={() => void handleEndTrip()}>
                End for everyone
              </Button>
            </>
          ) : (
            <>
              <Button variant="text" onClick={() => setEndConfirmOpen(false)}>
                Stay
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setEndConfirmOpen(false);
                  void handleLeave();
                }}
              >
                Leave convoy
              </Button>
            </>
          )
        }
      >
        {isHost
          ? "Do you want to leave and hand over host, or end this convoy for everyone? Ending deletes all shared GPS positions immediately."
          : "Do you want to leave this convoy? Your shared GPS position will be removed immediately."}
      </Modal>

      {/* Full-Screen SOS Overlay */}
      {activeSos && (
        <SosOverlay
          senderName={activeSos.senderName}
          body={activeSos.body}
          coords={activeSos.coords}
          {...(sosDistanceLabel ? { distanceLabel: sosDistanceLabel } : {})}
          onNavigateInApp={(coords) =>
            void navigateToInApp([coords.lng, coords.lat], `${activeSos.senderName} (SOS)`, true)
          }
          onViewOnMap={(coords) => {
            setFocusTarget({ lng: coords.lng, lat: coords.lat, key: Date.now() });
            setActiveSos(null);
            setToast(`Showing ${activeSos.senderName}'s SOS location on map`);
          }}
          onAcknowledge={() => setActiveSos(null)}
        />
      )}

      {/* Mid-trip Invite QR Modal */}
      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Join this live convoy"
        actions={
          <>
            <Button
              variant="tonal"
              onClick={async () => {
                void hapticTap("light");
                const shared = await nativeShare({
                  title: `Join ${trip.name} on Trip Mode`,
                  text: `Use code ${trip.inviteCode} to join our live convoy`,
                  url: inviteUrl,
                });
                if (shared) return;
                try {
                  await navigator.clipboard.writeText(inviteUrl);
                  setToast("Invite link copied");
                } catch {
                  setToast("Copy failed");
                }
              }}
            >
              Share
            </Button>
            <Button
              variant="outlined"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(inviteUrl);
                  void hapticTap("success");
                  setToast("Invite link copied");
                } catch {
                  setToast("Copy failed");
                }
              }}
            >
              Copy link
            </Button>
            <Button onClick={() => setInviteOpen(false)}>Done</Button>
          </>
        }
      >
        <div className="flex flex-col items-center gap-3 py-2">
          <div className="rounded-[12px] bg-white p-4 shadow-1">
            <QRCodeSVG value={inviteUrl} size={184} />
          </div>
          <div className="font-mono text-[20px] font-medium tracking-[0.2em] text-on-surface">
            {trip.inviteCode}
          </div>
          <p className="text-[12px] text-on-surface-muted text-center">
            Another driver can scan this code right now to join mid-trip.
          </p>
        </div>
      </Modal>

      {scanOpen && (
        <Suspense fallback={null}>
          <QrScannerModal
            open={scanOpen}
            onClose={() => setScanOpen(false)}
            onScan={(code) => {
              setScanOpen(false);
              navigate(`/join/${encodeURIComponent(code)}`);
            }}
          />
        </Suspense>
      )}

      <Toast
        message={toast}
        onClose={() => setToast(null)}
        className="bottom-[calc(env(safe-area-inset-bottom)+104px)] lg:bottom-6"
      />
    </div>
  );
}
