// @vitest-environment node
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../index.js";
import { createPushService } from "../lib/push.js";
import { initStore } from "../store.js";

let app;

beforeAll(async () => {
  await initStore();
  app = createApp().app;
});

describe("Notifications & Web Push API", () => {
  it("exposes VAPID public key, enforces auth/validation, and supports subscribe + unsubscribe", async () => {
    const keyRes = await request(app).get("/api/notifications/vapid-public-key");
    expect(keyRes.status).toBe(200);
    expect(typeof keyRes.body.publicKey).toBe("string");
    expect(keyRes.body.publicKey.length).toBeGreaterThan(20);

    const unauth = await request(app).post("/api/notifications/subscribe").send({});
    expect(unauth.status).toBe(401);

    const guest = await request(app).post("/api/auth/guest");
    const token = guest.body.token;

    const badPayload = await request(app)
      .post("/api/notifications/subscribe")
      .set("Authorization", `Bearer ${token}`)
      .send({ endpoint: "not-a-url" });
    expect(badPayload.status).toBe(400);

    const endpoint = "https://fcm.googleapis.com/fcm/send/example-sub-123";
    const subRes = await request(app)
      .post("/api/notifications/subscribe")
      .set("Authorization", `Bearer ${token}`)
      .send({
        endpoint,
        keys: {
          p256dh:
            "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U",
          auth: "tBHItJI5svbpez7KI4CCXg",
        },
      });
    expect(subRes.status).toBe(201);
    expect(subRes.body.ok).toBe(true);

    const unsubRes = await request(app)
      .delete("/api/notifications/unsubscribe")
      .set("Authorization", `Bearer ${token}`)
      .send({ endpoint });
    expect(unsubRes.status).toBe(200);
    expect(unsubRes.body.ok).toBe(true);
  });

  it("blocks push payloads that accidentally leak coordinates or PII", async () => {
    const pushService = createPushService(null);
    const blocked = await pushService.sendToUsers(["u-1"], {
      title: "Driver alert",
      body: "Located at 26.9124, 75.7873 right now",
      category: "alert",
    });
    expect(blocked).toEqual({ sent: 0, blocked: "pii" });
  });
});
