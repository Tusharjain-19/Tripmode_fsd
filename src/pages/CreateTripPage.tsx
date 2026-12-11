import { Suspense, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { BottomSheet, type SheetSnap } from "@/components/BottomSheet";
import { ConvoyMap, type CameraMode } from "@/components/ConvoyMap";
import { Button, Icon, Input, RequireAuth, Segmented } from "@/components/UI";
import type { Session } from "@/lib/auth";
import { DEFAULT_AVATAR, getAvatar, getColourName, type AvatarId } from "@/lib/avatars";
import {
  fetchMultiStopRoutes,
  matchOfflinePlaces,
  PLACES,
  reversePlace,
  searchPlaces,
  setRoutes,
  useRoutes,
  type LngLat,
  type Place,
  type RawRoute,
} from "@/lib/geo";
import { lazyRetry } from "@/lib/lazy-retry";
import { tripStore } from "@/lib/trip-store";

const AvatarPicker = lazyRetry(
  () => import("@/components/AvatarPicker").then((m) => ({ default: m.AvatarPicker })),
  "avatar-picker-create",
);
import { createTripRemote } from "@/lib/trip-sync";
import { cn } from "@/lib/utils";
import { useTripStore } from "@/store/tripStore";

const STEPS = ["Route", "Rules", "Your vehicle"] as const;

type StopNode = {
  id: string;
  query: string;
  place: Place | null;
};

let uidCounter = 1;
const nextId = () => `stop_${uidCounter++}`;

export function CreateTripPage() {
  return <RequireAuth>{(session) => <CreateInner session={session} />}</RequireAuth>;
}

function CreateInner({ session }: { session: Session }) {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const routes = useRoutes();
  const setStoreTrip = useTripStore((s) => s.setTrip);

  const [step, setStep] = useState(0);
  const [snap, setSnap] = useState<SheetSnap>("half");
  const [previewCamera, setPreviewCamera] = useState<CameraMode>("overview");

  const [stops, setStops] = useState<StopNode[]>(() => {
    const oParam = searchParams.get("origin");
    const originPlace = oParam
      ? (PLACES.find((p) => p.name.toLowerCase() === oParam.toLowerCase()) ?? {
          name: oParam,
          lngLat: [75.7873, 26.9124] as LngLat,
        })
      : (PLACES[0] ?? null);

    return [
      { id: nextId(), query: originPlace?.name ?? "", place: originPlace },
      { id: nextId(), query: searchParams.get("dest") ?? "", place: null },
    ];
  });

  const [activeStopId, setActiveStopId] = useState<string | null>(null);
  const [hits, setHits] = useState<Place[]>([]);
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  const [rawRoutes, setRawRoutes] = useState<RawRoute[]>([]);
  const [routedKey, setRoutedKey] = useState("");
  const [routeIndex, setRouteIndex] = useState(0);
  const [loadingRoutes, setLoadingRoutes] = useState(false);

  const [tripName, setTripName] = useState("");
  const [thresholdKm, setThresholdKm] = useState<2 | 3 | 5>(3);
  const [approval, setApproval] = useState<"auto" | "host">("auto");

  const [driverName, setDriverName] = useState(() => tripStore.get().me.displayName || "Host");
  const [vehicleLabel, setVehicleLabel] = useState(
    () => tripStore.get().me.vehicleLabel || "Lead Car",
  );
  const [avatar, setAvatar] = useState<{ avatarId: AvatarId; colour: string }>(() => ({
    avatarId: tripStore.get().me.avatar?.id ?? DEFAULT_AVATAR.avatarId,
    colour: tripStore.get().me.avatar?.colour ?? DEFAULT_AVATAR.colour,
  }));
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Geocode ?dest= query param on initial load
  useEffect(() => {
    const d = searchParams.get("dest")?.trim();
    if (!d) return;
    searchPlaces(d)
      .then((found) => {
        if (!found[0]) return;
        setStops((prev) =>
          prev.map((s, idx) =>
            idx === prev.length - 1 ? { ...s, place: found[0]!, query: found[0]!.name } : s,
          ),
        );
      })
      .catch(() => undefined);
  }, [searchParams]);

  // Instant local suggestions + snappy 120ms debounced place search
  const activeNode = stops.find((s) => s.id === activeStopId);
  const activeQuery = activeNode?.query ?? "";
  useEffect(() => {
    if (!activeStopId) return;
    const clean = activeQuery.trim();
    if (clean.length < 2) {
      setHits(PLACES.slice(0, 6));
      return;
    }
    const instant = matchOfflinePlaces(clean);
    if (instant.length > 0) setHits(instant);

    const t = setTimeout(() => {
      searchPlaces(clean)
        .then((res) => setHits(res.length ? res : PLACES.slice(0, 6)))
        .catch(() => setHits(instant.length ? instant : PLACES.slice(0, 6)));
    }, 120);
    return () => clearTimeout(t);
  }, [activeStopId, activeQuery]);

  const originStop = stops[0];
  const destStop = stops[stops.length - 1];
  const validWaypoints = stops.map((s) => s.place).filter((p): p is Place => p !== null);

  useEffect(() => {
    if (originStop?.place && destStop?.place && (!tripName || tripName.includes(" to "))) {
      setTripName(`${originStop.place.name} to ${destStop.place.name}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [originStop?.place, destStop?.place]);

  // Recalculate multi-stop route whenever any stop location or order changes
  const waypointKey = validWaypoints.map((p) => `${p.lngLat[0]},${p.lngLat[1]}`).join("|");
  useEffect(() => {
    if (!originStop?.place || !destStop?.place || validWaypoints.length < 2) return;
    let alive = true;
    setLoadingRoutes(true);
    setError(null);
    fetchMultiStopRoutes(validWaypoints.map((p) => p.lngLat))
      .then((found) => {
        if (!alive || !found.length) return;
        setRoutes(found);
        setRawRoutes(found);
        setRoutedKey(waypointKey);
        setRouteIndex(0);
      })
      .catch(() => {
        if (alive) setError("Could not load routes. Check your connection and retry.");
      })
      .finally(() => {
        if (alive) setLoadingRoutes(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waypointKey]);

  const useMyLocation = () => {
    if (!navigator.geolocation) {
      setError("Geolocation is not supported by your browser.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lngLat: LngLat = [pos.coords.longitude, pos.coords.latitude];
        const place = await reversePlace(lngLat).catch(() => ({
          name: "Current location",
          detail: `${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)}`,
          lngLat,
        }));
        const cleanName = place.name || "Current location";
        setStops((prev) =>
          prev.map((s, idx) =>
            idx === 0 ? { ...s, place: { ...place, name: cleanName }, query: cleanName } : s,
          ),
        );
        setActiveStopId(null);
      },
      () => {
        setError("Could not read your GPS location. Allow location access or search manually.");
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const swapEndpoints = () => {
    setStops((prev) => {
      if (prev.length < 2) return prev;
      return [...prev].reverse();
    });
  };

  const addStop = () => {
    setStops((prev) => {
      const copy = [...prev];
      copy.splice(copy.length - 1, 0, { id: nextId(), query: "", place: null });
      return copy;
    });
  };

  const removeStop = (id: string) => {
    setStops((prev) => (prev.length <= 2 ? prev : prev.filter((s) => s.id !== id)));
  };

  const moveStop = (from: number, to: number) => {
    if (to < 0 || to >= stops.length || from === to) return;
    setStops((prev) => {
      const next = [...prev];
      const [item] = next.splice(from, 1);
      if (item) next.splice(to, 0, item);
      return next;
    });
  };

  const handleSubmit = async () => {
    if (!originStop?.place || !destStop?.place) {
      setError("Select both start and arrival locations first.");
      setStep(0);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const middleWaypoints = stops
        .slice(1, -1)
        .map((s) => s.place)
        .filter((p): p is Place => p !== null)
        .map((p) => ({ name: p.name, lng: p.lngLat[0], lat: p.lngLat[1] }));

      const cfg = tripStore.createTrip({
        name: tripName.trim() || `${originStop.place.name} to ${destStop.place.name}`,
        origin: originStop.place.name,
        destination: destStop.place.name,
        waypoints: middleWaypoints,
        routeIndex,
        thresholdKm,
        alertsBy: "everyone",
        autoEnd: true,
        approval: approval === "host",
      });

      const avDef = getAvatar(avatar.avatarId);
      tripStore.updateMe({
        displayName: driverName.trim() || "Host",
        vehicleLabel: vehicleLabel.trim() || "Lead Car",
        vehicleType: avDef.vehicleType,
        color: "v1",
        avatar: { id: avatar.avatarId, colour: avatar.colour },
        role: "driver",
        consentAt: Date.now(),
        ready: false,
      });

      // Guarantee routes match the selected stops (never submit initial Jaipur-Udaipur fallback)
      let finalRoutes = rawRoutes;
      if (routedKey !== waypointKey || finalRoutes.length === 0) {
        const computed = await fetchMultiStopRoutes(validWaypoints.map((p) => p.lngLat));
        if (computed.length > 0) {
          finalRoutes = computed;
          setRoutes(computed);
          setRawRoutes(computed);
          setRoutedKey(waypointKey);
        }
      }

      const id = await createTripRemote(cfg, finalRoutes, session.user.id, tripStore.get().me);
      setStoreTrip({ ...cfg, id, hostId: session.user.id }, "lobby");
      navigate("/lobby");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create convoy.");
    } finally {
      setSaving(false);
    }
  };

  const activeRoute = routes[routeIndex] ?? routes[0];
  const altRoutes = routes.filter((_, i) => i !== routeIndex).map((r) => r.coords);
  const mapWaypoints = stops
    .slice(1, -1)
    .filter((s) => s.place !== null)
    .map((s) => ({
      id: s.id,
      name: s.place!.name,
      lng: s.place!.lngLat[0],
      lat: s.place!.lngLat[1],
    }));

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden bg-surface-dim">
      {/* Full-viewport Map Canvas */}
      <div className="h-full w-full sm:[@media(orientation:landscape)_and_(max-height:560px)]:pl-[320px] lg:pl-[408px]">
        <ConvoyMap
          mode="preview"
          route={activeRoute?.coords ?? []}
          alternatives={altRoutes}
          waypoints={mapWaypoints}
          onSelectAlternative={(altIdx) => {
            const origIdx = routes.findIndex((r) => r.coords === altRoutes[altIdx]);
            if (origIdx >= 0) setRouteIndex(origIdx);
          }}
          camera={previewCamera}
          onCameraChange={setPreviewCamera}
        />
      </div>

      {/* Re-centre preview route pill if panned/zoomed */}
      {previewCamera === "free" && (
        <button
          type="button"
          onClick={() => setPreviewCamera("overview")}
          className="fixed top-4 left-4 lg:left-[424px] z-[20] inline-flex h-11 items-center gap-1.5 rounded-full bg-surface text-primary border border-outline/70 px-4 text-[13px] font-semibold shadow-2 hover:bg-surface-variant cursor-pointer"
        >
          <Icon name="my_location" className="text-[18px]" />
          <span>Re-centre</span>
        </button>
      )}

      {/* Floating Top-Right Close Button */}
      <Link
        to="/"
        aria-label="Back to Home"
        className="fixed top-4 right-4 z-[20] flex h-12 w-12 items-center justify-center rounded-full bg-surface text-on-surface shadow-2 hover:bg-surface-variant"
      >
        <Icon name="close" className="text-[24px]" />
      </Link>

      {/* BottomSheet (Mobile) / 408px Side Panel (Desktop) */}
      <BottomSheet
        snap={snap}
        onSnapChange={setSnap}
        header={
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h1 className="text-[22px] leading-7 font-medium text-on-surface">Create Convoy</h1>
              <span className="text-[12px] font-medium text-on-surface-muted">
                Step {step + 1} of 3
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {STEPS.map((label, idx) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setStep(idx)}
                  className={cn(
                    "text-left border-b-2 pb-1.5 text-[12px] font-medium transition-colors cursor-pointer",
                    idx === step
                      ? "border-primary text-primary"
                      : idx < step
                        ? "border-primary/40 text-on-surface"
                        : "border-outline text-on-surface-muted",
                  )}
                >
                  {idx + 1}. {label}
                </button>
              ))}
            </div>
          </div>
        }
        footer={
          <div className="flex items-center justify-between gap-3">
            {step > 0 ? (
              <Button variant="text" onClick={() => setStep((s) => s - 1)}>
                Back
              </Button>
            ) : (
              <Link to="/">
                <Button variant="text">Cancel</Button>
              </Link>
            )}

            {step < 2 ? (
              <Button
                disabled={step === 0 && (!originStop?.place || !destStop?.place)}
                onClick={() => {
                  if (step === 0) void import("./LobbyPage").catch(() => undefined);
                  setStep((s) => s + 1);
                }}
              >
                Next
              </Button>
            ) : (
              <Button loading={saving} onClick={handleSubmit}>
                Create Convoy
              </Button>
            )}
          </div>
        }
      >
        <div className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-[8px] bg-separated/15 px-3 py-2.5 text-[13px] text-separated font-medium"
            >
              {error}
            </div>
          )}

          {step === 0 && (
            <div className="space-y-3">
              {/* Top Sequence Controls: Use GPS, Swap Start/Arrival, Add Stop */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={useMyLocation}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline cursor-pointer"
                >
                  <Icon name="my_location" className="text-[15px]" />
                  Use my location
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={swapEndpoints}
                    aria-label="Swap start and arrival"
                    className="inline-flex items-center gap-1 rounded-full border border-outline px-2.5 py-1 text-[12px] font-medium hover:bg-surface-variant cursor-pointer"
                  >
                    <Icon name="swap_vert" className="text-[16px]" />
                    Swap
                  </button>
                  <button
                    type="button"
                    onClick={addStop}
                    className="inline-flex items-center gap-1 rounded-full bg-primary-container text-primary px-2.5 py-1 text-[12px] font-medium hover:opacity-90 cursor-pointer"
                  >
                    <Icon name="add" className="text-[16px]" />
                    Add stop
                  </button>
                </div>
              </div>

              {/* Draggable + Up/Down Ordered Sequence of Stops */}
              <div className="space-y-2">
                {stops.map((s, idx) => {
                  const isStart = idx === 0;
                  const isEnd = idx === stops.length - 1;
                  const roleLabel = isStart ? "Start" : isEnd ? "Arrival" : `Stop ${idx}`;

                  return (
                    <div
                      key={s.id}
                      draggable
                      onDragStart={() => setDragIdx(idx)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragIdx !== null) moveStop(dragIdx, idx);
                        setDragIdx(null);
                      }}
                      onDragEnd={() => setDragIdx(null)}
                      className={cn(
                        "relative flex items-center gap-1.5 rounded-[12px] border border-outline bg-surface p-1.5 transition-opacity",
                        dragIdx === idx && "opacity-50",
                      )}
                    >
                      {/* Drag Handle */}
                      <span
                        title="Drag to reorder"
                        className="flex h-10 w-6 items-center justify-center text-on-surface-muted cursor-grab shrink-0"
                      >
                        <Icon name="drag_indicator" className="text-[18px]" />
                      </span>

                      {/* Input with Autocomplete Dropdown */}
                      <div className="relative flex-1 min-w-0">
                        <Input
                          label={roleLabel}
                          value={s.query}
                          onFocus={() => setActiveStopId(s.id)}
                          onBlur={() => setTimeout(() => setActiveStopId(null), 180)}
                          onChange={(e) => {
                            const val = e.target.value;
                            setStops((prev) =>
                              prev.map((item) =>
                                item.id === s.id ? { ...item, query: val, place: null } : item,
                              ),
                            );
                            setActiveStopId(s.id);
                          }}
                        />

                        {activeStopId === s.id && hits.length > 0 && (
                          <ul className="absolute z-30 mt-1 w-full rounded-[12px] bg-surface shadow-3 border border-outline max-h-44 overflow-auto divide-y divide-outline">
                            {hits.map((p) => (
                              <li key={`${p.name}-${p.lngLat[0]}`}>
                                <button
                                  type="button"
                                  onMouseDown={() => {
                                    setStops((prev) =>
                                      prev.map((item) =>
                                        item.id === s.id
                                          ? { ...item, place: p, query: p.name }
                                          : item,
                                      ),
                                    );
                                    setActiveStopId(null);
                                  }}
                                  className="w-full px-3 py-2 text-left hover:bg-surface-variant flex items-center gap-2 cursor-pointer"
                                >
                                  <Icon
                                    name="place"
                                    className={isEnd ? "text-separated" : "text-on-surface-muted"}
                                  />
                                  <div className="min-w-0">
                                    <div className="text-[13px] font-medium truncate">{p.name}</div>
                                    {p.detail && (
                                      <div className="text-[11px] text-on-surface-muted truncate">
                                        {p.detail}
                                      </div>
                                    )}
                                  </div>
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {/* Move Up / Move Down / Remove Controls */}
                      <div className="flex flex-col shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveStop(idx, idx - 1)}
                          aria-label={`Move ${roleLabel} up`}
                          className="h-6 w-7 flex items-center justify-center rounded hover:bg-surface-variant disabled:opacity-25 cursor-pointer"
                        >
                          <Icon name="arrow_upward" className="text-[15px]" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === stops.length - 1}
                          onClick={() => moveStop(idx, idx + 1)}
                          aria-label={`Move ${roleLabel} down`}
                          className="h-6 w-7 flex items-center justify-center rounded hover:bg-surface-variant disabled:opacity-25 cursor-pointer"
                        >
                          <Icon name="arrow_downward" className="text-[15px]" />
                        </button>
                      </div>

                      {!isStart && !isEnd && (
                        <button
                          type="button"
                          onClick={() => removeStop(s.id)}
                          aria-label={`Remove ${roleLabel}`}
                          className="h-8 w-8 flex items-center justify-center rounded-full text-on-surface-muted hover:bg-surface-variant cursor-pointer shrink-0"
                        >
                          <Icon name="close" className="text-[16px]" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Route Alternatives */}
              <div className="space-y-2 pt-2">
                <div className="flex items-center justify-between text-[12px] font-medium text-on-surface-muted">
                  <span>Route options</span>
                  {loadingRoutes && <span>Finding routes…</span>}
                </div>
                {loadingRoutes ? (
                  <div className="space-y-2">
                    <div className="h-16 rounded-[12px] bg-surface-variant animate-pulse" />
                    <div className="h-16 rounded-[12px] bg-surface-variant animate-pulse" />
                  </div>
                ) : rawRoutes.length === 0 || routes.length === 0 ? (
                  <div className="rounded-[12px] border border-dashed border-outline p-4 text-center text-[12px] text-on-surface-muted">
                    Select start and arrival locations above to preview live routes.
                  </div>
                ) : (
                  routes.map((r, idx) => (
                    <button
                      key={`${r.name}-${idx}`}
                      type="button"
                      onClick={() => setRouteIndex(idx)}
                      className={cn(
                        "w-full rounded-[12px] border p-3 text-left transition-colors cursor-pointer flex items-center justify-between gap-3",
                        routeIndex === idx
                          ? "border-primary bg-primary-container/50"
                          : "border-outline bg-surface hover:bg-surface-variant/50",
                      )}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[14px] font-medium text-on-surface truncate">
                            {r.name}
                          </span>
                          {routeIndex === idx && (
                            <span className="inline-flex items-center h-5 px-2 rounded-full bg-primary text-on-primary text-[10px] font-medium shrink-0">
                              Selected
                            </span>
                          )}
                        </div>
                        <div className="text-[12px] text-on-surface-muted truncate">{r.via}</div>
                      </div>
                      <div className="text-right tabular-nums shrink-0">
                        <div className="text-[14px] font-medium text-primary">{r.hours}</div>
                        <div className="text-[12px] text-on-surface-muted">{r.km} km</div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-5">
              <Input
                label="Trip name"
                value={tripName}
                onChange={(e) => setTripName(e.target.value)}
              />

              <div className="space-y-2">
                <span className="block text-[13px] font-medium text-on-surface">
                  Gap threshold alert
                </span>
                <Segmented
                  label="Gap threshold"
                  value={thresholdKm}
                  onChange={setThresholdKm}
                  options={[
                    { value: 2, label: "2 km" },
                    { value: 3, label: "3 km" },
                    { value: 5, label: "5 km" },
                  ]}
                />
              </div>

              <div className="space-y-2">
                <span className="block text-[13px] font-medium text-on-surface">
                  Member approval rule
                </span>
                <Segmented
                  label="Approval rule"
                  value={approval}
                  onChange={setApproval}
                  options={[
                    { value: "auto", label: "Auto-join" },
                    { value: "host", label: "Host approves" },
                  ]}
                />
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <Input
                label="Your name"
                value={driverName}
                onChange={(e) => setDriverName(e.target.value)}
              />
              <Input
                label="Vehicle label"
                value={vehicleLabel}
                onChange={(e) => setVehicleLabel(e.target.value)}
              />

              <div className="rounded-[12px] border border-outline bg-surface-dim p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src={getAvatar(avatar.avatarId).thumbUrl}
                    alt={getAvatar(avatar.avatarId).label}
                    className="h-12 w-12 rounded-[10px] bg-surface p-1 object-contain border border-outline"
                  />
                  <div className="min-w-0">
                    <div className="text-[14px] font-medium truncate">
                      {getAvatar(avatar.avatarId).label}
                    </div>
                    <div className="flex items-center gap-1.5 text-[12px] text-on-surface-muted">
                      <span
                        className="h-3 w-3 rounded-full border border-outline"
                        style={{ backgroundColor: avatar.colour }}
                      />
                      <span>{getColourName(avatar.colour)}</span>
                    </div>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="tonal"
                  onClick={() => setAvatarPickerOpen(true)}
                  className="h-10 px-4 text-[13px]"
                >
                  Change avatar
                </Button>
              </div>
            </div>
          )}
        </div>
      </BottomSheet>

      {avatarPickerOpen && (
        <Suspense fallback={null}>
          <AvatarPicker
            open={avatarPickerOpen}
            value={avatar}
            onDone={setAvatar}
            onClose={() => setAvatarPickerOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
