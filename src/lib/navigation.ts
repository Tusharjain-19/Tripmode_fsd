import createOsrmInstructions, { type OsrmStepInput } from "osrm-text-instructions";
import { haversineM, instruction as fallbackInstruction, maneuverIcon, type NavStep } from "./nav";
import { toLngLat, toMeters, type LngLat } from "./geo";

const osrmCompiler = createOsrmInstructions("v5");

export type EngineStep = NavStep & {
  durationS?: number | undefined;
  bearingAfter?: number | undefined;
  destinations?: string | undefined;
  exits?: string | undefined;
  rotaryName?: string | undefined;
  mode?: string | undefined;
  drivingSide?: string | undefined;
  legIndex?: number | undefined;
  legCount?: number | undefined;
};

export type NavInputLeg = {
  distance?: number | undefined;
  distanceM?: number | undefined;
  duration?: number | undefined;
  durationS?: number | undefined;
  summary?: string | undefined;
  steps?: Array<{
    instruction?: string | undefined;
    distance?: number | undefined;
    distanceM?: number | undefined;
    duration?: number | undefined;
    durationS?: number | undefined;
    name?: string | undefined;
    ref?: string | undefined;
    type?: string | undefined;
    modifier?: string | undefined;
    exit?: number | undefined;
    location?: LngLat | number[] | undefined;
    maneuver?: {
      type?: string | undefined;
      modifier?: string | undefined;
      location?: number[] | undefined;
      bearing_after?: number | undefined;
      exit?: number | undefined;
    };
    destinations?: string | undefined;
    exits?: string | undefined;
    rotary_name?: string | undefined;
    mode?: string | undefined;
    driving_side?: string | undefined;
  }>;
};

export type NavRouteInput = {
  geometry: LngLat[];
  distanceM?: number | undefined;
  distanceKm?: number | undefined;
  durationS?: number | undefined;
  durationMin?: number | undefined;
  destinationName?: string | undefined;
  legs?: NavInputLeg[] | undefined;
  steps?: NavStep[] | undefined;
};

export type GpsFixInput = {
  lng: number;
  lat: number;
  speedMs?: number | null | undefined;
  heading?: number | null | undefined;
  timestamp?: number | undefined;
};

export type SnappedFix = {
  lng: number;
  lat: number;
  heading: number | null;
  snapped: boolean;
  offsetM: number;
  alongM: number;
  totalM: number;
  segmentBearing: number | null;
};

export type VoicePrompt = {
  key: string;
  text: string;
  priority: "maneuver";
};

export type NavState = {
  stepIndex: number;
  distanceToManeuverM: number;
  instruction: string;
  primaryText: string;
  nextInstruction: string | null;
  icon: string;
  remainingDistanceM: number;
  remainingDurationS: number;
  eta: Date;
  offRoute: boolean;
  arrived: boolean;
  snappedFix: SnappedFix;
  voicePrompt: VoicePrompt | null;
};

function bearingDeg(dx: number, dy: number): number {
  const deg = (Math.atan2(dx, dy) * 180) / Math.PI;
  return ((deg % 360) + 360) % 360;
}

function angleDiffDeg(a: number, b: number): number {
  const d = Math.abs(((((a - b) % 360) + 540) % 360) - 180);
  return d;
}

/**
 * Light map-matching (NAV_3D §2.5):
 * Project GPS fix onto nearest route segment. If within 35 m and heading diff <= 60°,
 * snap coordinate + heading to the road segment so vehicle stays centered on curves.
 */
