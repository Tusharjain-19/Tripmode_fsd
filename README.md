# Trip Mode

## 1. What We Are Making

**Trip Mode** is a collaborative multi-vehicle road-trip web application built with **React (Vite + React Router + Tailwind CSS + MapLibre GL)** and **Node.js (Express + Socket.IO + MongoDB)**.

When friends or families travel together in separate cars or bikes, they usually juggle phone calls and separate map apps to stay together. Trip Mode gives everyone **one shared convoy room** where:

- One host creates a trip, picks the agreed route, and gets a short **invite code**.
- Other drivers join with the code (no signup required), pick their vehicle badge/color, and share their live GPS location **only while the trip is active**.
- Everyone sees all vehicles on **one live map**, monitors convoy distance gaps (`In formation` / `Drifting` / `Separated`), sends **quick driving alerts**, **group chat**, **pitstop suggestions**, **Push-to-Talk voice clips**, and **SOS alerts**.
- When the trip ends, all live GPS coordinates are automatically deleted.

---

## 2. How It Works (Architecture)

```text
┌───────────────────────────┐       REST API (fetch + JWT)        ┌──────────────────────────────┐
│  React Frontend (src/)    │ ──────────────────────────────────▶ │  Node.js + Express (server/) │
│  • Vite + React Router    │                                     │  • Auth, Trips, Stops, Admin │
│  • Tailwind CSS + MapLibre│ ◀──── Live Events (Socket.IO) ───── │  • Rate limits & speed check │
└───────────────────────────┘                                     └──────────────┬───────────────┘
                                                                                 │
                                                                                 ▼
                                                                  ┌──────────────────────────────┐
                                                                  │ MongoDB (Mongoose)           │
                                                                  │ + Auto In-Memory Fallback    │
                                                                  └──────────────────────────────┘
```

### How Data Flows

1. **Automatic Guest Identity (`POST /api/auth/guest`)**: On first visit, the browser requests an anonymous guest JWT (`Bearer` token) stored in `localStorage`. No login screen blocks drivers.
2. **REST API (`src/lib/api.ts` → `server/routes/*`)**: Used for actions that change state in the database (create trip, preview invite, join trip, approve members, save pitstops, end trip).
3. **Real-Time Socket.IO (`src/lib/socket.ts` → `server/socket.js`)**: Each trip has a Socket.IO room (`trip:<tripId>`). Whenever any vehicle moves, sends a message, toggles ready, or starts/ends the trip, the server broadcasts the event to everyone in that room.
4. **Database (`server/store.js`)**: Uses MongoDB via Mongoose when `MONGODB_URI` is set in `.env`, or automatically falls back to an in-memory store for zero-setup local demos.

---

## 3. End-to-End User Workflow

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

1. **Home (`/`)**: User either starts a new convoy, enters/scans a convoy invite code, rejoins an active trip, or reviews saved trips.
2. **Create Trip (`/create`)** _(Host)_: Chooses origin, destination, route corridor (from OSRM), convoy gap threshold (`2 / 3 / 5 km`), approval rule, and host vehicle info → backend creates trip and auto-enrolls host as **Member A**.
3. **Join Trip (`/join/:code`)** _(Member)_: Previews the trip name, destination, and vehicle count → enters driver name, vehicle label, type (`car`/`bike`), color, and checks location-sharing consent → joins trip.
4. **Convoy Lobby (`/lobby`)** _(Everyone)_:
   - Host copies/shares the invite code or link, approves/removes pending members, and clicks **Start Convoy Navigation**.
   - Members toggle **I'm Ready** and automatically transition to `/trip` as soon as the host starts.
5. **Live Convoy Navigation (`/trip`)** _(Everyone)_:
   - Live MapLibre map with route corridor and moving vehicle markers (supports both real browser GPS and a built-in demo simulator).
   - **Convoy Rail** showing every vehicle's gap to the leader and status (`Leading`, `In formation`, `Drifting`, `Separated`, `Arrived`).
   - **Quick Alerts** (`Slow down`, `Need fuel`, `Break`, `Food stop`, `Wait for me`), **Group Chat**, **Pitstop Finder/Suggestions**, **SOS Alert**, and **Push-to-Talk**.
   - Host ends the trip → backend deletes all `TripPosition` records and moves everyone to `/summary`.
6. **Trip Summary (`/summary`)**: Displays total distance, duration, longest convoy gap, arrival order, and lets the user save the trip locally or delete trip data.
7. **Admin Console (`/admin`)** _(Optional)_: Admin login (`POST /api/auth/login`) to monitor total/live trips and broadcast system-wide announcements.

