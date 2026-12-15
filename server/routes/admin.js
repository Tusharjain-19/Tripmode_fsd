import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../auth.js";
import { containsPii, createAutomationEngine } from "../lib/notifications.js";
import { getStoreKind, store } from "../store.js";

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

export function createAdminRouter(io) {
  const router = Router();
  const automation = createAutomationEngine(io);

  async function buildOverview() {
    const base = await store.getAdminOverview();
    const dbKind = getStoreKind();
    return {
      ...base,
      database: dbKind === "mongo" ? "mongodb" : "in-memory",
      connected_sockets: io.engine?.clientsCount ?? 0,
      uptime_sec: Math.round(process.uptime()),
    };
  }

  /** Public active announcements shown in AnnouncementBar. */
  router.get("/announcements", async (_req, res) => {
    await store.expireAnnouncements?.();
    const items = await store.listAnnouncements(true);
    res.set("Cache-Control", "public, max-age=30");
    res.json(items);
  });

  /** Privacy-safe admin overview stats, automation rules, and announcements. */
  router.get("/admin/overview", requireAdmin, async (_req, res) => {
    await store.expireAnnouncements?.();
    const [overview, announcements] = await Promise.all([
      buildOverview(),
      store.listAnnouncements(false),
    ]);
    res.json({
      overview,
      announcements,
      rules: automation.getRules(),
      auditLog: automation.getAuditLog(),
    });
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
  router.patch("/admin/rules/:id", requireAdmin, (req, res) => {
    const parsed = patchRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid automation rule settings." });
    }
    const updated = automation.updateRule(req.params.id, parsed.data);
    if (!updated) return res.status(404).json({ error: "Rule not found" });
    return res.json({
      rule: updated,
      rules: automation.getRules(),
      auditLog: automation.getAuditLog(),
    });
  });

  /** Immediately trigger an automated notification rule. */
  router.post("/admin/rules/:id/run", requireAdmin, async (req, res) => {
    const result = await automation.runRule(req.params.id, true);
    if (!result.ok && result.reason === "Rule not found") {
      return res.status(404).json({ error: "Rule not found" });
    }
    const announcements = await store.listAnnouncements(false);
    return res.json({
      result,
      announcements,
      rules: automation.getRules(),
      auditLog: automation.getAuditLog(),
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
    const overview = await buildOverview();
    return res.json({
      ...stats,
      overview,
      auditLog: automation.getAuditLog(),
    });
  });

  return router;
}
