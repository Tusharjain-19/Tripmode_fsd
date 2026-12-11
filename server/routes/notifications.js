import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth.js";
import { store } from "../store.js";

const subscribeSchema = z
  .object({
    endpoint: z.string().url().max(2048),
    keys: z.object({
      p256dh: z.string().min(8).max(512),
      auth: z.string().min(4).max(256),
    }),
  })
  .strict();

const unsubscribeSchema = z
  .object({
    endpoint: z.string().url().max(2048).optional(),
  })
  .strict();

export function createNotificationsRouter(pushService) {
  const router = Router();

  router.get("/notifications/vapid-public-key", (_req, res) => {
    return res.json({ publicKey: pushService.getPublicKey() });
  });

  router.post("/notifications/subscribe", requireAuth, async (req, res) => {
    const parsed = subscribeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid push subscription payload." });
    }
    const saved = await store.upsertPushSubscription({
      user_id: req.user.id,
      endpoint: parsed.data.endpoint,
      keys: parsed.data.keys,
    });
    return res.status(201).json({ ok: true, id: saved.id });
  });

  router.delete("/notifications/unsubscribe", requireAuth, async (req, res) => {
    const parsed = unsubscribeSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid unsubscribe payload." });
    }
    await store.removePushSubscription({
      user_id: req.user.id,
      endpoint: parsed.data.endpoint,
    });
    return res.json({ ok: true });
  });

  router.post("/notifications/test", requireAuth, async (req, res) => {
    const result = await pushService.sendToUsers(
      [req.user.id],
      {
        title: "Trip Mode Test Notification",
        body: "Live convoy alerts, SOS signals, and pitstop updates are active on this device.",
        category: "system",
        tag: "tripmode-test",
        url: "/lobby",
      },
      { allowOnline: true },
    );
    return res.json({ ok: true, delivered: result.sent });
  });

  return router;
}
