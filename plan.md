# Trip Mode — Production Admin Console Upgrade Plan

> **Goal:** Upgrade `/admin` from a static, 15-second-polled prototype into a **real-time, production-grade command & analytics dashboard** powered by live MongoDB aggregations and Socket.IO telemetry—while preserving Trip Mode's **Zero-PII architecture**.

---

## 1. Current State & Gaps Found in Code

An audit of [AdminPage.tsx](src/pages/AdminPage.tsx), [admin.js](server/routes/admin.js), [mongoStore.js](server/store/mongoStore.js), [memoryStore.js](server/store/memoryStore.js), and [notifications.js](server/lib/notifications.js) found the following concrete gaps:

| Area | Current Implementation | Real-App Gap |
|---|---|---|
| **Live Updates** | `AdminPage.tsx` polls `GET /api/admin/overview` every `15_000` ms | Not truly real-time; `socket.js` has no authenticated `admin` room or live event stream |
| **User Metrics** | KPI `"Active vehicles"` shows total `MemberModel` rows across all trips (`allMembers.length`) | No **Total Unique Users/Drivers**, **Currently Online Users**, **Repeat Users**, or **Web Push Subscribers** (`PushSubscriptionModel`) |
| **Time-Series / Trends** | `mongoStore.js:244-245` hardcodes `trips_7d: allTrips.length` and `daily: [{ day: today, trips: allTrips.length, messages }]` | **Broken placeholder metric** — not filtered by date and has only 1 data point (`today`) instead of real 7d / 14d / 30d history |
| **Popular Routes & Stops** | `TripModel` stores `origin`, `destination`, `summary`; `StopModel` stores pitstops & `query` | Zero route corridor analytics, zero trip duration/distance totals, and zero popular pitstop category insights |
| **Safety & SOS Center** | `MessageModel` stores `kind: "sos" \| "quick" \| "chat"` and `PositionModel` tracks `off_route` | No SOS alert count, active emergency feed, quick-hazard trends (`Hazard`, `Slow down`), or off-route telemetry |
| **Convoy Operations** | `overview.list` shows only last 15 trips (`ref`, `status`, `members`) with zero actions | Cannot search/filter convoys (`live` / `lobby` / `ended`), inspect health, or **force-end stuck/abandoned convoys** |
| **Persistence** | Automation `rules` and `auditLog` in `notifications.js` live in RAM only | Wiped on every Render restart/redeploy; not persisted to MongoDB |
| **System Telemetry** | Exposes only `database`, `connected_sockets`, `uptime_sec` | Missing Node RSS/heap memory, Mongo collection stats, route/geocoder error rates, and CSV/JSON analytics export |

---

## 2. Privacy & Test Contract Guardrails

