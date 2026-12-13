# Trip Mode — Backend Guide (Node.js + Express + Socket.IO + MongoDB)

> Build order is at the bottom (§12). Read MONGODB_SETUP.md before step B2.

---

## 1. Stack & Packages

```bash
npm i express socket.io mongoose jsonwebtoken bcryptjs cors helmet express-rate-limit zod dotenv nanoid
npm i -D nodemon vitest supertest socket.io-client mongodb-memory-server
```

| Package                 | Why                                        |
| ----------------------- | ------------------------------------------ |
| `express`               | REST API                                   |
| `socket.io`             | Real-time rooms per trip                   |
| `mongoose`              | MongoDB models                             |
| `jsonwebtoken`          | Guest + admin tokens                       |
| `bcryptjs`              | Admin password hash                        |
| `helmet`, `cors`        | Security headers, allowed origins          |
| `express-rate-limit`    | REST abuse protection                      |
| `zod`                   | Validate every request body/socket payload |
| `nanoid`                | Invite codes (`customAlphabet`)            |
| `mongodb-memory-server` | Real Mongo for tests, no cloud needed      |

Use **ES modules** (`"type": "module"` in package.json) consistently.

---

## 2. Environment (`.env`, never committed)

```env
PORT=5000
NODE_ENV=development
MONGODB_URI=mongodb+srv://<user>:<pass>@<cluster>.mongodb.net/tripmode?retryWrites=true&w=majority
JWT_SECRET=<64+ random chars>          # node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
CLIENT_ORIGIN=http://localhost:5173    # comma-separated in prod: https://tripmode.vercel.app
ADMIN_EMAIL=admin@tripmode.local
ADMIN_PASSWORD_HASH=<bcrypt hash>      # node -e "console.log(require('bcryptjs').hashSync('yourpass',10))"
GEOCODER_USER_AGENT=TripMode/1.0 (your-email@example.com)
```

`server/config.js` loads and validates these with zod. **Fail fast**: if `NODE_ENV=production` and `MONGODB_URI` or `JWT_SECRET` is missing → crash with a clear message. Never silently fall back to memory in production.

---

## 3. Folder Structure

```text
server/
├── index.js              # create app + http server + io, connect store, listen
├── config.js             # env parsing (zod)
├── auth.js               # signToken, requireAuth, requireAdmin, socketAuth
├── store.js              # chooses MongoStore or MemoryStore, exports `store`
├── store/
│   ├── models.js         # Mongoose schemas
│   ├── mongoStore.js     # implements Store interface with Mongoose
│   └── memoryStore.js    # same interface with Maps (dev/demo only)
├── socket.js             # io handlers
├── lib/
│   ├── geo.js            # haversine, along-route projection
│   ├── convoy.js         # status calc (Leading/In formation/...)
│   ├── inviteCode.js
│   └── rateBucket.js     # per-socket token bucket
├── routes/
│   ├── auth.js
│   ├── trips.js
│   ├── geo.js            # proxy for search + routing
│   └── admin.js
└── tests/
```

**Store interface** (both implementations must expose identical async methods — routes never import Mongoose directly):
`createTrip, getTripById, getTripByCode, updateTrip, addMember, updateMember, removeMember, listMembers, upsertPosition, listPositions, deletePositions, addMessage, listMessages, addStop, listStops, addAnnouncement, activeAnnouncements, adminOverview, deleteTripData`.

---

## 4. Data Models (`store/models.js`)

### Trip

```js
{
  code:        { type: String, unique: true, index: true },   // 6 chars
  name:        String,
  hostUserId:  String,
  status:      { type: String, enum: ['lobby','live','ended'], default: 'lobby' },
  origin:      { name: String, lat: Number, lng: Number },
  destination: { name: String, lat: Number, lng: Number },
  route:       { geometry: { type: { type: String, default: 'LineString' }, coordinates: [[Number]] },
                 distanceKm: Number, durationMin: Number },
  thresholdKm: { type: Number, enum: [2,3,5], default: 3 },
  approval:    { type: String, enum: ['auto','host'], default: 'auto' },
  inviteRevoked: { type: Boolean, default: false },
  startedAt: Date, endedAt: Date,
  summary: { distanceKm: Number, durationMin: Number, longestGapKm: Number,
             stopsCount: Number, arrivals: [{ memberId: String, name: String, at: Date }] }
}, { timestamps: true }
```

### Member

