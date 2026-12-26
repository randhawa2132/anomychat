// Messages that came or went through nearby phones, kept on this device until the chat has them.
import type { EmergencyMessage } from "./emergency.ts";
import { storageKey } from "./events.ts";

/** Without `text` only the id is remembered, so a repeat is not shown again. `packet` is kept for this account's own messages, to offer them to phones met later. `ttl` is how long the message may stay, and `txn` the try that got no answer. */
export type NearbyItem = { id: string; roomId: string; sender: string; at: number; text?: string; packet?: string; ttl?: number; retry?: boolean; txn?: string };
const maxItems = 500;
// Packets are refused after a day, so their ids can be forgotten a little later.
const forgetAfterMs = 25 * 60 * 60_000;
const savedKey = (userId: string) => `${storageKey("nearby-log-v1")}:${userId}`;

let owner = "";
let items: NearbyItem[] = [];

export function loadNearbyLog(userId: string): string[] {
  owner = userId;
  items = [];
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(savedKey(userId)) || "[]");
    if (Array.isArray(stored)) items = stored.filter((item) => typeof item?.id === "string" && typeof item.roomId === "string" && typeof item.sender === "string" && typeof item.at === "number");
  } catch { /* An unreadable list starts empty. */ }
  return items.map((item) => item.id);
}

export function forgetNearbyLog(): void {
  if (owner) localStorage.removeItem(savedKey(owner));
  owner = "";
  items = [];
}

const expired = (item: NearbyItem, now: number) => Boolean(item.ttl && item.at + item.ttl <= now);

function save(now = Date.now()): void {
  for (const item of items) if (expired(item, now)) { delete item.text; delete item.packet; }
  items = items.filter((item) => item.text || item.at > now - forgetAfterMs);
  // Remembered ids go first, then the oldest messages. Own messages that still have to be sent stay.
  const worth = (item: NearbyItem) => item.packet ? 2 : item.text ? 1 : 0;
  if (items.length > maxItems) items = items.sort((a, b) => worth(a) - worth(b) || a.at - b.at).slice(Math.min(items.length - maxItems, items.filter((item) => !item.packet).length));
  try { if (owner) localStorage.setItem(savedKey(owner), JSON.stringify(items)); }
  catch { /* Storage is full: the messages stay until the app closes. */ }
}

/** False when this device already had the message. */
export function addNearby(message: EmergencyMessage, packet?: string, txn?: string): boolean {
  if (items.some((item) => item.id === message.id)) return false;
  items.push({ ...message, ...(packet ? { packet } : {}), ...(txn ? { txn } : {}) });
  save();
  return true;
}

export function nearbyIn(roomId: string, now = Date.now()): NearbyItem[] {
  return items.filter((item) => item.roomId === roomId && item.text && !expired(item, now)).sort((a, b) => a.at - b.at);
}

/** Removes messages whose time is up. Returns true when there were any. */
export function sweepNearby(now = Date.now()): boolean {
  if (!items.some((item) => item.text && expired(item, now))) return false;
  save(now);
  return true;
}

export const isTwin = (nearbyAt: number, ts: number): boolean => nearbyAt >= ts - 5000 && nearbyAt - ts < 2 * 60_000;
/** The same message can also reach the chat by itself, when only the server's answer was lost. */
export function nearbyTwin(roomId: string, sender: string, text: unknown, ts: number): string | undefined {
  return items.find((item) => item.retry && item.roomId === roomId && item.sender === sender && item.text === text && isTwin(item.at, ts))?.id;
}

/** This account's own messages that the chat does not have yet. */
export function nearbyWaiting(userId: string, now = Date.now()): NearbyItem[] {
  return items.filter((item) => item.sender === userId && item.text && !expired(item, now));
}

/** The chat now has the message, so the local copy goes. Only its sender can say so. Returns true when a shown message was removed. */
export function finishNearby(id: string, roomId: string, sender: string, now = Date.now()): boolean {
  if (!/^[0-9a-f]{32}$/.test(id)) return false;
  const item = items.find((other) => other.id === id);
  if (item && (!item.text || item.sender !== sender || item.roomId !== roomId)) return false;
  if (item) { delete item.text; delete item.packet; }
  else items.push({ id, roomId, sender, at: now });
  save(now);
  return Boolean(item);
}