export function snapFixToRoute(
  fix: { lng: number; lat: number; heading?: number | null | undefined },
  routeLine: LngLat[],
  maxDistanceM = 35,
  maxHeadingDiffDeg = 60,
): SnappedFix {
  if (routeLine.length < 2) {
    return {
      lng: fix.lng,
      lat: fix.lat,
      heading: fix.heading ?? null,
      snapped: false,
      offsetM: 0,
      alongM: 0,
      totalM: 0,
      segmentBearing: null,
    };
  }

  const p = toMeters([fix.lng, fix.lat]);
  let bestOffset = Infinity;
  let bestProj = p;
  let bestAlong = 0;
  let bestBearing = 0;
  let cumulativeM = 0;

  for (let i = 0; i < routeLine.length - 1; i++) {
    const a = toMeters(routeLine[i]!);
    const b = toMeters(routeLine[i + 1]!);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const segLenSq = dx * dx + dy * dy;
    const segLen = Math.sqrt(segLenSq);

    let t = 0;
    if (segLenSq > 1e-6) {
      t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / segLenSq));
    }
    const proj = { x: a.x + t * dx, y: a.y + t * dy };
    const dist = Math.hypot(p.x - proj.x, p.y - proj.y);

    if (dist < bestOffset) {
      bestOffset = dist;
      bestProj = proj;
      bestAlong = cumulativeM + t * segLen;
      bestBearing = segLen > 0.1 ? bearingDeg(dx, dy) : bestBearing;
    }

    cumulativeM += segLen;
  }

  const hasHeading = typeof fix.heading === "number" && Number.isFinite(fix.heading);
  const headingAligned =
    !hasHeading || angleDiffDeg(fix.heading as number, bestBearing) <= maxHeadingDiffDeg;
  const shouldSnap = bestOffset <= maxDistanceM && headingAligned;

  if (shouldSnap) {
    const [snappedLng, snappedLat] = toLngLat(bestProj);
    return {
      lng: snappedLng,
      lat: snappedLat,
      heading: Math.round(bestBearing),
      snapped: true,
      offsetM: bestOffset,
      alongM: bestAlong,
      totalM: cumulativeM,
      segmentBearing: bestBearing,
    };
  }

  return {
    lng: fix.lng,
    lat: fix.lat,
    heading: hasHeading ? (fix.heading as number) : null,
    snapped: false,
    offsetM: bestOffset,
    alongM: bestAlong,
    totalM: cumulativeM,
    segmentBearing: bestBearing,
  };
}

export function formatStepInstruction(step: EngineStep, waypointName?: string): string {
  try {
    const osrmInput: OsrmStepInput = {
      maneuver: {
        type: step.type || "turn",
        modifier: step.modifier,
        bearing_after: step.bearingAfter,
        location: step.location,
        exit: step.exit,
      },
      name: step.name,
      ref: step.ref,
      mode: step.mode ?? "driving",
      driving_side: step.drivingSide ?? "left",
      rotary_name: step.rotaryName,
      destinations: step.destinations,
      exits: step.exits,
    };
    const compiled = osrmCompiler.compile("en", osrmInput, {
      ...(typeof step.legIndex === "number" ? { legIndex: step.legIndex } : {}),
      ...(typeof step.legCount === "number" ? { legCount: step.legCount } : {}),
      ...(waypointName ? { waypointName } : {}),
    });
    if (compiled && compiled.trim()) return compiled.trim();
  } catch {
    // Fallback to clean deterministic formatter if an uncommon OSRM token fails
  }
  return fallbackInstruction(step);
}

export function stepPrimaryText(step: EngineStep, compiledText: string): string {
  const road = step.name && step.ref ? `${step.name} / ${step.ref}` : step.name || step.ref || "";
  if (step.type === "arrive") return road || "Destination";
  if (step.destinations) {
    const target =
      step.destinations.split(":")[1]?.split(",")[0]?.trim() ||
      step.destinations.split(",")[0]?.trim();
    if (target) return `towards ${target}`;
  }
  if (road) return road;
  return compiledText;
}