```js
{
  tripId: { type: ObjectId, ref: 'Trip', index: true },
  userId: String,                       // guest JWT subject
  letter: String,                       // A, B, C...
  name: String, vehicleLabel: String,
  vehicleType: { type: String, enum: ['car','bike'] },
  color: String,
  role: { type: String, enum: ['host','member'] },
  approval: { type: String, enum: ['pending','approved','removed'] },
  ready: { type: Boolean, default: false },
  consentAt: Date,
  // running stats — updated on every accepted position so the summary survives the GPS purge
  stats: { distanceKm: { type: Number, default: 0 }, maxGapKm: { type: Number, default: 0 },
           arrivedAt: Date, lastSeenAt: Date }
}
// unique index: { tripId: 1, userId: 1 }
```

### TripPosition (latest fix per member only — keeps free tier small)

```js
{
  tripId: ObjectId, memberId: ObjectId,
  lat: Number, lng: Number, speedKmh: Number, heading: Number, accuracyM: Number,
  alongKm: Number,                       // projected distance along route
  ts: Date,
  expiresAt: Date                        // safety net
}
// unique index: { tripId: 1, memberId: 1 }  → use updateOne(..., { upsert: true })
// TTL index: { expiresAt: 1 }, { expireAfterSeconds: 0 }  → set expiresAt = now + 24h on each write
```

Why: the spec promises GPS is deleted when the trip ends. `deleteMany` on end does that; the **TTL index guarantees deletion even if the host never presses End**.

### Message

```js
{ tripId, memberId, kind: { enum: ['chat','alert','sos','system'] }, text, alertType, meta: Mixed, createdAt }
// index { tripId: 1, createdAt: -1 }
```

### Stop

```js
{ tripId, suggestedBy: memberId, name, lat, lng, category: { enum: ['fuel','food','rest','other'] },
  votes: [memberId], status: { enum: ['suggested','accepted','done'] }, createdAt }
```

### Announcement

```js
{ text, severity: { enum: ['info','warning'] }, expiresAt: Date, createdAt }
```

---

## 5. Auth (`auth.js`)

- `POST /api/auth/guest` → creates `userId = 'g_' + nanoid()`, returns `{ token, userId }`. JWT payload `{ sub: userId, role: 'guest' }`, expiry 30d.
- `POST /api/auth/login` → compares with `ADMIN_EMAIL` / `ADMIN_PASSWORD_HASH`; payload `{ sub: 'admin', role: 'admin' }`, expiry 12h.
- `requireAuth` middleware: reads `Authorization: Bearer <token>`, verifies, sets `req.user`.
- `requireAdmin`: `req.user.role === 'admin'`.
- Socket: `io.use(socketAuth)` reads `socket.handshake.auth.token`.
- Authorisation helper `requireMember(tripId)` and `requireHost(tripId)` — every trip route must check the caller is an approved member (or host). This is the most commonly missed security hole.

---

## 6. REST API

All responses: success → JSON body; error → `{ error: { code, message } }` with proper status. Validate input with zod; reject unknown fields.

| Method   | Path                                   | Auth   | Body / Query                                         | Returns                                                                                |
| -------- | -------------------------------------- | ------ | ---------------------------------------------------- | -------------------------------------------------------------------------------------- |
| POST     | `/api/auth/guest`                      | –      | –                                                    | `{token,userId}`                                                                       |
| POST     | `/api/auth/login`                      | –      | `{email,password}`                                   | `{token}`                                                                              |
| GET      | `/api/geo/search`                      | guest  | `?q=&lat=&lng=`                                      | `[{name,address,lat,lng}]`                                                             |
| GET      | `/api/geo/route`                       | guest  | `?from=lng,lat&to=lng,lat`                           | `[{geometry,distanceKm,durationMin}]` (up to 3)                                        |
| POST     | `/api/trips`                           | guest  | trip + host vehicle                                  | `{trip, member}`                                                                       |
| GET      | `/api/trips/invite/:code`              | guest  | –                                                    | preview `{name,origin,destination,hostName,memberCount,status,takenColors}` or 404/410 |
| POST     | `/api/trips/:code/join`                | guest  | `{name,vehicleLabel,vehicleType,color,consent:true}` | `{trip, member}`                                                                       |
| GET      | `/api/trips/:id`                       | member | –                                                    | `{trip, members, stops, me}`                                                           |
| PATCH    | `/api/trips/:id`                       | host   | `{status:'live'}` or `{inviteRevoked:true}`          | `{trip}`                                                                               |
| POST     | `/api/trips/:id/members/:mid/approval` | host   | `{approved:boolean}`                                 | `{member}`                                                                             |
| DELETE   | `/api/trips/:id/members/:mid`          | host   | –                                                    | 204                                                                                    |
| POST     | `/api/trips/:id/ready`                 | member | `{ready:boolean}`                                    | `{member}`                                                                             |
| GET      | `/api/trips/:id/messages`              | member | `?before=<iso>&limit=50`                             | `[message]`                                                                            |
| GET/POST | `/api/trips/:id/stops`                 | member | stop                                                 | `[stop]` / `{stop}`                                                                    |
| POST     | `/api/trips/:id/end`                   | host   | –                                                    | `{summary}`                                                                            |
| GET      | `/api/trips/:id/summary`               | member | –                                                    | `{summary}`                                                                            |
| DELETE   | `/api/trips/:id/data`                  | host   | –                                                    | 204 (deletes messages, stops, members, positions; keeps nothing)                       |
| GET      | `/api/announcements/active`            | –      | –                                                    | `[announcement]`                                                                       |
| GET      | `/api/admin/overview`                  | admin  | –                                                    | `{trips,liveTrips,members,messages,recent:[...]}`                                      |
| POST     | `/api/admin/announcements`             | admin  | `{text,severity,expiresInMin}`                       | `{announcement}`                                                                       |

