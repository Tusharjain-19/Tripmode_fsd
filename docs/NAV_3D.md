# Trip Mode — 3D Vehicles + Turn-by-Turn Navigation (Google Maps–style)

> Add-on to DESIGN.md, FRONTEND.md and BACKEND.md. Where this file conflicts with them, **this file wins** (it replaces DESIGN.md §4.7 vehicle markers and the 2D-only map approach).
> Build it **after** Prompt 18 (all pages working with 2D markers). 3D is a layer on top of a working app, not a starting point.

---

## 0. Reality Check (read first)

| Want                                                     | Reality                                                | What we do                                                                                                               |
| -------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Google's exact 3D cars                                   | Google's assets are proprietary; you can't copy them   | Free **CC0 / CC-BY glTF models** (Kenney.nl, Quaternius, Poly Pizza). Check each model's license and keep a `CREDITS.md` |
| 3D cars on the map                                       | MapLibre has no built-in 3D marker                     | **three.js custom layer** inside MapLibre (official MapLibre pattern for 3D models)                                      |
| Google turn-by-turn data                                 | Google Directions API costs money                      | **OSRM** `steps=true` gives maneuvers; `osrm-text-instructions` turns them into English text                             |
| Voice guidance                                           | Google voice is theirs                                 | Browser **Web Speech API** (`speechSynthesis`), free, works offline-ish on Android Chrome                                |
| Speed limits, live traffic, "17 min slower" with traffic | Needs paid traffic data                                | Show alternative route deltas based on **OSRM duration only** (no live traffic). Label honestly                          |
| Works on every phone                                     | 3D on a cheap phone at 60 km/h drains battery and lags | **Auto fallback to 2D** sprite markers on weak devices or zoomed-out views                                               |

---

## 1. Feature List

### 1.1 Avatar Picker (like screenshot 1 & 2)

