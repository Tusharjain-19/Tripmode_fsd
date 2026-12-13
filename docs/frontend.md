# Trip Mode — Frontend Guide (React + Vite + Tailwind v4 + MapLibre)

> Visual rules live in DESIGN.md. API/socket contracts live in BACKEND.md. This file is the build plan.

---

## 1. Packages

```bash
npm i react react-dom react-router-dom maplibre-gl socket.io-client zustand qrcode.react \
      @turf/nearest-point-on-line @turf/helpers @turf/length @turf/along @turf/bbox clsx
npm i -D vite @vitejs/plugin-react typescript tailwindcss @tailwindcss/vite vitest @testing-library/react jsdom eslint
```

| Package        | Why                                                        |
| -------------- | ---------------------------------------------------------- |
| `maplibre-gl`  | Free, open-source vector map (no Google/Mapbox bill)       |
| `zustand`      | Small global store (`tripStore`) without Redux boilerplate |
| `@turf/*`      | Along-route distance, demo simulator, fit bounds           |
| `qrcode.react` | Lobby QR modal                                             |

---

## 2. Vite Config

```ts
// vite.config.ts
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      "/api": "http://localhost:5000",
      "/socket.io": { target: "http://localhost:5000", ws: true },
    },
    allowedHosts: [".trycloudflare.com"], // for phone testing over HTTPS tunnel (§9)
  },
});
```

`.env` (frontend): `VITE_API_URL=` (empty in dev → uses proxy; set to the Render URL in production).

---

## 3. Folder Structure

```text
src/
├── main.tsx
├── router.tsx
├── styles.css                  # @import "tailwindcss"; @theme { tokens from DESIGN.md }
├── lib/
│   ├── api.ts                  # fetch wrapper: base URL, Bearer token, JSON, error → ApiError
│   ├── auth.ts                 # ensureGuest(), getToken(), signInAdmin()
│   ├── socket.ts               # singleton socket, connect(token), typed emit/on helpers
│   ├── trip-sync.ts            # hooks: useMembers, useTripStatus, usePositions, useMessages, useStops...
│   ├── geo.ts                  # haversine, formatKm, formatDuration
│   ├── convoy.ts               # alongKm projection + status (mirror of server lib/convoy.js)
│   ├── nav.ts                  # GPS watcher, wake lock, demo simulator
│   ├── sos.ts                  # SOS raise/resolve + Google Maps deep link
│   └── ptt.ts                  # MediaRecorder capture + playback queue
├── store/
│   └── tripStore.ts            # zustand: trip, me, members, positions, messages, stops, summary
├── components/
│   ├── UI.tsx                  # Button, Card, Input, Badge, VehicleChip, Segmented, Icon, Chip, Modal, Toast
│   ├── Layout.tsx              # AppBar, theme toggle, announcement banner, offline banner
│   ├── ConvoyMap.tsx           # MapLibre wrapper
│   ├── BottomSheet.tsx         # 3 snap points; on ≥1024px renders as side panel
│   ├── ConvoyRail.tsx
│   ├── ChatPanel.tsx
│   ├── StopsPanel.tsx
│   ├── QuickAlerts.tsx
│   ├── SosButton.tsx / SosOverlay.tsx
│   └── PttButton.tsx
└── pages/                      # 7 pages
```

Rule: **pages compose components; components never call `api.ts` directly** — they get data via hooks from `trip-sync.ts`. Keeps pages testable and logic in one place.

---

## 4. Core Libraries — Responsibilities

### 4.1 `api.ts`

```ts
export async function api<T>(path: string, opts: RequestInit = {}): Promise<T>;
```

- Prefix `import.meta.env.VITE_API_URL ?? ''`.
- Attach `Authorization: Bearer ${getToken()}`.
- On 401 → clear token, call `ensureGuest()` once, retry once.
- Throw `ApiError {status, code, message}` — pages show `message` in an inline error banner.

Exports: `createTripRemote, invitePreview, joinTripRemote, getTrip, updateTripRemote, setMemberApproval, removeMember, setReady, fetchMessages, addStop, endTripRemote, getSummary, deleteTripData, searchPlaces, fetchRoutes, adminOverview, publishAnnouncement`.

### 4.2 `socket.ts`

- One socket for the whole app: `io(API_URL, { auth: { token }, transports: ['websocket'] , autoConnect: false })`.
- On `connect` (and every **reconnect**) re-emit `trip:join` for the current trip — otherwise users silently drop out of the room after a network blip.
- Expose `connectionState` (connected / reconnecting / offline) to the store for the banner.

