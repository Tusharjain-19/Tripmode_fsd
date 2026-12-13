# Trip Mode — Design System (Google Maps–grade)

> Single source of truth for every visual decision. If a page needs something not defined here, add it here first, then build it.

---

## 1. Design Principles

1. **The map is the canvas.** On `/trip` and `/create`, the map fills 100% of the viewport. Every control floats above it on elevated surfaces. Never put the map inside a card.
2. **Glanceable while driving.** A passenger or a driver at a red light must read convoy status in < 1 second. Big status chips, color + icon + text (never color alone), 48px minimum touch targets.
3. **Progressive disclosure.** Show the minimum (vehicles, gaps, one primary action). Details live in a bottom sheet (mobile) or side panel (desktop) that the user pulls open.
4. **One primary action per screen.** Blue filled button. Everything else is tonal, outlined, or text.
5. **Calm by default, loud when it matters.** Neutral greys + one blue. Red appears only for `Separated`, SOS, and destructive actions.

---

## 2. Design Tokens

Put these in `src/styles.css` using Tailwind v4 `@theme` so they become utility classes (`bg-primary`, `text-on-surface`, etc.).

### 2.1 Color — Light

| Token                       | Hex                   | Use                                             |
| --------------------------- | --------------------- | ----------------------------------------------- |
| `--color-primary`           | `#1A73E8`             | Primary buttons, route line, links, focus rings |
| `--color-primary-hover`     | `#1765CC`             | Hover/pressed primary                           |
| `--color-primary-container` | `#E8F0FE`             | Tonal buttons, selected chips                   |
| `--color-on-primary`        | `#FFFFFF`             | Text on primary                                 |
| `--color-surface`           | `#FFFFFF`             | Cards, sheets, panels                           |
| `--color-surface-dim`       | `#F1F3F4`             | Page background (non-map pages), input fill     |
| `--color-surface-variant`   | `#E8EAED`             | Dividers, disabled fills                        |
| `--color-on-surface`        | `#202124`             | Primary text                                    |
| `--color-on-surface-muted`  | `#5F6368`             | Secondary text, icons                           |
| `--color-outline`           | `#DADCE0`             | Borders, input outlines                         |
| `--color-scrim`             | `rgba(32,33,36,0.48)` | Modal backdrop                                  |

### 2.2 Color — Dark

| Token                       | Hex       |
| --------------------------- | --------- |
| `--color-primary`           | `#8AB4F8` |
| `--color-primary-hover`     | `#AECBFA` |
| `--color-primary-container` | `#1F3A5F` |
| `--color-on-primary`        | `#062E6F` |
| `--color-surface`           | `#202124` |
| `--color-surface-dim`       | `#171717` |
| `--color-surface-variant`   | `#303134` |
| `--color-on-surface`        | `#E8EAED` |
| `--color-on-surface-muted`  | `#9AA0A6` |
| `--color-outline`           | `#5F6368` |

Dark mode: class strategy (`.dark` on `<html>`), initialised in `index.html` before React mounts to avoid a white flash. Default = system preference; user toggle persists in `localStorage`.

### 2.3 Convoy Status Colors (semantic — never reuse for anything else)

| Status         | Light                          | Dark      | Icon                  | Meaning                     |
| -------------- | ------------------------------ | --------- | --------------------- | --------------------------- |
| `Leading`      | `#1A73E8`                      | `#8AB4F8` | `flag`                | Furthest along the route    |
| `In formation` | `#1E8E3E`                      | `#81C995` | `check_circle`        | Gap ≤ 50% of threshold      |
| `Drifting`     | `#E37400`                      | `#FDD663` | `warning`             | 50–100% of threshold        |
| `Separated`    | `#D93025`                      | `#F28B82` | `error`               | Gap > threshold             |
| `Arrived`      | `#5F6368`                      | `#9AA0A6` | `sports_score`        | Within 300 m of destination |
| `Offline`      | `#80868B` (50% opacity marker) | same      | `signal_disconnected` | No position for > 60 s      |

### 2.4 Vehicle Palette (member colors)

8 colors chosen to be distinguishable on both map styles and from the route blue:
`#E8710A` orange · `#9334E6` purple · `#D01884` magenta · `#12B5CB` cyan · `#188038` green · `#B06000` brown · `#3C4043` graphite · `#F538A0` pink.
Host defaults to orange. Do **not** offer pure blue (conflicts with route) or red (conflicts with SOS).

### 2.5 Typography

Font: **Roboto** (UI) + **Roboto Mono** (invite codes, coordinates). Load from Google Fonts in `index.html` with `display=swap`.

