import crypto from "node:crypto";
import {
  AnnouncementModel,
  MemberModel,
  MessageModel,
  PositionModel,
  PushSubscriptionModel,
  StopModel,
  TripModel,
} from "./models.js";

const cleanDoc = (doc) => {
  if (!doc) return null;
  const obj = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
  if (obj._id && !obj.id) obj.id = String(obj._id);
  delete obj._id;
  delete obj.__v;
  return obj;
};

export function createMongoStore() {
  return {
    async createTrip(data) {
      const doc = await TripModel.create({ _id: crypto.randomUUID(), ...data });
      return cleanDoc(doc);
    },

    async getTripById(id) {
      return cleanDoc(await TripModel.findById(id));
    },

    async getTripByCode(code) {
      return cleanDoc(await TripModel.findOne({ invite_code: code }));
    },

    async updateTrip(id, patch) {
      return cleanDoc(
        await TripModel.findByIdAndUpdate(id, { $set: patch }, { returnDocument: "after" }),
      );
    },

    async deleteTripData(tripId) {
      await Promise.all([
        PositionModel.deleteMany({ trip_id: tripId }),
        MessageModel.deleteMany({ trip_id: tripId }),
        StopModel.deleteMany({ trip_id: tripId }),
        MemberModel.deleteMany({ trip_id: tripId }),
        TripModel.deleteOne({ _id: tripId }),
      ]);
    },

    async listMembers(tripId) {
      const rows = await MemberModel.find({ trip_id: tripId }).sort({ letter: 1 });
      return rows.map(cleanDoc);
    },

    async getMember(tripId, userId) {
      return cleanDoc(await MemberModel.findOne({ trip_id: tripId, user_id: userId }));
    },

    async upsertMember(tripId, userId, data) {
      const doc = await MemberModel.findOneAndUpdate(
        { trip_id: tripId, user_id: userId },
        { $set: { ...data, trip_id: tripId, user_id: userId } },
        { upsert: true, returnDocument: "after" },
      );
      return cleanDoc(doc);
    },

    async removeMember(tripId, userId) {
      await Promise.all([
        MemberModel.deleteOne({ trip_id: tripId, user_id: userId }),
        PositionModel.deleteOne({ trip_id: tripId, user_id: userId }),
      ]);
    },

    async listPositions(tripId) {
      const rows = await PositionModel.find({ trip_id: tripId });
      return rows.map(cleanDoc);
    },

    async getPosition(tripId, userId) {
      return cleanDoc(await PositionModel.findOne({ trip_id: tripId, user_id: userId }));
    },

    async upsertPosition(tripId, userId, pos) {
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      const doc = await PositionModel.findOneAndUpdate(
        { trip_id: tripId, user_id: userId },
        {
          $set: {
            ...pos,
            trip_id: tripId,
            user_id: userId,
            updated_at: now,
            expires_at: expiresAt,
          },
        },
        { upsert: true, returnDocument: "after" },
      );
      return cleanDoc(doc);
    },

    async clearTripPositions(tripId) {
      await PositionModel.deleteMany({ trip_id: tripId });
    },

    async listMessages(tripId, limit = 200) {
      const rows = await MessageModel.find({ trip_id: tripId })
        .sort({ created_at: -1 })
        .limit(limit);
      return rows.reverse().map(cleanDoc);
    },

    async addMessage(data) {
      const doc = await MessageModel.create({ _id: crypto.randomUUID(), ...data });
      return cleanDoc(doc);
    },

    async listStops(tripId, includeSuggested = true) {
      const filter = { trip_id: tripId, status: { $ne: "dismissed" } };
      if (!includeSuggested) filter.status = "confirmed";
      const rows = await StopModel.find(filter).sort({ created_at: 1 });
      return rows.map(cleanDoc);
    },

    async createStop(data) {
      const doc = await StopModel.create({ _id: crypto.randomUUID(), ...data });
      return cleanDoc(doc);
    },

    async updateStop(tripId, stopId, patch) {
      return cleanDoc(
        await StopModel.findOneAndUpdate(
          { _id: stopId, trip_id: tripId },
          { $set: patch },
          { returnDocument: "after" },
        ),
      );
    },

    async listAnnouncements(onlyActive = true) {
      const now = new Date();
      const filter = onlyActive
        ? {
            active: true,
            $or: [{ expires_at: null }, { expires_at: { $gt: now } }],
          }
        : {};
      const rows = await AnnouncementModel.find(filter).sort({ created_at: -1 }).limit(30);
      return rows.map(cleanDoc);
    },

    async expireAnnouncements(nowMs = Date.now()) {
      const res = await AnnouncementModel.updateMany(
        { active: true, expires_at: { $ne: null, $lte: new Date(nowMs) } },
        { $set: { active: false } },
      );
      return res.modifiedCount || 0;
    },

    async createAnnouncement(data) {
      const doc = await AnnouncementModel.create({ _id: crypto.randomUUID(), ...data });
      return cleanDoc(doc);
    },

    async updateAnnouncement(id, patch) {
      return cleanDoc(
        await AnnouncementModel.findByIdAndUpdate(id, { $set: patch }, { returnDocument: "after" }),
      );
    },

    async deleteAnnouncement(id) {
      await AnnouncementModel.findByIdAndDelete(id);
    },

    async pruneExpiredTrips(maxAgeMs = 24 * 60 * 60 * 1000, now = Date.now()) {
      const cutoff = new Date(now - maxAgeMs);
      const expired = await TripModel.find({
        status: "ended",
        $or: [
          { ended_at: { $ne: null, $lte: cutoff } },
          { ended_at: null, createdAt: { $lte: cutoff } },
        ],
      }).select("_id");
      for (const t of expired) {
        await this.deleteTripData(String(t._id));
      }
      return expired.length;
    },

    async purgePrivacyData(olderThanHours = 24, now = Date.now()) {
      const ended = await TripModel.find({ status: "ended" }).select("_id ended_at createdAt");
      const endedIds = ended.map((t) => String(t._id));
      let purgedPositions = 0;
      if (endedIds.length > 0) {
        const posRes = await PositionModel.deleteMany({ trip_id: { $in: endedIds } });
        purgedPositions = posRes.deletedCount || 0;
      }

      const maxAgeMs = Math.max(0, olderThanHours) * 60 * 60 * 1000;
      let purgedTrips = 0;
      for (const t of ended) {
        const endedMs = new Date(t.ended_at || t.createdAt || now).getTime();
        if (olderThanHours === 0 || now - endedMs >= maxAgeMs) {
          await this.deleteTripData(String(t._id));
          purgedTrips++;
        }
      }
      return { purgedTrips, purgedPositions };
    },

    async getAdminOverview() {
      const [trips, members, messages, activeGpsRecords, endedTrips] = await Promise.all([
        TripModel.find().select("_id status createdAt").sort({ createdAt: -1 }),
        MemberModel.find().select("trip_id"),
        MessageModel.countDocuments(),
        PositionModel.countDocuments(),
        TripModel.find({ status: "ended" }).select("_id"),
      ]);
      const allTrips = trips.map(cleanDoc);
      const allMembers = members.map(cleanDoc);

      const endedIds = endedTrips.map((t) => String(t._id));
      const endedTripsStaleGps =
        endedIds.length > 0
          ? await PositionModel.countDocuments({ trip_id: { $in: endedIds } })
          : 0;

      const memberCountByTrip = new Map();
      for (const m of allMembers) {
        memberCountByTrip.set(m.trip_id, (memberCountByTrip.get(m.trip_id) || 0) + 1);
      }

      const today = new Date().toISOString().slice(0, 10);
      return {
        trips: allTrips.length,
        live_trips: allTrips.filter((t) => t.status === "live").length,
        members: allMembers.length,
        messages,
        active_gps_records: activeGpsRecords,
        ended_trips_stale_gps: endedTripsStaleGps,
        trips_7d: allTrips.length,
        daily: [{ day: today, trips: allTrips.length, messages }],
        privacy: {
          coordinates_exposed: false,
          driver_names_exposed: false,
          chat_content_exposed: false,
          routes_exposed: false,
        },
        // Anonymized aggregate rows only — never expose driver names, routes, or GPS coords.
        list: allTrips.slice(0, 15).map((t) => ({
          ref: `CNV-${String(t.id).slice(0, 4).toUpperCase()}`,
          status: t.status || "lobby",
          created_at: t.createdAt || new Date().toISOString(),
          members: memberCountByTrip.get(t.id) || 0,
        })),
      };
    },

    async upsertPushSubscription({ user_id, endpoint, keys }) {
      const doc = await PushSubscriptionModel.findOneAndUpdate(
        { endpoint },
        {
          $set: {
            user_id,
            endpoint,
            keys: { p256dh: keys.p256dh, auth: keys.auth },
          },
        },
        { upsert: true, returnDocument: "after" },
      );
      return cleanDoc(doc);
    },

    async removePushSubscription({ user_id, endpoint }) {
      if (endpoint) {
        await PushSubscriptionModel.deleteOne({ user_id, endpoint });
      } else {
        await PushSubscriptionModel.deleteMany({ user_id });
      }
    },

    async listPushSubscriptionsByUserIds(userIds) {
      if (!userIds || userIds.length === 0) return [];
      const rows = await PushSubscriptionModel.find({ user_id: { $in: userIds } });
      return rows.map(cleanDoc);
    },
  };
}