### 4.3 `tripStore.ts` (zustand)

State: `trip, me, members (Record<id,Member>), positions (Record<memberId,Pos>), messages[], stops[], summary, activeSos, mode ('gps'|'demo')`.
Persist **only** `{tripId, memberId, tripName, status}` to `localStorage` key `tripmode.active` (for the Home rejoin banner). Saved trips: `tripmode.saved` (array of summaries).

### 4.4 `trip-sync.ts` hooks

| Hook                          | Does                                                                                                 |
| ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| `useRestoreTrip()`            | On app load, reads `tripmode.active`, fetches `GET /trips/:id`, routes to the right page by status   |
| `useMembers()`                | Initial fetch + listens `member:*`                                                                   |
| `useTripStatus()`             | Listens `trip:status`; on `live` → navigate `/trip`; on `ended` → store summary, navigate `/summary` |
| `usePositions()`              | Listens `position:updated`, writes to store                                                          |
| `usePublishPosition(enabled)` | Starts GPS or demo source (from `nav.ts`), emits `position:update` (throttled)                       |
| `useMessages()`               | Paginated history + `chat:new` / `alert:new`                                                         |
| `useStops()`                  | `stop:new` / `stop:updated`                                                                          |
| `useVoiceBroadcast()`         | PTT send + receive queue                                                                             |
| `useAnnouncements()`          | `/api/announcements/active` + `announcement:new`                                                     |

### 4.5 `nav.ts` — GPS + Demo

**Real GPS:**

```ts
navigator.geolocation.watchPosition(cb, err, {
  enableHighAccuracy: true,
  maximumAge: 2000,
  timeout: 15000,
});
```

- Emit when ≥ 2s since last emit **or** moved ≥ 20m; heartbeat at least every 15s when stationary.
- Drop fixes with `accuracy > 100`.
- `speed` from API is m/s and often `null` → compute from consecutive fixes if null.
- Request **Screen Wake Lock** (`navigator.wakeLock.request('screen')`) while on `/trip`; re-request on `visibilitychange`.

**Demo simulator:** walks along the route geometry using `@turf/along` at a configurable speed (40–90 km/h with ±10% noise) and emits the same payload shape. Each tab can be a different simulated vehicle → you can test a full convoy on one laptop.

### 4.6 `convoy.ts`

Same math as backend §9 (project to route → `alongKm` → gap to leader → status). Server is source of truth; client uses it only for instant optimistic UI of _your own_ marker.

### 4.7 `ptt.ts`

- `MediaRecorder` with first supported of `audio/webm;codecs=opus`, `audio/mp4` (Safari).
- Hard stop at 10s. Send `ArrayBuffer` via `ptt:clip`.
- Receiving: queue clips, play sequentially with `new Audio(URL.createObjectURL(new Blob([buf], {type: mime})))`, revoke URL after `ended`.
- Browsers block autoplay until a user gesture — unlock audio on the first tap on `/trip` (play a silent clip).

---

## 5. `ConvoyMap.tsx` API

```tsx
<ConvoyMap
  mode="preview" | "live"
  route={GeoJSON.LineString}
  alternatives?={GeoJSON.LineString[]}
  onSelectAlternative?={(i) => void}
  vehicles?={VehicleMarker[]}      // {id, lat, lng, heading, color, status, label, isMe, accuracyM, online}
  stops?={Stop[]}
  camera="follow" | "overview" | "free"
  meId?={string}
  interactive?={boolean}
/>
```

Implementation rules:

- Create map once in `useEffect` with `useRef`; **never re-create on prop change** — update sources with `map.getSource(id).setData()`.
- Route + casing + alternatives = GeoJSON `line` layers (styles in DESIGN.md §4.8).
- Vehicles = HTML `maplibregl.Marker` elements (easy styling, ≤ 12 vehicles so performance is fine). Interpolate position between updates with `requestAnimationFrame`.
- `follow`: `easeTo({center: me, bearing: heading, zoom: 15})` on each fix; user drag → switch to `free`, show recenter FAB.
- `overview`: `fitBounds(bbox(all vehicles + destination), {padding: 80})`.
- Clean up with `map.remove()` on unmount.
- Map style URL from DESIGN.md §6; swap style on theme change with `map.setStyle()` and re-add layers on `style.load`.

---

## 6. Page Build Steps (in order)

Each step: build → run → tick the acceptance checks → commit.

### F0 — Foundation