| Role       | Size / Line  | Weight                    | Use                       |
| ---------- | ------------ | ------------------------- | ------------------------- |
| `display`  | 32 / 40      | 500                       | Summary hero number       |
| `headline` | 22 / 28      | 500                       | Page titles, sheet titles |
| `title`    | 16 / 24      | 500                       | Card titles, member names |
| `body`     | 14 / 20      | 400                       | Default text              |
| `label`    | 14 / 20      | 500                       | Buttons, chips            |
| `caption`  | 12 / 16      | 400                       | Meta text, timestamps     |
| `code`     | 28 / 36 mono | 500, letter-spacing 0.2em | Invite code               |

Use `tabular-nums` for distances, speeds, timers so digits don't jump.

### 2.6 Spacing, Radius, Elevation

- **Spacing:** 4px grid. Allowed: 4, 8, 12, 16, 20, 24, 32, 40, 48.
- **Radius:** `--radius-sm: 8px` (inputs, small chips) · `--radius-md: 12px` (cards) · `--radius-lg: 16px` (bottom-sheet top corners, modals) · `--radius-full: 9999px` (search pill, FABs, chips).
- **Elevation (shadows):**
  - `--shadow-1`: `0 1px 2px rgba(60,64,67,.30), 0 1px 3px 1px rgba(60,64,67,.15)` — chips, search pill
  - `--shadow-2`: `0 1px 2px rgba(60,64,67,.30), 0 2px 6px 2px rgba(60,64,67,.15)` — FABs, cards on map
  - `--shadow-3`: `0 4px 8px 3px rgba(60,64,67,.15), 0 1px 3px rgba(60,64,67,.30)` — bottom sheet, modals
  - Dark mode: same shadows but at 0.6 opacity of black; surfaces get lighter instead (`surface-variant`) to show elevation.

### 2.7 Z-index Layers

| Layer                                   | z   |
| --------------------------------------- | --- |
| Map                                     | 0   |
| Map overlays (route labels)             | 10  |
| Floating controls (FABs, chips, search) | 20  |
| Bottom sheet / side panel               | 30  |
| Top app bar                             | 40  |
| Toasts / alert banners                  | 50  |
| Modal scrim + modal                     | 60  |
| SOS full-screen alert                   | 70  |

### 2.8 Motion

- Standard easing: `cubic-bezier(0.2, 0, 0, 1)`; durations: 150ms (hover/press), 250ms (sheet snap, panel), 400ms (camera moves).
- Vehicle markers: **interpolate** between GPS fixes over the update interval (`requestAnimationFrame`), never teleport.
- Respect `prefers-reduced-motion`: disable interpolation and camera fly-to animations, use jumps.

### 2.9 Icons

Material Symbols Rounded (Google Fonts), weight 400, fill 0 by default, fill 1 for active/selected. Sizes: 20px (inline), 24px (buttons/FABs).

---

## 3. Layout System

### 3.1 Breakpoints

| Name    | Width      | Layout                                              |
| ------- | ---------- | --------------------------------------------------- |
| Mobile  | < 640px    | Full-screen map + bottom sheet                      |
| Tablet  | 640–1023px | Map + bottom sheet (wider, max 560px, centered)     |
| Desktop | ≥ 1024px   | Map + **left side panel 408px** (Google Maps style) |

### 3.2 Map Screens Anatomy (mobile)

```text
┌────────────────────────────────────┐
│ [≡] Search / Trip title pill  [◐]  │ ← floating pill, 16px from edges, shadow-1
│ (chips row: Fuel · Food · Break…)  │ ← horizontally scrollable, shadow-1
│                                    │
│              MAP                   │
│                                 [◎]│ ← FAB stack (right, 16px): recenter, layers
│                                 [🎙]│ ← Push-to-talk FAB (56px, primary)
│ [SOS]                              │ ← SOS (left, red outline, long-press 1.5s)
├────────────────────────────────────┤
│ ▁▁▁  (drag handle)                 │ ← bottom sheet
│ Convoy Rail / content              │   snap points: 96px (peek), 50%, 90%
└────────────────────────────────────┘
```

### 3.3 Map Screens Anatomy (desktop)

- Left panel 408px, full height, `surface`, `shadow-3`, scrollable content, sticky header.
- Map takes remaining width; floating controls stay on the map side.
- FABs anchored bottom-right of the map area, 24px margin.

### 3.4 Non-map Screens (Home, Join, Summary, Admin)

- Background `surface-dim`; content column max-width 560px (Admin: 1120px), centered, 16px side padding on mobile.
- Cards: `surface`, `radius-md`, `shadow-1`, padding 16–24px.

---

## 4. Components

### 4.1 Buttons

