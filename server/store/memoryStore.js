import crypto from "node:crypto";
import {
  computeAdminOverview,
  filterAdminConvoys,
  toConvoyLookupKey,
  toConvoyRef,
} from "../lib/adminAnalytics.js";

export function createMemoryStore() {
  const mem = {
    trips: new Map(),
    members: new Map(),
    positions: new Map(),
    messages: [],
    stops: new Map(),
    announcements: new Map(),
    pushSubscriptions: new Map(),
    adminAudit: [],
    adminRules: new Map(),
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

    async updateStop(tripId, stopId, patch) {
      const existing = mem.stops.get(stopId);
      if (!existing || existing.trip_id !== tripId) return null;
      const updated = { ...existing, ...patch };
      mem.stops.set(stopId, updated);
      return { ...updated };
    },

    async listAnnouncements(onlyActive = true) {
      const nowMs = Date.now();
      return Array.from(mem.announcements.values())
        .filter((a) => {
          if (!onlyActive) return true;
          if (!a.active) return false;
          if (a.expires_at && Date.parse(a.expires_at) <= nowMs) return false;
          return true;
        })
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
    },

    async createAnnouncement(data) {
      const item = {
        id: crypto.randomUUID(),
        active: true,
        tone: "info",
        source: "manual",
        rule_id: null,
        expires_at: null,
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

    async expireAnnouncements(now = Date.now()) {
      let expired = 0;
      for (const [id, a] of mem.announcements.entries()) {
        if (a.active && a.expires_at && Date.parse(a.expires_at) <= now) {
          mem.announcements.set(id, { ...a, active: false });
          expired++;
        }
      }
      return expired;
    },

    /** Purge stale GPS on ended trips + expired ended trips (privacy hygiene). */
    async purgePrivacyData(olderThanHours = 24, now = Date.now()) {
      const maxAgeMs = Math.max(0, olderThanHours) * 60 * 60 * 1000;
      let purgedPositions = 0;
      let purgedTrips = 0;

      for (const [id, t] of mem.trips.entries()) {
        if (t.status !== "ended") continue;
        for (const [pk, pv] of mem.positions.entries()) {
          if (pv.trip_id === id) {
            mem.positions.delete(pk);
            purgedPositions++;
          }
        }
        const endedMs = Date.parse(t.ended_at || t.createdAt || "") || 0;
        if (olderThanHours === 0 || (endedMs > 0 && now - endedMs >= maxAgeMs)) {
          await this.deleteTripData(id);
          purgedTrips++;
        }
      }
      return { purgedTrips, purgedPositions };
    },

    async getAdminOverview(rangeDays = 7) {
      const trips = Array.from(mem.trips.values()).reverse();
      const members = Array.from(mem.members.values());
      const positions = Array.from(mem.positions.values());
      const stops = Array.from(mem.stops.values());
      return computeAdminOverview(
        {
          trips,
          members,
          messages: mem.messages,
          positions,
          stops,
          pushCount: mem.pushSubscriptions.size,
        },
        { rangeDays },
      );
    },

    async getAdminConvoys(opts = {}) {
      const trips = Array.from(mem.trips.values()).reverse();
      const members = Array.from(mem.members.values());
      const positions = Array.from(mem.positions.values());
      return filterAdminConvoys({ trips, members, positions, messages: mem.messages }, opts);
    },

    async findTripByRef(ref) {
      const target = String(ref || "")
        .trim()
        .toUpperCase();
      if (!target) return null;
      const trips = Array.from(mem.trips.values()).reverse();
      for (const t of trips) {
        if (toConvoyLookupKey(t.id) === target || toConvoyRef(t.id) === target) {
          return { ...t };
        }
      }
      return null;
    },

    async listAdminAudit(limit = 50) {
      return mem.adminAudit.slice(0, limit).map((e) => ({ ...e }));
    },

    async appendAdminAudit(entry) {
      const item = {
        id: entry.id || crypto.randomUUID(),
        ruleId: entry.ruleId,
        label: entry.label,
        outcome: entry.outcome,
        at: entry.at || new Date().toISOString(),
      };
      mem.adminAudit.unshift(item);
      if (mem.adminAudit.length > 200) mem.adminAudit.length = 200;
      return { ...item };
    },

    async getAdminRules() {
      return Array.from(mem.adminRules.values()).map((r) => ({ ...r }));
    },

    async saveAdminRule(id, patch) {
      const cur = mem.adminRules.get(id) || { id };
      const next = { ...cur, ...patch, id };
      mem.adminRules.set(id, next);
      return { ...next };
    },

    async upsertPushSubscription({ user_id, endpoint, keys }) {
      const record = {
        id: mem.pushSubscriptions.get(endpoint)?.id || crypto.randomUUID(),
        user_id,
        endpoint,
        keys: { p256dh: keys.p256dh, auth: keys.auth },
        created_at: new Date().toISOString(),
      };
      mem.pushSubscriptions.set(endpoint, record);
      return { ...record };
    },

    async removePushSubscription({ user_id, endpoint }) {
      if (endpoint) {
        const cur = mem.pushSubscriptions.get(endpoint);
        if (cur && cur.user_id === user_id) mem.pushSubscriptions.delete(endpoint);
        return;
      }
      for (const [k, v] of mem.pushSubscriptions.entries()) {
        if (v.user_id === user_id) mem.pushSubscriptions.delete(k);
      }
    },

    async listPushSubscriptionsByUserIds(userIds) {
      const target = new Set(userIds);
      return Array.from(mem.pushSubscriptions.values())
        .filter((s) => target.has(s.user_id))
        .map((s) => ({ ...s }));
    },
  };
}
