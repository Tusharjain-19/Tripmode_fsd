import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as webpushPkg from "web-push";
import { config } from "../config.js";
import { store } from "../store.js";
import { containsPii } from "./notifications.js";

const webpush = webpushPkg.default ?? webpushPkg;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_KEYS_PATH = path.resolve(__dirname, "../.vapid-keys.local.json");

function loadOrCreateVapidKeys() {
  if (config.vapidPublicKey && config.vapidPrivateKey) {
    return {
      publicKey: config.vapidPublicKey,
      privateKey: config.vapidPrivateKey,
    };
  }

  if (config.nodeEnv !== "test") {
    try {
      if (fs.existsSync(LOCAL_KEYS_PATH)) {
        const saved = JSON.parse(fs.readFileSync(LOCAL_KEYS_PATH, "utf8"));
        if (saved?.publicKey && saved?.privateKey) return saved;
      }
    } catch {
      // fall through and regenerate
    }
  }

  const generated = webpush.generateVAPIDKeys();
  if (config.nodeEnv !== "test") {
    try {
      fs.writeFileSync(LOCAL_KEYS_PATH, JSON.stringify(generated, null, 2), "utf8");
    } catch {
      // non-fatal if filesystem is read-only
    }
  }
  return generated;
}

export function createPushService(io) {
  const keys = loadOrCreateVapidKeys();
  webpush.setVapidDetails(config.vapidSubject, keys.publicKey, keys.privateKey);

  const isUserSocketOnline = (userId) => {
    if (!io?.sockets?.sockets) return false;
    for (const sock of io.sockets.sockets.values()) {
      if (sock.data?.userId === userId && sock.connected) {
        return true;
      }
    }
    return false;
  };

  const sendToUsers = async (userIds, payload, { allowOnline = false } = {}) => {
    if (!Array.isArray(userIds) || userIds.length === 0) return { sent: 0 };

    const safeTitle = String(payload?.title || "Trip Mode").slice(0, 120);
    const safeBody = String(payload?.body || "").slice(0, 240);
    if (containsPii(`${safeTitle} ${safeBody}`)) {
      return { sent: 0, blocked: "pii" };
    }

    const targets = allowOnline
      ? Array.from(new Set(userIds))
      : Array.from(new Set(userIds)).filter((uid) => !isUserSocketOnline(uid));
    if (targets.length === 0) return { sent: 0 };

    const subscriptions = await store.listPushSubscriptionsByUserIds(targets);
    if (!subscriptions || subscriptions.length === 0) return { sent: 0 };

    const bodyJson = JSON.stringify({
      title: safeTitle,
      body: safeBody,
      category: payload?.category || "system",
      tag: payload?.tag || `tripmode-${payload?.category || "system"}`,
      url: payload?.url || "/",
      renotify: payload?.renotify ?? true,
    });

    let sent = 0;
    await Promise.all(
      subscriptions.map(async (sub) => {
        try {
          await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, bodyJson, {
            TTL: payload?.category === "sos" ? 60 : 900,
          });
          sent += 1;
        } catch (err) {
          const code = err?.statusCode;
          if (code === 404 || code === 410) {
            await store.removePushSubscription({
              user_id: sub.user_id,
              endpoint: sub.endpoint,
            });
          }
        }
      }),
    );

    return { sent };
  };

  return {
    getPublicKey: () => keys.publicKey,
    sendToUsers,
  };
}
