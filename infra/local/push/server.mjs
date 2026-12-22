import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import webpush from "web-push";
import { trimSubscriptions } from "./subscriptions.mjs";
import { createFcm } from "./fcm.mjs";

const dataDir = process.env.PUSH_DATA_DIR || "/data";
const statePath = `${dataDir}/subscriptions.json`;
const vapidPath = `${dataDir}/vapid.json`;
const gatewayUrl = process.env.PUBLIC_PUSH_GATEWAY_URL;
const synapseUrl = process.env.SYNAPSE_URL || "http://synapse:8008";
if (!gatewayUrl?.startsWith("https://") || !gatewayUrl.endsWith("/_matrix/push/v1/notify")) throw new Error("PUBLIC_PUSH_GATEWAY_URL must be an HTTPS Matrix push gateway URL");
await mkdir(dataDir, { recursive: true });
async function readJson(path, fallback) {
  try { return JSON.parse(await readFile(path, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return fallback; throw error; }
}
async function loadVapidKeys() {
  const existing = await readJson(vapidPath, null);
  if (existing?.publicKey && existing.privateKey) return existing;
  const generated = webpush.generateVAPIDKeys();
  try {
    await writeFile(vapidPath, JSON.stringify(generated), { flag: "wx", mode: 0o600 });
    return generated;
  } catch (error) {
    // Another instance won the race: use the keys it stored. Anything else means
    // the keys cannot be persisted, and silently rotating them would break every
    // existing browser subscription.
    if (error.code !== "EEXIST") throw new Error(`Cannot persist VAPID keys at ${vapidPath}: ${error.message}`);
    for (let attempt = 0; attempt < 20; attempt++) {
      const stored = await readJson(vapidPath, null).catch(() => null);
      if (stored?.publicKey && stored.privateKey) return stored;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`VAPID key file at ${vapidPath} is still empty or invalid`);
  }
}
const vapid = await loadVapidKeys();
webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:push@example.com", vapid.publicKey, vapid.privateKey);
const sendFcm = await createFcm(process.env.FCM_SERVICE_ACCOUNT_PATH || `${dataDir}/fcm-service-account.json`);
const subscriptions = await readJson(statePath, {});
let saving = Promise.resolve();
function save() {
  saving = saving.then(async () => {
    const tmp = `${statePath}.${randomBytes(6).toString("hex")}.tmp`;
    await writeFile(tmp, JSON.stringify(subscriptions), { mode: 0o600 });
    await rename(tmp, statePath);
  });
  return saving;
}
function json(response, status, value) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  response.end(JSON.stringify(value));
}
async function body(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 65536) throw Object.assign(new Error("Request too large"), { status: 413 });
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
async function userId(request) {
  const token = request.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) return null;
  const result = await fetch(`${synapseUrl}/_matrix/client/v3/account/whoami`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
  if (!result.ok) return null;
  return (await result.json()).user_id || null;
}
function validSubscription(value) {
  try {
    const url = new URL(value?.endpoint);
    const host = url.hostname.toLowerCase();
    const provider = host === "fcm.googleapis.com" || (host === "jmt17.google.com" && url.pathname.startsWith("/fcm/send/")) || host === "updates.push.services.mozilla.com" || host.endsWith(".push.apple.com") || host.endsWith(".notify.windows.com") || host.endsWith(".wns.windows.com");
    return provider && url.protocol === "https:" && !url.username && !url.password && (!url.port || url.port === "443") && value.endpoint.length <= 2048 && typeof value.keys?.p256dh === "string" && typeof value.keys?.auth === "string" && value.keys.p256dh.length <= 256 && value.keys.auth.length <= 256;
  } catch { return false; }
}
function equalSecret(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
function validFcmToken(value) {
  return typeof value === "string" && value.length >= 20 && value.length <= 4096 && /^[A-Za-z0-9:_-]+$/.test(value);
}
// The second entry is the pre-rename app id, still present on older pushers.
const appIds = ["org.anomychat.web", "com.sales_messenger.web"];
const recentEvents = new Map();
const recentRings = new Map();
const maxRingMembers = 6;
function validRoomId(value) {
  return typeof value === "string" && /^![A-Za-z0-9._~:=-]{1,255}$/.test(value);
}
async function joinedMembers(request, roomId) {
  const result = await fetch(`${synapseUrl}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/joined_members`, { headers: { Authorization: request.headers.authorization }, signal: AbortSignal.timeout(5000) });
  return result.ok ? Object.keys((await result.json()).joined || {}) : null;
}
const recentTests = new Map();
const server = createServer(async (request, response) => {
  try {
    const path = new URL(request.url, "http://localhost").pathname;
    if (request.method === "GET" && path === "/_push/v1/public-key") return json(response, 200, { publicKey: vapid.publicKey, gatewayUrl });
    if (request.method === "POST" && path === "/_push/v1/native-subscriptions") {
      const owner = await userId(request);
      if (!owner) return json(response, 401, { error: "Sign in to manage push alerts" });
      if (!sendFcm) return json(response, 503, { error: "Android alerts need a Firebase service account on this server" });
      const { registrationToken } = await body(request);
      if (!validFcmToken(registrationToken)) return json(response, 400, { error: "Invalid Android registration token" });
      const existing = Object.entries(subscriptions).find(([, item]) => item.owner === owner && item.kind === "fcm" && item.registrationToken === registrationToken);
      for (const [key, item] of Object.entries(subscriptions)) if (item.kind === "fcm" && item.registrationToken === registrationToken && item.owner !== owner) delete subscriptions[key];
      const pushKey = existing?.[0] || randomBytes(32).toString("base64url");
      const token = existing?.[1].token || randomBytes(32).toString("base64url");
      subscriptions[pushKey] = { owner, token, kind: "fcm", registrationToken };
      trimSubscriptions(subscriptions, owner);
      await save();
      return json(response, 200, { pushKey, token, gatewayUrl });
    }
    if (path.startsWith("/_push/v1/subscriptions")) {
      const owner = await userId(request);
      if (!owner) return json(response, 401, { error: "Sign in to manage push alerts" });
      if (request.method === "POST" && path === "/_push/v1/subscriptions") {
        const { subscription } = await body(request);
        if (!validSubscription(subscription)) {
          let host = "invalid URL";
          try { host = new URL(subscription?.endpoint).hostname; } catch { /* Do not log the endpoint. */ }
          console.warn("Rejected browser push subscription from host:", host);
          return json(response, 400, { error: "This browser's push provider is unsupported. Use Chrome or Edge on Android, or an installed iPhone Home Screen app." });
        }
        const existing = Object.entries(subscriptions).find(([, item]) => item.owner === owner && item.subscription?.endpoint === subscription.endpoint);
        for (const [key, item] of Object.entries(subscriptions)) if (item.subscription?.endpoint === subscription.endpoint && item.owner !== owner) delete subscriptions[key];
        const pushKey = existing?.[0] || randomBytes(32).toString("base64url");
        const token = existing?.[1].token || randomBytes(32).toString("base64url");
        if (existing) delete subscriptions[pushKey];
        subscriptions[pushKey] = { owner, token, subscription };
        trimSubscriptions(subscriptions, owner);
        await save();
        return json(response, 200, { pushKey, token, gatewayUrl });
      }
      if (request.method === "DELETE" && path.startsWith("/_push/v1/subscriptions/")) {
        const pushKey = decodeURIComponent(path.slice("/_push/v1/subscriptions/".length));
        if (subscriptions[pushKey]?.owner !== owner) return json(response, 404, { error: "Subscription not found" });
        delete subscriptions[pushKey];
        await save();
        return json(response, 200, { ok: true });
      }
    }
    if (request.method === "POST" && path === "/_push/v1/test") {
      const owner = await userId(request);
      if (!owner) return json(response, 401, { error: "Sign in to test push alerts" });
      const { pushKey } = await body(request);
      const item = subscriptions[pushKey];
      if (!item || item.owner !== owner) return json(response, 404, { error: "Enable background push on this browser first" });
      if (Date.now() - (recentTests.get(pushKey) || 0) < 30000) return json(response, 429, { error: "Wait 30 seconds before another test" });
      recentTests.set(pushKey, Date.now());
      for (const key of recentTests.keys()) if (!subscriptions[key]) recentTests.delete(key);
      try {
        if (item.kind === "fcm") await sendFcm(item.registrationToken, "test");
        else await webpush.sendNotification(item.subscription, JSON.stringify({ title: "Test alert", body: "Background alerts are ready on this device.", url: "/" }), { TTL: 60, urgency: "normal" });
        return json(response, 200, { accepted: true });
      } catch (error) {
        console.warn("Test push failed with provider status:", error.statusCode || "network error");
        return json(response, 502, { error: "Push provider did not accept the test alert" });
      }
    }
    if (request.method === "POST" && path === "/_push/v1/ring") {
      const caller = await userId(request);
      if (!caller) return json(response, 401, { error: "Sign in to call" });
      const { roomId } = await body(request);
      if (!validRoomId(roomId)) return json(response, 400, { error: "Invalid room" });
      // Synapse only lists members to someone who is in the room.
      const members = await joinedMembers(request, roomId);
      if (!members?.includes(caller)) return json(response, 403, { error: "Join the room to call" });
      if (members.length > maxRingMembers) return json(response, 400, { error: "This room is too large to call" });
      const now = Date.now();
      for (const [key, timestamp] of recentRings) if (timestamp < now - 60000) recentRings.delete(key);
      if (recentRings.has(`caller ${caller}`) && now - recentRings.get(`caller ${caller}`) < 10000) return json(response, 429, { error: "Wait a moment before calling again" });
      recentRings.set(`caller ${caller}`, now);
      const targets = Object.values(subscriptions).filter((item) => item.owner !== caller && members.includes(item.owner));
      const results = await Promise.allSettled(targets.map(async (item) => {
        if (item.kind === "fcm") await sendFcm(item.registrationToken, "call", roomId);
        else await webpush.sendNotification(item.subscription, JSON.stringify({ kind: "call", title: "Incoming call", body: "Tap to open the app and answer.", roomId }), { TTL: 45, urgency: "high" });
        recentRings.set(`${item.owner} ${roomId}`, now);
      }));
      const failed = results.filter((result) => result.status === "rejected").length;
      if (failed) console.warn("Call alerts not accepted by the push provider:", failed);
      return json(response, 200, { sent: results.length - failed });
    }
    if (request.method === "POST" && path === "/_matrix/push/v1/notify") {
      const notification = (await body(request)).notification;
      if (!notification || !Array.isArray(notification.devices) || notification.devices.length > 100) return json(response, 400, { error: "Invalid Matrix push request" });
      const rejected = [];
      let transientFailure = false;
      for (const device of notification.devices) {
        const item = subscriptions[device.pushkey];
        if (!item || (item.kind === "fcm" ? device.app_id !== "org.anomychat.android" : !appIds.includes(device.app_id)) || !equalSecret(device.data?.gateway_token, item.token)) { rejected.push(device.pushkey); continue; }
        if (!notification.event_id) continue;
        // Room IDs are opaque; content never reaches the gateway.
        const roomId = validRoomId(notification.room_id) ? notification.room_id : undefined;
        const duplicateKey = `${device.pushkey}:${notification.event_id}`;
        if (recentEvents.has(duplicateKey)) continue;
        // Call setup events follow a ring at once; don't alert for each of them.
        if (roomId && Date.now() - (recentRings.get(`${item.owner} ${roomId}`) || 0) < 8000) continue;
        try {
          if (item.kind === "fcm") await sendFcm(item.registrationToken, "message", roomId);
          // High urgency: delivered at once even in battery saver.
          else await webpush.sendNotification(item.subscription, JSON.stringify({ title: "New message", body: "Open the app to read it.", roomId, url: roomId ? `/?room=${encodeURIComponent(roomId)}` : "/" }), { TTL: 3600, urgency: "high" });
          recentEvents.set(duplicateKey, Date.now());
        } catch (error) {
          if (error.statusCode === 404 || error.statusCode === 410 || error.code === "messaging/registration-token-not-registered") { delete subscriptions[device.pushkey]; rejected.push(device.pushkey); await save(); }
          else { transientFailure = true; console.warn("Event push failed with provider status:", error.statusCode || "network error"); }
        }
      }
      for (const [key, timestamp] of recentEvents) if (timestamp < Date.now() - 3600000) recentEvents.delete(key);
      return json(response, transientFailure ? 502 : 200, { rejected });
    }
    json(response, 404, { error: "Not found" });
  } catch (error) {
    console.error("Push gateway request failed:", error.message);
    json(response, error.status === 413 ? 413 : error instanceof SyntaxError ? 400 : 500, { error: error.status === 413 ? "Request too large" : "Push request failed" });
  }
});
server.listen(3000, "0.0.0.0", () => console.log("Push gateway listening on port 3000"));
