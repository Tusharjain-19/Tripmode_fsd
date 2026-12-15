export type AdminLabeledCount = {
  label: string;
  count: number;
};

export type AdminDailyBucket = {
  day: string;
  trips: number;
  live_trips: number;
  unique_users: number;
  messages: number;
  sos: number;
};

export type AdminPopularRoute = {
  corridor: string;
  origin: string;
  destination: string;
  trip_count: number;
  avg_vehicles: number;
  completion_rate: number;
  avg_distance_km: number | null;
  avg_duration_min: number | null;
};

export type AdminConvoyRow = {
  ref: string;
  lookup?: string;
  status: string;
  invite_revoked?: boolean;
  created_at: string;
  started_at?: string | null;
  ended_at?: string | null;
  members: number;
  cars?: number;
  bikes?: number;
  active_now?: boolean;
  has_sos?: boolean;
};

export type AdminOverview = {
  trips: number;
  live_trips: number;
  lobby_trips?: number;
  ended_trips?: number;
  members: number;
  unique_users_total?: number;
  active_users_now?: number;
  new_users_24h?: number;
  repeat_users?: number;
  repeat_users_pct?: number;
  push_subscribers?: number;
  messages: number;
  active_gps_records?: number;
  ended_trips_stale_gps?: number;
  trips_7d?: number;
  range_days?: number;
  database?: string;
  connected_sockets?: number;
  active_trip_rooms?: number;
  uptime_sec?: number;
  memory_mb?: {
    rss: number;
    heap_used: number;
    heap_total: number;
  };
  daily?: AdminDailyBucket[];
  by_hour?: { hour: number; trips: number }[];
  fleet?: {
    cars: number;
    bikes: number;
    drivers: number;
    passengers: number;
    avatars: AdminLabeledCount[];
  };
  safety?: {
    sos_total: number;
    sos_24h: number;
    quick_alerts_total: number;
    quick_breakdown: AdminLabeledCount[];
    off_route_now: number;
  };
  popular_routes?: AdminPopularRoute[];
  top_origins?: AdminLabeledCount[];
  top_destinations?: AdminLabeledCount[];
  popular_pitstops?: AdminLabeledCount[];
  privacy?: {
    coordinates_exposed: boolean;
    driver_names_exposed: boolean;
    chat_content_exposed: boolean;
    routes_exposed: boolean;
  };
  list: AdminConvoyRow[];
};

export type AdminNotice = {
  id: string;
  title: string;
  body: string;
  tone: "info" | "caution" | "alert";
  active: boolean;
  source?: "manual" | "auto";
  expires_at?: string | null;
};

export type AdminAutomationRule = {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  cooldownMin: number;
  retentionHours?: number;
  lastRunAt: string | null;
  tone: "info" | "caution" | "alert";
};

export type AdminAuditEntry = {
  id: string;
  ruleId: string;
  label: string;
  outcome: string;
  at: string;
};

export type AdminLiveEvent = {
  id: string;
  kind: string;
  ref: string | null;
  message: string;
  at: string;
};
