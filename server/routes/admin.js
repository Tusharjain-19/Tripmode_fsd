import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../auth.js";
import { toConvoyRef } from "../lib/adminAnalytics.js";
import { emitAdminTelemetry } from "../lib/adminTelemetry.js";
import { containsPii, createAutomationEngine } from "../lib/notifications.js";
import { getStoreKind, store } from "../store.js";
import { flushPendingPositions } from "./trips.js";

const createNoticeSchema = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().max(400).optional().default(""),
  tone: z.enum(["info", "caution", "alert"]).default("info"),
  ttlHours: z.number().min(0).max(168).optional().default(24),
});

const patchNoticeSchema = z
  .object({
    active: z.boolean(),
  })
  .strict();

const patchRuleSchema = z
  .object({
    enabled: z.boolean().optional(),
    cooldownMin: z.number().int().min(5).max(1440).optional(),
    retentionHours: z.number().int().min(0).max(720).optional(),
  })
  .strict();

const purgeSchema = z.object({
  olderThanHours: z.number().min(0).max(720).optional().default(24),
});

function csvCell(val) {
  const s = String(val ?? "");
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function createAdminRouter(io) {
  const router = Router();
  const automation = createAutomationEngine(io);

  function countActiveTripRooms() {
    const rooms = io.sockets?.adapter?.rooms;
    if (!rooms) return 0;
    let count = 0;
    for (const [name, members] of rooms.entries()) {
      if (name.startsWith("trip:") && members.size > 0) count++;
    }
    return count;
  }

  async function buildOverview(rangeDays = 7) {
    const base = await store.getAdminOverview(rangeDays);
    const dbKind = getStoreKind();
    const mem = process.memoryUsage();
    const connectedSockets = io.engine?.clientsCount ?? 0;
    return {
      ...base,
      active_users_now: base.active_users_now || 0,
      database: dbKind === "mongo" ? "mongodb" : "in-memory",
      connected_sockets: connectedSockets,
      active_trip_rooms: countActiveTripRooms(),
      uptime_sec: Math.round(process.uptime()),
      memory_mb: {
        rss: Math.round(mem.rss / 1_048_576),
        heap_used: Math.round(mem.heapUsed / 1_048_576),
        heap_total: Math.round(mem.heapTotal / 1_048_576),
      },
    };
  }

  /** Public active announcements shown in AnnouncementBar. */
  router.get("/announcements", async (_req, res) => {
    await store.expireAnnouncements?.();
    const items = await store.listAnnouncements(true);
    res.set("Cache-Control", "public, max-age=30");
    res.json(items);
  });

  /** Privacy-safe admin overview stats, analytics, automation rules, and announcements. */
  router.get("/admin/overview", requireAdmin, async (req, res) => {
    const days = Number(req.query.days) || 7;
    await store.expireAnnouncements?.();
    const [overview, announcements, auditLog] = await Promise.all([
      buildOverview(days),
      store.listAnnouncements(false),
      automation.getAuditLog(),
    ]);
    res.json({
      overview,
      announcements,
      rules: automation.getRules(),
      auditLog,
    });
  });

  /** Searchable, filterable anonymized convoy explorer for moderation. */
  router.get("/admin/convoys", requireAdmin, async (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : "all";
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const limit = Math.min(100, Math.max(5, Number(req.query.limit) || 30));
    const convoys = await store.getAdminConvoys({ status, q, limit });
    res.json({ convoys });
  });

  /** Force-end a stuck or policy-violating convoy and purge its GPS coordinates. */
  router.post("/admin/convoys/:ref/end", requireAdmin, async (req, res) => {
    const trip = await store.findTripByRef(req.params.ref);
    if (!trip) return res.status(404).json({ error: "Convoy not found" });

    await flushPendingPositions(trip.id);
    if (trip.status !== "ended") {
      await store.updateTrip(trip.id, { status: "ended", ended_at: new Date() });
    }
    await store.clearTripPositions(trip.id);
    io.to(`trip:${trip.id}`).emit("trip:status", { tripId: trip.id, status: "ended" });
    io.in(`trip:${trip.id}`).socketsLeave(`trip:${trip.id}`);

    const ref = toConvoyRef(trip.id);
    automation.recordManualAudit("admin_end", "Force-Ended Convoy", `Ended ${ref} & purged GPS`);
    emitAdminTelemetry(io, { kind: "admin_action", ref, message: `Admin ended ${ref}` });
    const [overview, auditLog] = await Promise.all([buildOverview(7), automation.getAuditLog()]);
    return res.json({ ok: true, ref, overview, auditLog });
  });

  /** Revoke the active invite code of a convoy without inspecting PII. */
  router.post("/admin/convoys/:ref/revoke", requireAdmin, async (req, res) => {
    const trip = await store.findTripByRef(req.params.ref);
    if (!trip) return res.status(404).json({ error: "Convoy not found" });

    await store.updateTrip(trip.id, { invite_revoked: true });
    const ref = toConvoyRef(trip.id);
    automation.recordManualAudit("admin_revoke", "Revoked Invite", `Revoked invite for ${ref}`);
    emitAdminTelemetry(io, { kind: "admin_action", ref, message: `Revoked invite for ${ref}` });
    const auditLog = await automation.getAuditLog();
    return res.json({ ok: true, ref, auditLog });
  });

  /** Export anonymized aggregate report (CSV or JSON). */
  router.get("/admin/export", requireAdmin, async (req, res) => {
    const days = Number(req.query.days) || 30;
    const format = req.query.format === "json" ? "json" : "csv";
    const ov = await buildOverview(days);

    if (format === "json") {
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="tripmode-analytics-${days}d.json"`,
      );
      return res.json(ov);
    }

    const lines = [
      ["Section", "Key / Date", "Trips", "Unique Users", "Messages", "SOS", "Extra"]
        .map(csvCell)
        .join(","),
      ...ov.daily.map((d) =>
        ["Daily", d.day, d.trips, d.unique_users, d.messages, d.sos, `live:${d.live_trips}`]
          .map(csvCell)
          .join(","),
      ),
      ...ov.popular_routes.map((r) =>
        [
          "PopularRoute",
          r.corridor,
          r.trip_count,
          "",
          "",
          "",
          `avgVeh:${r.avg_vehicles};completion:${r.completion_rate}%`,
        ]
          .map(csvCell)
          .join(","),
      ),
    ];

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="tripmode-analytics-${days}d.csv"`);
    return res.send(lines.join("\n"));
  });

  /** Create and broadcast a new system announcement (PII-guarded + optional auto-expiry). */
  router.post("/admin/announcements", requireAdmin, async (req, res) => {
    const parsed = createNoticeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Title is required." });
    }
    const { title, body, tone, ttlHours } = parsed.data;
    if (containsPii(`${title} ${body}`)) {
      return res.status(400).json({
        error:
          "Privacy guard blocked this notice: do not include coordinates, emails, or phone numbers.",
      });
    }

    const expires_at = ttlHours > 0 ? new Date(Date.now() + ttlHours * 3600 * 1000) : null;
    const created = await store.createAnnouncement({
      title,
      body,
      tone,
      active: true,
      source: "manual",
      rule_id: null,
      expires_at,
    });
    automation.recordManualAudit("manual_notice", "Manual Broadcast", `Published "${title}"`);
    io.emit("announcements:changed");
    emitAdminTelemetry(io, { kind: "announcement", message: `Published "${title}"` });
    return res.status(201).json(created);
  });

  /** Toggle active state of an announcement. */
  router.patch("/admin/announcements/:id", requireAdmin, async (req, res) => {
    const parsed = patchNoticeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid announcement update." });
    }
    const updated = await store.updateAnnouncement(req.params.id, { active: parsed.data.active });
    if (!updated) return res.status(404).json({ error: "Announcement not found" });
    io.emit("announcements:changed");
    return res.json(updated);
  });

  /** Delete an announcement. */
  router.delete("/admin/announcements/:id", requireAdmin, async (req, res) => {
    await store.deleteAnnouncement(req.params.id);
    io.emit("announcements:changed");
    return res.json({ ok: true });
  });

  /** Update an automated notification rule. */
  router.patch("/admin/rules/:id", requireAdmin, async (req, res) => {
    const parsed = patchRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid automation rule settings." });
    }
    const updated = automation.updateRule(req.params.id, parsed.data);
    if (!updated) return res.status(404).json({ error: "Rule not found" });
    const auditLog = await automation.getAuditLog();
    return res.json({
      rule: updated,
      rules: automation.getRules(),
      auditLog,
    });
  });

  /** Immediately trigger an automated notification rule. */
  router.post("/admin/rules/:id/run", requireAdmin, async (req, res) => {
    const result = await automation.runRule(req.params.id, true);
    if (!result.ok && result.reason === "Rule not found") {
      return res.status(404).json({ error: "Rule not found" });
    }
    const [announcements, auditLog] = await Promise.all([
      store.listAnnouncements(false),
      automation.getAuditLog(),
    ]);
    return res.json({
      result,
      announcements,
      rules: automation.getRules(),
      auditLog,
    });
  });

  /** Run an immediate privacy hygiene purge on ended trips & stale GPS. */
  router.post("/admin/privacy/purge", requireAdmin, async (req, res) => {
    const parsed = purgeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid retention window." });
    }
    const stats = await store.purgePrivacyData(parsed.data.olderThanHours);
    automation.recordManualAudit(
      "manual_purge",
      "Manual Privacy Purge",
      `Purged ${stats.purgedTrips} ended trip(s) & ${stats.purgedPositions} GPS record(s)`,
    );
    emitAdminTelemetry(io, {
      kind: "privacy_purge",
      message: `Purged ${stats.purgedTrips} trips & ${stats.purgedPositions} GPS records`,
    });
    const [overview, auditLog] = await Promise.all([buildOverview(7), automation.getAuditLog()]);
    return res.json({
      ...stats,
      overview,
      auditLog,
    });
  });

  return router;
}
