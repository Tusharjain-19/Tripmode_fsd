import { z } from "zod";
import { socketAuth } from "./auth.js";
import { emitAdminTelemetry } from "./lib/adminTelemetry.js";
import { store } from "./store.js";

const avatarUpdateSchema = z.object({
  tripId: z.string().min(1),
  avatarId: z.enum(["puck", "hatch", "sedan", "suv", "pickup", "sport", "scooter", "motorbike"]),
  colour: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
});

/** Configure authenticated Socket.IO rooms with strict per-convoy approval and isolation. */
export function registerSocketHandlers(io) {
  io.use(socketAuth);

  io.on("connection", (socket) => {
    const userId = socket.data.userId;
    // Private user-scoped room for targeted approval/kick notifications & room eviction
    socket.join(`user:${userId}`);
    emitAdminTelemetry(io);

    socket.on("admin:subscribe", () => {
      if (!socket.data.isAdmin) {
        socket.emit("error:event", { code: "FORBIDDEN", message: "Admin access required" });
        return;
      }
      socket.join("admin:telemetry");
    });

    socket.on("admin:unsubscribe", () => {
      socket.leave("admin:telemetry");
    });

    socket.on("trip:join", async (tripId) => {
      if (typeof tripId !== "string" || !tripId) return;
      const trip = await store.getTripById(tripId);
      if (!trip || trip.status === "ended") {
        socket.emit("error:event", {
          code: "TRIP_ENDED",
          message: "Trip not found or already ended",
        });
        return;
      }

      const member = await store.getMember(tripId, userId);
      const isHost = trip.host_id === userId;
      if (!isHost && !member) {
        socket.emit("error:event", { code: "FORBIDDEN", message: "Not a member of this trip" });
        return;
      }
      if (!isHost && !member.approved) {
        // Waiting-room callers must NOT receive live GPS, chat, or stop broadcasts before approval
        socket.emit("trip:waiting", { tripId });
        return;
      }

      socket.join(`trip:${tripId}`);
      socket.data.tripIds = socket.data.tripIds || new Set();
      socket.data.tripIds.add(tripId);
    });

    socket.on("trip:leave", (tripId) => {
      if (typeof tripId === "string" && tripId) {
        socket.leave(`trip:${tripId}`);
        socket.data.tripIds?.delete(tripId);
      }
    });

    // Live avatar update from driving screen (approved members or host only)
    socket.on("member:avatar", async (payload) => {
      const parsed = avatarUpdateSchema.safeParse(payload);
      if (!parsed.success) return;
      const { tripId, avatarId, colour } = parsed.data;
      const trip = await store.getTripById(tripId);
      if (!trip || trip.status === "ended") return;

      const existing = await store.getMember(tripId, userId);
      const isHost = trip.host_id === userId;
      if (!isHost && (!existing || !existing.approved)) return;

      const vehicle_type = avatarId === "scooter" || avatarId === "motorbike" ? "bike" : "car";
      const updated = await store.upsertMember(tripId, userId, {
        avatar: { id: avatarId, colour },
        vehicle_type,
      });

      io.to(`trip:${tripId}`).emit("member:updated", { ...updated, tripId });
      io.to(`trip:${tripId}`).emit("members:changed", { tripId });
    });

    socket.on("disconnect", () => {
      if (socket.data.tripIds) {
        for (const tripId of socket.data.tripIds) {
          socket.to(`trip:${tripId}`).emit("member:presence", { tripId, userId, online: false });
        }
      }
      emitAdminTelemetry(io);
    });
  });
}
