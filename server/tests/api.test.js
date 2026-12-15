// @vitest-environment node
import request from "supertest";
import { io as ioc } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RateBucket } from "../lib/rateBucket.js";
import { trimOsrmRoute } from "../routes/geo.js";
import { createApp } from "../index.js";
import { createMemoryStore } from "../store/memoryStore.js";
import { initStore } from "../store.js";

let app;
let httpServer;
let baseUrl;

beforeAll(async () => {
  await initStore();
  const created = createApp();
  app = created.app;
  httpServer = created.httpServer;
  await new Promise((resolve) => {
    httpServer.listen(0, "127.0.0.1", () => {
      const addr = httpServer.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

afterAll(async () => {
  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
  }
});

describe("Trip Mode Backend API & Security", () => {
  it("GET /api/health returns ok and store kind", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(["memory", "mongo"]).toContain(res.body.db);
  });

  it("enforces auth, invite rules, member/host permissions, speed checks, and GPS purge", async () => {
    // 1. Unauthenticated access blocked
    const unauth = await request(app).post("/api/trips").send({ name: "Test" });
    expect(unauth.status).toBe(401);

    // 2. Guest tokens
    const gHost = await request(app).post("/api/auth/guest");
    const gMember = await request(app).post("/api/auth/guest");
    const gOutsider = await request(app).post("/api/auth/guest");
    expect(gHost.status).toBe(200);

    const hostToken = gHost.body.token;
    const memberToken = gMember.body.token;
    const outsiderToken = gOutsider.body.token;

    // 3. Create trip with approval required
    const createRes = await request(app)
      .post("/api/trips")
      .set("Authorization", `Bearer ${hostToken}`)
      .send({
        name: "Goa Convoy",
        origin: "Pune",
        destination: "Goa",
        approval: true,
        host: { displayName: "Host", vehicleLabel: "Swift", color: "v1" },
      });
    expect(createRes.status).toBe(201);
    const tripId = createRes.body.id;
    const inviteCode = createRes.body.invite_code;

    // 4. Invite preview
    const preview = await request(app).get(`/api/invites/${inviteCode}`);
    expect(preview.status).toBe(200);
    expect(preview.body.name).toBe("Goa Convoy");
    expect(preview.body.takenColors).toContain("v1");

    // 5. Same badge color allowed when using 3D avatars (NAV_3D.md §2.8)
    const joinRes = await request(app)
      .post("/api/trips/join")
      .set("Authorization", `Bearer ${memberToken}`)
      .send({
        code: inviteCode,
        displayName: "Rohan",
        vehicleLabel: "Creta",
        color: "v1",
        avatar: { id: "suv", colour: "#1E9BFF" },
      });
    expect(joinRes.status).toBe(200);

    // Pending member cannot read positions yet (403)
    const pendingPos = await request(app)
      .get(`/api/trips/${tripId}/positions`)
      .set("Authorization", `Bearer ${memberToken}`);
    expect(pendingPos.status).toBe(403);

    // Outsider cannot read trip (403)
    const outsiderTrip = await request(app)
      .get(`/api/trips/${tripId}`)
      .set("Authorization", `Bearer ${outsiderToken}`);
    expect(outsiderTrip.status).toBe(403);

    // Non-host cannot approve or start (403)
    const nonHostStart = await request(app)
      .patch(`/api/trips/${tripId}`)
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ status: "live" });
    expect(nonHostStart.status).toBe(403);

    // 7. Host approves member and starts trip
    const approveRes = await request(app)
      .patch(`/api/trips/${tripId}/members/${gMember.body.userId}`)
      .set("Authorization", `Bearer ${hostToken}`)
      .send({ approved: true });
    expect(approveRes.status).toBe(200);

    const startRes = await request(app)
      .patch(`/api/trips/${tripId}`)
      .set("Authorization", `Bearer ${hostToken}`)
      .send({ status: "live" });
    expect(startRes.status).toBe(200);
    expect(startRes.body.status).toBe("live");

    // 8. Position update & speed-jump rejection (> 200 km/h)
    const pos1 = await request(app)
      .put(`/api/trips/${tripId}/positions`)
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ lng: 73.8567, lat: 18.5204, speedMs: 18, heading: 180, accuracyM: 10 });
    expect(pos1.status).toBe(200);

    // Sudden 50km teleport 1 second later should be rejected
    const posJump = await request(app)
      .put(`/api/trips/${tripId}/positions`)
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ lng: 74.5, lat: 19.0, speedMs: 18, heading: 180, accuracyM: 10 });
    expect(posJump.status).toBe(400);

    // 9. End trip purges all positions & blocks future joins (410)
    const endRes = await request(app)
      .post(`/api/trips/${tripId}/end`)
      .set("Authorization", `Bearer ${hostToken}`);
    expect(endRes.status).toBe(200);

    const afterEndPos = await request(app)
      .get(`/api/trips/${tripId}/positions`)
      .set("Authorization", `Bearer ${hostToken}`);
    expect(afterEndPos.status).toBe(200);
    expect(afterEndPos.body.length).toBe(0);

    const lateJoin = await request(app)
      .post("/api/trips/join")
      .set("Authorization", `Bearer ${outsiderToken}`)
      .send({ code: inviteCode, displayName: "Late", color: "v3" });
    expect(lateJoin.status).toBe(410);
  });

  it("admin login enforces zero-PII overview, PII-guarded announcements, automated rules, and privacy purge", async () => {
    const bad = await request(app)
      .post("/api/auth/login")
      .send({ email: "admin@tripmode.app", password: "wrong" });
    expect(bad.status).toBe(401);

    const good = await request(app)
      .post("/api/auth/login")
      .send({ email: "admin@tripmode.app", password: "admin123" });
    expect(good.status).toBe(200);
    const adminToken = good.body.token;

    // PII guard blocks raw coordinates / emails / phone numbers
    const piiBlocked = await request(app)
      .post("/api/admin/announcements")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ title: "Driver at 26.9124, 75.7873", body: "test@example.com", tone: "info" });
    expect(piiBlocked.status).toBe(400);

    const notice = await request(app)
      .post("/api/admin/announcements")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ title: "Highway Alert", body: "Drive safe", tone: "caution", ttlHours: 6 });
    expect(notice.status).toBe(201);
    expect(notice.body.source).toBe("manual");

    // Overview exposes only anonymized convoy refs and aggregate counts (no names/routes/coords)
    const ovRes = await request(app)
      .get("/api/admin/overview")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(ovRes.status).toBe(200);
    expect(ovRes.body.overview.privacy.coordinates_exposed).toBe(false);
    expect(ovRes.body.overview.privacy.driver_names_exposed).toBe(false);
    if (ovRes.body.overview.list.length > 0) {
      const row = ovRes.body.overview.list[0];
      expect(row.ref).toMatch(/^CNV-/);
      expect(row.origin).toBeUndefined();
      expect(row.destination).toBeUndefined();
      expect(row.name).toBeUndefined();
    }

    // Automated notification rule trigger + privacy purge
    const runRule = await request(app)
      .post("/api/admin/rules/safety_advisory/run")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(runRule.status).toBe(200);
    expect(runRule.body.result.ok).toBe(true);
    expect(runRule.body.announcements.some((a) => a.source === "auto")).toBe(true);

    const purgeRes = await request(app)
      .post("/api/admin/privacy/purge")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ olderThanHours: 0 });
    expect(purgeRes.status).toBe(200);
    expect(typeof purgeRes.body.purgedTrips).toBe("number");
  });

  it("computes real multi-day admin analytics, popular routes, convoy moderation, and CSV export", async () => {
    const guestRes = await request(app).post("/api/auth/guest").send({});
    const hostToken = guestRes.body.token;

    const tripRes = await request(app)
      .post("/api/trips")
      .set("Authorization", `Bearer ${hostToken}`)
      .send({
        name: "Rajasthan Tour",
        origin: "Jaipur, Rajasthan, India",
        destination: "Udaipur, Rajasthan, India",
        thresholdKm: 3,
        displayName: "Tushar",
        vehicleLabel: "SUV",
        color: "v1",
      });
    expect(tripRes.status).toBe(201);
    const tripId = tripRes.body.id;

    await request(app)
      .post(`/api/trips/${tripId}/stops`)
      .set("Authorization", `Bearer ${hostToken}`)
      .send({
        name: "HPCL Highway Petrol Pump",
        query: "petrol pump",
        lng: 75.8,
        lat: 26.9,
      });

    await request(app)
      .post(`/api/trips/${tripId}/messages`)
      .set("Authorization", `Bearer ${hostToken}`)
      .send({ kind: "sos", body: "SOS at 26.9124, 75.7873" });

    const adminLogin = await request(app)
      .post("/api/auth/login")
      .send({ email: "admin@tripmode.app", password: "admin123" });
    expect(adminLogin.status).toBe(200);
    const adminToken = adminLogin.body.token;

    const ovRes = await request(app)
      .get("/api/admin/overview?days=7")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(ovRes.status).toBe(200);
    expect(ovRes.body.overview.unique_users_total).toBeGreaterThanOrEqual(1);
    expect(ovRes.body.overview.daily).toHaveLength(7);
    expect(ovRes.body.overview.safety.sos_total).toBeGreaterThanOrEqual(1);
    expect(ovRes.body.overview.popular_routes.some((r) => r.corridor === "Jaipur -> Udaipur")).toBe(
      true,
    );
    expect(ovRes.body.overview.popular_pitstops.some((p) => p.label === "Fuel & Petrol")).toBe(
      true,
    );

    // Non-admin blocked from convoy moderation & export
    const nonAdminConvoys = await request(app)
      .get("/api/admin/convoys")
      .set("Authorization", `Bearer ${hostToken}`);
    expect(nonAdminConvoys.status).toBe(403);

    const convoysRes = await request(app)
      .get("/api/admin/convoys?status=lobby")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(convoysRes.status).toBe(200);
    const target = convoysRes.body.convoys.find((c) =>
      c.lookup?.includes(tripId.slice(0, 8).toUpperCase()),
    );
    expect(target).toBeDefined();

    const revokeRes = await request(app)
      .post(`/api/admin/convoys/${target.lookup}/revoke`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(revokeRes.status).toBe(200);

    const endRes = await request(app)
      .post(`/api/admin/convoys/${target.lookup}/end`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(endRes.status).toBe(200);

    const csvRes = await request(app)
      .get("/api/admin/export?format=csv&days=7")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers["content-type"]).toContain("text/csv");
    expect(csvRes.text).toContain("PopularRoute");
  });

  it("trims OSRM route steps and detects toll roads", () => {
    const trimmed = trimOsrmRoute({
      distance: 21540,
      duration: 1860,
      geometry: {
        type: "LineString",
        coordinates: [
          [77.59, 12.97],
          [77.62, 12.99],
        ],
      },
      legs: [
        {
          steps: [
            {
              maneuver: {
                type: "turn",
                modifier: "left",
                location: [77.6, 12.98],
                bearing_after: 90,
              },
              name: "NICE Ring Rd",
              distance: 500,
              duration: 45,
              geometry: { type: "LineString", coordinates: [] },
              intersections: [{ location: [77.6, 12.98], classes: ["toll"], extraField: "drop" }],
            },
          ],
        },
      ],
    });
    expect(trimmed.hasTolls).toBe(true);
    expect(trimmed.distanceKm).toBe(21.5);
    expect(Array.isArray(trimmed.traffic)).toBe(true);
    expect(trimmed.legs[0].steps[0].intersections[0].extraField).toBeUndefined();
  });

  it("evicts stale RateBucket keys and prunes expired ended trips from memory store", async () => {
    const rb = new RateBucket(3);
    expect(rb.allow("u1", 5, 1000, 1000)).toBe(true);
    expect(rb.allow("u2", 5, 1000, 1000)).toBe(true);
    expect(rb.allow("u3", 5, 1000, 1000)).toBe(true);
    expect(rb.allow("u4", 5, 1000, 5000)).toBe(true);
    expect(rb.buckets.size).toBeLessThanOrEqual(3);

    const ms = createMemoryStore();
    const oldTrip = await ms.createTrip({
      name: "Old Run",
      origin: "A",
      destination: "B",
      host_id: "h1",
      invite_code: "OLD123",
    });
    await ms.updateTrip(oldTrip.id, { status: "ended" });
    const pruned = await ms.pruneExpiredTrips(10, Date.now() + 60_000);
    expect(pruned).toBe(1);
    expect(await ms.getTripById(oldTrip.id)).toBeNull();
  });

  it("auto-reassigns host when host leaves with members, and ends convoy when alone", async () => {
    const hAuth = await request(app).post("/api/auth/guest");
    const mAuth = await request(app).post("/api/auth/guest");
    const hostToken = hAuth.body.token;
    const hostId = hAuth.body.user.id;
    const memberToken = mAuth.body.token;
    const memberId = mAuth.body.user.id;

    const createRes = await request(app)
      .post("/api/trips")
      .set("Authorization", `Bearer ${hostToken}`)
      .send({
        name: "Handoff Run",
        origin: "Bengaluru",
        destination: "Kochi",
        approval: false,
      });
    const tripId = createRes.body.id;
    const code = createRes.body.invite_code;

    await request(app)
      .post("/api/trips/join")
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ code, displayName: "Co-Driver" });

    // Host leaves -> Co-Driver automatically becomes the new host
    const hostLeave = await request(app)
      .delete(`/api/trips/${tripId}/members/${hostId}`)
      .set("Authorization", `Bearer ${hostToken}`);
    expect(hostLeave.status).toBe(200);
    expect(hostLeave.body.ended).toBe(false);
    expect(hostLeave.body.newHostId).toBe(memberId);

    // Co-Driver now passes requireHost checks and can start the trip
    const patchRes = await request(app)
      .patch(`/api/trips/${tripId}`)
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ status: "live" });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.host_id).toBe(memberId);

    // Last remaining host/member leaves -> convoy automatically ends
    const lastLeave = await request(app)
      .delete(`/api/trips/${tripId}/members/${memberId}`)
      .set("Authorization", `Bearer ${memberToken}`);
    expect(lastLeave.status).toBe(200);
    expect(lastLeave.body.ended).toBe(true);

    const checkTrip = await request(app)
      .get(`/api/trips/${tripId}`)
      .set("Authorization", `Bearer ${memberToken}`);
    expect(checkTrip.body.status).toBe("ended");
  });

  it("isolates multiple convoys, redacts pending routes, blocks cross-trip stop IDOR, and gates/evicts sockets", async () => {
    const [hA, mA, hB, mB] = await Promise.all([
      request(app).post("/api/auth/guest"),
      request(app).post("/api/auth/guest"),
      request(app).post("/api/auth/guest"),
      request(app).post("/api/auth/guest"),
    ]);

    // Create Convoy A (approval required, alertsBy: "host") & Convoy B
    const tripARes = await request(app)
      .post("/api/trips")
      .set("Authorization", `Bearer ${hA.body.token}`)
      .send({
        name: "Convoy Alpha",
        origin: "Jaipur",
        destination: "Ajmer",
        approval: true,
        alertsBy: "host",
        routes: [
          {
            name: "NH48",
            coords: [
              [75.78, 26.91],
              [74.63, 26.45],
            ],
          },
        ],
      });
    const tripA = tripARes.body;
    expect(tripA.invite_code).toHaveLength(8);

    const tripBRes = await request(app)
      .post("/api/trips")
      .set("Authorization", `Bearer ${hB.body.token}`)
      .send({
        name: "Convoy Beta",
        origin: "Delhi",
        destination: "Agra",
        approval: false,
      });
    const tripB = tripBRes.body;

    // Public invite preview does not expose internal trip UUID
    const inv = await request(app).get(`/api/invites/${tripA.invite_code}`);
    expect(inv.status).toBe(200);
    expect(inv.body.id).toBeUndefined();
    expect(inv.body.name).toBe("Convoy Alpha");

    // Member A requests to join Convoy A (pending)
    await request(app)
      .post("/api/trips/join")
      .set("Authorization", `Bearer ${mA.body.token}`)
      .send({ code: tripA.invite_code, displayName: "PendingDriver" });

    // Pending member gets redacted metadata on GET /trips/:id (no routes/destination/invite_code)
    const pendingTrip = await request(app)
      .get(`/api/trips/${tripA.id}`)
      .set("Authorization", `Bearer ${mA.body.token}`);
    expect(pendingTrip.status).toBe(200);
    expect(pendingTrip.body.pending).toBe(true);
    expect(pendingTrip.body.routes).toEqual([]);
    expect(pendingTrip.body.destination).toBeUndefined();
    expect(pendingTrip.body.invite_code).toBeUndefined();

    // Cross-convoy IDOR: Host A cannot modify a stop belonging to Convoy B
    const stopBRes = await request(app)
      .post(`/api/trips/${tripB.id}/stops`)
      .set("Authorization", `Bearer ${hB.body.token}`)
      .send({ name: "Beta Fuel Stop" });
    expect(stopBRes.status).toBe(201);

    const idorAttempt = await request(app)
      .patch(`/api/trips/${tripA.id}/stops/${stopBRes.body.id}`)
      .set("Authorization", `Bearer ${hA.body.token}`)
      .send({ status: "dismissed" });
    expect(idorAttempt.status).toBe(404);

    // Connect sockets for Member A (still pending) and Member B (approved in Convoy B)
    await request(app)
      .post("/api/trips/join")
      .set("Authorization", `Bearer ${mB.body.token}`)
      .send({ code: tripB.invite_code, displayName: "BetaDriver" });

    const sockA = ioc(baseUrl, { auth: { token: mA.body.token }, transports: ["websocket"] });
    const sockB = ioc(baseUrl, { auth: { token: mB.body.token }, transports: ["websocket"] });
    const waitUntil = async (fn, ms = 3000) => {
      const deadline = Date.now() + ms;
      while (!fn() && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 25));
      }
    };

    try {
      await Promise.all([
        new Promise((res) => sockA.on("connect", res)),
        new Promise((res) => sockB.on("connect", res)),
      ]);

      const aMsgs = [];
      const bMsgs = [];
      const aPositions = [];
      let aWaiting = false;
      let aApproved = false;
      let aKicked = false;

      sockA.on("trip:waiting", () => {
        aWaiting = true;
      });
      sockA.on("member:approved", () => {
        aApproved = true;
      });
      sockA.on("member:kicked", () => {
        aKicked = true;
      });
      sockA.on("message:new", (m) => aMsgs.push(m));
      sockA.on("position:updated", (p) => aPositions.push(p));
      sockB.on("message:new", (m) => bMsgs.push(m));

      sockA.emit("trip:join", tripA.id);
      sockB.emit("trip:join", tripB.id);
      await waitUntil(() => aWaiting);
      expect(aWaiting).toBe(true);

      // Host A sends message & position while Member A is still pending -> A must NOT receive either
      await request(app)
        .post(`/api/trips/${tripA.id}/messages`)
        .set("Authorization", `Bearer ${hA.body.token}`)
        .send({ kind: "chat", body: "Secret convoy message" });
      await request(app)
        .put(`/api/trips/${tripA.id}/positions`)
        .set("Authorization", `Bearer ${hA.body.token}`)
        .send({ lng: 75.78, lat: 26.91, accuracyM: 10 });
      await new Promise((r) => setTimeout(r, 120));

      expect(aMsgs).toHaveLength(0);
      expect(aPositions).toHaveLength(0);
      expect(bMsgs).toHaveLength(0);

      // Host A approves Member A -> socket joins room, receives broadcasts, while Convoy B stays isolated
      await request(app)
        .patch(`/api/trips/${tripA.id}/members/${mA.body.user.id}`)
        .set("Authorization", `Bearer ${hA.body.token}`)
        .send({ approved: true });
      await waitUntil(() => aApproved);
      expect(aApproved).toBe(true);

      sockA.emit("trip:join", tripA.id);
      await new Promise((r) => setTimeout(r, 250));

      // alerts_by: "host" blocks non-host quick alerts (403)
      const forbiddenAlert = await request(app)
        .post(`/api/trips/${tripA.id}/messages`)
        .set("Authorization", `Bearer ${mA.body.token}`)
        .send({ kind: "quick", body: "Police ahead" });
      expect(forbiddenAlert.status).toBe(403);

      await request(app)
        .post(`/api/trips/${tripA.id}/messages`)
        .set("Authorization", `Bearer ${hA.body.token}`)
        .send({ kind: "chat", body: "Approved msg" });
      await waitUntil(() => aMsgs.some((m) => m.body === "Approved msg"));

      expect(aMsgs.some((m) => m.body === "Approved msg")).toBe(true);
      expect(bMsgs).toHaveLength(0); // Zero cross-convoy leakage to Convoy B

      // Kick Member A -> socket is evicted immediately and receives no further messages
      await request(app)
        .delete(`/api/trips/${tripA.id}/members/${mA.body.user.id}`)
        .set("Authorization", `Bearer ${hA.body.token}`);
      await waitUntil(() => aKicked);
      expect(aKicked).toBe(true);

      await request(app)
        .post(`/api/trips/${tripA.id}/messages`)
        .set("Authorization", `Bearer ${hA.body.token}`)
        .send({ kind: "chat", body: "After kick msg" });
      await new Promise((r) => setTimeout(r, 120));
      expect(aMsgs.some((m) => m.body === "After kick msg")).toBe(false);

      // Ended trip rejects new messages and stops (410)
      await request(app)
        .post(`/api/trips/${tripA.id}/end`)
        .set("Authorization", `Bearer ${hA.body.token}`);
      const afterEndMsg = await request(app)
        .post(`/api/trips/${tripA.id}/messages`)
        .set("Authorization", `Bearer ${hA.body.token}`)
        .send({ kind: "chat", body: "Too late" });
      expect(afterEndMsg.status).toBe(410);
    } finally {
      sockA.disconnect();
      sockB.disconnect();
    }
  });
});