---

## 4. All Pages Design (Build Order)

Before building pages, we create a small shared UI foundation so every page looks consistent and stays easy to read:

- **Shared Foundation (`src/components/`)**:
  - `UI.tsx` — `Button`, `Card`, `Input`, `Badge`, `VehicleChip`, `Segmented`, `Icon`.
  - `Layout.tsx` — App header (brand logo, back button, day/night theme toggle) + announcement banner.
  - `ConvoyMap.tsx` — Clean MapLibre GL wrapper for route previews and live vehicle markers.

Then we build the **7 pages one by one**:

| #   | Route         | File                           | Purpose & Key Elements                                                                                                                                              | Backend / Sync Used                                                                                               |
| --- | ------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 1   | `/`           | `src/pages/HomePage.tsx`       | **Home**: Quick "Start a Convoy" & "Join with Code" actions, active trip rejoin banner, saved trips list, and 3-step workflow guide.                                | `ensureGuest()`, `useRestoreTrip()`                                                                               |
| 2   | `/create`     | `src/pages/CreateTripPage.tsx` | **Create Trip**: Origin & destination search (`searchPlaces`), route options preview (`fetchRoutes`), convoy rules (`thresholdKm`, `approval`), host vehicle setup. | `createTripRemote()` → `POST /api/trips`                                                                          |
| 3   | `/join/:code` | `src/pages/JoinTripPage.tsx`   | **Join Trip**: Invite preview card, invalid/revoked error state, driver name + vehicle picker + explicit GPS consent checkbox.                                      | `invitePreview()`, `joinTripRemote()`                                                                             |
| 4   | `/lobby`      | `src/pages/LobbyPage.tsx`      | **Convoy Lobby**: Shareable invite code/link + QR modal, live member list, host approval controls, member ready toggle, route map preview, synchronized departure.  | `useMembers()`, `useTripStatus()`, `updateTripRemote()`, `setMemberApproval()`                                    |
| 5   | `/trip`       | `src/pages/LiveTripPage.tsx`   | **Live Convoy Map**: Full-screen map, Convoy Rail (gaps & speeds), GPS/Demo mode switch, Quick Alerts, Chat, Pitstops, SOS modal, Push-to-Talk, End/Leave trip.     | `usePositions()`, `usePublishPosition()`, `useMessages()`, `useStops()`, `useVoiceBroadcast()`, `endTripRemote()` |
| 6   | `/summary`    | `src/pages/SummaryPage.tsx`    | **Trip Summary**: Distance, duration, longest gap, pitstops count, arrival list, save trip to `localStorage`, delete trip data.                                     | `tripStore` (`summary`, `deleteData`)                                                                             |
| 7   | `/admin`      | `src/pages/AdminPage.tsx`      | **Admin Console**: Admin sign-in, live platform stats (`trips`, `live_trips`, `members`, `messages`), recent trips list, announcement composer.                     | `signInAdmin()`, `/api/admin/overview`, `/api/admin/announcements`                                                |

---

## 5. Project Structure

```text
tripmode/
├── index.html              # Vite HTML entry + fonts + dark-mode init
├── server/                 # Node.js + Express + Socket.IO backend
│   ├── index.js            # Server entry point (port 5000)
│   ├── config.js           # Environment config
│   ├── auth.js             # JWT helpers & auth middleware
│   ├── store.js            # Mongoose models + in-memory fallback
│   ├── socket.js           # Socket.IO rooms & PTT relay
│   └── routes/             # auth.js, trips.js, admin.js
└── src/                    # React frontend
    ├── main.tsx            # React root mount
    ├── router.tsx          # React Router DOM route table
    ├── styles.css          # Tailwind CSS v4 + design tokens
    ├── lib/                # api.ts, socket.ts, auth.ts, trip-sync.ts, geo.ts, convoy.ts, nav.ts, sos.ts
    ├── components/         # Shared UI kit (UI.tsx, Layout.tsx, AnnouncementBar.tsx, ConvoyMap.tsx)
    └── pages/              # 7 pages (Home, CreateTrip, JoinTrip, Lobby, LiveTrip, Summary, Admin)
```

---

## 6. How to Run

```bash
npm install
npm run dev
```

- **Frontend**: `http://localhost:5173` (Vite proxies `/api` and `/socket.io` to `http://localhost:5000`)
- **Backend**: `http://localhost:5000`
- **Checks**: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`

# tripmode_FSD
