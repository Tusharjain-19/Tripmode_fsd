import crypto from "node:crypto";
import mongoose from "mongoose";

const tripSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => crypto.randomUUID() },
    host_id: { type: String, required: true, index: true },
    invite_code: { type: String, required: true, unique: true },
    invite_revoked: { type: Boolean, default: false },
    name: { type: String, required: true },
    origin: { type: String, required: true },
    destination: { type: String, required: true },
    waypoints: { type: mongoose.Schema.Types.Mixed, default: [] },
    routes: { type: mongoose.Schema.Types.Mixed, default: [] },
    route_index: { type: Number, default: 0 },
    threshold_km: { type: Number, enum: [2, 3, 5], default: 3 },
    alerts_by: { type: String, enum: ["everyone", "host"], default: "everyone" },
    auto_end: { type: Boolean, default: true },
    require_approval: { type: Boolean, default: false },
    status: { type: String, enum: ["lobby", "live", "ended"], default: "lobby" },
    started_at: { type: Date, default: null },
    ended_at: { type: Date, default: null },
    summary: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { timestamps: true },
);

const memberSchema = new mongoose.Schema(
  {
    trip_id: { type: String, required: true, index: true },
    user_id: { type: String, required: true },
    letter: { type: String, default: "A" },
    display_name: { type: String, required: true },
    vehicle_label: { type: String, default: "Car" },
    vehicle_type: { type: String, enum: ["car", "bike"], default: "car" },
    color: { type: String, default: "v1" },
    avatar: {
      id: {
        type: String,
        enum: ["puck", "hatch", "sedan", "suv", "pickup", "sport", "scooter", "motorbike"],
        default: "puck",
      },
      colour: { type: String, default: "#1E9BFF" },
    },
    role: { type: String, enum: ["driver", "passenger"], default: "driver" },
    ready: { type: Boolean, default: false },
    approved: { type: Boolean, default: true },
    consent_at: { type: Date, default: Date.now },
    stats: {
      distance_km: { type: Number, default: 0 },
      max_gap_km: { type: Number, default: 0 },
      arrived_at: { type: Date, default: null },
      last_seen_at: { type: Date, default: null },
    },
  },
  { timestamps: true },
);
memberSchema.index({ trip_id: 1, user_id: 1 }, { unique: true });

const positionSchema = new mongoose.Schema({
  trip_id: { type: String, required: true, index: true },
  user_id: { type: String, required: true },
  lng: { type: Number, required: true },
  lat: { type: Number, required: true },
  speed_ms: { type: Number, default: null },
  heading: { type: Number, default: null },
  accuracy_m: { type: Number, default: 10 },
  along_km: { type: Number, default: 0 },
  off_route: { type: Boolean, default: false },
  updated_at: { type: Date, default: Date.now },
  expires_at: {
    type: Date,
    default: () => new Date(Date.now() + 24 * 60 * 60 * 1000),
  },
});
positionSchema.index({ trip_id: 1, user_id: 1 }, { unique: true });
positionSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0 });

const messageSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => crypto.randomUUID() },
    trip_id: { type: String, required: true, index: true },
    user_id: { type: String, required: true },
    kind: { type: String, enum: ["chat", "quick", "sos"], default: "chat" },
    body: { type: String, required: true },
  },
  { timestamps: { createdAt: "created_at", updatedAt: false } },
);
messageSchema.index({ trip_id: 1, created_at: 1 });

const stopSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => crypto.randomUUID() },
    trip_id: { type: String, required: true, index: true },
    name: { type: String, required: true },
    reason: { type: String, default: "Added by convoy" },
    query: { type: String, default: "" },
    lng: { type: Number, default: null },
    lat: { type: Number, default: null },
    status: { type: String, enum: ["suggested", "confirmed", "dismissed"], default: "confirmed" },
  },
  { timestamps: { createdAt: "created_at", updatedAt: false } },
);

const announcementSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => crypto.randomUUID() },
    title: { type: String, required: true },
    body: { type: String, required: true },
    tone: { type: String, enum: ["info", "caution", "alert"], default: "info" },
    active: { type: Boolean, default: true },
    source: { type: String, enum: ["manual", "auto"], default: "manual" },
    rule_id: { type: String, default: null },
    expires_at: { type: Date, default: null },
  },
  { timestamps: { createdAt: "created_at", updatedAt: false } },
);

const pushSubscriptionSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => crypto.randomUUID() },
    user_id: { type: String, required: true, index: true },
    endpoint: { type: String, required: true, unique: true },
    keys: {
      p256dh: { type: String, required: true },
      auth: { type: String, required: true },
    },
  },
  { timestamps: { createdAt: "created_at", updatedAt: false } },
);

const adminAuditSchema = new mongoose.Schema(
  {
    _id: { type: String, default: () => crypto.randomUUID() },
    ruleId: { type: String, required: true, index: true },
    label: { type: String, required: true },
    outcome: { type: String, required: true },
    at: { type: Date, default: Date.now, index: true },
  },
  { versionKey: false },
);

const adminRuleSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    enabled: { type: Boolean, default: true },
    cooldownMin: { type: Number, default: 60 },
    retentionHours: { type: Number, default: null },
    lastRunAt: { type: String, default: null },
  },
  { versionKey: false },
);

export const TripModel = mongoose.models.Trip || mongoose.model("Trip", tripSchema);
export const MemberModel = mongoose.models.TripMember || mongoose.model("TripMember", memberSchema);
export const PositionModel =
  mongoose.models.TripPosition || mongoose.model("TripPosition", positionSchema);
export const MessageModel =
  mongoose.models.TripMessage || mongoose.model("TripMessage", messageSchema);
export const StopModel = mongoose.models.TripStop || mongoose.model("TripStop", stopSchema);
export const AnnouncementModel =
  mongoose.models.Announcement || mongoose.model("Announcement", announcementSchema);
export const PushSubscriptionModel =
  mongoose.models.PushSubscription || mongoose.model("PushSubscription", pushSubscriptionSchema);
export const AdminAuditModel =
  mongoose.models.AdminAudit || mongoose.model("AdminAudit", adminAuditSchema);
export const AdminRuleModel =
  mongoose.models.AdminRule || mongoose.model("AdminRule", adminRuleSchema);
