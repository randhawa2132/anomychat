import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import type { MatrixClient } from "matrix-js-sdk";

const appId = "org.anomychat.android";
const keyName = (userId: string) => `anomychat-android-push-v1:${userId}`;

function endpoint(client: MatrixClient, path: string): string {
  return new URL(path, client.getHomeserverUrl()).toString();
}

export function nativePushAvailable(): boolean {
  return Capacitor.getPlatform() === "android";
}

const aliasKeyName = (userId: string) => `anomychat-android-push-alias-v1:${userId}`;
const optOutKey = (userId: string) => `anomychat-android-push-off-v1:${userId}`;

/** Remembers that the user turned Android alerts off, so sign-in doesn't turn them back on. */
export function setNativePushOptOut(userId: string, off: boolean): void {
  if (off) localStorage.setItem(optOutKey(userId), "1");
  else localStorage.removeItem(optOutKey(userId));
}

/** MainActivity adds the "calls" channel only when the APK includes Firebase. Unknown before Android 8. */
async function firebaseIncluded(): Promise<boolean | null> {
  try { return (await PushNotifications.listChannels()).channels.some((channel) => channel.id === "calls"); }
  catch { return null; }
}

/** Turns Android alerts on at sign-in and refreshes the device token on each start. */
export async function startNativePush(client: MatrixClient, userId: string, appName: string): Promise<void> {
  if (!nativePushAvailable() || localStorage.getItem(optOutKey(userId))) return;
  if (!nativePushEnabled(userId) && await firebaseIncluded() !== true) return;
  await enableNativePush(client, userId, appName);
}

export function nativePushEnabled(userId: string): boolean {
  return !!localStorage.getItem(keyName(userId));
}

async function pushJson<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || `Push gateway returned HTTP ${response.status}`);
  return data;
}

export async function enableNativePush(client: MatrixClient, userId: string, appName: string): Promise<void> {
  if (!nativePushAvailable()) throw new Error("Android push is unavailable on this device.");
  const accessToken = client.getAccessToken();
  if (!accessToken) throw new Error("Sign in before enabling alerts.");
  // Registering without Firebase crashes the app.
  if (await firebaseIncluded() === false) throw new Error("This app build has no Firebase setup, so background alerts are unavailable.");
  const permission = await PushNotifications.requestPermissions();
  if (permission.receive !== "granted") throw new Error("Allow notifications in Android settings to enable alerts.");

  let resolveToken!: (value: string) => void;
  let rejectToken!: (error: Error) => void;
  const registration = new Promise<string>((resolve, reject) => { resolveToken = resolve; rejectToken = reject; });
  const successListener = await PushNotifications.addListener("registration", (token) => resolveToken(token.value));
  const errorListener = await PushNotifications.addListener("registrationError", (error) => rejectToken(new Error(error.error)));
  const timer = window.setTimeout(() => rejectToken(new Error("Android push registration timed out.")), 15000);
  let registrationToken: string;
  try {
    await PushNotifications.register();
    registrationToken = await registration;
  } finally {
    clearTimeout(timer);
    await successListener.remove();
    await errorListener.remove();
  }
  const response = await fetch(endpoint(client, "/_push/v1/native-subscriptions"), {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ registrationToken }),
  });
  const { pushKey, token, gatewayUrl } = await pushJson<{ pushKey: string; token: string; gatewayUrl: string }>(response);
  try {
    await client.setPusher({ app_id: appId, app_display_name: appName, device_display_name: "Android", kind: "http", lang: navigator.language || "en", pushkey: pushKey, append: true, data: { format: "event_id_only", url: gatewayUrl, gateway_token: token } } as Parameters<MatrixClient["setPusher"]>[0]);
  } catch (error) {
    // A registration that already worked is kept.
    if (pushKey !== localStorage.getItem(keyName(userId))) await fetch(endpoint(client, `/_push/v1/subscriptions/${encodeURIComponent(pushKey)}`), { method: "DELETE", headers: { Authorization: `Bearer ${accessToken}` } }).catch(() => {});
    throw error;
  }
  const previousPushKey = localStorage.getItem(keyName(userId));
  localStorage.setItem(keyName(userId), pushKey);
  localStorage.setItem(aliasKeyName(userId), token);
  if (previousPushKey && previousPushKey !== pushKey) {
    await client.removePusher(previousPushKey, appId).catch(() => {});
    await fetch(endpoint(client, `/_push/v1/subscriptions/${encodeURIComponent(previousPushKey)}`), { method: "DELETE", headers: { Authorization: `Bearer ${accessToken}` } }).catch(() => {});
  }
}

export async function disableNativePush(client: MatrixClient, userId: string): Promise<void> {
  const pushKey = localStorage.getItem(keyName(userId));
  if (!pushKey) return;
  const accessToken = client.getAccessToken();
  await client.removePusher(pushKey, appId);
  const response = await fetch(endpoint(client, `/_push/v1/subscriptions/${encodeURIComponent(pushKey)}`), { method: "DELETE", headers: { Authorization: `Bearer ${accessToken}` } });
  if (!response.ok && response.status !== 404) throw new Error("Could not remove Android push subscription.");
  localStorage.removeItem(keyName(userId));
  localStorage.removeItem(aliasKeyName(userId));
}

