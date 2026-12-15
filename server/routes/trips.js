import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { requireAuth, requireHost, requireMember } from "../auth.js";
import { config } from "../config.js";
import { toConvoyRef } from "../lib/adminAnalytics.js";
import { emitAdminTelemetry } from "../lib/adminTelemetry.js";
import { haversineM, projectAlongRoute } from "../lib/convoy.js";
import { generateInviteCode } from "../lib/inviteCode.js";
import { RateBucket } from "../lib/rateBucket.js";
import { store } from "../store.js";

const MAX_SPEED_KMH = 200;
const MAX_SPEED_MS = MAX_SPEED_KMH / 3.6;
const MAX_MEMBERS_PER_TRIP = 12;
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

const rateBucket = new RateBucket();
// Batched latest position writes per `${tripId}:${userId}` (written to DB at most every 10s)
const pendingPosWrites = new Map();

export async function flushPendingPositions(tripIdFilter = null) {
  const entries = Array.from(pendingPosWrites.entries());
  for (const [key, entry] of entries) {
    if (tripIdFilter && entry.tripId !== tripIdFilter) continue;
    pendingPosWrites.delete(key);
    await store.upsertPosition(entry.tripId, entry.userId, entry.payload).catch(() => undefined);
  }
}

const joinLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => config.nodeEnv === "test",
  message: { error: "Too many join attempts, please wait a minute." },
});

const inviteLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => config.nodeEnv === "test",
  message: { error: "Too many invite lookups, please wait a minute." },
});

const createTripLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => config.nodeEnv === "test",
  message: { error: "Too many trips created, please wait a minute." },
});

const AVATAR_IDS = ["puck", "hatch", "sedan", "suv", "pickup", "sport", "scooter", "motorbike"];

const avatarSchema = z.object({
  id: z.enum(AVATAR_IDS).default("puck"),
  colour: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .default("#1E9BFF"),
});

function deriveVehicleType(avatarId, fallback) {
  if (avatarId === "scooter" || avatarId === "motorbike") return "bike";
  if (avatarId) return "car";
  return fallback === "bike" ? "bike" : "car";
}

const createTripSchema = z.object({
  inviteCode: z.string().trim().min(4).max(32).optional(),
  name: z.string().trim().min(1).max(60),
  origin: z.string().trim().min(1).max(120),
  destination: z.string().trim().min(1).max(120),
  waypoints: z
    .array(z.object({ name: z.string().trim().min(1).max(80), lng: z.number(), lat: z.number() }))
    .max(12)
    .optional(),
  routes: z.array(z.any()).max(5).optional(),
  routeIndex: z.number().int().min(0).max(5).optional(),
  thresholdKm: z.union([z.literal(2), z.literal(3), z.literal(5)]).optional(),
  alertsBy: z.enum(["everyone", "host"]).optional(),
  autoEnd: z.boolean().optional(),
  approval: z.boolean().optional(),
  host: z
    .object({
      displayName: z.string().trim().min(1).max(40).optional(),
      vehicleLabel: z.string().trim().min(1).max(40).optional(),
      vehicleType: z.enum(["car", "bike"]).optional(),
      color: z.string().trim().max(12).optional(),
      avatar: avatarSchema.optional(),
    })
    .optional(),
});

const joinSchema = z.object({
  code: z.string().trim().min(4).max(32),
  displayName: z.string().trim().min(1).max(40).optional(),
  vehicleLabel: z.string().trim().min(1).max(40).optional(),
  vehicleType: z.enum(["car", "bike"]).optional(),
  color: z.string().trim().max(12).optional(),
  avatar: avatarSchema.optional(),
  role: z.enum(["driver", "passenger"]).optional(),
});

const patchTripSchema = z
  .object({
    invite_code: z.string().trim().min(4).max(32).optional(),
    invite_revoked: z.boolean().optional(),
    status: z.enum(["lobby", "live", "ended"]).optional(),
    route_index: z.number().int().min(0).max(4).optional(),
    routes: z.array(z.any()).max(5).optional(),
  })
  .strict();

