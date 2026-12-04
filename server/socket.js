import { z } from "zod";
import { socketAuth } from "./auth.js";
import { RateBucket } from "./lib/rateBucket.js";
import { store } from "./store.js";

const socketLimiter = new RateBucket();

const avatarUpdateSchema = z.object({
  tripId: z.string().min(1),
  avatarId: z.enum(["puck", "hatch", "sedan", "suv", "pickup", "sport", "scooter", "motorbike"]),
  colour: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
});

/** Configure authenticated Socket.IO rooms for live convoy tracking, avatar sync, and PTT relay. */
export function registerSocketHandlers(io) {
  io.use(socketAuth);

  io.on("connection", (socket) => {
    const userId = socket.data.userId;

    socket.on("trip:join", async (tripId) => {
      if (typeof tripId !== "string" || !tripId) return;
      const trip = await store.getTripById(tripId);
      if (!trip) return;

      const member = await store.getMember(tripId, userId);
      if (trip.host_id !== userId && !member) {
        socket.emit("error:event", { code: "FORBIDDEN", message: "Not a member of this trip" });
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

    // Live avatar update from driving screen
    socket.on("member:avatar", async (payload) => {
      const parsed = avatarUpdateSchema.safeParse(payload);
      if (!parsed.success) return;
      const { tripId, avatarId, colour } = parsed.data;
      const existing = await store.getMember(tripId, userId);
      if (!existing) return;

      const vehicle_type = avatarId === "scooter" || avatarId === "motorbike" ? "bike" : "car";
      const updated = await store.upsertMember(tripId, userId, {
        avatar: { id: avatarId, colour },
        vehicle_type,
      });

      io.to(`trip:${tripId}`).emit("member:updated", updated);
      io.to(`trip:${tripId}`).emit("members:changed", { tripId });
    });

    // Ephemeral Push-to-Talk audio relay (zero database storage, <= 10s, rate-limited 1 per 3s)
    socket.on("voice:clip", async ({ tripId, clip }) => {
      if (typeof tripId !== "string" || !tripId || !clip) return;
      if (typeof clip.durationMs === "number" && clip.durationMs > 10_000) return;
      if (!socketLimiter.allow(`ptt:${userId}`, 1, 3000)) {
        socket.emit("error:event", {
          code: "RATE_LIMIT",
          message: "Please wait before talking again.",
        });
        return;
      }

      const member = await store.getMember(tripId, userId);
      if (!member?.approved) return;

      socket.to(`trip:${tripId}`).emit("voice:clip", {
        ...clip,
        senderId: userId,
      });
    });

    socket.on("disconnect", () => {
      if (socket.data.tripIds) {
        for (const tripId of socket.data.tripIds) {
          socket.to(`trip:${tripId}`).emit("member:presence", { userId, online: false });
        }
      }
    });
  });
}
