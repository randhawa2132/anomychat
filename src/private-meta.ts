// Encrypted room names, topics and display names.
// The server only ever sees them inside encrypted events.
import type { MatrixClient, MatrixEvent, Room } from "matrix-js-sdk";
import { key, localName, storageKey } from "./events.ts";

export const roomMetaType = key("room_meta");
const roomMetaName = "room_meta";

type RoomMeta = { name?: string; topic?: string; ts: number };
type PersonName = { name: string; ts: number };
type Cache = { rooms: Record<string, RoomMeta>; people: Record<string, PersonName> };

let owner: string | null = null;
let cache: Cache = { rooms: {}, people: {} };
const cacheKey = (userId: string) => `${storageKey("private-meta-v1")}:${userId}`;

export function loadPrivateMeta(userId: string): void {
  owner = userId;
  try {
    const parsed = JSON.parse(localStorage.getItem(cacheKey(userId)) || "null") as Cache | null;
    cache = parsed && typeof parsed === "object" && parsed.rooms && parsed.people ? parsed : { rooms: {}, people: {} };
  } catch { cache = { rooms: {}, people: {} }; }
}

export function clearPrivateMeta(): void {
  owner = null;
  cache = { rooms: {}, people: {} };
}

function save(): void {
  if (owner) localStorage.setItem(cacheKey(owner), JSON.stringify(cache));
}

const text = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value.trim() && !/[\r\n]/.test(value) ? value.trim().slice(0, max) : undefined;

/** Takes the details out of a decrypted room_meta event. Returns true when something changed. */
export function absorbPrivateMeta(event: MatrixEvent): boolean {
  if (localName(event.getType()) !== roomMetaName || event.isDecryptionFailure() || event.isRedacted()) return false;
  const roomId = event.getRoomId();
  const ts = event.getTs();
  if (!roomId) return false;
  const content = event.getContent() as { name?: unknown; topic?: unknown; members?: unknown };
  let changed = false;
  const current = cache.rooms[roomId];
  if (!current || current.ts < ts) {
    cache.rooms[roomId] = { name: text(content.name, 120), topic: text(content.topic, 300), ts };
    changed = true;
  }
  if (content.members && typeof content.members === "object") {
    for (const [userId, value] of Object.entries(content.members as Record<string, unknown>)) {
      const name = text(value, 80);
      if (!name || !userId.startsWith("@")) continue;
      // Newest wins, but only the person themselves may change a name we already know.
      const known = cache.people[userId];
      if (!known || (known.ts < ts && event.getSender() === userId)) { cache.people[userId] = { name, ts }; changed = true; }
    }
  }
  if (changed) save();
  return changed;
}

export function privateRoomName(roomId: string): string | undefined {
  return cache.rooms[roomId]?.name;
}

export function privateTopic(roomId: string): string | undefined {
  return cache.rooms[roomId]?.topic;
}

export function privatePersonName(userId: string): string | undefined {
  return cache.people[userId]?.name;
}

/** Encrypted name, else plaintext name, else the other person's name in a 1:1 chat. */
export function roomTitle(room: Room, ownId: string | undefined): string {
  const secret = privateRoomName(room.roomId);
  if (secret) return secret;
  const plain = room.currentState.getStateEvents("m.room.name", "")?.getContent()?.name;
  if (typeof plain === "string" && plain.trim()) return plain;
  const others = room.getJoinedMembers().filter((member) => member.userId !== ownId);
  if (others.length === 1) return privatePersonName(others[0].userId) || others[0].name || others[0].userId;
  return room.name;
}

function knownMemberNames(room: Room): Record<string, string> {
  const names: Record<string, string> = {};
  for (const member of room.getJoinedMembers()) {
    const name = privatePersonName(member.userId);
    if (name) names[member.userId] = name;
  }
  return names;
}