- Bottom sheet titled **"Choose driving avatar"** with close (X).
- Horizontal **snap carousel** of avatars; selected one sits centred on a glowing ground ring.
- Avatars (v1 — 7 total):
  | id          | Type                                                      | Notes                          |
  | ----------- | --------------------------------------------------------- | ------------------------------ |
  | `puck`      | Navigation arrow puck (default, like Google's blue arrow) | No 3D model; flat disc + arrow |
  | `hatch`     | Hatchback (Swift-type)                                    | car                            |
  | `sedan`     | Sedan                                                     | car                            |
  | `suv`       | SUV (Creta-type)                                          | car                            |
  | `pickup`    | Pickup / off-roader                                       | car                            |
  | `sport`     | Sports car                                                | car                            |
  | `scooter`   | Scooter (Activa-type)                                     | bike                           |
  | `motorbike` | Motorbike                                                 | bike                           |
- **Colour** label + name below (e.g. "Colour · Sky blue"), 8 swatches in 2 rows of 4:
  White `#F5F5F5` · Black `#1A1A1A` · Grey `#7B8A96` · Red `#F0444F` · Sky blue `#1E9BFF` · Yellow `#FFD000` · Teal `#007C89` · Purple `#B046C8`.
- `puck` shows only one colour row (Blue default) — same as Google.
- Buttons: **Reset** (tonal, back to puck/blue) + **Done** (filled teal `#5BBCCF`, dark text).
- Carousel thumbnails = **pre-rendered PNGs** (fast). Only the **selected** avatar is a live rotating three.js preview (slow 360° turntable, 12s per turn).
- Avatar picker opens from: Join page, Create page (step 3), and Live Trip (tap your own vehicle → "Change avatar").
- `vehicleType` (car/bike) is derived from the avatar.

### 1.2 3D Vehicles on the Map (screenshot 3)

- Every convoy member rendered as their chosen 3D model in their chosen colour.
- Model sits on a **ground ring** (flat ellipse under the vehicle). Ring colour = **convoy status** (In formation green, Drifting amber, Separated red, Leading blue, Arrived grey). This reuses Google's ring idea to carry our convoy info.
- **Name pill** floating above each vehicle (not over your own): `Rahul · −0.8 km`, white text on member status colour, rounded.
- Vehicles rotate to heading (smoothed), move with interpolation (never jump).
- Your own vehicle: slightly larger (1.15×), no name pill, pulsing accuracy halo under ring when GPS accuracy > 30 m.
- Offline member (no fix > 60s): model at 40% opacity, grey ring, pill says "Offline 2m".
- Real-world scale is too small to see; use **zoom-compensated scale**: model length ≈ 36 px on screen regardless of zoom between z14–z19.

### 1.3 Turn-by-Turn Navigation

- **Maneuver banner** (top, screenshot 3): dark teal `#0B5D56` card, radius 16 px.
  - Big maneuver arrow icon (left), distance to maneuver (`200 m`), street name bold (`5th Main Rd`), "towards …" when the step has a destination name.
  - **"Then ↰"** sub-chip under it when the next-next maneuver is < 300 m after the current one.
  - Lane guidance row if OSRM provides `intersections[].lanes` (optional v2).
- **Bottom trip bar**: ETA remaining (`1 hr 24 min` in green), `212 km · 6:32 pm` (distance + arrival clock), X (exit navigation), and a convoy button (opens Convoy sheet).
- **Route line**: active route bright cyan/blue with casing; already-travelled part greyed.
- **Alternative routes** (Create page + "Routes" button in nav): grey lines with callout bubbles `17 min slower` / `2 hr 14 min slower` / `Tolls` icon (OSRM returns `classes: ['toll']` in step intersections).
- **Voice guidance** (mute toggle button on right FAB stack, like screenshot):
  - City (speed < 60 km/h): announce at 500 m, 150 m, and at the turn.
  - Highway (≥ 60 km/h): at 2 km, 1 km, 300 m, at the turn.
  - "In 150 metres, turn left onto 5th Main Road. Then turn right."
  - Convoy events also spoken: "Rahul is separated, 4 kilometres behind." / "SOS from Ayaan."
- **Off-route detection + reroute:** if snapped distance to route > 50 m for 3 consecutive fixes (≈ 10 s) and speed > 5 km/h → request new route from current position to destination. Max 1 reroute per 30 s. Show "Rerouting…" banner. The **agreed convoy route stays visible** as a thin faded line so the driver sees how far they drifted.
- **Arrival:** within 50 m of destination → "You have arrived" banner, mark arrived (backend §9 uses 300 m for convoy status; keep both).
- **Right FAB stack** (screenshot 3): Compass (tap = north-up / heading-up toggle, red needle shows north), Search along route (fuel/food → becomes a Stop suggestion), Mute, Routes/alternatives.
- **Left/bottom buttons**: **Re-centre** pill (appears only after user pans), **Report** pill → opens quick alerts (Slow down, Need fuel, Break, Food stop, Wait for me, Hazard, Police).

### 1.4 Camera (driving mode)

- Pitch **60°**, zoom 17 in city (< 40 km/h), zoom smoothly to 15.5 at highway speeds.
- Bearing = smoothed heading (heading-up). Vehicle placed in the **lower third** of the screen (`padding: { top: screenHeight * 0.45 }`).
- Camera updates via `easeTo` with duration = time since last fix (continuous glide).
- Overview mode (tap ETA bar): pitch 0, north-up, fit all convoy vehicles + destination.

### 1.5 3D Buildings

- At zoom ≥ 15 add a `fill-extrusion` layer from the vector tiles' `building` source layer (OpenFreeMap uses the OpenMapTiles schema, which has `render_height`). Colour dark `#2A3550` at 0.8 opacity in night style. Disable on weak devices.

---

## 2. Technical Design

### 2.1 Packages

```bash
npm i three osrm-text-instructions
npm i -D @gltf-transform/cli
```

### 2.2 Model Pipeline (one-time, done by you in Blender — free)

1. Download CC0 models (Kenney "Car Kit", Quaternius vehicle packs, Poly Pizza). Record source + license in `CREDITS.md`.
2. In Blender for each model:
   - Front faces **+Y (north)**, wheels touching Z=0, origin at centre of the base.
   - Put all paintable body parts on **one material named exactly `Body`** (glass = `Glass`, tyres = `Tyre`, lights = `Light`). Our code recolours only `Body`.
   - Real-world size (hatch ≈ 3.8 m long, SUV ≈ 4.4 m, motorbike ≈ 2.1 m) and < 15k triangles.
   - Export as `.glb`.
3. Compress: `npx gltf-transform optimize in.glb public/models/suv.glb --compress meshopt --texture-compress webp`. Target **< 300 KB per model**.
4. Render thumbnails (512×384 transparent PNG, 3/4 front view) → `public/avatars/<id>.png`. Can be produced by a small `/dev/thumbs` page that renders each model in three.js and downloads PNGs.

Files:

```
public/models/{hatch,sedan,suv,pickup,sport,scooter,motorbike}.glb
public/avatars/{puck,hatch,sedan,suv,pickup,sport,scooter,motorbike}.png
src/lib/avatars.ts           # AVATARS list, COLOURS list, getAvatar(id)
```

### 2.3 Vehicle Layer (`src/components/map/VehicleLayer3D.ts`)

Implements MapLibre `CustomLayerInterface` with **one** three.js scene/renderer sharing MapLibre's WebGL context.

```ts
interface VehicleState {
  id: string; avatar: AvatarId; colour: string;
  lng: number; lat: number; headingDeg: number;
  status: ConvoyStatus; label?: string; isMe: boolean; online: boolean;
}
class VehicleLayer3D implements CustomLayerInterface {
  id = 'vehicles-3d'; type = 'custom' as const; renderingMode = '3d' as const;
  onAdd(map, gl)            // create THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true }), autoClear=false, lights
  render(gl, matrix)        // camera.projectionMatrix = matrix (per MapLibre three.js example), update interpolation, renderer.resetState(); renderer.render(scene, camera)
  upsert(v: VehicleState)   // add/update target position + heading
  remove(id)
  setQuality('high'|'low')
}
```

Rules:

- Load each `.glb` **once** with `GLTFLoader` (+ `MeshoptDecoder`), cache; clone per vehicle with `SkeletonUtils.clone` and **clone the `Body` material** before setting `color` (otherwise all vehicles share one colour).
- Position: `maplibregl.MercatorCoordinate.fromLngLat([lng,lat], 0)`; scale = `coord.meterInMercatorCoordinateUnits() * zoomCompensation`.
- Rotation: `rotation.z = -headingRad` (after the standard X-up rotation from the MapLibre example). Interpolate angle the **short way** (−180..180 wrap).
- Interpolation: store `from`, `to`, `t0`, `duration = min(timeSinceLastFix, 3000)`; lerp in `render()`; call `map.triggerRepaint()` only while any vehicle is animating (saves battery).
- Ground ring: `THREE.RingGeometry` lying flat, `MeshBasicMaterial({ color: statusColour, transparent: true, opacity: 0.85 })`, plus inner disc at 0.35 opacity.
- Name pills: **HTML `maplibregl.Marker`** positioned at the same lng/lat with `offset: [0, -48]` (crisp text; don't render text in WebGL).
- `renderer.setPixelRatio(Math.min(devicePixelRatio, 2))`.
- Dispose geometries/materials on `remove()` and `onRemove()`.

### 2.4 2D Fallback (`VehicleLayer2D`)

Top-down SVG sprite of the same avatar type, tinted, rotated, same ground ring + pill. Used when:

- WebGL2 unavailable, or
- `navigator.hardwareConcurrency <= 4` **and** `navigator.deviceMemory <= 4`, or
- measured FPS < 25 for 5 s (auto-downgrade, toast "Switched to lite map for smoother driving"), or
- zoom < 13 (3D vehicles become dots anyway).
  User override in settings: **3D vehicles: Auto / On / Off**.

### 2.5 Snap-to-Road (heading + jitter fix)

GPS heading is garbage below ~10 km/h. Before rendering _your own_ vehicle and before computing nav progress:

- Project fix onto active route (`@turf/nearest-point-on-line`). If within 30 m → render at the **snapped point** with heading = route bearing at that point.
- Else render raw fix, heading = bearing from previous fix if moved > 5 m, otherwise keep last heading.
  Other members' vehicles: server already sends `alongKm`; client snaps them to the agreed route the same way if within 30 m.

### 2.6 Navigation Engine (`src/lib/navigation.ts`)

Pure TypeScript, no React, fully unit-tested.

```ts
type Step = {
  maneuver: { type; modifier?; location: [lng, lat]; bearing_after };
  name: string;
  distance: number;
  duration: number;
  geometry: LineString;
  intersections;
};
class NavigationEngine {
  constructor(route: { geometry; legs: [{ steps: Step[] }]; distance; duration });
  update(fix): NavState;
}
type NavState = {
  stepIndex: number;
  distanceToManeuverM: number;
  instruction: string; // from osrm-text-instructions
  nextInstruction?: string; // for "Then" chip (if next step < 300 m)
  icon: ManeuverIcon; // turn-left, turn-slight-right, uturn, roundabout-3, merge, fork-left, arrive...
  remainingDistanceM: number;
  remainingDurationS: number; // scale route duration by remaining fraction, adjust with current avg speed
  eta: Date;
  offRoute: boolean;
  arrived: boolean;
  announce?: string; // set once per threshold crossing → spoken by voice module
};
```

- Step progression: advance when the fix's along-route distance passes the next maneuver's along-route distance minus 10 m.
- Announcement thresholds from §1.3; each threshold fires **once per step**.
- Maneuver icons: map OSRM `type`+`modifier` to Material Symbols (`turn_left`, `turn_right`, `turn_slight_left`, `u_turn_left`, `roundabout_left`, `merge`, `fork_right`, `straight`, `flag`). Mirror for left-hand traffic is not needed — OSRM gives correct modifiers for India.

### 2.7 Voice (`src/lib/voice.ts`)

- `speechSynthesis.speak(new SpeechSynthesisUtterance(text))` with voice preference `en-IN` → any `en-*`.
- Queue with priority: SOS > maneuver > convoy event. Cancel stale maneuver lines when a newer one arrives.
- Unlock on first user tap (mobile browsers block speech before a gesture).
- Mute state persisted in `localStorage`.

### 2.8 Backend Changes

- `GET /api/geo/route` → add `steps=true&annotations=duration,distance` to the OSRM call; return `legs[].steps` (trim unused fields to keep payload small).
- New `GET /api/geo/reroute?from=lng,lat&to=lng,lat` (same as route, no alternatives, tighter rate limit 2/min per user).
- Member schema: replace `vehicleType`/`color` with
  ```js
  avatar: { id: { type: String, enum: ['puck','hatch','sedan','suv','pickup','sport','scooter','motorbike'], default: 'puck' },
            colour: { type: String, default: '#1E9BFF' } },
  vehicleType: { type: String, enum: ['car','bike'] }   // derived from avatar on save
  ```
- **Remove the "colour already taken → 409" rule.** Identity is now avatar + colour + name pill; two blue SUVs are fine.
- New socket event `member:avatar {avatarId, colour}` → validate → update → broadcast `member:updated`.
- Store trip's agreed route **with steps** so every member navigates the same agreed route.

### 2.9 Live Trip Page Layout (updated)

```text
┌───────────────────────────────────────┐
│ ┌───────────────────────────────────┐ │
│ │ ↑  200 m  towards 5th Main Rd     │ │ ← maneuver banner (teal)
│ └───────────────────────────────────┘ │
│ ┌──────────┐                          │
│ │ Then ↰   │                          │ ← "Then" chip (conditional)
│ └──────────┘          (convoy chips)  │
│                                       │
│        3D MAP, pitch 60°        [🧭]   │
│                                 [🔍]   │
│            🚙 (you, on ring)    [🔇]   │
│                                 [⑂]   │
│ [▲ Re-centre]               [⚠ Report]│
│ [SOS]                          [🎙 PTT]│
├───────────────────────────────────────┤
│ ✕    1 hr 24 min  ·  212 km · 6:32 pm  👥│ ← trip bar; drag up = Convoy/Chat/Stops sheet
└───────────────────────────────────────┘
```

Dark/night style by default while navigating (auto by local time 18:00–06:00 or system theme).

### 2.10 Performance Budget

- Initial JS for `/trip` ≤ 450 KB gz (three.js lazy-loaded only when 3D is on).
- All models fetched in parallel after lobby → `/trip` transition; show 2D until loaded, then swap.
- Render loop idle when nothing moves. Target 30+ FPS on a mid-range Android.
- GPS 1 Hz max; camera `easeTo` per fix, not per frame.

---

## 3. Build Prompts (paste one at a time into Antigravity)

Put this file in `docs/NAV_3D.md` first. Do the Blender model prep (§2.2 steps 1–3) yourself before Prompt N3, or use Prompt N2 to get placeholder models first.

### Prompt N1 — Navigation data on the backend

```text
Read docs/NAV_3D.md fully, especially §2.8, and docs/BACKEND.md §7.
Update the backend:
1. GET /api/geo/route: call OSRM with steps=true, annotations=duration,distance, alternatives=3, geometries=geojson, overview=full. Return for each route: geometry, distanceKm, durationMin, hasTolls (true if any step intersection has classes including "toll"), and legs[].steps trimmed to { maneuver:{type,modifier,location,bearing_after,exit}, name, destinations, distance, duration, geometry, intersections:[{location,lanes,classes}] }.
2. Add GET /api/geo/reroute?from=lng,lat&to=lng,lat (single route, same shape, rate limit 2/min per user).
3. Trip stores the agreed route including steps.
4. Member schema: replace color with avatar { id enum [puck,hatch,sedan,suv,pickup,sport,scooter,motorbike], colour hex } and derive vehicleType (scooter/motorbike = bike, others = car). Remove the "colour already taken" 409 rule from join.
5. Socket event member:avatar {avatarId, colour} with zod validation → update → broadcast member:updated.
Update memoryStore too. Add tests for route trimming, hasTolls and avatar validation.
Done when: /api/geo/route for two Bengaluru points returns steps with maneuvers, and tests pass.
```

### Prompt N2 — Avatar assets + registry

```text
Read docs/NAV_3D.md §1.1 and §2.2.
1. Create src/lib/avatars.ts exporting AVATARS (id, label, vehicleType, modelUrl, thumbUrl, lengthMeters) and COLOURS (8 named colours with hex exactly as in §1.1).
2. Create public/models/README.md listing the expected .glb files and rules (+Y forward, Z=0 ground, single "Body" material, < 300 KB, meshopt).
3. Until I add real models, generate simple placeholder low-poly vehicles procedurally in three.js (box body + 4 cylinder wheels + glass box, body material named "Body", correct proportions per type: hatch, sedan, suv, pickup, sport, scooter, motorbike) behind the same loader interface, so swapping to real .glb files later needs zero code changes.
4. Create a dev-only page /dev/thumbs that renders each avatar in every colour at a 3/4 front view on a transparent background and lets me download PNG thumbnails to put in public/avatars/.
5. Create CREDITS.md with a table (model, author, source URL, license) for me to fill.
Done when: /dev/thumbs shows all 7 placeholder vehicles + puck in all 8 colours.
```

### Prompt N3 — Avatar picker

```text
Read docs/NAV_3D.md §1.1 and docs/DESIGN.md (tokens, bottom sheet, buttons).
Build src/components/AvatarPicker.tsx as a bottom sheet exactly like the Google Maps "Choose driving avatar" sheet:
- Title "Choose driving avatar" + round close button.
- Horizontal scroll-snap carousel of avatar thumbnails (PNG); the centred item is selected, sits on a glowing teal ground ring, and is shown as a live slowly rotating three.js preview (12 s per turn) in the selected colour. Neighbours are partially visible at the edges.
- "Colour" title + colour name subtitle; 8 swatches in 2 rows of 4 with a selected ring. For puck, show only the blue swatch.
- Reset (tonal) and Done (filled #5BBCCF with dark text) buttons, 56 px tall, full rounded.
- Keyboard: arrow keys move carousel; swatches are radio group with aria labels.
- Props: value {avatarId, colour}, onDone(value), onClose().
- Dispose the three.js preview on close.
Use it in JoinTripPage, CreateTripPage step 3, and in LiveTripPage when tapping my own vehicle (emits member:avatar).
Done when: picking an avatar in one browser updates that member's vehicle for everyone.
```

### Prompt N4 — 3D vehicle layer on MapLibre

```text
Read docs/NAV_3D.md §1.2, §2.3, §2.4, §2.5 and §2.10.
Implement src/components/map/VehicleLayer3D.ts as a MapLibre CustomLayerInterface using three.js sharing MapLibre's WebGL context (follow MapLibre's official "3D model with three.js" approach: MercatorCoordinate.fromLngLat, meterInMercatorCoordinateUnits, camera.projectionMatrix from the render matrix, renderer.resetState()).
Requirements:
- Load each model once (GLTFLoader + MeshoptDecoder), clone per vehicle with SkeletonUtils.clone, clone the "Body" material per vehicle before setting colour.
- Zoom-compensated scale so a car is ~36 px long on screen from z14 to z19.
- Smooth position interpolation and shortest-path heading interpolation; triggerRepaint only while animating.
- Ground ring coloured by convoy status; my own vehicle 1.15x with accuracy halo when accuracy > 30 m; offline at 40% opacity with grey ring.
- Name pills as HTML maplibregl.Marker above other members' vehicles: "Name · −0.8 km".
- Snap-to-road per §2.5 for heading and jitter.
- Dispose everything on remove.
Implement src/components/map/VehicleLayer2D.ts fallback with tinted rotated SVG sprites, same ring and pill.
Add auto quality selection per §2.4 with FPS monitor and a "3D vehicles: Auto / On / Off" setting. Lazy-load three.js only when 3D is used.
Integrate into ConvoyMap replacing the old HTML vehicle markers.
Done when: with 3 demo-simulated members, 3D vehicles drive smoothly along the route on desktop and a mid-range Android, and forcing "Off" shows 2D sprites.
```

### Prompt N5 — Navigation engine + voice

```text
Read docs/NAV_3D.md §1.3, §2.6 and §2.7.
1. Implement src/lib/navigation.ts NavigationEngine as pure TypeScript (no React): step progression, distance to next maneuver, instruction text via osrm-text-instructions (language en), "Then" next instruction when next step is < 300 m after current, maneuver icon mapping to Material Symbols, remaining distance/duration/ETA, off-route detection (> 50 m for 3 consecutive fixes at speed > 5 km/h), arrival within 50 m, one-time announcements at city (500 m, 150 m, at turn) and highway (2 km, 1 km, 300 m, at turn) thresholds.
2. Implement src/lib/voice.ts with Web Speech API, en-IN preferred voice, priority queue (SOS > maneuver > convoy), gesture unlock, persisted mute.
3. Reroute: on offRoute call /api/geo/reroute (max once per 30 s), show "Rerouting…", swap personal route, keep the agreed convoy route visible as a thin faded line.
4. Make the demo simulator follow route steps so navigation can be tested without driving, plus a "simulate wrong turn" dev button that offsets the vehicle 120 m to test rerouting.
5. Unit tests: step advancement, threshold announcements fire once, off-route detection, ETA, icon mapping.
Done when: tests pass and in demo mode the instructions and voice match the route.
```

### Prompt N6 — Driving UI (Google Maps layout)

```text
Read docs/NAV_3D.md §1.3, §1.4, §1.5 and §2.9, and docs/DESIGN.md for tokens.
Rebuild the LiveTripPage overlay to match the Google Maps driving layout:
- Top maneuver banner: dark teal #0B5D56, radius 16, big maneuver icon, distance, "towards" text + bold street name; "Then <icon>" chip under it when available. Smooth cross-fade between steps.
- Right FAB stack (black circular 56 px buttons): compass (north-up / heading-up toggle with red north needle that rotates with bearing), search along route (fuel/food → creates a Stop suggestion), mute/unmute voice, alternative routes.
- Re-centre pill (bottom-left, only after user pans) and Report pill (bottom-right, opens quick alerts incl. Hazard and Police).
- SOS and PTT buttons kept per DESIGN.md, placed so they don't overlap.
- Bottom trip bar: X exit, remaining time in green, "distance · arrival clock", convoy button; dragging it up opens the existing Convoy/Chat/Stops sheet.
- Driving camera: pitch 60, heading-up, vehicle in lower third via padding, zoom 17 city → 15.5 highway by speed, easeTo per fix; overview mode on tapping trip bar.
- Alternative routes on the map with callout bubbles ("17 min slower", toll icon if hasTolls) using MapLibre symbol layers or HTML markers.
- 3D buildings fill-extrusion layer at zoom ≥ 15 using render_height (off on low quality).
- Night map style automatically from 18:00 to 06:00 local time or when system theme is dark.
Respect prefers-reduced-motion and 48 px touch targets.
Done when: on a phone over the HTTPS tunnel the screen looks and behaves like a Google Maps navigation session with my convoy's 3D vehicles visible.
```

### Prompt N7 — Device test + polish

```text
Audit the 3D + navigation features against docs/NAV_3D.md §2.10 performance budget.
- Measure bundle size for /trip, confirm three.js and models are lazy-loaded.
- Confirm render loop is idle when nothing moves.
- Test low-quality fallback path end to end.
- Fix memory leaks (dispose three.js objects, remove markers, stop speech on unmount).
- Report results as a table: metric, target, actual, fix applied.
Do not add new features.
```
