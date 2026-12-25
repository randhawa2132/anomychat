import { createServer } from "node:http";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import webpush from "web-push";
import { cleanPreferences, cleanSubscription, createLimiter, trimSubscriptions, validEventId, ringableInvites } from "./subscriptions.mjs";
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
const preferencesPath = `${dataDir}/preferences.json`;
const preferences = new Map(Object.entries(await readJson(preferencesPath, {})));
let saving = Promise.resolve();
function write(path, value) {
  saving = saving.catch(() => {}).then(async () => {
    const tmp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
    await writeFile(tmp, JSON.stringify(value()), { mode: 0o600 });
    await rename(tmp, path);
  });
  return saving;
}
const save = () => write(statePath, () => subscriptions);
const blocks = (owner, person) => preferences.get(owner)?.blocked.includes(person) === true;
const mutedNow = (owner, roomId) => (preferences.get(owner)?.muted[roomId] || 0) > Date.now();
// One at a time for each account, so an older read never replaces a newer one.
const refreshing = new Map();
function inOrder(owner, run) {
  const next = (refreshing.get(owner) || Promise.resolve()).catch(() => {}).then(run);
  refreshing.set(owner, next);
  const done = () => { if (refreshing.get(owner) === next) refreshing.delete(owner); };
  next.then(done, done);
  return next;
}
async function accountData(request, owner, type) {
  const result = await fetch(`${synapseUrl}/_matrix/client/v3/user/${encodeURIComponent(owner)}/account_data/${type}`, { headers: { Authorization: request.headers.authorization }, signal: AbortSignal.timeout(5000) });
  if (result.status === 404) return {};
  if (!result.ok) throw new Error("Could not read account settings");
  return result.json();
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
async function session(request) {
  const token = request.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) return null;
  const result = await fetch(`${synapseUrl}/_matrix/client/v3/account/whoami`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
  if ([401, 403].includes(result.status)) return null;
  // A busy server is not a rejected sign-in; the app tries again.
  if (!result.ok) throw new Error("Could not check the sign-in");
  const { user_id: user, device_id: device } = await result.json();
  return user ? { user, device } : null;
}
async function userId(request) {
  return (await session(request))?.user || null;
}
// The Android and iPhone apps load from these addresses, not from this server.
const appOrigins = ["https://localhost", "capacitor://localhost"];
function allowApp(request, response) {
  if (!appOrigins.includes(request.headers.origin)) return;
  response.setHeader("Access-Control-Allow-Origin", request.headers.origin);
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "authorization, content-type");
  response.setHeader("Vary", "Origin");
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
const maxRecentEvents = 20000;
const registrations = createLimiter(30, 10 * 60 * 1000);
const preferenceChanges = createLimiter(60, 10 * 60 * 1000);
const alerts = createLimiter(60, 60 * 1000);
// However many callers there are, one person gets only a few rings from invitations.
const invitedRings = createLimiter(4, 60 * 1000);
const callerRings = createLimiter(12, 60 * 1000);
/** Per-device code for a room or person, so Google never sees who talks to whom. */
function alias(item, id) {
  return createHmac("sha256", item.token).update(id).digest("base64url").slice(0, 22);
}
function deadDevice(error) {
  return error.statusCode === 404 || error.statusCode === 410 || error.code === "messaging/registration-token-not-registered";
}
const recentRings = new Map();
// Until when chat alerts stay quiet for someone being called: call setup also arrives as events.
const quietUntil = new Map();
// Rooms ringing now, so only a real call can be reported missed or answered.
const activeRings = new Map();
const ringMs = 60000;
function send(item, kind, roomId, video, caller, ring) {
  if (item.kind === "fcm") return sendFcm(item.registrationToken, kind, alias(item, roomId), video, caller && alias(item, caller), ring);
  // Browser alerts are encrypted to the browser, so the push provider cannot read the name.
  return webpush.sendNotification(item.subscription, JSON.stringify({ kind, video, roomId, from: caller?.slice(1).split(":")[0] }), { TTL: kind === "missed" ? 3600 : 45, urgency: "high", timeout: 10000 });
}
const appInUse = 7 * 24 * 60 * 60 * 1000;
/** A phone's browser stays quiet while its owner uses the Android app, or everything would arrive twice. */
function covered(item) {
  return item.phone === true && Object.values(subscriptions).some((other) => other.kind === "fcm" && other.owner === item.owner && other.seen > Date.now() - appInUse);
}
const maxRingMembers = 6;
function validRoomId(value) {
  return typeof value === "string" && /^![A-Za-z0-9._~:=-]{1,255}$/.test(value);
}
async function joinedMembers(request, roomId) {
  const result = await fetch(`${synapseUrl}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/joined_members`, { headers: { Authorization: request.headers.authorization }, signal: AbortSignal.timeout(5000) });
  return result.ok ? Object.keys((await result.json()).joined || {}) : null;
}
/** People invited to a call who may ring; see ringableInvites. */
async function invitedAcquaintances(request, caller, roomId, shared) {
  if (!Array.isArray(shared) || !shared.length || shared.length > maxRingMembers || !shared.every(validRoomId)) return [];
  const read = async (path) => {
    const result = await fetch(`${synapseUrl}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/${path}`, { headers: { Authorization: request.headers.authorization }, signal: AbortSignal.timeout(5000) });
    return result.ok ? result.json() : null;
  };
  if ((await read("state/m.room.create/"))?.type !== "org.anomychat.call") return [];
  const invites = (await read("members?membership=invite"))?.chunk || [];
  const rooms = await Promise.all(shared.map((id) => joinedMembers(request, id)));
  return ringableInvites(invites, caller, rooms, maxRingMembers).filter((user) => invitedRings(user));
}
const recentTests = new Map();
const server = createServer(async (request, response) => {
  try {
    const path = new URL(request.url, "http://localhost").pathname;
    if (path.startsWith("/_push/")) {
      allowApp(request, response);
      if (request.method === "OPTIONS") { response.writeHead(204); return response.end(); }
    }
    if (request.method === "GET" && path === "/_push/v1/public-key") return json(response, 200, { publicKey: vapid.publicKey, gatewayUrl });
    if (request.method === "DELETE" && path.startsWith("/_push/v1/devices/")) {
      const owner = await userId(request);
      if (!owner) return json(response, 401, { error: "Sign in to manage push alerts" });
      const device = decodeURIComponent(path.slice("/_push/v1/devices/".length));
      // Old records do not say which device they belong to. Remaining devices register again when opened.
      for (const [key, item] of Object.entries(subscriptions)) if (item.owner === owner && (item.device === device || !item.device)) delete subscriptions[key];
      await save();
      return json(response, 200, { ok: true });
    }
    if (request.method === "POST" && path === "/_push/v1/native-subscriptions") {
      const { user: owner, device } = await session(request) || {};
      if (!owner) return json(response, 401, { error: "Sign in to manage push alerts" });
      if (!sendFcm) return json(response, 503, { error: "Android alerts need a Firebase service account on this server" });
      if (!registrations(owner)) return json(response, 429, { error: "Too many alert changes. Try again in a few minutes" });
      const { registrationToken } = await body(request);
      if (!validFcmToken(registrationToken)) return json(response, 400, { error: "Invalid Android registration token" });
      const existing = Object.entries(subscriptions).find(([, item]) => item.owner === owner && item.kind === "fcm" && item.registrationToken === registrationToken);
      for (const [key, item] of Object.entries(subscriptions)) if (item.kind === "fcm" && item.registrationToken === registrationToken && item.owner !== owner) delete subscriptions[key];
      const pushKey = existing?.[0] || randomBytes(32).toString("base64url");
      const token = existing?.[1].token || randomBytes(32).toString("base64url");
      subscriptions[pushKey] = { owner, device, token, kind: "fcm", registrationToken, seen: Date.now() };
      trimSubscriptions(subscriptions, owner);
      await save();
      return json(response, 200, { pushKey, token, gatewayUrl });
    }
    if (path.startsWith("/_push/v1/subscriptions")) {
      const { user: owner, device } = await session(request) || {};
      if (!owner) return json(response, 401, { error: "Sign in to manage push alerts" });
      if (request.method === "POST" && path === "/_push/v1/subscriptions") {
        if (!registrations(owner)) return json(response, 429, { error: "Too many alert changes. Try again in a few minutes" });
        const subscription = cleanSubscription((await body(request)).subscription);
        if (!subscription) {
          return json(response, 400, { error: "This browser's push provider is unsupported. Use Chrome or Edge on Android, or an installed iPhone Home Screen app." });
        }
        const existing = Object.entries(subscriptions).find(([, item]) => item.owner === owner && item.subscription?.endpoint === subscription.endpoint);
        for (const [key, item] of Object.entries(subscriptions)) if (item.subscription?.endpoint === subscription.endpoint && item.owner !== owner) delete subscriptions[key];
        const pushKey = existing?.[0] || randomBytes(32).toString("base64url");
        const token = existing?.[1].token || randomBytes(32).toString("base64url");
        if (existing) delete subscriptions[pushKey];
        const phone = /Android/.test(request.headers["user-agent"] || "");
        subscriptions[pushKey] = { owner, device, token, subscription, ...(phone ? { phone } : {}) };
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
    // Only says that something changed: the settings themselves come from Synapse, for the signed-in account.
    if (request.method === "POST" && path === "/_push/v1/preferences") {
      const owner = await userId(request);
      if (!owner) return json(response, 401, { error: "Sign in to manage push alerts" });
      if (!preferenceChanges(owner)) return json(response, 429, { error: "Too many alert changes. Try again in a few minutes" });
      await inOrder(owner, async () => {
        const next = cleanPreferences(await accountData(request, owner, "m.ignored_user_list"), await accountData(request, owner, "org.anomychat.mutes"));
        if (next.blocked.length || Object.keys(next.muted).length) preferences.set(owner, next); else preferences.delete(owner);
      });
      await write(preferencesPath, () => Object.fromEntries(preferences));
      return json(response, 200, { ok: true });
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
        else await webpush.sendNotification(item.subscription, JSON.stringify({ title: "Test alert", body: "Background alerts are ready on this device.", url: "/" }), { TTL: 60, urgency: "normal", timeout: 10000 });
        return json(response, 200, { accepted: true });
      } catch (error) {
        console.warn("Test push failed with provider status:", error.statusCode || "network error");
        return json(response, 502, { error: "Push provider did not accept the test alert" });
      }
    }
    if (request.method === "POST" && path === "/_push/v1/ring") {
      const caller = await userId(request);
      if (!caller) return json(response, 401, { error: "Sign in to call" });
      const { roomId, video, state, shared, ring: ringId } = await body(request);
      if (!validRoomId(roomId) || ![undefined, "missed", "answered", "busy", "over"].includes(state)) return json(response, 400, { error: "Invalid room" });
      // Synapse only lists members to someone who is in the room.
      const members = await joinedMembers(request, roomId);
      if (!members?.includes(caller)) return json(response, 403, { error: "Join the room to call" });
      const invited = state ? [] : await invitedAcquaintances(request, caller, roomId, shared);
      members.push(...invited);
      if (members.length > maxRingMembers) return json(response, 400, { error: "This room is too large to call" });
      const now = Date.now();
      for (const [key, until] of quietUntil) if (until < now) quietUntil.delete(key);
      for (const [key, ring] of activeRings) if (ring.at < now - ringMs - 30000) activeRings.delete(key);
      if (state === "busy" || state === "over") {
        // Call signals also arrive as events, so a two-person chat stays quiet during its call.
        const ring = activeRings.get(roomId);
        if (ring) ring.over = true;
        if (members.length === 2) for (const member of members) quietUntil.set(`${member} ${roomId}`, now + (state === "busy" ? 90000 : 8000));
        return json(response, 200, { sent: 0 });
      }
      if (state) {
        const ring = activeRings.get(roomId);
        // The caller gives up, or someone who was called answers or declines.
        if (!ring || (state === "missed") !== (ring.caller === caller) || (state === "missed" && ringId && ring.id && ringId !== ring.id)) return json(response, 200, { sent: 0 });
        if (state === "missed") { members.push(...ring.invited); ring.over = true; activeRings.delete(roomId); }
        const targets = Object.values(subscriptions).filter((item) => !covered(item) && !blocks(item.owner, caller) && (state === "missed" ? item.owner !== caller && members.includes(item.owner) : item.owner === caller));
        for (const item of targets) quietUntil.set(`${item.owner} ${roomId}`, now + 8000);
        const results = await Promise.allSettled(targets.map((item) => send(item, state, roomId, false, state === "missed" ? caller : undefined)));
        return json(response, 200, { sent: results.filter((result) => result.status === "fulfilled").length });
      }
      for (const [key, timestamp] of recentRings) if (timestamp < now - 60000) recentRings.delete(key);
      const ringKey = `caller ${caller} ${roomId}`;
      if (now - (recentRings.get(ringKey) || 0) < 2000 || !callerRings(caller)) return json(response, 429, { error: "Wait a moment before calling again" });
      recentRings.set(ringKey, now);
      const ring = { caller, at: now, invited, rung: members.filter((member) => member !== caller), id: typeof ringId === "string" ? ringId.slice(0, 64) : "", over: false };
      activeRings.set(roomId, ring);
      const targets = Object.values(subscriptions).filter((item) => item.owner !== caller && members.includes(item.owner) && !covered(item) && !blocks(item.owner, caller));
      const results = await Promise.allSettled(targets.map(async (item) => {
        await send(item, "call", roomId, video === true, caller, String(ring.at));
        // The call may have ended while this was being sent.
        if (!ring.over) quietUntil.set(`${item.owner} ${roomId}`, now + ringMs + 10000);
      }));
      const failed = results.filter((result) => result.status === "rejected").length;
      if (failed) console.warn("Call alerts not accepted by the push provider:", failed);
      return json(response, 200, { sent: results.length - failed });
    }
    // The caller asks whether someone declined on a phone where the app was not running.
    if (request.method === "GET" && path === "/_push/v1/ring") {
      const caller = await userId(request);
      const asked = new URL(request.url, "http://localhost").searchParams;
      const ring = activeRings.get(asked.get("room") ?? "");
      return json(response, caller ? 200 : 401, { declined: Boolean(caller && ring?.caller === caller && ring.id && ring.id === asked.get("ring") && ring.declined) });
    }
    // Sent by a phone that is not signed in at that moment: its own secret stands in for the account.
    if (request.method === "POST" && path === "/_push/v1/decline") {
      const { pushKey, token, room, ring: at } = await body(request);
      const item = typeof pushKey === "string" && Object.hasOwn(subscriptions, pushKey) ? subscriptions[pushKey] : null;
      if (!item || !equalSecret(token, item.token) || typeof room !== "string") return json(response, 403, { error: "Unknown device" });
      const found = [...activeRings].find(([roomId, ring]) => !ring.over && String(ring.at) === at && ring.caller !== item.owner && ring.rung.includes(item.owner) && alias(item, roomId) === room);
      // Only the call it was sent for: a slow decline must not end a later one. In a group the others keep ringing.
      if (found && found[1].rung.length === 1) found[1].declined = true;
      // This person's other devices stop ringing.
      if (found) await Promise.allSettled(Object.values(subscriptions).filter((other) => other.owner === item.owner).map((other) => send(other, "answered", found[0])));
      return json(response, 200, {});
    }
    if (request.method === "POST" && path === "/_matrix/push/v1/notify") {
      const notification = (await body(request)).notification;
      if (!notification || !Array.isArray(notification.devices) || notification.devices.length > 100) return json(response, 400, { error: "Invalid Matrix push request" });
      if (notification.event_id && !validEventId(notification.event_id)) return json(response, 400, { error: "Invalid Matrix push request" });
      const rejected = [];
      const seen = new Set();
      let transientFailure = false;
      for (const device of notification.devices) {
        if (typeof device?.pushkey !== "string" || seen.has(device.pushkey)) continue;
        seen.add(device.pushkey);
        const item = Object.hasOwn(subscriptions, device.pushkey) ? subscriptions[device.pushkey] : null;
        if (!item || (item.kind === "fcm" ? device.app_id !== "org.anomychat.android" : !appIds.includes(device.app_id)) || !equalSecret(device.data?.gateway_token, item.token)) { rejected.push(device.pushkey); continue; }
        if (!notification.event_id || covered(item)) continue;
        // Room IDs are opaque; content never reaches the gateway.
        const roomId = validRoomId(notification.room_id) ? notification.room_id : undefined;
        if (roomId && mutedNow(item.owner, roomId)) continue;
        const duplicateKey = `${device.pushkey}:${notification.event_id}`;
        if (recentEvents.has(duplicateKey)) continue;
        if (roomId && Date.now() < (quietUntil.get(`${item.owner} ${roomId}`) || 0)) continue;
        if (!alerts(device.pushkey)) continue;
        // Recorded first, so parallel copies of one request send one alert.
        recentEvents.set(duplicateKey, Date.now());
        if (recentEvents.size > maxRecentEvents) recentEvents.delete(recentEvents.keys().next().value);
        try {
          if (item.kind === "fcm") await sendFcm(item.registrationToken, "message", roomId && alias(item, roomId));
          // High urgency: delivered at once even in battery saver.
          else await webpush.sendNotification(item.subscription, JSON.stringify({ title: "New message", body: "Open the app to read it.", roomId, url: roomId ? `/?room=${encodeURIComponent(roomId)}` : "/" }), { TTL: 3600, urgency: "high", timeout: 10000 });
        } catch (error) {
          if (deadDevice(error)) { delete subscriptions[device.pushkey]; rejected.push(device.pushkey); await save(); }
          else { recentEvents.delete(duplicateKey); transientFailure = true; console.warn("Event push failed with provider status:", error.statusCode || "network error"); }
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
const port = Number(process.env.PUSH_PORT) || 3000;
server.listen(port, "0.0.0.0", () => console.log(`Push gateway listening on port ${port}`));