Every mutating trip route must also **emit the matching socket event** to `trip:<id>` so other clients update without refetching.

### Invite code

`customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 6)` — no `0/O/1/I`. Retry on duplicate-key error (max 5).

### Join rules

- Trip `ended` or `inviteRevoked` → 410.
- `consent !== true` → 400.
- Color already taken by approved member → 409.
- Same `userId` already a member → return existing member (idempotent rejoin).
- `approval === 'auto'` → `approved`, else `pending`.
- Max 12 members per trip (keeps map readable and free tier light).

---

## 7. Geo Proxy (`routes/geo.js`)

Call free services **from the server**, not the browser: one place to cache, set the required User-Agent, and swap providers later.

- **Search:** Photon `https://photon.komoot.io/api/?q=...&limit=6&lat=..&lon=..` (designed for autocomplete). Fallback: Nominatim `https://nominatim.openstreetmap.org/search?format=json&q=...` — its policy allows max ~1 request/second and requires a real User-Agent; never use it for keystroke autocomplete.
- **Routing:** OSRM demo `https://router.project-osrm.org/route/v1/driving/{lng,lat};{lng,lat}?alternatives=3&overview=full&geometries=geojson`. The demo server is for light use only — fine for a student project, not for production traffic.
- Debounce on client (350ms) **and** cache on server (in-memory LRU `Map`, key = query, TTL 10 min).
- Bikes: OSRM demo only offers driving profile reliably; use it for both types.

---

## 8. Socket.IO (`socket.js`)

```js
const io = new Server(httpServer, {
  cors: { origin: config.clientOrigins, credentials: true },
  maxHttpBufferSize: 512 * 1024, // 512 KB — enough for a 10s Opus voice clip
});
```

### Connection flow

1. `socketAuth` verifies JWT → `socket.data.userId`.
2. Client emits `trip:join {tripId}` → server checks approved membership → `socket.join('trip:'+tripId)`, stores `socket.data.memberId`, emits `trip:state` (members + latest positions) back to that socket only.
3. On `disconnect` → broadcast `member:presence {memberId, online:false}`.

### Events

| Direction | Event                                                 | Payload                                                       | Server logic                                                                      |
| --------- | ----------------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| C→S       | `trip:join`                                           | `{tripId}`                                                    | membership check, join room                                                       |
| C→S       | `position:update`                                     | `{lat,lng,speedKmh,heading,accuracyM,ts}`                     | see §9                                                                            |
| S→C       | `position:updated`                                    | `{memberId,lat,lng,speedKmh,heading,alongKm,status,gapKm,ts}` | broadcast                                                                         |
| C→S       | `chat:send`                                           | `{text}` (1–500 chars)                                        | save + broadcast `chat:new`                                                       |
| C→S       | `alert:send`                                          | `{type: 'slow'                                                | 'fuel'                                                                            | 'break' | 'food' | 'wait'}` | save + broadcast `alert:new` |
| C→S       | `sos:raise` / `sos:resolve`                           | `{lat,lng,note?}`                                             | save + broadcast `sos:new` / `sos:resolved` (bypasses rate limit)                 |
| C→S       | `ptt:clip`                                            | `{audio: ArrayBuffer, mime, durationMs}` (≤10 000ms)          | **relay only, never store** → `socket.to(room).emit('ptt:clip', {memberId, ...})` |
| S→C       | `member:joined` / `member:updated` / `member:removed` | `{member}`                                                    | from REST routes                                                                  |
| S→C       | `trip:status`                                         | `{status, summary?}`                                          | on start/end                                                                      |
| S→C       | `stop:new` / `stop:updated`                           | `{stop}`                                                      | from REST                                                                         |
| S→C       | `announcement:new`                                    | `{announcement}`                                              | global `io.emit`                                                                  |
| S→C       | `error:event`                                         | `{code,message}`                                              | on validation/rate failure                                                        |

