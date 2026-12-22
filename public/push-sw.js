self.addEventListener("push", (event) => {
  let message = {};
  try { message = event.data?.json() || {}; } catch { /* Use generic text. */ }
  const roomId = typeof message.roomId === "string" && message.roomId.startsWith("!") ? message.roomId : "";
  const call = message.kind === "call";
  event.waitUntil(self.registration.showNotification(message.title || "New message", {
    body: message.body || "Open the app to read it.",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    // One alert per room; still sounds for each new message.
    tag: roomId ? `${call ? "call" : "room"}:${roomId}` : "messenger-activity",
    renotify: true,
    requireInteraction: call,
    ...(call ? { vibrate: [600, 300, 600, 300, 600] } : {}),
    data: { url: roomId ? `/?room=${encodeURIComponent(roomId)}` : "/", roomId },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { url = "/", roomId = "" } = event.notification.data || {};
  event.waitUntil((async () => {
    const windows = await clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find((window) => new URL(window.url).origin === self.location.origin);
    if (existing) {
      if (roomId) existing.postMessage({ type: "open-room", roomId });
      return existing.focus();
    }
    return clients.openWindow(url);
  })());
});
