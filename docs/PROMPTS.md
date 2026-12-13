# Trip Mode — Step-by-Step Build Prompts (Antigravity / any AI coding agent)

## How to use

1. Create `docs/` in your project root. Put `PROJECT.md` (your original spec), `DESIGN.md`, `FRONTEND.md`, `BACKEND.md`, `MONGODB_SETUP.md` there.
2. Run prompts **in order, one per session/task**. Don't paste the next until the current one's "Done when" check passes on your machine.
3. After each step: `git add . && git commit -m "step X"` — so you can roll back when the agent breaks something.
4. If the agent drifts, paste: _"Stop. Re-read docs/<file>.md section X and follow it exactly."_

Do the manual Atlas setup (MONGODB_SETUP.md Parts B–C1) yourself before Prompt 2. Never paste your real connection string into an AI chat — put it in `.env` yourself.

---

## Prompt 0 — Audit existing project

```text
Read docs/PROJECT.md, docs/DESIGN.md, docs/FRONTEND.md, docs/BACKEND.md and docs/MONGODB_SETUP.md fully.
Then inspect the existing codebase (server/ and src/). Do NOT write code yet.
Produce a report:
1. What already exists and works (especially src/lib/* and server/*).
2. What is missing or conflicts with the docs.
3. Package.json scripts and dependencies vs. what the docs require.
4. A numbered list of risks.
Keep existing working code; we will only change what conflicts with the docs.
```

## Prompt 1 — Backend foundation (B1)

```text
Follow docs/BACKEND.md sections 1, 2, 3 and step B1.
- Ensure package.json has "type": "module" and scripts: dev (runs Vite + nodemon server concurrently), server, build, test, typecheck, lint.
- Create/align server/config.js (zod-validated env, fail fast in production), server/index.js (Express + http server + Socket.IO instance, helmet, cors from CLIENT_ORIGIN, json limit 100kb), and GET /api/health returning { ok: true, db }.
- Create .env.example with every key from BACKEND.md §2 using fake values. Make sure .gitignore contains .env.
Done when: `npm run server` starts and `curl localhost:5000/api/health` returns ok.
```

## Prompt 2 — MongoDB + store (B2)

```text
Follow docs/BACKEND.md §3 (Store interface) and §4 (Data Models), and docs/MONGODB_SETUP.md Part C3.
- server/store/models.js with all schemas, including: unique {tripId,userId} on Member, unique {tripId,memberId} on TripPosition, TTL index on TripPosition.expiresAt, unique code on Trip.
- server/store/mongoStore.js and server/store/memoryStore.js implementing the SAME async interface.
- server/store.js initStore(): Mongo if MONGODB_URI set, memory otherwise (never memory in production), syncIndexes, loud console warning for memory mode.
- Routes must never import mongoose directly.
Done when: health shows db "mongo" with my .env, and "memory" when I remove MONGODB_URI.
```

## Prompt 3 — Auth (B3)

```text
Follow docs/BACKEND.md §5.
Implement server/auth.js (signToken, requireAuth, requireAdmin, socketAuth, requireMember(tripId), requireHost(tripId)) and server/routes/auth.js (POST /api/auth/guest, POST /api/auth/login with bcrypt compare against ADMIN_PASSWORD_HASH).
Add express-rate-limit: 10/min on /api/auth/*.
Done when: guest endpoint returns a token; admin login works with correct password and returns 401 otherwise.
```

## Prompt 4 — Geo proxy (B4)

```text
Follow docs/BACKEND.md §7.
Create server/routes/geo.js: GET /api/geo/search (Photon, fallback Nominatim with GEOCODER_USER_AGENT header) and GET /api/geo/route (OSRM demo, alternatives=3, geojson, overview=full).
Normalise responses to the shapes in the API table. Add a 10-minute in-memory cache. Handle upstream timeouts (8s) with a clean 502 error.
Done when: /api/geo/search?q=Mysore returns places and /api/geo/route returns at least one route with distanceKm and durationMin.
```

## Prompt 5 — Trips API (B5 + B6)

```text
Follow docs/BACKEND.md §6 (all trip routes, invite code rules, join rules).
Validate every body with zod. Enforce requireMember/requireHost on every trip route.
Every mutating route must emit the matching socket event to room "trip:<id>" (member:joined, member:updated, member:removed, trip:status, stop:new).
Done when: using Thunder Client I can create a trip, preview the invite, join from a second guest token, approve, toggle ready, and set status live. Wrong user gets 403.
```

## Prompt 6 — Socket core + position pipeline (B7 + B8)

