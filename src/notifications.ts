import type { MatrixClient } from "matrix-js-sdk";
import { storageKey } from "./events";

const appId = "org.anomychat.web";
// Pushers registered before the rename are still removable.
const legacyAppId = "com.sales_messenger.web";
const keyName = (userId: string) => `${storageKey("web-push-v1")}:${userId}`;

async function pushJson<T>(response: Response, step: string): Promise<T> {
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error(`${step}: server returned a webpage instead of the push API (HTTP ${response.status}).`);
  }
  const data = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(`${step}: ${data.error || `HTTP ${response.status}`}`);
  return data;
}

function applicationServerKey(base64: string): Uint8Array<ArrayBuffer> {
  const padded = base64.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const bytes = atob(padded);
  const key = new Uint8Array(new ArrayBuffer(bytes.length));
  for (let index = 0; index < bytes.length; index++) key[index] = bytes.charCodeAt(index);
  return key;
}

export function webPushAvailable(): boolean {
  return window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export function webPushEnabled(userId: string): boolean {
  return !!localStorage.getItem(keyName(userId));
}

export async function sendWebPushTest(client: MatrixClient, userId: string): Promise<void> {
  const pushKey = localStorage.getItem(keyName(userId));
  const accessToken = client.getAccessToken();
  if (!pushKey || !accessToken) throw new Error("Enable background push on this browser first.");
  const response = await fetch("/_push/v1/test", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ pushKey }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(data.error || "Could not send test alert.");
  }
}

function sameKey(current: ArrayBuffer | null | undefined, expected: Uint8Array): boolean {
  if (!current) return false;
  const bytes = new Uint8Array(current);
  return bytes.length === expected.length && bytes.every((value, index) => value === expected[index]);
}