- Tailwind v4 tokens in `styles.css` (`@theme`), fonts + Material Symbols in `index.html`, dark-mode init script.
- `UI.tsx`, `Layout.tsx`, `BottomSheet.tsx`, `ConvoyMap.tsx` (preview mode only).
- ✅ A `/dev` route (dev-only) renders every component in light + dark.

### F1 — Home `/`

- `ensureGuest()` on mount; rejoin banner from `tripmode.active`; code input (6 boxes, paste support, uppercase); saved trips from `tripmode.saved`.
- ✅ Fresh browser gets a token in localStorage. Typing a code navigates to `/join/:code`.

### F2 — Create `/create`

- 3-step stepper (DESIGN.md §5.2). Search inputs debounce 350ms → `searchPlaces`. When both set → `fetchRoutes` → render alternatives, select one.
- "Use my location" → reverse fill origin with coordinates label "Current location".
- Submit → `createTripRemote` → save `tripmode.active` → navigate `/lobby`.
- ✅ Route draws, alternatives selectable, trip created, host is member A.

### F3 — Join `/join/:code`

- `invitePreview` → preview card or invalid state (404/410). Taken colors disabled. Consent checkbox required.
- ✅ Second browser (incognito) joins; host lobby updates live.

### F4 — Lobby `/lobby`

- Invite code + copy + Web Share + QR modal (`qrcode.react` with join URL).
- Live member list (`useMembers`), host approve/remove, member ready toggle.
- Host "Start" → `updateTripRemote({status:'live'})`. Everyone navigates via `useTripStatus`.
- ✅ Approval mode "host" shows pending member; approving updates both screens; Start moves all tabs to `/trip`.

### F5 — Live Trip `/trip` (biggest page — split into sub-steps)

1. Full-screen map + route + my marker (GPS/demo switch).
2. Other vehicles via `usePositions`, ConvoyRail with status/gaps.
3. Quick alerts chips + incoming alert banner (sound + vibrate).
4. Chat tab.
5. Stops tab (suggest current location / tap map; vote; accept by host).
6. SOS (long-press) + SosOverlay for receivers.
7. PTT button.
8. Host End (confirm dialog) / member Leave.

- ✅ With 3 demo tabs: statuses change correctly when you slow one vehicle; chat/alerts/SOS/PTT reach all tabs; End moves all to `/summary`.

### F6 — Summary `/summary`

- Reads summary from store (or `getSummary` if refreshed). Save → push to `tripmode.saved`, clear `tripmode.active`. Delete data (host) → `deleteTripData`.
- ✅ Numbers match what happened in demo run.

### F7 — Admin `/admin`

- `signInAdmin` → token in **sessionStorage** (not localStorage). KPI cards, recent trips, announcement composer.
- ✅ Published announcement appears as banner in other tabs instantly.

---

## 7. Routing (`router.tsx`)

```tsx
/            HomePage
/create      CreateTripPage
/join/:code  JoinTripPage
/lobby       LobbyPage      (guard: active trip, status lobby)
/trip        LiveTripPage   (guard: active trip, status live)
/summary     SummaryPage    (guard: summary in store or tripmode.active ended)
/admin       AdminPage
*            NotFound → link home
```

Guards redirect to `/` with a toast if state is missing. Lazy-load `LiveTripPage`, `CreateTripPage` and `AdminPage` (`React.lazy`) — MapLibre is large; keep Home fast.

---

## 8. Quality Gates

- `npm run typecheck` — no `any` in `lib/` and `store/`.
- `npm test` — unit tests for `convoy.ts` (status thresholds), `geo.ts`, `api.ts` retry logic, simulator.
- Lighthouse mobile on Home: Performance ≥ 85, Accessibility ≥ 95.

---

## 9. Testing on a Real Phone (important)

Browsers only allow GPS, microphone and wake lock on **HTTPS** (or `localhost`). Opening `http://192.168.x.x:5173` on your phone **will not get location**.

Free fix — Cloudflare quick tunnel:

```bash
# install cloudflared once (Windows: winget install Cloudflare.cloudflared)
cloudflared tunnel --url http://localhost:5173
```

Open the printed `https://xxxx.trycloudflare.com` URL on your phone. The Vite proxy forwards `/api` and `/socket.io` to your backend.

### Known browser limitation — tell users

Mobile browsers pause GPS when the screen locks or the tab goes to background. Wake Lock keeps the screen on while the app is open. Real background tracking needs a native wrapper (e.g., Capacitor) — a later phase, not v1.