```text
Follow docs/BACKEND.md §8 and §9 exactly.
- socket auth, trip:join with membership check, trip:state to joining socket, presence on disconnect.
- position:update pipeline: zod validation, accuracy filter, 200 km/h speed check, project onto route with @turf/nearest-point-on-line to get alongKm, member stats (distanceKm, maxGapKm, arrivedAt within 300 m of destination), convoy status calc in server/lib/convoy.js, broadcast every accepted fix, write to Mongo at most every 10 s per member.
- per-socket token bucket rate limits from §8.
Write unit tests for lib/convoy.js thresholds (In formation ≤ 50% threshold, Drifting ≤ threshold, Separated > threshold, Leading, Arrived).
Done when: tests pass and a small node script using socket.io-client sending positions for 2 members receives position:updated with correct status.
```

## Prompt 7 — Chat, alerts, stops, SOS, PTT, end trip, admin (B9–B12)

```text
Follow docs/BACKEND.md §8 (remaining events), §10 (end trip order), and admin routes in §6.
- chat:send, alert:send, sos:raise/resolve (sos bypasses rate limit), stops REST + events.
- ptt:clip: relay only, never store; reject durationMs > 10000; maxHttpBufferSize 512 KB.
- POST /api/trips/:id/end: flush positions → compute summary from member stats → save → deleteMany positions → emit trip:status ended with summary → socketsLeave.
- DELETE /api/trips/:id/data, GET /api/announcements/active, admin overview + announcements (io.emit announcement:new).
- Graceful SIGTERM shutdown.
Done when: after ending a trip, the trippositions collection has zero docs for it and the summary is returned.
```

## Prompt 8 — Backend tests (B13)

```text
Add vitest + supertest + mongodb-memory-server tests under server/tests:
auth flow, create/join/approve/start, permissions (non-member 403, non-host 403), invite revoked 410, end trip purges positions and returns summary, speed-check rejection.
Done when: `npm test` is green.
```

---

## Prompt 9 — Frontend foundation (F0)

```text
Follow docs/DESIGN.md §2 (all tokens), §2.9, §3, §4 and docs/FRONTEND.md §1–§3, step F0.
- styles.css: Tailwind v4 with @theme tokens for light and .dark overrides; Roboto, Roboto Mono, Material Symbols Rounded in index.html; dark-mode init script in index.html before React mounts.
- components/UI.tsx: Button (filled, tonal, outlined, text, danger, loading), Card, Input (filled style, floating label, error), Badge, Chip, VehicleChip, Segmented, Icon, Modal (focus trap, Esc), Toast.
- components/Layout.tsx: app bar with back button, logo, theme toggle; announcement banner; offline/reconnecting banner.
- components/BottomSheet.tsx: 3 snap points on mobile, renders as 408px left side panel at ≥1024px.
- A dev-only /dev route that shows every component in light and dark.
Match DESIGN.md exactly: colors, radii, shadows, 48px touch targets, focus rings.
Done when: /dev looks like Google Maps-grade UI in both themes and passes keyboard navigation.
```

## Prompt 10 — Map component

```text
Follow docs/FRONTEND.md §5 and docs/DESIGN.md §4.7, §4.8, §6.
Build components/ConvoyMap.tsx with MapLibre GL and OpenFreeMap style.
- Create the map once; update GeoJSON sources with setData, never re-create.
- Route with casing, alternative routes (clickable), origin/destination markers.
- HTML vehicle markers: color circle, heading cone, self accuracy halo + pulse, status ring for Drifting/Separated, label at zoom ≥ 13, offline 50% opacity.
- Smooth marker interpolation with requestAnimationFrame; disabled under prefers-reduced-motion.
- Camera modes follow / overview / free with recenter FAB when user pans.
- Theme switch swaps style and re-adds layers on style.load. Cleanup map.remove().
Done when: /dev shows a sample route with 3 fake moving vehicles.
```

## Prompt 11 — Client libs + store

```text
Follow docs/FRONTEND.md §4.1–§4.7.
Align (don't blindly rewrite) src/lib/api.ts, auth.ts, socket.ts (rejoin room on every reconnect, expose connection state), trip-sync.ts hooks, nav.ts (GPS watcher with throttling rules, wake lock, demo simulator using @turf/along), convoy.ts, sos.ts, ptt.ts; and store/tripStore.ts with zustand, persisting only tripmode.active and tripmode.saved.
Add unit tests for convoy.ts, geo.ts, api.ts 401 retry, and simulator progression.
Done when: typecheck and tests pass.
```

## Prompt 12 — Home page (F1)

```text
Build src/pages/HomePage.tsx per docs/DESIGN.md §5.1 and docs/FRONTEND.md step F1.
ensureGuest on mount, rejoin banner, Start a Convoy / Join with Code (6 auto-advance boxes, paste support, uppercase, excludes 0/O/1/I), how-it-works steps, saved trips list with empty state.
Done when: acceptance checks in FRONTEND.md F1 pass.
```

