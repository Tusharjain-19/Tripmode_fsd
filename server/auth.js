import jwt from "jsonwebtoken";
import { config } from "./config.js";
import { store } from "./store.js";

/** Create a signed JWT for a guest driver or an admin user. */
export function signToken(payload, expiresIn = "30d") {
  return jwt.sign(payload, config.jwtSecret, { expiresIn });
}

/** Decode and verify a JWT. Returns null if invalid or expired. */
export function verifyToken(token) {
  try {
    return jwt.verify(token, config.jwtSecret);
  } catch {
    return null;
  }
}

/** Express middleware: requires a valid Bearer JWT. */
export function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const user = token ? verifyToken(token) : null;
  if (!user || !user.sub) {
    return res.status(401).json({ error: "Authentication required", code: "UNAUTHORIZED" });
  }
  req.user = {
    id: user.sub,
    email: user.email || null,
    isAnonymous: Boolean(user.isAnonymous),
    isAdmin: Boolean(user.isAdmin) || user.role === "admin",
  };
  return next();
}

/** Express middleware: requires an authenticated admin account. */
export function requireAdmin(req, res, next) {
  return requireAuth(req, res, () => {
    if (!req.user.isAdmin) {
      return res.status(403).json({ error: "Admin access required", code: "FORBIDDEN" });
    }
    return next();
  });
}

/** Express middleware: ensures caller belongs to the trip (host or approved member). */
export async function requireMember(req, res, next) {
  const tripId = req.params.id;
  const trip = await store.getTripById(tripId);
  if (!trip) {
    return res.status(404).json({ error: "Trip not found", code: "NOT_FOUND" });
  }

  if (trip.host_id === req.user.id) {
    req.trip = trip;
    req.member = await store.getMember(tripId, req.user.id);
    return next();
  }

  const member = await store.getMember(tripId, req.user.id);
  if (!member) {
    return res.status(403).json({ error: "Not a member of this trip", code: "FORBIDDEN" });
  }
  if (!member.approved) {
    return res.status(403).json({ error: "Host approval required", code: "PENDING_APPROVAL" });
  }

  req.trip = trip;
  req.member = member;
  return next();
}

/** Express middleware: ensures caller is the host of the trip. */
export async function requireHost(req, res, next) {
  const tripId = req.params.id;
  const trip = await store.getTripById(tripId);
  if (!trip) {
    return res.status(404).json({ error: "Trip not found", code: "NOT_FOUND" });
  }
  if (trip.host_id !== req.user.id) {
    return res
      .status(403)
      .json({ error: "Only the trip host can perform this action", code: "FORBIDDEN" });
  }
  req.trip = trip;
  return next();
}

/** Socket.IO authentication middleware. */
export function socketAuth(socket, next) {
  const token = socket.handshake.auth?.token;
  const user = typeof token === "string" ? verifyToken(token) : null;
  if (!user || !user.sub) {
    return next(new Error("UNAUTHORIZED"));
  }
  socket.data.userId = user.sub;
  socket.data.isAdmin = Boolean(user.isAdmin) || user.role === "admin";
  return next();
}
