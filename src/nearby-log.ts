// Messages that came or went through nearby phones, kept on this device until the chat has them.
import type { EmergencyMessage } from "./emergency.ts";
import { storageKey } from "./events.ts";

/** Without `text` only the id is remembered, so a repeat is not shown again. `packet` is kept for this account's own messages, to offer them to phones met later. */
export type NearbyItem = { id: string; roomId: string; sender: string; at: number; text?: string; packet?: string };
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

function save(now = Date.now()): void {
  items = items.filter((item) => item.text || item.at > now - forgetAfterMs);
  // Remembered ids go first, then the oldest messages.
  if (items.length > maxItems) items = items.sort((a, b) => Number(Boolean(a.text)) - Number(Boolean(b.text)) || a.at - b.at).slice(items.length - maxItems);
  try { if (owner) localStorage.setItem(savedKey(owner), JSON.stringify(items)); }
  catch { /* Storage is full: the messages stay until the app closes. */ }
}

/** False when this device already had the message. */
export function addNearby(message: EmergencyMessage, packet?: string): boolean {
  if (items.some((item) => item.id === message.id)) return false;
  items.push({ ...message, ...(packet ? { packet } : {}) });
  save();
  return true;
}

export function nearbyIn(roomId: string): NearbyItem[] {
  return items.filter((item) => item.roomId === roomId && item.text).sort((a, b) => a.at - b.at);
}

/** This account's own messages that the chat does not have yet. */
export function nearbyWaiting(userId: string): NearbyItem[] {
  return items.filter((item) => item.sender === userId && item.text);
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
