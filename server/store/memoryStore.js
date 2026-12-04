import crypto from "node:crypto";

export function createMemoryStore() {
  const mem = {
    trips: new Map(),
    members: new Map(),
    positions: new Map(),
    messages: [],
    stops: new Map(),
    announcements: new Map(),
  };

  return {
    async createTrip(data) {
      for (const existing of mem.trips.values()) {
        if (existing.invite_code === data.invite_code) {
          const err = new Error("Duplicate invite code");
          err.code = 11000;
          throw err;
        }
      }
      const now = new Date().toISOString();
      const trip = {
        id: crypto.randomUUID(),
        status: "lobby",
        invite_revoked: false,
        ...data,
        createdAt: now,
      };
      mem.trips.set(trip.id, trip);
      return { ...trip };
    },

    async getTripById(id) {
      const t = mem.trips.get(id);
      return t ? { ...t } : null;
    },

    async getTripByCode(code) {
      for (const t of mem.trips.values()) {
        if (t.invite_code === code) return { ...t };
      }
      return null;
    },

    async updateTrip(id, patch) {
      const existing = mem.trips.get(id);
      if (!existing) return null;
      const updated = { ...existing, ...patch };
      mem.trips.set(id, updated);
      return { ...updated };
    },

    async deleteTripData(tripId) {
      mem.trips.delete(tripId);
      for (const [k, v] of mem.members.entries()) {
        if (v.trip_id === tripId) mem.members.delete(k);
      }
      for (const [k, v] of mem.positions.entries()) {
        if (v.trip_id === tripId) mem.positions.delete(k);
      }
      for (let i = mem.messages.length - 1; i >= 0; i--) {
        if (mem.messages[i].trip_id === tripId) mem.messages.splice(i, 1);
      }
      for (const [k, v] of mem.stops.entries()) {
        if (v.trip_id === tripId) mem.stops.delete(k);
      }
    },

    async listMembers(tripId) {
      return Array.from(mem.members.values())
        .filter((m) => m.trip_id === tripId)
        .sort((a, b) => a.letter.localeCompare(b.letter));
    },

    async getMember(tripId, userId) {
      return mem.members.get(`${tripId}:${userId}`) || null;
    },

    async upsertMember(tripId, userId, data) {
      const key = `${tripId}:${userId}`;
      const prev = mem.members.get(key) || {};
      const next = { ...prev, ...data, trip_id: tripId, user_id: userId };
      mem.members.set(key, next);
      return { ...next };
    },

    async removeMember(tripId, userId) {
      mem.members.delete(`${tripId}:${userId}`);
      mem.positions.delete(`${tripId}:${userId}`);
    },

    async listPositions(tripId) {
      return Array.from(mem.positions.values()).filter((p) => p.trip_id === tripId);
    },

    async getPosition(tripId, userId) {
      return mem.positions.get(`${tripId}:${userId}`) || null;
    },

    async upsertPosition(tripId, userId, pos) {
      const updatedAt = new Date().toISOString();
      const next = { ...pos, trip_id: tripId, user_id: userId, updated_at: updatedAt };
      mem.positions.set(`${tripId}:${userId}`, next);
      return { ...next };
    },

    async clearTripPositions(tripId) {
      for (const [k, v] of mem.positions.entries()) {
        if (v.trip_id === tripId) mem.positions.delete(k);
      }
    },

    async listMessages(tripId, limit = 200) {
      return mem.messages.filter((m) => m.trip_id === tripId).slice(-limit);
    },

    async addMessage(data) {
      const msg = {
        id: crypto.randomUUID(),
        ...data,
        created_at: new Date().toISOString(),
      };
      mem.messages.push(msg);
      // Cap non-SOS messages per trip at 250 so long sessions stay memory-bounded
      let countForTrip = 0;
      for (let i = mem.messages.length - 1; i >= 0; i--) {
        if (mem.messages[i].trip_id === data.trip_id) {
          countForTrip++;
          if (countForTrip > 250 && mem.messages[i].kind !== "sos") {
            mem.messages.splice(i, 1);
          }
        }
      }
      return { ...msg };
    },

    async listStops(tripId, includeSuggested = true) {
      return Array.from(mem.stops.values()).filter(
        (s) =>
          s.trip_id === tripId &&
          s.status !== "dismissed" &&
          (includeSuggested || s.status === "confirmed"),
      );
    },

    async createStop(data) {
      const stop = {
        id: crypto.randomUUID(),
        reason: "Added by convoy",
        query: data.name,
        lng: null,
        lat: null,
        status: "confirmed",
        ...data,
        created_at: new Date().toISOString(),
      };
      mem.stops.set(stop.id, stop);
      return { ...stop };
    },

    async updateStop(stopId, patch) {
      const existing = mem.stops.get(stopId);
      if (!existing) return null;
      const updated = { ...existing, ...patch };
      mem.stops.set(stopId, updated);
      return { ...updated };
    },

    async listAnnouncements(onlyActive = true) {
      return Array.from(mem.announcements.values())
        .filter((a) => !onlyActive || a.active)
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
    },

    async createAnnouncement(data) {
      const item = {
        id: crypto.randomUUID(),
        active: true,
        tone: "info",
        ...data,
        created_at: new Date().toISOString(),
      };
      mem.announcements.set(item.id, item);
      return { ...item };
    },

    async updateAnnouncement(id, patch) {
      const existing = mem.announcements.get(id);
      if (!existing) return null;
      const updated = { ...existing, ...patch };
      mem.announcements.set(id, updated);
      return { ...updated };
    },

    async deleteAnnouncement(id) {
      mem.announcements.delete(id);
    },

    /** Prune ended trips (and all owned state) older than maxAgeMs to keep memory bounded. */
    async pruneExpiredTrips(maxAgeMs = 24 * 60 * 60 * 1000, now = Date.now()) {
      let pruned = 0;
      for (const [id, t] of mem.trips.entries()) {
        const createdMs = Date.parse(t.createdAt || "") || 0;
        if (t.status === "ended" && createdMs > 0 && now - createdMs > maxAgeMs) {
          await this.deleteTripData(id);
          pruned++;
        }
      }
      return pruned;
    },

    async getAdminOverview() {
      const allTrips = Array.from(mem.trips.values()).reverse();
      const allMembers = Array.from(mem.members.values());
      const memberCountByTrip = new Map();
      for (const m of allMembers) {
        memberCountByTrip.set(m.trip_id, (memberCountByTrip.get(m.trip_id) || 0) + 1);
      }

      const today = new Date().toISOString().slice(0, 10);
      return {
        trips: allTrips.length,
        live_trips: allTrips.filter((t) => t.status === "live").length,
        members: allMembers.length,
        messages: mem.messages.length,
        trips_7d: allTrips.length,
        daily: [{ day: today, trips: allTrips.length, messages: mem.messages.length }],
        list: allTrips.slice(0, 15).map((t) => ({
          id: t.id,
          name: t.name,
          origin: t.origin,
          destination: t.destination,
          status: t.status || "lobby",
          created_at: t.createdAt || new Date().toISOString(),
          members: memberCountByTrip.get(t.id) || 0,
        })),
      };
    },
  };
}