const patchMemberSchema = z
  .object({
    approved: z.boolean().optional(),
    ready: z.boolean().optional(),
    vehicle_type: z.enum(["car", "bike"]).optional(),
    vehicle_label: z.string().trim().min(1).max(40).optional(),
    display_name: z.string().trim().min(1).max(40).optional(),
    color: z.string().trim().max(12).optional(),
    avatar: avatarSchema.optional(),
    role: z.enum(["driver", "passenger"]).optional(),
  })
  .strict();

const positionSchema = z.object({
  lng: z.number().min(-180).max(180),
  lat: z.number().min(-90).max(90),
  speedMs: z.number().min(0).max(MAX_SPEED_MS).nullable().optional(),
  heading: z.number().min(-360).max(360).nullable().optional(),
  accuracyM: z.number().min(0).max(5000).optional(),
});

const messageSchema = z.object({
  kind: z.enum(["chat", "quick", "sos"]).default("chat"),
  body: z.string().min(1).max(600),
});

const stopSchema = z.object({
  name: z.string().trim().min(1).max(80),
  query: z.string().trim().max(120).optional(),
  reason: z.string().trim().max(140).optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
});

const patchStopSchema = z
  .object({
    status: z.enum(["suggested", "confirmed", "dismissed"]).optional(),
    lng: z.number().min(-180).max(180).nullable().optional(),
    lat: z.number().min(-90).max(90).nullable().optional(),
  })
  .strict();

