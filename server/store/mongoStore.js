import crypto from "node:crypto";
import {
  computeAdminOverview,
  filterAdminConvoys,
  toConvoyLookupKey,
  toConvoyRef,
} from "../lib/adminAnalytics.js";
import {
  AdminAuditModel,
  AdminRuleModel,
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

    async getAdminOverview(rangeDays = 7) {
      const [trips, members, messages, positions, stops, pushCount] = await Promise.all([
        TripModel.find()
          .select(
            "_id host_id status origin destination summary started_at ended_at invite_revoked createdAt",
          )
          .sort({ createdAt: -1 }),
        MemberModel.find().select("trip_id user_id vehicle_type role avatar consent_at createdAt"),
        MessageModel.find().select("trip_id kind body created_at"),
        PositionModel.find().select("trip_id user_id off_route updated_at"),
        StopModel.find().select("trip_id name reason query status"),
        PushSubscriptionModel.countDocuments(),
      ]);
      return computeAdminOverview(
        {
          trips: trips.map(cleanDoc),
          members: members.map(cleanDoc),
          messages: messages.map(cleanDoc),
          positions: positions.map(cleanDoc),
          stops: stops.map(cleanDoc),
          pushCount,
        },
        { rangeDays },
      );
    },

    async getAdminConvoys(opts = {}) {
      const [trips, members, positions, messages] = await Promise.all([
        TripModel.find()
          .select("_id status invite_revoked started_at ended_at createdAt")
          .sort({ createdAt: -1 }),
        MemberModel.find().select("trip_id vehicle_type"),
        PositionModel.find().select("trip_id updated_at"),
        MessageModel.find().select("trip_id kind"),
      ]);
      return filterAdminConvoys(
        {
          trips: trips.map(cleanDoc),
          members: members.map(cleanDoc),
          positions: positions.map(cleanDoc),
          messages: messages.map(cleanDoc),
        },
        opts,
      );
    },

    async findTripByRef(ref) {
      const target = String(ref || "")
        .trim()
        .toUpperCase();
      if (!target) return null;
      const rows = await TripModel.find()
        .select("_id status host_id invite_revoked")
        .sort({ createdAt: -1 });
      for (const r of rows) {
        const id = String(r._id);
        if (toConvoyLookupKey(id) === target || toConvoyRef(id) === target) {
          return cleanDoc(r);
        }
      }
      return null;
    },

    async listAdminAudit(limit = 50) {
      const rows = await AdminAuditModel.find().sort({ at: -1 }).limit(limit);
      return rows.map((r) => {
        const doc = cleanDoc(r);
        return {
          ...doc,
          at: doc.at ? new Date(doc.at).toISOString() : new Date().toISOString(),
        };
      });
    },

    async appendAdminAudit(entry) {
      const doc = await AdminAuditModel.create({
        _id: entry.id || crypto.randomUUID(),
        ruleId: entry.ruleId,
        label: entry.label,
        outcome: entry.outcome,
        at: entry.at ? new Date(entry.at) : new Date(),
      });
      const count = await AdminAuditModel.countDocuments();
      if (count > 200) {
        const stale = await AdminAuditModel.find().sort({ at: -1 }).skip(200).select("_id");
        if (stale.length > 0) {
          await AdminAuditModel.deleteMany({ _id: { $in: stale.map((s) => s._id) } });
        }
      }
      return cleanDoc(doc);
    },

    async getAdminRules() {
      const rows = await AdminRuleModel.find();
      return rows.map(cleanDoc);
    },

    async saveAdminRule(id, patch) {
      const doc = await AdminRuleModel.findOneAndUpdate(
        { _id: id },
        { $set: { ...patch, _id: id } },
        { upsert: true, returnDocument: "after" },
      );
      return cleanDoc(doc);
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
