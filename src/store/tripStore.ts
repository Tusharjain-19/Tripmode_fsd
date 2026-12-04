import { create } from "zustand";
import { clearTransientTripCaches, storageGetJson, storageSetJson } from "@/lib/cache";
import type { Me, TripConfig, TripSummary } from "@/lib/trip-store";
import type { Member, Position, TripMessage, TripStop } from "@/lib/trip-sync";

export type ActiveTripMeta = {
  tripId: string;
  tripName: string;
  status: "lobby" | "live" | "ended";
};

export type SavedTripItem = TripSummary & {
  id: string;
  name: string;
  origin: string;
  destination: string;
  date: string;
};

export type ConnectionState = "connected" | "reconnecting" | "offline";

const ACTIVE_KEY = "tripmode.active";
const SAVED_KEY = "tripmode.saved";

function readJson<T>(key: string, fallback: T): T {
  return storageGetJson(key, fallback);
}

function writeJson(key: string, val: unknown): void {
  storageSetJson(key, val);
}

export type AppTripStore = {
  trip: TripConfig | null;
  me: Me;
  members: Record<string, Member>;
  positions: Record<string, Position>;
  messages: TripMessage[];
  stops: TripStop[];
  summary: TripSummary | null;
  activeSos: TripMessage | null;
  mode: "gps" | "demo";
  demoSpeedKmh: number;
  connectionState: ConnectionState;
  activeMeta: ActiveTripMeta | null;
  savedTrips: SavedTripItem[];

  setTrip: (trip: TripConfig | null, status?: "lobby" | "live" | "ended") => void;
  setActiveStatus: (status: "lobby" | "live" | "ended") => void;
  updateMe: (patch: Partial<Me>) => void;
  setMembers: (list: Member[]) => void;
  setPositions: (map: Record<string, Position>) => void;
  setMessages: (list: TripMessage[]) => void;
  setStops: (list: TripStop[]) => void;
  setSummary: (summary: TripSummary | null) => void;
  setActiveSos: (msg: TripMessage | null) => void;
  setMode: (mode: "gps" | "demo") => void;
  setDemoSpeedKmh: (kmh: number) => void;
  setConnectionState: (state: ConnectionState) => void;
  saveTripToHistory: (item: SavedTripItem) => void;
  clearActive: () => void;
};

export const useTripStore = create<AppTripStore>((set, get) => ({
  trip: null,
  me: {
    displayName: "",
    vehicleLabel: "",
    color: "v1",
    role: "driver",
    vehicleType: "car",
    consentAt: null,
    ready: false,
  },
  members: {},
  positions: {},
  messages: [],
  stops: [],
  summary: null,
  activeSos: null,
  mode: "gps",
  demoSpeedKmh: 65,
  connectionState: "connected",
  activeMeta: readJson<ActiveTripMeta | null>(ACTIVE_KEY, null),
  savedTrips: readJson<SavedTripItem[]>(SAVED_KEY, []),

  setTrip: (trip, status = "lobby") => {
    if (trip?.id) {
      const meta: ActiveTripMeta = { tripId: trip.id, tripName: trip.name, status };
      writeJson(ACTIVE_KEY, meta);
      set({ trip, activeMeta: meta });
    } else {
      writeJson(ACTIVE_KEY, null);
      set({ trip: null, activeMeta: null });
    }
  },

  setActiveStatus: (status) => {
    const cur = get().activeMeta;
    if (!cur) return;
    const next = { ...cur, status };
    writeJson(ACTIVE_KEY, next);
    set({ activeMeta: next });
  },

  updateMe: (patch) => set((s) => ({ me: { ...s.me, ...patch } })),

  setMembers: (list) => set({ members: Object.fromEntries(list.map((m) => [m.userId, m])) }),

  setPositions: (positions) => set({ positions }),

  setMessages: (messages) => set({ messages }),

  setStops: (stops) => set({ stops }),

  setSummary: (summary) => set({ summary }),

  setActiveSos: (activeSos) => set({ activeSos }),

  setMode: (mode) => set({ mode }),

  setDemoSpeedKmh: (demoSpeedKmh) => set({ demoSpeedKmh }),

  setConnectionState: (connectionState) => set({ connectionState }),

  saveTripToHistory: (item) => {
    const next = [item, ...get().savedTrips.filter((x) => x.id !== item.id)].slice(0, 10);
    writeJson(SAVED_KEY, next);
    writeJson(ACTIVE_KEY, null);
    clearTransientTripCaches();
    set({ savedTrips: next, activeMeta: null });
  },

  clearActive: () => {
    writeJson(ACTIVE_KEY, null);
    clearTransientTripCaches();
    set({ trip: null, activeMeta: null, summary: null, activeSos: null });
  },
}));