function normalizeSteps(route: NavRouteInput): EngineStep[] {
  if (route.legs && route.legs.length > 0) {
    const legCount = route.legs.length;
    const out: EngineStep[] = [];
    route.legs.forEach((leg, legIndex) => {
      (leg.steps ?? []).forEach((s) => {
        const locRaw = s.maneuver?.location ?? s.location;
        const location: LngLat =
          Array.isArray(locRaw) && locRaw.length >= 2
            ? [Number(locRaw[0]), Number(locRaw[1])]
            : (route.geometry[0] ?? [0, 0]);
        out.push({
          type: s.maneuver?.type ?? s.type ?? "turn",
          modifier: s.maneuver?.modifier ?? s.modifier,
          name: s.name ?? "",
          ref: s.ref,
          exit: s.maneuver?.exit ?? s.exit,
          location,
          distanceM: s.distance ?? s.distanceM ?? 0,
          durationS: s.duration ?? s.durationS,
          bearingAfter: s.maneuver?.bearing_after,
          destinations: s.destinations,
          exits: s.exits,
          rotaryName: s.rotary_name,
          mode: s.mode,
          drivingSide: s.driving_side,
          legIndex,
          legCount,
        });
      });
    });
    if (out.length > 0) return out;
  }

  if (route.steps && route.steps.length > 0) {
    return route.steps.map((s) => ({ ...s }));
  }

  const start = route.geometry[0] ?? [0, 0];
  const end = route.geometry[route.geometry.length - 1] ?? start;
  const totalM =
    route.distanceM ?? (typeof route.distanceKm === "number" ? route.distanceKm * 1000 : 1000);
  const totalS =
    route.durationS ?? (typeof route.durationMin === "number" ? route.durationMin * 60 : 120);

  return [
    {
      type: "depart",
      name: "Route",
      location: start,
      distanceM: totalM,
      durationS: totalS,
    },
    {
      type: "arrive",
      name: route.destinationName || "Destination",
      location: end,
      distanceM: 0,
      durationS: 0,
    },
  ];
}

export class NavigationEngine {
  private readonly geometry: LngLat[];
  private readonly steps: EngineStep[];
  private readonly totalDistanceM: number;
  private readonly totalDurationS: number;
  private readonly destinationName: string | undefined;

  private currentStepIndex = 0;
  private offRouteStreak = 0;
  private announcedKeys = new Set<string>();
  private highwayAnnounced = false;

  constructor(route: NavRouteInput) {
    this.geometry = route.geometry ?? [];
    this.destinationName = route.destinationName;
    this.steps = normalizeSteps(route);

    let polyLen = 0;
    for (let i = 0; i < this.geometry.length - 1; i++) {
      polyLen += haversineM(this.geometry[i]!, this.geometry[i + 1]!);
    }

    const stepsLen = this.steps.reduce((acc, s) => acc + (s.distanceM || 0), 0);
    this.totalDistanceM =
      route.distanceM ??
      (typeof route.distanceKm === "number" ? route.distanceKm * 1000 : stepsLen || polyLen || 1);

    const stepsDur = this.steps.reduce((acc, s) => acc + (s.durationS || 0), 0);
    this.totalDurationS =
      route.durationS ??
      (typeof route.durationMin === "number"
        ? route.durationMin * 60
        : stepsDur || this.totalDistanceM / 13.9);

    if (this.steps.length > 1) {
      this.currentStepIndex = 1;
    }
  }

  get routeGeometry(): LngLat[] {
    return this.geometry;
  }

