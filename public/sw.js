// GO LIVE · Service Worker สำหรับแจ้งเตือนเข้ามือถือเท่านั้น (ไม่เก็บแคชหน้าเว็บ · ไม่ดักการโหลดหน้า)
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: "GO LIVE", body: e.data ? e.data.text() : "" }; }
  const base = new URL(self.registration.scope).pathname.replace(/\/$/, "");
  e.waitUntil(self.registration.showNotification(d.title || "GO LIVE", {
    body: d.body || "",
    tag: d.tag || undefined,
    icon: `${base}/icons/icon-192.png`,
    badge: `${base}/icons/icon-192.png`,
    data: { url: d.url || "/" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const base = new URL(self.registration.scope).pathname.replace(/\/$/, "");
  const path = (e.notification.data && e.notification.data.url) || "/";
  const target = new URL(`${base}${path.startsWith("/") ? path : `/${path}`}`, self.location.origin).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) {
      if (new URL(c.url).origin === self.location.origin && "navigate" in c) { await c.focus(); return c.navigate(target); }
    }
    return self.clients.openWindow(target);
  })());
});
