# Trip Mode — Collaborative Multi-Vehicle Convoy Platform

[![Download Android APK](https://img.shields.io/badge/Download_APK-v1.0.6_(3.6_MB)-1A73E8?style=for-the-badge&logo=android&logoColor=white)](https://github.com/Tusharjain-19/Tripmode_fsd/raw/main/mobile/release/tripmode-release.apk)
[![Open Live Web App](https://img.shields.io/badge/Open_Web_App-tripmode--fsd-0D9488?style=for-the-badge&logo=googlechrome&logoColor=white)](https://tripmode-fsd.onrender.com)

> **Semester IV Full Stack (MERN) Project** — Real-time, zero-signup, privacy-first convoy navigation built with **MongoDB, Express 5, React 19, Node.js, and Socket.IO**.

---

## App Screenshots

| Home (Dark Mode) | Create Convoy & Route Preview |
| :---: | :---: |
| ![Trip Mode Home](./docs/screenshots/home.png) | ![Create Convoy](./docs/screenshots/create-trip.png) |

| Convoy Lobby & Ready Sync | Live Mobile Navigation & Traffic |
| :---: | :---: |
| ![Convoy Lobby](./docs/screenshots/convoy-lobby.png) | <img src="./docs/screenshots/live-convoy-mobile.png" alt="Live Convoy Navigation Mobile" width="320" /> |

---

## 1. Problem Statement & Objectives

### The Real-Life Problem
When friends or families travel together in separate cars or bikes on highways, standard navigation apps (like Google Maps) only optimize for **a single vehicle**. Convoys end up juggling dangerous phone calls while driving, dropping static location pins in chat apps, and worrying about 24/7 location exposure after a trip finishes.

### Our Solution & Objectives
**Trip Mode** gives every convoy **one shared, temporary navigation room**:

- **Zero-Signup Onboarding:** A host creates a trip and shares a short invite code/QR; drivers join in seconds via scoped **Guest JWTs** (`POST /api/auth/guest`) after explicit GPS consent.
- **Live Convoy Intelligence:** Everyone sees all vehicles on **one live MapLibre GL map**, monitors exact route-projected gaps (`In formation` / `Drifting` / `Separated`), and receives off-route alerts.
- **Hands-Free Safety & Comms:** 1-tap **Quick Alerts** (`Slow down`, `Need fuel`, `Break`, `Food stop`, `Wait for me`), **Group Chat**, **Shared Pitstops**, **Push-to-Talk voice clips**, and **SOS Emergency Alerts** (with Web Push).
- **Privacy by Architecture:** Ending a trip (`POST /api/trips/:id/end`) immediately purges all live `TripPosition` coordinates from MongoDB, backed by a 24-hour MongoDB TTL index fail-safe.

---

## 2. System Architecture (MERN + Socket.IO)

```text
┌─────────────────────────────┐      REST API (HTTPS + JWT)      ┌──────────────────────────────────┐
│  React 19 Frontend (src/)   │ ───────────────────────────────▶ │  Node.js + Express 5 (server/)   │
│  • Vite + React Router 7    │                                  │  • Auth, Trips, Geo, Push, Admin │
│  • Tailwind v4 + MapLibre   │ ◀─── Live Events (Socket.IO) ─── │  • Helmet, CORS, Zod, Rate Limit │
└─────────────────────────────┘                                  └────────────────┬─────────────────┘
                                                                                  │
                                                  ┌───────────────────────────────┴───────────────────────────────┐
                                                  ▼                                                               ▼
                                   ┌──────────────────────────────┐                                ┌──────────────────────────────┐
                                   │ MongoDB (Mongoose 9)         │                                │ External Geo & Push APIs     │
                                   │ • 7 Schemas + 24h TTL Index  │                                │ • OSRM Routing & Photon Geo  │
                                   │ • Auto In-Memory Fallback    │                                │ • Web Push (VAPID)           │
                                   └──────────────────────────────┘                                └──────────────────────────────┘
```

### How Data Flows & Scales
1. **Guest & Admin JWT Auth (`server/auth.js`, `server/routes/auth.js`):** First visit automatically issues a 24h Guest JWT (`POST /api/auth/guest`); admins authenticate with `bcryptjs` (`POST /api/auth/login`). Middleware (`requireAuth` → `requireMember` → `requireHost` → `requireAdmin`) protects every endpoint.
2. **REST API + CRUD (`server/routes/*`):** Handles validated state mutations (`POST /api/trips`, `POST /api/trips/join`, `PATCH /api/trips/:id`, `PUT /api/trips/:id/positions`, `POST /api/trips/:id/end`, `DELETE /api/trips/:id/data`).
3. **Real-Time Socket.IO (`server/socket.js`):** Authenticated via `socketAuth`. Broadcasts are strictly isolated to `trip:<tripId>` (approved members only) and `user:<userId>` rooms.
4. **Batched GPS Writes & Anti-Spoof Guards (`server/routes/trips.js`):** Rejects low-accuracy fixes (`> 100m`) and implausible speed jumps (`> 200 km/h`). Broadcasts live coordinates immediately over Socket.IO while batching MongoDB writes to at most once every **10 seconds** per vehicle.
5. **Dual Storage Adapter (`server/store.js`):** Connects to MongoDB via Mongoose (`server/store/mongoStore.js`) when `MONGODB_URI` is set, with an automatic in-memory fallback (`server/store/memoryStore.js`) for local development.

---

## 3. Database Schema (MongoDB / Mongoose) & API Summary

Defined in `server/store/models.js` across **7 collections**:

| Collection / Model | Key Fields & Indexes | Purpose |
| :--- | :--- | :--- |
| `Trip` | `_id` (UUID), `host_id`, `invite_code` (unique), `threshold_km` (`2\|3\|5`), `status` (`lobby\|live\|ended`), `routes` | Core trip configuration, route geometry, and lifecycle state. |
| `TripMember` | `trip_id`, `user_id`, unique compound index `{ trip_id, user_id }`, `avatar`, `approved`, `ready`, `stats` | Enrolled drivers/passengers, vehicle badges, and approval/ready state. |
| `TripPosition` | `trip_id`, `user_id`, `lng`, `lat`, `speed_ms`, `along_km`, `off_route`, **TTL index (`expires_at`, `expireAfterSeconds: 0`)** | Latest vehicle coordinates; auto-expires after 24h and is purged immediately on trip end. |
| `TripMessage` | `trip_id`, `user_id`, `kind` (`chat\|quick\|sos`), `body`, indexed `{ trip_id, created_at }` | Group chat, 1-tap quick alerts, and SOS emergency messages. |
| `TripStop` | `trip_id`, `name`, `reason`, `lng`, `lat`, `status` (`suggested\|confirmed\|dismissed`) | Shared convoy pitstops and waypoints. |
| `Announcement` | `title`, `body`, `tone` (`info\|caution\|alert`), `active`, `expires_at` | System-wide admin banner announcements. |
| `PushSubscription` | `user_id`, `endpoint` (unique), `keys` (`p256dh`, `auth`) | Web Push VAPID subscriptions for background trip/SOS alerts. |

### REST API Endpoints
- **Auth:** `POST /api/auth/guest`, `POST /api/auth/login`, `GET /api/auth/me`
- **Trips & Convoy:** `GET /api/invites/:code`, `POST /api/trips`, `POST /api/trips/join`, `GET /api/trips/:id`, `PATCH /api/trips/:id`, `POST /api/trips/:id/end`, `DELETE /api/trips/:id/data`
- **Members, GPS, Chat & Stops:** `GET/PATCH/DELETE /api/trips/:id/members/:userId`, `GET/PUT /api/trips/:id/positions`, `GET/POST /api/trips/:id/messages`, `GET/POST/PATCH /api/trips/:id/stops`
- **Geo, Push & Admin:** `GET /api/geo/search|route|reroute`, `GET/POST/DELETE /api/notifications/*`, `GET /api/announcements`, `GET/POST/PATCH/DELETE /api/admin/*`, `GET /api/health`

---

## 4. End-to-End User Workflow & Pages

```text
  [1. Home /] ──▶ "Start a Convoy" ──▶ [2. Create /create] ──┐
       │                                                      ▼
       └──▶ "Join with Code" ──▶ [3. Join /join/:code] ──▶ [4. Lobby /lobby]
                                                              │
                                            Host clicks "Start Convoy" (status = live)
                                                              │
                                                              ▼
  [6. Summary /summary] ◀── Host clicks "End Trip" ─── [5. Live Trip /trip]
                          (purges all GPS positions)
```

| # | Route | File | Purpose & Key Elements |
| :-: | :--- | :--- | :--- |
| 1 | `/` | `src/pages/HomePage.tsx` | **Home**: Start/Join actions, active trip rejoin banner, saved trips list, workflow guide. |
| 2 | `/create` | `src/pages/CreateTripPage.tsx` | **Create Trip**: Origin/destination search, OSRM route preview, gap threshold (`2/3/5 km`), host vehicle setup. |
| 3 | `/join/:code` | `src/pages/JoinTripPage.tsx` | **Join Trip**: Invite preview card, vehicle/avatar picker, explicit GPS location-sharing consent. |
| 4 | `/lobby` | `src/pages/LobbyPage.tsx` | **Convoy Lobby**: Shareable invite code/QR, host member approval, ready toggle, synchronized departure. |
| 5 | `/trip` | `src/pages/LiveTripPage.tsx` | **Live Convoy Map**: MapLibre map, `ConvoyRail` gap tracker, GPS/Demo simulator, Quick Alerts, Chat, Pitstops, Push-to-Talk, SOS. |
| 6 | `/summary` | `src/pages/SummaryPage.tsx` | **Trip Summary**: Total distance, duration, arrival order, local save, permanent trip data deletion. |
| 7 | `/admin` | `src/pages/AdminPage.tsx` | **Admin Console**: Admin login, live platform stats, announcement composer, privacy purge controls. |
| 8 | `/privacy` | `src/pages/PrivacyPage.tsx` | **Privacy Policy**: Explains ephemeral GPS retention and immediate trip-end deletion. |

---

## 5. Project Structure & Code Quality

```text
tripmode/
├── index.html                  # Vite entry + dark-mode init
├── server/                     # Node.js + Express 5 + Socket.IO backend
│   ├── index.js                # App setup, Helmet CSP, CORS, global rate limit, SPA static serving
│   ├── config.js               # Zod-validated environment config (.env)
│   ├── auth.js                 # JWT signing/verification, RBAC middleware & socketAuth
│   ├── socket.js               # Authenticated Socket.IO rooms & avatar sync
│   ├── store.js                # Dual-mode store manager (MongoDB + In-Memory fallback)
│   ├── store/                  # models.js (7 Mongoose schemas), mongoStore.js, memoryStore.js
│   ├── lib/                    # convoy.js (Haversine/projection), inviteCode.js, push.js, rateBucket.js
│   ├── routes/                 # auth.js, trips.js, geo.js, notifications.js, admin.js
│   └── tests/                  # Vitest + Supertest API, convoy & notification tests
└── src/                        # React 19 + TypeScript frontend
    ├── main.tsx                # React root mount
    ├── router.tsx              # Lazy-loaded routes + RouteErrorFallback boundary
    ├── styles.css              # Tailwind CSS v4 + design tokens
    ├── lib/                    # api.ts, socket.ts, auth.ts, trip-sync.ts, convoy.ts, geo.ts, demo-nav.ts, sos.ts
    ├── components/             # UI.tsx, Layout.tsx, ConvoyMap.tsx, ConvoyRail.tsx, QuickAlerts.tsx, ChatPanel.tsx, StopsPanel.tsx, SosControls.tsx
    └── pages/                  # HomePage, CreateTripPage, JoinTripPage, LobbyPage, LiveTripPage, SummaryPage, AdminPage, PrivacyPage
```

---

## 6. How to Run & Verify

```bash
# 1. Install dependencies
npm install

# 2. Configure environment (.env from .env.example)
#    Set MONGODB_URI and JWT_SECRET (optional in dev; falls back to in-memory store)

# 3. Run Frontend (http://localhost:5173) + Backend (http://localhost:5000)
npm run dev
```

### Android App Download
- **Direct APK Install (v1.0.6 · 3.6 MB):** [Download `tripmode-release.apk`](https://github.com/Tusharjain-19/Tripmode_fsd/raw/main/mobile/release/tripmode-release.apk) (or local path [`mobile/release/tripmode-release.apk`](./mobile/release/tripmode-release.apk))
- **Play Store Bundle:** [`mobile/release/tripmode-release.aab`](./mobile/release/tripmode-release.aab)

### Useful Scripts
- **Health Check:** `GET http://localhost:5000/api/health` (confirms `"database": "mongodb"` or `"in-memory"`).
- **Typecheck & Lint:** `npm run typecheck` and `npm run lint`
- **Production Build:** `npm run build`
- **Tests:** `npm test`

---

## 7. About the Developers

| Developer | Role & Contributions | Links |
| :--- | :--- | :--- |
| **Tushar Jain** | Full Stack Architecture, Express/Socket.IO & MongoDB Engine, Security, Android Capacitor App & CI/CD | [tusharjain.in](https://tusharjain.in) · [GitHub (@Tusharjain-19)](https://github.com/Tusharjain-19) · `jaint0910@gmail.com` |
| **Ayush Kumar** | Frontend UI/UX, Convoy Screens, Interactive Map Flows & Testing | Co-Developer |
