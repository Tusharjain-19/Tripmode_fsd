/* Trip Mode Service Worker: Push notifications + cache for map styles/tiles & 3D models (never caches /api or /socket.io) */

const MAP_CACHE = "tripmode-map-v1";
const ASSET_CACHE = "tripmode-assets-v1";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("tripmode-") && k !== MAP_CACHE && k !== ASSET_CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // Never intercept API, auth, or real-time Socket.IO traffic
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/socket.io/")) {
    return;
  }

  // Cache-first for immutable local 3D GLB models and avatar SVGs
  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith("/assets/models/") || url.pathname.startsWith("/assets/avatars/"))
  ) {
    event.respondWith(
      caches.open(ASSET_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        const res = await fetch(req);
        if (res.ok) void cache.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  // Stale-while-revalidate for OpenFreeMap styles, sprites, and glyphs so repeat map opens are instant
  if (url.hostname === "tiles.openfreemap.org" && !url.pathname.endsWith(".pbf")) {
    event.respondWith(
      caches.open(MAP_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const networkPromise = fetch(req)
          .then((res) => {
            if (res.ok) void cache.put(req, res.clone());
            return res;
          })
          .catch(() => cached);
        return cached || (await networkPromise) || Response.error();
      }),
    );
  }
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "Trip Mode", body: event.data ? event.data.text() : "New convoy update" };
  }

  const category = data.category || "system";
  const isSos = category === "sos";
  const title = data.title || "Trip Mode";
  const options = {
    body: data.body || "",
    icon: "/apple-touch-icon.png",
    badge: "/favicon.svg",
    tag: data.tag || `tripmode-${category}`,
    renotify: Boolean(data.renotify ?? true),
    requireInteraction: isSos,
    vibrate: isSos ? [250, 100, 250, 100, 250] : category === "alert" ? [150, 75, 150] : [100],
    data: {
      url: data.url || "/",
      category,
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client) {
          return client.focus().then((focused) => {
            if (focused && "navigate" in focused && targetUrl) {
              const currentPath = new URL(focused.url).pathname;
              if (currentPath !== targetUrl) {
                return focused.navigate(targetUrl).catch(() => focused);
              }
            }
            return focused;
          });
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