export async function enableWebPush(client: MatrixClient, userId: string, appName: string, silent = false): Promise<void> {
  if (!webPushAvailable()) throw new Error("Background push needs a secure browser and service workers.");
  const accessToken = client.getAccessToken();
  if (!accessToken) throw new Error("Sign in before enabling push alerts.");
  const permission = silent ? Notification.permission : await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Allow notifications in the browser to enable background alerts.");
  const keyResponse = await fetch("/_push/v1/public-key", { cache: "no-store" });
  const { publicKey } = await pushJson<{ publicKey: string }>(keyResponse, "Push key");
  await navigator.serviceWorker.register("/push-sw.js");
  const registration = await navigator.serviceWorker.ready;
  const serverKey = applicationServerKey(publicKey);
  let subscription = await registration.pushManager.getSubscription();
  // Replace a subscription made for an old gateway key.
  if (subscription && !sameKey(subscription.options.applicationServerKey, serverKey)) {
    await subscription.unsubscribe().catch(() => false);
    subscription = null;
  }
  subscription ||= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey });
  const response = await fetch("/_push/v1/subscriptions", {
    method: "POST",
    headers: { "Authorization": `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ subscription: subscription.toJSON() }),
  });
  const { pushKey, token, gatewayUrl } = await pushJson<{ pushKey: string; token: string; gatewayUrl: string }>(response, "Browser registration");
  try {
    await client.setPusher({ app_id: appId, app_display_name: appName, device_display_name: navigator.userAgent.slice(0, 80), kind: "http", lang: navigator.language || "en", pushkey: pushKey, append: true, data: { format: "event_id_only", url: gatewayUrl, gateway_token: token } } as Parameters<MatrixClient["setPusher"]>[0]);
  } catch (error) {
    // A registration that already worked is kept.
    if (pushKey !== localStorage.getItem(keyName(userId))) await fetch(`/_push/v1/subscriptions/${encodeURIComponent(pushKey)}`, { method: "DELETE", headers: { Authorization: `Bearer ${accessToken}` } }).catch(() => {});
    throw error;
  }
  const previous = localStorage.getItem(keyName(userId));
  localStorage.setItem(keyName(userId), pushKey);
  // Drop the pusher for a rotated-away subscription.
  if (previous && previous !== pushKey) {
    await client.removePusher(previous, appId).catch(() => {});
    await fetch(`/_push/v1/subscriptions/${encodeURIComponent(previous)}`, { method: "DELETE", headers: { Authorization: `Bearer ${accessToken}` } }).catch(() => {});
  }
}

/** Re-registers on start: browsers rotate subscriptions and the gateway key can change. */
export async function refreshWebPush(client: MatrixClient, userId: string, appName: string): Promise<void> {
  if (!webPushEnabled(userId) || !webPushAvailable() || Notification.permission !== "granted") return;
  await enableWebPush(client, userId, appName, true);
}

/** Stops alerts to a device that was signed out from another one. */
export async function forgetDeviceAlerts(client: MatrixClient, deviceId: string): Promise<void> {
  await fetch(new URL(`/_push/v1/devices/${encodeURIComponent(deviceId)}`, client.getHomeserverUrl()), { method: "DELETE", headers: { Authorization: `Bearer ${client.getAccessToken()}` } }).catch(() => {});
}

/** Local-only cleanup for a session the server already revoked (its pusher is gone with it). */
export async function unsubscribeLocalWebPush(userId: string): Promise<void> {
  localStorage.removeItem(keyName(userId));
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration("/push-sw.js");
  await (await registration?.pushManager.getSubscription())?.unsubscribe();
}

export async function disableWebPush(client: MatrixClient, userId: string): Promise<void> {
  const pushKey = localStorage.getItem(keyName(userId));
  if (!pushKey) return;
  const accessToken = client.getAccessToken();
  let failure: unknown;
  try { await client.removePusher(pushKey, appId); } catch (error) { failure = error; }
  try { await client.removePusher(pushKey, legacyAppId); } catch { /* No pre-rename pusher to remove. */ }
  try {
    const response = await fetch(`/_push/v1/subscriptions/${encodeURIComponent(pushKey)}`, { method: "DELETE", headers: { Authorization: `Bearer ${accessToken}` } });
    if (!response.ok && response.status !== 404) throw new Error("Could not remove gateway subscription");
  } catch (error) { failure ||= error; }
  if ("serviceWorker" in navigator) {
    try {
      const registration = await navigator.serviceWorker.getRegistration("/push-sw.js");
      await (await registration?.pushManager.getSubscription())?.unsubscribe();
    } catch (error) { failure ||= error; }
  }
  localStorage.removeItem(keyName(userId));
  if (failure) throw failure;
}

let latestPreferences = 0;
/** Tells the alert server that blocked people or timed mutes changed, and keeps trying until it knows. */
export async function alertPreferencesChanged(client: MatrixClient): Promise<void> {
  const mine = ++latestPreferences;
  for (let wait = 2000; mine === latestPreferences && client.clientRunning; wait = Math.min(wait * 2, 60_000)) {
    try {
      const response = await fetch(new URL("/_push/v1/preferences", client.getHomeserverUrl()), { method: "POST", headers: { Authorization: `Bearer ${client.getAccessToken()}` } });
      // 404: this server has no such alert service.
      if (response.ok || [401, 404].includes(response.status)) return;
    } catch { /* No connection; try again. */ }
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

/** Whether someone declined on a phone where the app was not running. */
export async function ringDeclined(client: MatrixClient, roomId: string, ring: string): Promise<boolean> {
  const accessToken = client.getAccessToken();
  const url = new URL("/_push/v1/ring", client.getHomeserverUrl());
  url.searchParams.set("room", roomId);
  url.searchParams.set("ring", ring);
  const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } }).catch(() => null);
  return response?.ok ? (await response.json().catch(() => ({})) as { declined?: boolean }).declined === true : false;
}

/** `shared` lists rooms that show invited people already know the caller. */
type Ring = { video?: boolean; state?: "missed" | "answered" | "busy" | "over"; shared?: string[]; ring?: string };
/** Starts ringing the other people in the room, or stops it. Returns the ring's id, so a late "missed" cannot end a newer ring. Best effort. */
export async function ringRoom(client: MatrixClient, roomId: string, ring: Ring = {}): Promise<string> {
  const accessToken = client.getAccessToken();
  const id = ring.ring ?? crypto.randomUUID();
  if (!accessToken) return id;
  await fetch(new URL("/_push/v1/ring", client.getHomeserverUrl()), {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ roomId, ...ring, ...(ring.state && ring.state !== "missed" ? {} : { ring: id }) }),
  }).catch(() => {});
  return id;
}