### Per-socket rate limits (token bucket)

`position:update` 1/s · `chat:send` 5 per 10s · `alert:send` 3 per 10s · `ptt:clip` 1 per 3s · `sos:*` unlimited.

---

## 9. Position Pipeline (core logic)

On `position:update`:

1. Validate (zod): lat ∈ [-90,90], lng ∈ [-180,180], accuracy ≤ 100m (drop worse fixes), `ts` within ±30s of server time.
2. Trip must be `live`; member must be approved.
3. **Speed check:** haversine(lastFix, newFix) / Δt. If implied speed > 200 km/h → reject (GPS jump or spoof). Emit `error:event` only once per minute, not every fix.
4. **Project onto route:** nearest point on the route LineString → `alongKm` (use `@turf/nearest-point-on-line`, which returns `location` in km along the line). If off-route distance > 1 km, keep `alongKm` from the projection but flag `offRoute:true`.
5. Update member stats: `distanceKm += segment`, `lastSeenAt = now`. If within 300m of destination and no `arrivedAt` → set it, push to arrivals.
6. Compute convoy status for the whole trip (`lib/convoy.js`):
   - leader = max `alongKm` among online, not-arrived members
   - `gapKm = leader.alongKm - me.alongKm`
   - `≤ 0.5×threshold` In formation · `≤ threshold` Drifting · `> threshold` Separated · leader → Leading · arrived → Arrived
   - update `maxGapKm` per member
7. **Broadcast every accepted fix** to the room.
8. **Write to Mongo at most every 10s per member** (keep last fix in a server-side `Map`, flush on timer). This cuts DB writes ~5× and keeps you comfortably inside the free tier.

---

## 10. Ending a Trip (`POST /api/trips/:id/end`)

Order matters — compute before you delete:

1. Flush pending positions.
2. Build `summary` from Trip + Members' `stats` + stop count: distance = max member `distanceKm` (or route distance if nobody moved), duration = `endedAt - startedAt`, longestGap = max `maxGapKm`, arrivals sorted by `arrivedAt`.
3. Save `trip.summary`, `status='ended'`, `endedAt`.
4. `TripPosition.deleteMany({ tripId })`.
5. Emit `trip:status {status:'ended', summary}`.
6. `io.in(room).socketsLeave(room)`.

---

## 11. Security & Ops Checklist

- `helmet()`, `cors({ origin: CLIENT_ORIGIN list })`, `express.json({ limit: '100kb' })`.
- REST rate limit: 100 req / 15 min per IP globally; 10/min on `/auth/*` and `/trips/:code/join`.
- Never log full JWTs or coordinates in production.
- `GET /api/health` → `{ ok: true, db: 'mongo'|'memory' }` (used by deploy health check + Admin page).
- Graceful shutdown on `SIGTERM`: stop accepting, flush positions, close Mongo.
- Store choice logs loudly at boot: `⚠ Using IN-MEMORY store — data resets on restart`.

---

## 12. Backend Build Order

| Step | Deliverable                                        | Done when                                                  |
| ---- | -------------------------------------------------- | ---------------------------------------------------------- |
| B1   | `config.js`, `index.js`, `/api/health`             | `curl localhost:5000/api/health` → ok                      |
| B2   | Mongo connection + `models.js` + memoryStore       | Health shows `db: "mongo"` with URI, `memory` without      |
| B3   | `auth.js` + `/api/auth/*`                          | Guest token works; admin login works                       |
| B4   | `/api/geo/*` proxy with cache                      | Search "Mysore" returns results; route returns ≥1 geometry |
| B5   | Trips: create, invite preview, join, get           | Postman/Thunder Client flow passes                         |
| B6   | Lobby: approval, remove, ready, start              | Status changes to `live`                                   |
| B7   | Socket: auth, `trip:join`, presence                | Two browser tabs see each other                            |
| B8   | Position pipeline (§9)                             | Moving demo vehicle updates the other tab with status      |
| B9   | Chat, alerts, stops, SOS                           | Events reach all tabs; messages persist                    |
| B10  | PTT relay                                          | Clip plays in second tab                                   |
| B11  | End trip + summary + purge                         | `tripPositions` collection empty for that trip after end   |
| B12  | Admin overview + announcements                     | Banner appears on all clients                              |
| B13  | Tests (vitest + supertest + mongodb-memory-server) | `npm test` green                                           |