export async function sendNativePushTest(client: MatrixClient, userId: string): Promise<void> {
  const pushKey = localStorage.getItem(keyName(userId));
  const accessToken = client.getAccessToken();
  if (!pushKey || !accessToken) throw new Error("Enable Android background alerts first.");
  await pushJson(await fetch(endpoint(client, "/_push/v1/test"), { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ pushKey }) }));
}

type AlertAction = { action: "open" | "answer" | "decline"; room: string; at?: number };
const Alerts = registerPlugin<{
  setRooms(options: { rooms: Record<string, string>; server: string; pushKey: string; token: string }): Promise<void>;
  clear(): Promise<void>;
  stopRinging(options: { always: boolean }): Promise<{ stopped: boolean }>;
  callOnly(): Promise<{ on: boolean }>;
  callWindow(options: { open: boolean }): Promise<void>;
  openChats(): Promise<void>;
  setCall(options: { active: boolean; name?: string; video?: boolean; held?: boolean; since?: number }): Promise<void>;
  fullScreenAllowed(): Promise<{ allowed: boolean }>;
  openFullScreenSettings(): Promise<void>;
  addListener(event: "action", listener: (action: AlertAction) => void): Promise<PluginListenerHandle>;
}>("Alerts");

/** The alias the gateway uses for a room on this device. */
async function roomAlias(token: string, roomId: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(token), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(roomId)));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").slice(0, 22);
}

export async function roomForAlias(userId: string, roomIds: string[], alias: string): Promise<string | null> {
  const token = localStorage.getItem(aliasKeyName(userId));
  if (!token) return null;
  for (const roomId of roomIds) if (await roomAlias(token, roomId) === alias) return roomId;
  return null;
}

let savedRooms = "";
let namesCleared = 0;
/** Gives the phone room names to show in alerts. They stay in this app's private storage. */
export async function saveAlertNames(userId: string, server: string, rooms: { id: string; name: string }[]): Promise<void> {
  const token = nativePushAvailable() && localStorage.getItem(aliasKeyName(userId));
  if (!token) return;
  const next = JSON.stringify([token, rooms]);
  if (next === savedRooms) return;
  const names: Record<string, string> = {};
  const clearedBefore = namesCleared;
  for (const { id, name } of rooms) names[await roomAlias(token, id)] = name;
  // Signing out meanwhile must not bring the names back.
  if (clearedBefore !== namesCleared) return;
  await Alerts.setRooms({ rooms: names, server: new URL(server).origin, pushKey: localStorage.getItem(keyName(userId)) ?? "", token });
  savedRooms = next;
}

/** Forgets names and alerts at sign-out. A revoked session also drops its push address. */
export async function clearNativeAlerts(revokedUserId?: string): Promise<void> {
  if (!nativePushAvailable()) return;
  savedRooms = "";
  namesCleared++;
  await Alerts.clear();
  if (!revokedUserId || !nativePushEnabled(revokedUserId)) return;
  localStorage.removeItem(keyName(revokedUserId));
  localStorage.removeItem(aliasKeyName(revokedUserId));
  await PushNotifications.unregister();
}

export function stopNativeRinging(): void {
  if (nativePushAvailable()) void Alerts.stopRinging({ always: true }).catch(() => {});
}

/** Whether the app may ring now: not while the phone's own ringing screen is in front. */
export async function takeOverRinging(): Promise<boolean> {
  return !nativePushAvailable() || Alerts.stopRinging({ always: false }).then(({ stopped }) => stopped, () => true);
}

let callOnly = false;
/** A call answered without unlocking: Android shows this app only while nothing but the call is visible. */
export function onCallOnly(handle: (on: boolean) => void): void {
  if (!nativePushAvailable()) return;
  const set = (on: boolean) => { callOnly = on; document.documentElement.classList.toggle("call-only", on); handle(on); };
  window.addEventListener("anomychat-call-only", (event) => set((event as Event & { on?: boolean }).on === true));
  void Alerts.callOnly().then(({ on }) => { if (on) set(true); }, () => {});
}

export const isCallOnly = (): boolean => callOnly;
export const showCallOnly = (open: boolean): void => void Alerts.callWindow({ open }).catch(() => {});
export const unlockChats = (): void => void Alerts.openChats().catch(() => {});

let shownCall = "";
/** Keeps the microphone working in the background and shows the call in the phone's notifications. */
export function showNativeCall(call: { name: string; video: boolean; held: boolean; since: number } | null): void {
  const next = JSON.stringify(call);
  if (!nativePushAvailable() || next === shownCall) return;
  shownCall = next;
  void Alerts.setCall(call ? { active: true, ...call } : { active: false }).catch(() => {});
}

/** Android 14 and later can withhold the full-screen call display. */
export async function fullScreenCallsBlocked(): Promise<boolean> {
  return nativePushAvailable() && !(await Alerts.fullScreenAllowed()).allowed;
}

export async function openFullScreenSettings(): Promise<void> {
  await Alerts.openFullScreenSettings();
}

/** Calls back when an Android alert is opened, answered or declined. */
export function onNativeAlertAction(handle: (action: AlertAction) => void): void {
  if (nativePushAvailable()) void Alerts.addListener("action", handle);
}