## Prompt 13 — Create Trip page (F2)

```text
Build src/pages/CreateTripPage.tsx per docs/DESIGN.md §5.2 and docs/FRONTEND.md step F2.
Full-screen map + BottomSheet/side panel with 3-step stepper (Route → Rules → Your vehicle). Debounced place search (350 ms), "Use my location", route alternatives as cards synced with the map, fitBounds with padding, sticky footer. Submit → createTripRemote → /lobby.
Include loading skeletons and error banners.
Done when: acceptance checks in FRONTEND.md F2 pass.
```

## Prompt 14 — Join page (F3)

```text
Build src/pages/JoinTripPage.tsx per docs/DESIGN.md §5.3 and docs/FRONTEND.md step F3.
Invite preview, invalid/revoked state (404/410), form with taken colors disabled, required location consent checkbox with exact text from DESIGN.md, Join → lobby.
Done when: acceptance checks in FRONTEND.md F3 pass using an incognito window.
```

## Prompt 15 — Lobby page (F4)

```text
Build src/pages/LobbyPage.tsx per docs/DESIGN.md §5.4 and docs/FRONTEND.md step F4.
Invite code (mono), copy, Web Share with fallback, QR modal (qrcode.react), route preview map (non-interactive), live member list, host approve/remove, member ready toggle, host Start (shows ready count). useTripStatus moves everyone to /trip.
Done when: acceptance checks in FRONTEND.md F4 pass with host + 2 members in separate browsers.
```

## Prompt 16 — Live Trip page part 1 (map, convoy, alerts)

```text
Build src/pages/LiveTripPage.tsx sub-steps 1–3 from docs/FRONTEND.md F5, per docs/DESIGN.md §3.2, §3.3, §4.9–§4.11, §5.5.
Full-screen ConvoyMap, top pill (trip name, ETA, connection dot, DEMO badge), GPS/Demo switch in overflow menu, other vehicles via usePositions, ConvoyRail in bottom sheet (Convoy tab), quick-alert chips + incoming banner with chime and vibration, aria-live regions. Wake lock while on this page.
Done when: 3 demo tabs show correct Leading / In formation / Drifting / Separated as I change one tab's simulated speed.
```

## Prompt 17 — Live Trip page part 2 (chat, stops, SOS, PTT, end)

```text
Continue LiveTripPage sub-steps 4–8 from docs/FRONTEND.md F5, per DESIGN.md §4.12, §4.13.
Chat tab (history pagination + live), Stops tab (suggest at my location or tapped point, vote, host accept), SOS long-press 1.5 s with progress ring + receiver full-screen overlay with Navigate (Google Maps deep link), Call, Acknowledge; PTT hold-to-talk with 10 s limit, receive queue, audio unlock on first tap; host End trip confirm dialog, member Leave.
Done when: every feature reaches all 3 tabs and End moves everyone to /summary.
```

## Prompt 18 — Summary + Admin (F6 + F7)

```text
Build src/pages/SummaryPage.tsx (DESIGN.md §5.6, FRONTEND.md F6) and src/pages/AdminPage.tsx (DESIGN.md §5.7, FRONTEND.md F7).
Summary: stat grid with tabular numbers, arrival order, save to tripmode.saved, host delete data with confirm.
Admin: sign-in (token in sessionStorage), KPI cards, recent trips table, announcement composer; published announcement shows as banner in other tabs live.
Add route guards and lazy loading per FRONTEND.md §7.
Done when: acceptance checks F6 and F7 pass.
```

## Prompt 19 — Polish + audit

```text
Audit the whole app against docs/DESIGN.md §7 (accessibility) and §4.15 (empty/loading/error states), and FRONTEND.md §8 (quality gates).
Fix: missing aria-labels, focus traps, contrast issues, skeletons, error banners, reconnecting banner, reduced motion.
Run typecheck, lint, test, build and fix all errors. Report Lighthouse mobile scores for Home.
Do not add new features.
```

## Prompt 20 — Deploy prep

```text
Follow docs/MONGODB_SETUP.md Part F.
- Server must use process.env.PORT and CLIENT_ORIGIN (comma-separated list) for CORS + Socket.IO.
- Frontend uses VITE_API_URL for both fetch and socket.
- Add vercel.json SPA rewrite.
- Write README "Deploy" section listing every env var for Render and Vercel.
Do not put any real secrets in files.
Done when: `npm run build` works and a production-mode local run (NODE_ENV=production with MONGODB_URI) passes the smoke test.
```
