// Service worker for the admin dashboard only: shows Web Push alerts and opens the related page. It caches nothing.
const DASHBOARD = "/mgmt-portal-x7k9/dashboard";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // Show the generic alert below.
  }
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(data.title || "Rival", {
        body: data.body || "يوجد إشعار جديد في لوحة التحكم.",
        tag: data.tag,
        renotify: Boolean(data.tag), // a second test alert replaces the first one, but still rings
        icon: "/mgmt-portal-x7k9/icon-192.png",
        badge: "/mgmt-portal-x7k9/badge-96.png",
        dir: "rtl",
        lang: "ar",
        vibrate: [200, 100, 200],
        data: { url: data.path ? `${DASHBOARD}/${data.path}` : DASHBOARD },
      });
      // Lets an open dashboard confirm that a test alert reached this device.
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) client.postMessage({ type: "push-shown", tag: data.tag });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || DASHBOARD;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window" });
      const open = windows.find((client) => new URL(client.url).pathname.startsWith(DASHBOARD));
      if (open) {
        try {
          await open.focus();
          if (await open.navigate(url)) return;
        } catch {
          // The window cannot be reused; open a new one.
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