export function createTripsRouter(io, pushService = null) {
  const router = Router();

  const notifyTripMembersPush = async (tripId, excludeUserId, payload, options = {}) => {
    if (!pushService) return;
    try {
      const members = await store.listMembers(tripId);
      const targets = members
        .filter((m) => m.approved && m.user_id !== excludeUserId)
        .map((m) => m.user_id);
      if (targets.length > 0) {
        await pushService.sendToUsers(targets, payload, options);
      }
    } catch {
      // non-blocking background push
    }
  };

  /** Public invite preview (rate-limited, never exposes internal trip id). */
  router.get("/invites/:code", inviteLimiter, async (req, res) => {
    const code = String(req.params.code || "")
      .trim()
      .toUpperCase();
    const trip = await store.getTripByCode(code);
    if (!trip) return res.json(null);
    const members = await store.listMembers(trip.id);
    const approved = members.filter((m) => m.approved);
    return res.json({
      name: trip.name,
      destination: trip.destination,
      status: trip.status || "lobby",
      members: approved.length,
      takenColors: approved.map((m) => m.color),
      revoked: Boolean(trip.invite_revoked) || trip.status === "ended",
    });
  });

  /** Create a new convoy trip and automatically add the host as Member A. */
  router.post("/trips", requireAuth, createTripLimiter, async (req, res) => {
    const parsed = createTripSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid trip data." });
    }
    const b = parsed.data;

    let trip = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      // Always generate cryptographically random server-side invite codes
      const code = generateInviteCode();
      try {
        trip = await store.createTrip({
          host_id: req.user.id,
          invite_code: code,
          invite_revoked: false,
          name: b.name,
          origin: b.origin,
          destination: b.destination,
          waypoints: b.waypoints ?? [],
          routes: b.routes ?? [],
          route_index: b.routeIndex ?? 0,
          threshold_km: b.thresholdKm ?? 3,
          alerts_by: b.alertsBy ?? "everyone",
          auto_end: b.autoEnd ?? true,
          require_approval: b.approval ?? false,
          status: "lobby",
        });
        break;
      } catch (err) {
        if (err?.code === 11000 && attempt < 4) continue;
        throw err;
      }
    }

    const host = b.host || {};
    const hostAvatar = host.avatar ?? { id: "puck", colour: "#1E9BFF" };
    await store.upsertMember(trip.id, req.user.id, {
      letter: "A",
      display_name: host.displayName || "Host",
      vehicle_label: host.vehicleLabel || "Lead Vehicle",
      vehicle_type: deriveVehicleType(hostAvatar.id, host.vehicleType),
      color: host.color || "v1",
      avatar: hostAvatar,
      role: "driver",
      approved: true,
      ready: false,
      consent_at: new Date(),
    });

    if (Array.isArray(b.waypoints)) {
      for (const wp of b.waypoints) {
        await store.createStop({
          trip_id: trip.id,
          name: wp.name,
          query: wp.name,
          reason: "Planned route stop",
          lng: wp.lng,
          lat: wp.lat,
          status: "confirmed",
        });
      }
    }

    emitAdminTelemetry(io, {
      kind: "trip_created",
      tripId: trip.id,
      message: `New convoy ${toConvoyRef(trip.id)} created`,
    });
    return res.status(201).json(trip);
  });

  /** Join a trip by invite code (lobby or mid-trip while live). */
  router.post("/trips/join", requireAuth, joinLimiter, async (req, res) => {
    const parsed = joinSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid join request." });
    }
    const { code, displayName, vehicleLabel, vehicleType, color, avatar, role } = parsed.data;
    const cleanCode = code.toUpperCase();

    const trip = await store.getTripByCode(cleanCode);
    if (!trip) {
      return res.status(404).json({ error: "Invite link not found." });
    }
    if (trip.invite_revoked || trip.status === "ended") {
      return res.status(410).json({ error: "Invite link has expired or trip has ended." });
    }

    const existing = await store.getMember(trip.id, req.user.id);
    const allMembers = await store.listMembers(trip.id);

    if (!existing && allMembers.length >= MAX_MEMBERS_PER_TRIP) {
      return res.status(409).json({ error: "Convoy is full (maximum 12 vehicles)." });
    }

    const requestedColor = color || "v2";
    const resolvedAvatar = avatar ?? existing?.avatar ?? { id: "puck", colour: "#1E9BFF" };

    const usedLetters = new Set(allMembers.map((m) => m.letter));
    const nextLetter =
      existing?.letter ||
      LETTERS.split("").find((l) => !usedLetters.has(l)) ||
      String(allMembers.length + 1);

    const isHost = trip.host_id === req.user.id;
    const approved = existing ? existing.approved : isHost || !trip.require_approval;

    await store.upsertMember(trip.id, req.user.id, {
      letter: nextLetter,
      display_name: displayName || existing?.display_name || "Driver",
      vehicle_label: vehicleLabel || existing?.vehicle_label || "My car",
      vehicle_type: deriveVehicleType(resolvedAvatar.id, vehicleType ?? existing?.vehicle_type),
      color: existing?.color || requestedColor,
      avatar: resolvedAvatar,
      role: role ?? existing?.role ?? "driver",
      approved,
      ready: existing?.ready ?? false,
      consent_at: new Date(),
    });

    io.to(`trip:${trip.id}`).emit("members:changed", { tripId: trip.id });
    if (!existing) {
      emitAdminTelemetry(io, {
        kind: "member_joined",
        tripId: trip.id,
        message: `Vehicle joined ${toConvoyRef(trip.id)}`,
      });
    }
    return res.json({ tripId: trip.id });
  });

  /** Load full trip details (routes & invite code redacted until approved by host). */
  router.get("/trips/:id", requireAuth, async (req, res) => {
    const trip = await store.getTripById(req.params.id);
    if (!trip) return res.status(404).json({ error: "Trip not found" });

    const isHost = trip.host_id === req.user.id;
    const member = await store.getMember(trip.id, req.user.id);
    if (!isHost && !member) {
      return res.status(403).json({ error: "Not a member of this trip" });
    }
    if (!isHost && member && !member.approved) {
      return res.json({
        id: trip.id,
        host_id: trip.host_id,
        name: trip.name,
        status: trip.status,
        require_approval: trip.require_approval,
        approved: false,
        pending: true,
        routes: [],
      });
    }
    return res.json(trip);
  });

  /** Update trip settings/status (host only). */
  router.patch("/trips/:id", requireAuth, requireHost, async (req, res) => {
    const parsed = patchTripSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid trip update payload." });
    }
    const patch = { ...parsed.data };
    if (patch.status === "live" && !req.trip.started_at) {
      patch.started_at = new Date();
    }
    if (patch.status === "ended") {
      patch.ended_at = new Date();
      await flushPendingPositions(req.trip.id);
      await store.clearTripPositions(req.trip.id);
    }

    const updated = await store.updateTrip(req.trip.id, patch);
    if (patch.route_index !== undefined || patch.routes !== undefined) {
      io.to(`trip:${req.trip.id}`).emit("trip:route", {
        tripId: req.trip.id,
        route_index: updated.route_index,
        routes: updated.routes,
      });
    }
    if (patch.status) {
      io.to(`trip:${req.trip.id}`).emit("trip:status", {
        tripId: req.trip.id,
        status: patch.status,
      });
      if (patch.status === "live") {
        emitAdminTelemetry(io, {
          kind: "trip_live",
          tripId: req.trip.id,
          message: `Convoy ${toConvoyRef(req.trip.id)} went live`,
        });
        void notifyTripMembersPush(req.trip.id, req.user.id, {
          title: `Convoy started: ${req.trip.name}`,
          body: `${req.trip.origin} to ${req.trip.destination}. Tap to join the live map.`,
          category: "convoy",
          tag: `trip-live-${req.trip.id}`,
          url: "/trip",
        });
      }
    }
    return res.json(updated);
  });

  /** Host ends trip, flushes stats, and purges all live GPS positions. */
  router.post("/trips/:id/end", requireAuth, requireHost, async (req, res) => {
    await flushPendingPositions(req.trip.id);
    await store.updateTrip(req.trip.id, { status: "ended", ended_at: new Date() });
    await store.clearTripPositions(req.trip.id);
    io.to(`trip:${req.trip.id}`).emit("trip:status", { tripId: req.trip.id, status: "ended" });
    io.in(`trip:${req.trip.id}`).socketsLeave(`trip:${req.trip.id}`);
    emitAdminTelemetry(io, {
      kind: "trip_ended",
      tripId: req.trip.id,
      message: `Convoy ${toConvoyRef(req.trip.id)} ended`,
    });
    return res.json({ ok: true });
  });

  /** Host deletes all trip records permanently. */
  router.delete("/trips/:id/data", requireAuth, requireHost, async (req, res) => {
    await store.deleteTripData(req.trip.id);
    io.to(`trip:${req.trip.id}`).emit("trip:status", { tripId: req.trip.id, status: "ended" });
    io.in(`trip:${req.trip.id}`).socketsLeave(`trip:${req.trip.id}`);
    return res.status(204).send();
  });

  /** List convoy members (caller must belong to the trip). */
  router.get("/trips/:id/members", requireAuth, async (req, res) => {
    const trip = await store.getTripById(req.params.id);
    if (!trip) return res.status(404).json({ error: "Trip not found" });

    const caller = await store.getMember(trip.id, req.user.id);
    if (trip.host_id !== req.user.id && !caller) {
      return res.status(403).json({ error: "Not a member of this trip" });
    }
    const members = await store.listMembers(trip.id);
    // Pending members only see themselves until approved by host
    if (trip.host_id !== req.user.id && caller && !caller.approved) {
      return res.json([caller]);
    }
    return res.json(members);
  });

  /** Update own member details or host-approve a pending member. */
  router.patch("/trips/:id/members/:userId", requireAuth, async (req, res) => {
    const trip = await store.getTripById(req.params.id);
    if (!trip) return res.status(404).json({ error: "Trip not found" });
    if (trip.status === "ended") {
      return res.status(410).json({ error: "Trip has already ended." });
    }

    const parsed = patchMemberSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid member update payload." });
    }

    const targetUserId = req.params.userId;
    const isHost = trip.host_id === req.user.id;
    const isSelf = targetUserId === req.user.id;
    if (!isHost && !isSelf) {
      return res.status(403).json({ error: "Not allowed to update this member." });
    }

    const patch = { ...parsed.data };
    if (!isHost) delete patch.approved;

    const updated = await store.upsertMember(trip.id, targetUserId, patch);
    io.to(`trip:${trip.id}`).emit("members:changed", { tripId: trip.id });
    if (isHost && patch.approved === true) {
      io.to(`user:${targetUserId}`).emit("member:approved", { tripId: trip.id });
      if (targetUserId !== req.user.id && pushService) {
        void pushService.sendToUsers([targetUserId], {
          title: `Approved for ${trip.name}`,
          body: "The convoy host approved your request. Tap to open the lobby.",
          category: "convoy",
          tag: `trip-approved-${trip.id}`,
          url: trip.status === "live" ? "/trip" : "/lobby",
        });
      }
    } else if (isHost && patch.approved === false && targetUserId !== req.user.id) {
      io.in(`user:${targetUserId}`).socketsLeave(`trip:${trip.id}`);
    }
    return res.json(updated);
  });

  /** Leave trip or remove member (host). Evicts kicked sockets immediately. */
  router.delete("/trips/:id/members/:userId", requireAuth, async (req, res) => {
    const trip = await store.getTripById(req.params.id);
    if (!trip) return res.status(404).json({ error: "Trip not found" });

    const targetUserId = req.params.userId;
    if (trip.host_id !== req.user.id && targetUserId !== req.user.id) {
      return res.status(403).json({ error: "Not allowed to remove this member." });
    }

    pendingPosWrites.delete(`${trip.id}:${targetUserId}`);
    await store.removeMember(trip.id, targetUserId);
    io.to(`trip:${trip.id}`).emit("position:removed", { tripId: trip.id, userId: targetUserId });
    // Immediately revoke Socket.IO room access for the removed/leaving user
    io.to(`user:${targetUserId}`).emit("member:kicked", { tripId: trip.id });
    io.in(`user:${targetUserId}`).socketsLeave(`trip:${trip.id}`);

    // Host left the convoy -> promote next member (prefer approved) or end trip if none remain
    if (targetUserId === trip.host_id) {
      const remaining = await store.listMembers(trip.id);
      const nextHost = remaining.find((m) => m.approved) || remaining[0];
      if (nextHost) {
        if (!nextHost.approved) {
          await store.upsertMember(trip.id, nextHost.user_id, { approved: true });
        }
        await store.updateTrip(trip.id, { host_id: nextHost.user_id });
        io.to(`trip:${trip.id}`).emit("trip:host_changed", {
          tripId: trip.id,
          hostId: nextHost.user_id,
          hostName: nextHost.display_name,
        });
        io.to(`trip:${trip.id}`).emit("members:changed", { tripId: trip.id });
        return res.json({ ok: true, ended: false, newHostId: nextHost.user_id });
      }

      await flushPendingPositions(trip.id);
      await store.updateTrip(trip.id, { status: "ended", ended_at: new Date() });
      await store.clearTripPositions(trip.id);
      io.to(`trip:${trip.id}`).emit("trip:status", { tripId: trip.id, status: "ended" });
      io.in(`trip:${trip.id}`).socketsLeave(`trip:${trip.id}`);
      return res.json({ ok: true, ended: true });
    }

    io.to(`trip:${trip.id}`).emit("members:changed", { tripId: trip.id });
    return res.json({ ok: true, ended: false });
  });

  /** Get all current positions in a trip (approved members only). */
  router.get("/trips/:id/positions", requireAuth, requireMember, async (req, res) => {
    const positions = await store.listPositions(req.trip.id);
    return res.json(positions);
  });

  /** Publish own GPS fix with accuracy, speed plausibility, route projection, and batched DB write. */
  router.put("/trips/:id/positions", requireAuth, requireMember, async (req, res) => {
    if (req.trip.status === "ended") {
      return res.status(410).json({ error: "Trip has already ended." });
    }

    if (!rateBucket.allow(`pos:${req.user.id}`, 2, 1000)) {
      return res.status(429).json({ error: "Position updates too frequent." });
    }

    const parsed = positionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid GPS coordinates or speed." });
    }
    const { lng, lat, speedMs = null, heading = null, accuracyM = 10 } = parsed.data;
    if (accuracyM > 100) {
      return res.status(400).json({ error: "GPS accuracy too low (>100m)." });
    }

    const prev = await store.getPosition(req.trip.id, req.user.id);
    if (prev) {
      const deltaSec = (Date.now() - new Date(prev.updated_at).getTime()) / 1000;
      if (deltaSec > 0 && deltaSec < 60) {
        const dist = haversineM(prev.lat, prev.lng, lat, lng);
        if (dist / deltaSec > MAX_SPEED_MS) {
          return res.status(400).json({ error: "Implausible speed jump rejected." });
        }
      }
    }

    const routeCoords = req.trip.routes?.[req.trip.route_index]?.coords || [];
    const { alongKm, offRoute } = projectAlongRoute(routeCoords, lat, lng);
    const nowIso = new Date().toISOString();

    const payload = {
      lng,
      lat,
      speed_ms: speedMs,
      heading,
      accuracy_m: accuracyM,
      along_km: alongKm,
      off_route: offRoute,
    };

    const liveBroadcast = {
      ...payload,
      trip_id: req.trip.id,
      user_id: req.user.id,
      updated_at: nowIso,
    };
    io.to(`trip:${req.trip.id}`).emit("position:updated", liveBroadcast);

    // Write to DB immediately on first fix or at most every 10s per member
    const key = `${req.trip.id}:${req.user.id}`;
    const lastDbWrite = prev ? new Date(prev.updated_at).getTime() : 0;
    if (!prev || Date.now() - lastDbWrite >= 10_000) {
      pendingPosWrites.delete(key);
      await store.upsertPosition(req.trip.id, req.user.id, payload);
    } else {
      pendingPosWrites.set(key, { tripId: req.trip.id, userId: req.user.id, payload });
    }

    return res.json(liveBroadcast);
  });

  /** Get trip chat / alert / SOS history (approved members only). */
  router.get("/trips/:id/messages", requireAuth, requireMember, async (req, res) => {
    const messages = await store.listMessages(req.trip.id, 200);
    return res.json(messages);
  });

  /** Post a chat, quick alert, or SOS message with server-side rate limiting & permission checks. */
  router.post("/trips/:id/messages", requireAuth, requireMember, async (req, res) => {
    if (req.trip.status === "ended") {
      return res.status(410).json({ error: "Trip has already ended." });
    }
    const parsed = messageSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid message payload." });
    }
    const { kind } = parsed.data;
    if (kind === "quick" && req.trip.alerts_by === "host" && req.trip.host_id !== req.user.id) {
      return res.status(403).json({ error: "Only the host can send quick alerts in this convoy." });
    }
    const cleanBody = parsed.data.body
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
      .trim()
      .slice(0, 500);
    if (!cleanBody) return res.status(400).json({ error: "Message body required" });

    if (kind === "quick" && !rateBucket.allow(`quick:${req.user.id}`, 1, 5000)) {
      return res.status(429).json({ error: "Quick alert rate limit: please wait 5 seconds." });
    }
    if (kind === "chat" && !rateBucket.allow(`chat:${req.user.id}`, 10, 10000)) {
      return res.status(429).json({ error: "Chat message rate limit: please slow down." });
    }

    const msg = await store.addMessage({
      trip_id: req.trip.id,
      user_id: req.user.id,
      kind,
      body: cleanBody,
    });
    io.to(`trip:${req.trip.id}`).emit("message:new", msg);
    if (kind === "sos") {
      emitAdminTelemetry(io, {
        kind: "sos",
        tripId: req.trip.id,
        message: `Emergency SOS triggered in ${toConvoyRef(req.trip.id)}`,
      });
      void notifyTripMembersPush(
        req.trip.id,
        req.user.id,
        {
          title: "Emergency SOS Alert",
          body: "A convoy member triggered SOS. Tap immediately to view their status.",
          category: "sos",
          tag: `sos-${req.trip.id}`,
          url: "/trip",
        },
        { allowOnline: true },
      );
    } else if (kind === "quick") {
      void notifyTripMembersPush(req.trip.id, req.user.id, {
        title: `Convoy Alert: ${cleanBody}`,
        body: `${req.trip.name} — tap to open live map.`,
        category: "alert",
        tag: `quick-${req.trip.id}`,
        url: "/trip",
      });
    } else {
      void notifyTripMembersPush(req.trip.id, req.user.id, {
        title: `New message in ${req.trip.name}`,
        body: cleanBody.slice(0, 120),
        category: "chat",
        tag: `chat-${req.trip.id}`,
        url: "/trip",
      });
    }
    return res.status(201).json(msg);
  });

  /** List stops for a trip. Host sees suggested + confirmed; members see confirmed only. */
  router.get("/trips/:id/stops", requireAuth, requireMember, async (req, res) => {
    const isHost = req.trip.host_id === req.user.id;
    const stops = await store.listStops(req.trip.id, Boolean(isHost));
    return res.json(stops);
  });

  /** Create a confirmed stop. */
  router.post("/trips/:id/stops", requireAuth, requireMember, async (req, res) => {
    if (req.trip.status === "ended") {
      return res.status(410).json({ error: "Trip has already ended." });
    }
    const parsed = stopSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid stop data." });
    }
    const stop = await store.createStop({
      trip_id: req.trip.id,
      name: parsed.data.name,
      query: parsed.data.query || parsed.data.name,
      reason: parsed.data.reason || "Added by convoy",
      lng: parsed.data.lng ?? null,
      lat: parsed.data.lat ?? null,
      status: "confirmed",
    });
    io.to(`trip:${req.trip.id}`).emit("stops:changed", { tripId: req.trip.id });
    emitAdminTelemetry(io, {
      kind: "stop_added",
      tripId: req.trip.id,
      message: `Pitstop added in ${toConvoyRef(req.trip.id)}`,
    });
    void notifyTripMembersPush(req.trip.id, req.user.id, {
      title: `Pitstop Added: ${stop.name}`,
      body: stop.reason || "Confirmed stop on convoy route.",
      category: "stop",
      tag: `stop-${req.trip.id}`,
      url: "/trip",
    });
    return res.status(201).json(stop);
  });

  /** Confirm or dismiss a stop scoped strictly to this trip (host only). */
  router.patch("/trips/:id/stops/:stopId", requireAuth, requireHost, async (req, res) => {
    if (req.trip.status === "ended") {
      return res.status(410).json({ error: "Trip has already ended." });
    }
    const parsed = patchStopSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid stop update." });
    }
    const updated = await store.updateStop(req.trip.id, req.params.stopId, parsed.data);
    if (!updated) return res.status(404).json({ error: "Stop not found" });
    io.to(`trip:${req.trip.id}`).emit("stops:changed", { tripId: req.trip.id });
    return res.json(updated);
  });

  /** Scan recent chat messages for fuel/food/rest/medical stop suggestions (host only). */
  router.post("/trips/:id/stops/suggest", requireAuth, requireHost, async (req, res) => {
    if (req.trip.status === "ended") {
      return res.status(410).json({ error: "Trip has already ended." });
    }
    const messages = await store.listMessages(req.trip.id, 40);
    const existing = await store.listStops(req.trip.id, true);
    const existingNames = new Set(existing.map((s) => s.name.toLowerCase()));

    const rules = [
      {
        match: /\b(fuel|petrol|diesel|gas|pump|ev|charg)/i,
        name: "Fuel / Charging Stop",
        query: "petrol pump",
        reason: "Mentioned in convoy chat",
      },
      {
        match: /\b(food|lunch|dinner|breakfast|chai|tea|coffee|dhaba|eat|hungry)/i,
        name: "Food & Tea Stop",
        query: "highway dhaba restaurant",
        reason: "Meal or chai break requested in chat",
      },
      {
        match: /\b(rest|break|toilet|washroom|bathroom|tired)/i,
        name: "Rest Area",
        query: "rest stop washroom",
        reason: "Break requested in convoy chat",
      },
      {
        match: /\b(hospital|clinic|doctor|medical|pharmacy)/i,
        name: "Medical / Pharmacy",
        query: "hospital",
        reason: "Medical assistance mentioned in chat",
      },
    ];

    let added = 0;
    for (const m of messages) {
      if (m.kind !== "chat" && m.kind !== "quick") continue;
      for (const rule of rules) {
        if (rule.match.test(m.body) && !existingNames.has(rule.name.toLowerCase())) {
          existingNames.add(rule.name.toLowerCase());
          await store.createStop({
            trip_id: req.trip.id,
            name: rule.name,
            query: rule.query,
            reason: rule.reason,
            status: "suggested",
          });
          added += 1;
        }
      }
    }

    if (added > 0) {
      io.to(`trip:${req.trip.id}`).emit("stops:changed", { tripId: req.trip.id });
    }
    return res.json({ ok: true, added });
  });

  return router;
}