/** Sends the room's details encrypted; anything left out keeps its current value. */
export async function sendRoomMeta(client: MatrixClient, room: Room, update: { name?: string; topic?: string; ownName?: string } = {}): Promise<void> {
  const ownId = client.getUserId();
  const members = knownMemberNames(room);
  const ownName = update.ownName ?? (ownId ? privatePersonName(ownId) : undefined);
  if (ownId && ownName) members[ownId] = ownName;
  const name = update.name ?? privateRoomName(room.roomId);
  const topic = update.topic ?? privateTopic(room.roomId);
  await client.sendEvent(room.roomId, roomMetaType as never, { ...(name ? { name } : {}), ...(topic ? { topic } : {}), members } as never);
}

/** Announces this account's display name, encrypted, in every joined encrypted room. */
export async function sendOwnName(client: MatrixClient, name: string): Promise<void> {
  const ownId = client.getUserId();
  if (!ownId) return;
  cache.people[ownId] = { name, ts: Date.now() };
  save();
  for (const room of client.getRooms()) {
    if (room.getMyMembership() !== "join" || !room.hasEncryptionStateEvent()) continue;
    await sendRoomMeta(client, room, { ownName: name }).catch(() => {});
  }
}

/** One-time move of plaintext room names, topics and own display name to encrypted ones. */
export async function migratePlaintextMeta(client: MatrixClient): Promise<void> {
  const ownId = client.getUserId();
  if (!ownId) return;
  for (const room of client.getRooms()) {
    if (room.getMyMembership() !== "join" || !room.hasEncryptionStateEvent()) continue;
    const plainName = room.currentState.getStateEvents("m.room.name", "")?.getContent()?.name;
    const plainTopic = room.currentState.getStateEvents("m.room.topic", "")?.getContent()?.topic;
    const hasName = typeof plainName === "string" && plainName.trim() !== "";
    const hasTopic = typeof plainTopic === "string" && plainTopic.trim() !== "";
    if (!hasName && !hasTopic) continue;
    const state = room.currentState;
    if ((hasName && !state.maySendStateEvent("m.room.name", ownId)) || (hasTopic && !state.maySendStateEvent("m.room.topic", ownId))) continue;
    try {
      await sendRoomMeta(client, room, { name: hasName ? plainName : undefined, topic: hasTopic ? plainTopic : undefined });
      if (!privateRoomName(room.roomId) && hasName) cache.rooms[room.roomId] = { name: plainName, topic: hasTopic ? plainTopic : undefined, ts: Date.now() };
      save();
      if (hasName) await client.setRoomName(room.roomId, "");
      if (hasTopic) await client.setRoomTopic(room.roomId, "");
    } catch { /* Tried again on the next start. */ }
  }
  const profile = await client.getProfileInfo(ownId).catch(() => null);
  const plainOwn = profile?.displayname;
  if (plainOwn && plainOwn !== ownId && plainOwn.replace(/^@/, "") !== ownId.slice(1).split(":")[0]) {
    try {
      await sendOwnName(client, plainOwn);
      await client.setDisplayName("");
    } catch { /* Tried again on the next start. */ }
  }
}

/** Newcomers can't read old messages, so one member (highest power, then lowest ID) re-sends the details. */
export function welcomeNewMember(client: MatrixClient, room: Room, joinedUserId: string): void {
  const ownId = client.getUserId();
  if (!ownId || joinedUserId === ownId || !room.hasEncryptionStateEvent()) return;
  const candidates = room.getJoinedMembers().filter((member) => member.userId !== joinedUserId)
    .sort((a, b) => b.powerLevel - a.powerLevel || a.userId.localeCompare(b.userId));
  if (candidates[0]?.userId !== ownId) return;
  if (!privateRoomName(room.roomId) && !privateTopic(room.roomId) && Object.keys(knownMemberNames(room)).length === 0) return;
  // Wait for the newcomer's device keys.
  setTimeout(() => void sendRoomMeta(client, room).catch(() => {}), 4000);
}