| Variant                                                                                                                                                                | Style                                                       | Use                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | --------------------- |
| `filled`                                                                                                                                                               | bg primary, text on-primary, h-12 (48px), radius-full, px-6 | One primary action    |
| `tonal`                                                                                                                                                                | bg primary-container, text primary                          | Secondary actions     |
| `outlined`                                                                                                                                                             | 1px outline border, text primary                            | Tertiary              |
| `text`                                                                                                                                                                 | no bg                                                       | Inline actions        |
| `danger`                                                                                                                                                               | bg `#D93025`, white text                                    | End trip, delete data |
| States: hover (+8% overlay), pressed (+12%), focus (2px primary ring, 2px offset), disabled (38% opacity, no pointer), loading (spinner replaces label, width locked). |

### 4.2 Search Pill

48px tall, radius-full, `surface`, `shadow-1`, leading icon (search/back), trailing avatar or theme toggle. On focus: expands to full-screen search on mobile with results list (place icon, name in `title`, address in `caption`).

### 4.3 Chips

32px tall, radius-full, outline border; selected = primary-container + primary text + leading check icon. Quick-alert chips on map: `surface` + `shadow-1`.

### 4.4 Inputs

56px tall filled style: `surface-dim` fill, radius-sm top, 1px bottom border; label floats on focus. Error: red border + caption error text with icon.

### 4.5 Segmented Control

Used for threshold `2 / 3 / 5 km`, approval rule, `car / bike`. 40px tall, outline border, selected segment primary-container with check icon.

### 4.6 VehicleChip

Circle 32px in member color with white initial (or car/bike icon), name in `title`, vehicle label in `caption`. Used in lists and rail.

### 4.7 Map Vehicle Marker

- 36px circle, member color fill, 3px white border, `shadow-2`, white car/bike icon.
- **Heading cone:** small triangle on the circle edge rotated to `heading` (hide if speed < 3 km/h).
- **Self marker:** blue accuracy halo (`primary` at 15% opacity, radius = GPS accuracy in meters) + slow pulse.
- **Status ring:** 2px outer ring in status color only when `Drifting` / `Separated`.
- **Label:** name pill under marker at zoom ≥ 13.
- Offline: 50% opacity + grey ring.

### 4.8 Route Line

- Active route: 6px `#1A73E8` line on top of 9px `#1557B0` casing, round joins/caps.
- Alternative routes (create page): 6px `#BDC1C6` with `#9AA0A6` casing; on hover/select they become active style.
- Traveled portion (optional): grey `#9AA0A6`.
- Origin: white circle with dark outline; destination: red pin.

### 4.9 Convoy Rail (bottom sheet peek content)

Horizontal progress bar representing the route (0 → total km). Each vehicle = its VehicleChip dot positioned by along-route distance. Below it, a list:

```text
[●A] Syed · Swift        Leading        72 km/h
[●B] Rahul · Activa      In formation   −0.8 km   68 km/h
[●C] Ayaan · Creta       Separated      −4.2 km   41 km/h   ⚠
```

Status shown as chip (color + icon + text). Gap uses `tabular-nums`, prefixed `−`.

### 4.10 Bottom Sheet

Top radius-lg, drag handle 32×4px `outline` color centered, 3 snap points (peek / half / full). Tabs inside: **Convoy · Chat · Stops**. Keyboard opens → sheet goes full.

### 4.11 Toast & Alert Banner

- Toast: bottom-center above sheet, `#323232` bg, white text, 4s, max 1 visible.
- Quick-alert banner (from another driver): top, under search pill, member color left border 4px, icon + "Rahul: Need fuel", auto-dismiss 6s, plays short chime + vibration (`navigator.vibrate([100,50,100])`).

### 4.12 SOS

- Trigger: long-press 1.5s on SOS button (circular progress fills) to prevent accidental taps.
- Receiver: full-screen red overlay (`#D93025` at 92%), white text, sender name, distance, "Navigate to" (opens Google Maps deep link `https://www.google.com/maps/dir/?api=1&destination=lat,lng`), "Call", "Acknowledge". Repeating alert sound until acknowledged.

### 4.13 Push-to-Talk FAB

56px primary FAB with mic icon. Hold to record → FAB scales 1.1, turns red, shows 10s countdown ring. Release → send. Incoming clip: speaker icon pulse on sender's marker + banner "Rahul is talking".

### 4.14 Modal / Dialog

Max-width 400px, radius-lg, shadow-3, padding 24px, title `headline`, actions right-aligned (text + filled). Mobile: full-width minus 32px.

### 4.15 Empty / Loading / Error States