Existing integration tests ([api.test.js](server/tests/api.test.js#L182-L195)) enforce strict zero-PII checks on `/api/admin/overview`:
- `overview.privacy.coordinates_exposed === false`
- `overview.privacy.driver_names_exposed === false`
- `overview.privacy.chat_content_exposed === false`
- Individual rows in `overview.list[]` MUST expose **only anonymized refs** (`CNV-XXXX`) and must **never** expose `origin`, `destination`, `name`, driver names, or GPS coordinates.

**How we provide rich Popular Route analytics safely:**
1. Keep `overview.list[]` strictly anonymized (`ref`, `status`, `created_at`, `members`, `vehicle_mix`, `active_now`) so per-convoy rows never leak who drove where.
2. Aggregate **Popular Corridors** (`popular_routes[]`) separately at city/locality granularity (normalizing `origin`/`destination` to coarse place names, stripping street numbers/coordinates via `containsPii`, and grouping identical corridors across trips, e.g., `Jaipur -> Delhi · 14 trips · avg 4.2 vehicles`), with a toggleable minimum threshold (e.g., `count >= 2` in strict privacy mode, or coarse city-pair in analytics mode).

---

## 3. Target Feature Architecture (Real & Live Data)

### Phase 1 — Real MongoDB + In-Memory Aggregations (`mongoStore.js` & `memoryStore.js`)

Add a dedicated `getAdminAnalytics({ rangeDays = 7 | 14 | 30 })` + upgrade `getAdminOverview()`:

1. **Real User & Fleet Telemetry**
   - `unique_users_total`: Distinct `user_id` count across `MemberModel` and `TripModel.host_id`.
   - `active_users_now`: Distinct users with live Socket.IO connections OR fresh `PositionModel.updated_at` within the last `2 minutes`.
   - `new_users_24h` & `repeat_users_pct`: Users whose first trip was in the last 24h vs users appearing in `>= 2` trips.
   - `push_subscribers`: `PushSubscriptionModel.countDocuments()` (installable/subscribed devices).
   - `vehicle_breakdown`: MongoDB `$group` on `MemberModel` by `vehicle_type` (`car` vs `bike`), `avatar.id` (`sedan`, `suv`, `motorbike`, `scooter`, etc.), and `role` (`driver` vs `passenger`).

2. **Real Popular Routes & Distance Telemetry**
   - **`popular_routes[]`:** MongoDB `$group` over `TripModel` (excluding raw coordinates / PII strings) normalized to coarse `"<Origin City> -> <Destination City>"`:
     - `corridor` (e.g. `"Jaipur -> Udaipur"`)
     - `trip_count` (real trip count)
     - `avg_vehicles` (average convoy size on this corridor)
     - `completion_rate` (`%` of started trips that reached `ended` cleanly)
     - `avg_distance_km` & `avg_duration_min` (computed from `TripModel.summary` / `started_at`–`ended_at`)
   - **`top_origins[]` & `top_destinations[]`:** Top 5 departure hubs and arrival hubs.
   - **`popular_pitstops[]`:** Aggregation over `StopModel.query` / `name` categories (e.g. Fuel, EV Charging, Food/Chai, Restroom, Hospital).

3. **Real Time-Series (`daily[]`) — Fix Existing Placeholder**
   - Real multi-day bucketed aggregation (`7d`, `14d`, `30d` window) returning one object per calendar day (zero-filled on quiet days):
     - `day` (`YYYY-MM-DD`)
     - `trips_created`, `trips_live`
     - `unique_drivers`
     - `messages` (`chat` vs `quick` vs `sos`)
   - **Hourly Activity Heatmap (`by_hour[0..23]`):** Peak riding hours of the day so admins see when convoys actually start.

4. **Safety, SOS & Convoy Health Metrics**
   - `sos_24h` & `sos_total`: Real count of `MessageModel` rows with `kind: "sos"` (count + timestamp + anonymized `CNV-XXXX` ref, **never** leaking private message text or raw GPS to admin).
   - `quick_alerts_breakdown`: Real counts of `"Hazard"`, `"Slow down"`, `"Police"`, `"Fuel stop"` (`kind: "quick"`).
   - `off_route_vehicles_now`: Real count of `PositionModel` docs where `off_route === true` and `updated_at` within last `2 min`.

5. **Real System Health & Telemetry**
   - Server `memory_mb` (`rss`, `heapUsed`), `uptime_sec`, `database` (`mongodb` vs `in-memory`), `connected_sockets`, active Socket.IO rooms count (`trip:*`), and API latency/error ring buffer in `server/index.js`.

---

### Phase 2 — Real-Time Live Updates over Socket.IO (`socket.js` & `admin.js`)

Replace 15-second blind polling with instant push + lightweight sync:
1. **Authenticated Admin Socket Room (`admin:telemetry`):**
   - In `socket.js`, if `socket.data.isAdmin === true` (verified JWT via `socketAuth`), allow `socket.on("admin:subscribe", ...)` to join `admin:telemetry`.
   - Reject non-admin sockets trying to join `admin:telemetry`.
2. **Event-Driven Live Feed & Debounced KPI Refresh:**
   - Emit `admin:pulse` (throttled max once per `2s`) whenever a trip is created/started/ended, a member joins/leaves, an SOS/quick alert fires, or socket count changes.
   - Emit anonymized `admin:event` stream items (live activity ticker):
     - e.g. `14:32 · CNV-8A2F started (4 vehicles)`
     - `14:34 · SOS triggered on CNV-3B19`
     - `14:36 · Privacy purge removed 12 ended positions`

---

### Phase 3 — Admin Moderation & Operations Actions (`server/routes/admin.js`)

Add practical operational controls expected in a real platform:
1. **Paginated & Searchable Convoy Explorer (`GET /api/admin/convoys?status=live&q=CNV&page=1&limit=20`):**
   - Filter by `all`, `live`, `lobby`, `ended`; sort by newest, largest convoy, or stale lobby.
   - Map internal `trip_id` <-> anonymized `ref` safely on the backend or use safe short-ID lookup for admin actions.
2. **Force-End Stuck / Abandoned Convoy (`POST /api/admin/convoys/:ref/end`):**
   - Cleanly ends ghost lobbies (`> 6h` idle) or policy-violating rooms, purges their `PositionModel` rows, notifies room via `trip:ended`, and logs the action to Admin Audit Log.
3. **Revoke Convoy Invite Link (`POST /api/admin/convoys/:ref/revoke`):**
   - Sets `invite_revoked: true` on `TripModel` if an invite code leaks publicly.
4. **Persistent Audit Log & Automation Rules (`AdminAuditModel` + `SystemSettingModel`):**
   - Persist `rules` (`safety_advisory`, `privacy_purge_audit`, `system_health_guard`) and `auditLog` (last 200 actions) in MongoDB instead of RAM so Render restarts never lose history.
   - Add a **"Stale Lobby Auto-Cleaner"** automation rule (auto-closes abandoned `lobby` trips untouched for `> 12h`).
5. **Anonymized Report Export (`GET /api/admin/export?format=csv&days=30`):**
   - Downloads aggregate daily stats & popular corridors as CSV/JSON for project reports or operations review.

---

### Phase 4 — Admin Console UI Redesign (`src/pages/AdminPage.tsx` + Components)

Break the monolithic `623`-line `AdminPage.tsx` into focused, fast, mobile-responsive sub-views under `src/components/admin/`:
1. **Live Status Header Bar:**
   - Green pulsing `LIVE` badge when connected to `admin:telemetry` socket, `MongoDB` status pill, live online socket/driver counter, time-range selector (`24h` / `7d` / `30d`), and **Export CSV** button.
2. **Primary KPI Strip (Real Numbers Only):**
   - **Total Unique Users** (+ `X online now`, `Y% repeat`)
   - **Live Convoys** (+ waiting lobbies count)
   - **Total Convoys (`7d` / All-time)**
   - **SOS & Hazard Alerts (`24h`)**
   - **Push Subscribers / Devices**
   - **Stale GPS Pending Purge**
3. **Tabbed Navigation (Clean Mobile + Desktop UX):**
   - **Overview & Live Feed:**
     - Real **7d / 14d / 30d Daily Trend Chart** (Trips, Active Drivers, Messages — built cleanly with lightweight SVG/HTML flex bars so zero heavy chart-library bloat hits the mobile bundle).
     - **Hourly Peak Usage Chart** (`00:00–23:00`).
     - **Fleet Composition Card** (`Cars vs Bikes`, top 3D avatars used, `Driver vs Passenger` split).
     - **Live Activity Ticker** (real-time anonymized `admin:event` feed).
   - **Popular Routes & Pitstops:**
     - **Top Corridors Table / Cards** (`Origin -> Destination`, trip count, avg vehicles, avg distance/duration, completion rate).
     - **Top Departure & Arrival Hubs**.
     - **Most Searched / Added Pitstops** (`Fuel`, `EV Chargers`, `Food/Tea`, `Hospital`, etc.).
   - **Convoys & Moderation:**
     - Search by `CNV-XXXX`, filter (`Live` / `Lobby` / `Ended`), vehicle counts, duration live, and **Revoke Invite** / **Force End** buttons with confirmation dialog.
   - **Broadcasts, Automation & Hygiene:**
     - Existing PII-guarded System Notification composer, persisted Automation Rules, persistent Audit Log, and Manual Privacy Purge.
   - **System Health:**
     - MongoDB connection status, Node memory (`RSS` / `Heap`), Server uptime, Socket rooms, Geo/OSRM proxy cache hit rate & error counts.

---

## 4. Suggested Implementation Order

1. **Step 1 (Backend Models & Store):** Add `AdminAuditModel` + `SystemSettingModel` in `server/store/models.js`; implement real `getAdminOverview()` & `getAdminAnalytics()` (unique users, daily buckets, hourly activity, popular corridors, vehicle breakdown, SOS/quick counts, pitstop breakdown) in both `mongoStore.js` and `memoryStore.js`.
2. **Step 2 (Backend Routes & Socket):** Update `server/socket.js` (`admin:telemetry` room + `admin:pulse` / `admin:event`) and `server/routes/admin.js` (`/admin/analytics`, `/admin/convoys`, `/admin/convoys/:ref/end`, `/admin/convoys/:ref/revoke`, `/admin/export`), keeping existing `/admin/overview` zero-PII assertions passing.
3. **Step 3 (Tests First):** Add tests in `server/tests/api.test.js` verifying real unique user counts, multi-day `daily[]` aggregation, normalized popular routes, zero-PII enforcement on `list[]`, convoy force-end, and non-admin blocking on `admin:telemetry` / `/admin/*`.
4. **Step 4 (Frontend Dashboard UI):** Build modular components under `src/components/admin/` (`KpiGrid.tsx`, `TrendCharts.tsx`, `PopularRoutesCard.tsx`, `ConvoyTable.tsx`, `LiveActivityFeed.tsx`), wire real-time Socket.IO updates into `AdminPage.tsx`, and verify `typecheck`, `lint`, `test`, and mobile/desktop responsiveness.
