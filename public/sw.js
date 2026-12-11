/* Trip Mode Notification Service Worker (Push & OS Notifications only — no fetch interception) */

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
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
