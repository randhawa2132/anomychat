const ringMs = 30000;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const openWindows = () => clients.matchAll({ type: "window", includeUncontrolled: true });

/** Rings again every few seconds until answered, dismissed, or the call stops. */
async function ring(tag, options) {
  const until = Date.now() + ringMs;
  await self.registration.showNotification(options.title, options);
  while (Date.now() < until) {
    await pause(4000);
    // An open tab plays the ringtone itself.
    if ((await openWindows()).length || !(await self.registration.getNotifications({ tag })).some((shown) => shown.data?.ring === options.data.ring)) return;
    await self.registration.showNotification(options.title, options);
  }
}

self.addEventListener("push", (event) => {
  let message = {};
  try { message = event.data?.json() || {}; } catch { /* Use generic text. */ }
  const roomId = typeof message.roomId === "string" && message.roomId.startsWith("!") ? message.roomId : "";
  const from = typeof message.from === "string" ? message.from.slice(0, 60) : "";
  const callTag = `call:${roomId}`;
  const base = { icon: "/icons/icon-192.png", badge: "/icons/icon-192.png", renotify: true, data: { roomId } };
  event.waitUntil((async () => {
    if (message.kind === "call") {
      const kind = message.video ? "Incoming video call" : "Incoming call";
      const title = from ? `${from} is calling` : kind;
      return ring(callTag, {
        ...base, data: { roomId, ring: Date.now() }, title, tag: callTag, body: from ? `${kind}. Tap to answer.` : "Tap to answer.", requireInteraction: true, vibrate: [800, 400, 800, 400, 800],
        actions: [{ action: "answer", title: "Answer" }, { action: "decline", title: "Decline" }],
      });
    }
    if (message.kind === "answered") {
      for (const shown of await self.registration.getNotifications({ tag: callTag })) shown.close();
      return;
    }
    if (message.kind === "missed") return self.registration.showNotification(from ? `Missed call from ${from}` : "Missed call", { ...base, tag: callTag, body: "Tap to open the chat.", silent: true, renotify: false });
    // One alert per room; still sounds for each new message.
    return self.registration.showNotification(message.title || "New message", { ...base, tag: roomId ? `room:${roomId}` : "messenger-activity", body: message.body || "Open the app to read it." });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { roomId = "" } = event.notification.data || {};
  const answer = event.action === "answer";
  const decline = event.action === "decline";
  event.waitUntil((async () => {
    const existing = (await openWindows()).find((window) => new URL(window.url).origin === self.location.origin);
    if (existing) {
      if (roomId) existing.postMessage({ type: decline ? "decline-call" : "open-room", roomId, answer });
      return decline ? undefined : existing.focus();
    }
    if (!decline) return clients.openWindow(roomId ? `/?room=${encodeURIComponent(roomId)}${answer ? "&answer=1" : ""}` : "/");
  })());
});
