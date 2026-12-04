import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../auth.js";
import { store } from "../store.js";

const createNoticeSchema = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().max(400).optional().default(""),
  tone: z.enum(["info", "caution", "alert"]).default("info"),
});

const patchNoticeSchema = z
  .object({
    active: z.boolean(),
  })
  .strict();

export function createAdminRouter(io) {
  const router = Router();

  /** Public active announcements shown in AnnouncementBar. */
  router.get("/announcements", async (_req, res) => {
    const items = await store.listAnnouncements(true);
    res.json(items);
  });

  /** Admin overview stats + full list of announcements. */
  router.get("/admin/overview", requireAdmin, async (_req, res) => {
    const [overview, announcements] = await Promise.all([
      store.getAdminOverview(),
      store.listAnnouncements(false),
    ]);
    res.json({ overview, announcements });
  });

  /** Create and broadcast a new system announcement. */
  router.post("/admin/announcements", requireAdmin, async (req, res) => {
    const parsed = createNoticeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Title is required." });
    }

    const created = await store.createAnnouncement({
      title: parsed.data.title,
      body: parsed.data.body,
      tone: parsed.data.tone,
      active: true,
    });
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

  return router;
}
