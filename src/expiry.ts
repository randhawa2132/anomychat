// Remembers this account's disappearing messages until they are deleted from the server.
import { storageKey } from "./events.ts";

export type PendingExpiry = { roomId: string; eventId: string; at: number };
const maxPending = 2000;
const pendingKey = (userId: string) => `${storageKey("pending-expiry-v1")}:${userId}`;

let loaded: { userId: string; items: PendingExpiry[] } | null = null;

function read(userId: string): PendingExpiry[] {
  if (loaded?.userId !== userId) loaded = { userId, items: readSaved(userId) };
  return loaded.items;
}

function readSaved(userId: string): PendingExpiry[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(pendingKey(userId)) || "[]");
    return Array.isArray(saved) ? saved.filter((item) => typeof item?.roomId === "string" && typeof item.eventId === "string" && typeof item.at === "number") : [];
  } catch { return []; }
}

function write(userId: string, items: PendingExpiry[]): void {
  loaded = { userId, items: items.slice(-maxPending) };
  try { localStorage.setItem(pendingKey(userId), JSON.stringify(loaded.items)); }
  catch { /* Storage is full: loaded messages are still deleted on time. */ }
}

export function addPending(userId: string, item: PendingExpiry): void {
  const items = read(userId);
  if (!items.some((other) => other.eventId === item.eventId)) write(userId, [...items, item]);
}

export function dropPending(userId: string, eventId: string): void {
  write(userId, read(userId).filter((item) => item.eventId !== eventId));
}

export function duePending(userId: string, now = Date.now()): PendingExpiry[] {
  return read(userId).filter((item) => item.at <= now);
}