  update(fix: GpsFixInput): NavState {
    const now = fix.timestamp ?? Date.now();
    const snapped = snapFixToRoute(fix, this.geometry);
    const pos: LngLat = [snapped.lng, snapped.lat];
    const speedMs =
      typeof fix.speedMs === "number" && Number.isFinite(fix.speedMs) ? fix.speedMs : 0;

    // Off-route only after 3 consecutive fixes > 50m away while moving > 5 km/h (1.389 m/s)
    if (snapped.offsetM > 50 && speedMs > 1.389) {
      this.offRouteStreak += 1;
    } else if (snapped.offsetM <= 50) {
      this.offRouteStreak = 0;
    }
    const offRoute = this.offRouteStreak >= 3;

    const destCoord =
      this.geometry[this.geometry.length - 1] ?? this.steps[this.steps.length - 1]!.location;
    const distToDestDirect = haversineM(pos, destCoord);

    // Advance passed maneuvers (within 30 m of corner, or already arrived within 50 m of destination)
    while (
      this.currentStepIndex < this.steps.length - 1 &&
      haversineM(pos, this.steps[this.currentStepIndex]!.location) < 30
    ) {
      this.currentStepIndex += 1;
    }
    if (distToDestDirect < 50) {
      this.currentStepIndex = this.steps.length - 1;
    }

    const activeStep = this.steps[Math.min(this.currentStepIndex, this.steps.length - 1)]!;
    const distToManeuver = haversineM(pos, activeStep.location);

    // Remaining distance & duration along route
    const ratioRemaining =
      snapped.totalM > 1
        ? Math.max(0, Math.min(1, (snapped.totalM - snapped.alongM) / snapped.totalM))
        : 0;
    const remainingDistanceM =
      snapped.totalM > 1
        ? Math.max(0, Math.round(this.totalDistanceM * ratioRemaining))
        : Math.round(distToDestDirect);
    const remainingDurationS = Math.max(0, Math.round(this.totalDurationS * ratioRemaining));
    const arrived =
      distToDestDirect < 50 ||
      (remainingDistanceM < 50 && this.currentStepIndex >= this.steps.length - 1);

    const compiledInstruction = formatStepInstruction(activeStep, this.destinationName);
    const primaryText = stepPrimaryText(activeStep, compiledInstruction);

    const upcoming = this.steps[this.currentStepIndex + 1];
    let nextInstruction: string | null = null;
    if (upcoming && activeStep.distanceM < 300) {
      nextInstruction = formatStepInstruction(upcoming, this.destinationName);
    }

    // Voice thresholds: 500 m, 150 m, "Now ..." (< 45 m), plus one-time city/highway transition
    let voicePrompt: VoicePrompt | null = null;
    if (arrived && !this.announcedKeys.has("arrived")) {
      this.announcedKeys.add("arrived");
      voicePrompt = {
        key: "arrived",
        text: this.destinationName
          ? `You have arrived at ${this.destinationName}`
          : "You have arrived at your destination",
        priority: "maneuver",
      };
    } else if (!arrived) {
      const stepKeyBase = `step-${this.currentStepIndex}`;
      if (distToManeuver <= 45 && !this.announcedKeys.has(`${stepKeyBase}-now`)) {
        this.announcedKeys.add(`${stepKeyBase}-now`);
        this.announcedKeys.add(`${stepKeyBase}-150`);
        this.announcedKeys.add(`${stepKeyBase}-500`);
        voicePrompt = {
          key: `${stepKeyBase}-now`,
          text: compiledInstruction,
          priority: "maneuver",
        };
      } else if (
        distToManeuver <= 150 &&
        distToManeuver > 45 &&
        !this.announcedKeys.has(`${stepKeyBase}-150`)
      ) {
        this.announcedKeys.add(`${stepKeyBase}-150`);
        this.announcedKeys.add(`${stepKeyBase}-500`);
        voicePrompt = {
          key: `${stepKeyBase}-150`,
          text: `In 150 meters, ${compiledInstruction}`,
          priority: "maneuver",
        };
      } else if (
        distToManeuver <= 500 &&
        distToManeuver > 150 &&
        !this.announcedKeys.has(`${stepKeyBase}-500`)
      ) {
        this.announcedKeys.add(`${stepKeyBase}-500`);
        voicePrompt = {
          key: `${stepKeyBase}-500`,
          text: `In 500 meters, ${compiledInstruction}`,
          priority: "maneuver",
        };
      } else if (
        !this.highwayAnnounced &&
        (activeStep.ref?.startsWith("NH") || activeStep.name?.toLowerCase().includes("expressway"))
      ) {
        this.highwayAnnounced = true;
        const target = this.destinationName || primaryText;
        voicePrompt = {
          key: "highway-entry",
          text: `Entering highway towards ${target}`,
          priority: "maneuver",
        };
      }
    }

    return {
      stepIndex: this.currentStepIndex,
      distanceToManeuverM: Math.round(distToManeuver),
      instruction: compiledInstruction,
      primaryText,
      nextInstruction,
      icon: maneuverIcon(activeStep),
      remainingDistanceM,
      remainingDurationS,
      eta: new Date(now + remainingDurationS * 1000),
      offRoute,
      arrived,
      snappedFix: snapped,
      voicePrompt,
    };
  }
}
