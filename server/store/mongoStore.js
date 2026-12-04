import crypto from "node:crypto";
import {
  AnnouncementModel,
  MemberModel,
  MessageModel,
  PositionModel,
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
      return cleanDoc(await TripModel.findByIdAndUpdate(id, { $set: patch }, { new: true }));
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
        { upsert: true, new: true },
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
            updated_at: now.toISOString(),
            expires_at: expiresAt,
          },
        },
        { upsert: true, new: true },
      );
      return cleanDoc(doc);
    },

    async clearTripPositions(tripId) {
      await PositionModel.deleteMany({ trip_id: tripId });
    },

    async listMessages(tripId, limit = 200) {
      const rows = await MessageModel.find({ trip_id: tripId })
        .sort({ created_at: 1 })
        .limit(limit);
      return rows.map(cleanDoc);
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

    async updateStop(stopId, patch) {
      return cleanDoc(await StopModel.findByIdAndUpdate(stopId, { $set: patch }, { new: true }));
    },

    async listAnnouncements(onlyActive = true) {
      const filter = onlyActive ? { active: true } : {};
      const rows = await AnnouncementModel.find(filter).sort({ created_at: -1 }).limit(20);
      return rows.map(cleanDoc);
    },

    async createAnnouncement(data) {
      const doc = await AnnouncementModel.create({ _id: crypto.randomUUID(), ...data });
      return cleanDoc(doc);
    },

    async updateAnnouncement(id, patch) {
      return cleanDoc(
        await AnnouncementModel.findByIdAndUpdate(id, { $set: patch }, { new: true }),
      );
    },

    async deleteAnnouncement(id) {
      await AnnouncementModel.findByIdAndDelete(id);
    },

    async getAdminOverview() {
      const [trips, members, messages] = await Promise.all([
        TripModel.find().sort({ createdAt: -1 }),
        MemberModel.find(),
        MessageModel.countDocuments(),
      ]);
      const allTrips = trips.map(cleanDoc);
      const allMembers = members.map(cleanDoc);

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
        trips_7d: allTrips.length,
        daily: [{ day: today, trips: allTrips.length, messages }],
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