- Loading: skeleton blocks (`surface-variant`, shimmer), never blank screens.
- Empty: icon 48px muted + one line + one action.
- Error: inline banner with retry. Network loss: persistent top banner "Reconnecting…" (amber).

---

## 5. Page Specs

### 5.1 Home `/`

- Top app bar: logo "Trip Mode" left, theme toggle right.
- **Rejoin banner** (if active trip in storage): primary-container card "You're in _Goa Run_ · Live" + "Rejoin" filled button.
- Hero card: headline "Drive together, stay together", two big actions: **Start a Convoy** (filled) and **Join with Code** (tonal) — Join opens inline 6-char code input (mono, auto-uppercase, auto-advance boxes) + "Scan QR".
- "How it works": 3 numbered steps with icons (Create → Share code → Drive).
- Saved trips list: cards with route name, date, distance, members avatars stack.

### 5.2 Create `/create`

- Full map + desktop side panel / mobile bottom sheet (half snap).
- Panel step flow (stepper at top, 3 steps): **Route → Rules → Your vehicle**.
  1. Origin input (with "Use my location" icon) + destination input; results dropdown. After both chosen: route options as cards ("Fastest · 3h 40m · 212 km") — selecting highlights route on map, map fits bounds with 64px padding.
  2. Trip name, gap threshold segmented (2/3/5 km), approval rule segmented (Auto-join / Host approves).
  3. Driver name, vehicle label, type segmented, color swatches (8).
- Sticky footer: Back (text) + Next / **Create Convoy** (filled).

### 5.3 Join `/join/:code`

- Preview card: trip name, origin → destination, host name, vehicle count avatars, status chip.
- Invalid/revoked: error illustration + "This invite is no longer valid" + "Go home".
- Form: name, vehicle label, type, color (colors already taken are disabled with strike).
- Consent checkbox (required): "Share my live location with this convoy only while the trip is live. It's deleted when the trip ends."
- **Join Convoy** filled, disabled until valid.

### 5.4 Lobby `/lobby`

- Top: trip name + status chip `Waiting`.
- Invite card: big mono code, Copy button, Share (Web Share API, fallback copy link), QR button → modal with QR.
- Route preview map (200px tall, non-interactive, rounded).
- Members list: VehicleChip + Ready chip (`Ready` green / `Not ready` grey) + host-only actions (Approve / Remove) for pending.
- Footer: Host → **Start Convoy Navigation** (enabled when ≥1 other approved member; shows "2/3 ready"); Member → **I'm Ready** toggle.

### 5.5 Live Trip `/trip`

- Anatomy per §3.2/3.3. Top pill shows trip name + ETA to destination + connection dot.
- Chips row: Slow down · Need fuel · Break · Food stop · Wait for me.
- Sheet tabs: Convoy (rail + list), Chat (messages, input pinned at bottom), Stops (suggestions + "Suggest a stop").
- GPS/Demo switch in overflow menu (⋮), with "DEMO" badge on pill when simulating.
- Host overflow: **End trip** (danger confirm dialog). Member: **Leave trip**.
- Camera modes: Follow me (default, bearing up) · Overview (fit all vehicles) · Free (after user pans; recenter FAB appears).

### 5.6 Summary `/summary`

- Hero: destination name + "Trip complete" + date.
- Stat grid 2×2: Distance · Duration · Longest gap · Pitstops (display size numbers).
- Arrival order list with medal-style rank numbers and arrival times.
- Static route thumbnail.
- Actions: **Save trip** (filled), **Delete trip data** (danger outlined), Home (text).

### 5.7 Admin `/admin`

- Sign-in card (email, password).
- Dashboard: 4 KPI cards (Trips, Live trips, Members, Messages), recent trips table (name, code, status chip, members, created), announcement composer (textarea, severity segmented info/warning, expiry select, Publish).

---

## 6. Map Style

- Tiles: **OpenFreeMap** (free, no API key): light style `https://tiles.openfreemap.org/styles/liberty`. Check openfreemap.org for available styles and pick a dark one for night mode; if none fits, keep the light style and dim it with a `raster`-free approach (adjust layer paint colors at runtime) — do not pay for tiles.
- Attribution must stay visible (OpenStreetMap contributors) — bottom-left, small.
- Hide POI icons at zoom < 14 to keep vehicles readable.

---

## 7. Accessibility Checklist

- Contrast ≥ 4.5:1 for text, ≥ 3:1 for icons/borders.
- Every icon button has `aria-label`.
- Status always = color + icon + text.
- Focus visible on all interactive elements; logical tab order; sheet and modals trap focus; `Esc` closes.
- Touch targets ≥ 48×48px.
- Live regions (`aria-live="polite"`) for incoming alerts; `assertive` for SOS.
