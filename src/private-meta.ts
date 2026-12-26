// Encrypted room names, topics and display names.
// The server only ever sees them inside encrypted events.
import type { MatrixClient, MatrixEvent, Room } from "matrix-js-sdk";
import { bothKeys, key, localName, storageKey } from "./events.ts";
import { requireKnownIdentities } from "./identity.ts";
import type { Ref } from "./refs.ts";

export const roomMetaType = key("room_meta");
const roomMetaName = "room_meta";
const maxEntries = 1000;
const maxClockSkewMs = 60 * 60 * 1000;

/** `ref` is the message it came from. */
type Named = { value: string; ts: number; ref?: Ref };
/** `asked` is when this device last asked the group's admins for the name. */
type RoomMeta = { name?: Named; topic?: Named; asked?: number };
export type Cache = { rooms: Record<string, RoomMeta>; people: Record<string, Named> };

let owner: string | null = null;
let cache: Cache = { rooms: {}, people: {} };
const cacheKey = (userId: string) => `${storageKey("private-meta-v2")}:${userId}`;
const oldCacheKey = (userId: string) => `${storageKey("private-meta-v1")}:${userId}`;
const migratedKey = (userId: string) => `${storageKey("private-meta-migrated-v1")}:${userId}`;

const text = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value.trim() && !/[\p{Cc}\p{Cf}]/u.test(value.replace(/\u200d/g, "")) ? value.trim().slice(0, max) : undefined;

function named(value: unknown, ts: unknown, max: number): Named | undefined {
  const clean = text(value, max);
  return clean ? { value: clean, ts: Math.min(Number(ts) || 0, Date.now()) } : undefined;
}

/** Reads the first cache format: plain strings with one shared timestamp. */
function readOldCache(raw: string | null): Cache {
  const result: Cache = { rooms: {}, people: {} };
  const old = JSON.parse(raw || "null") as { rooms?: Record<string, { name?: unknown; topic?: unknown; ts?: unknown }>; people?: Record<string, { name?: unknown; ts?: unknown }> } | null;
  for (const [id, item] of Object.entries(old?.rooms || {})) result.rooms[id] = { name: named(item?.name, item?.ts, 120), topic: named(item?.topic, item?.ts, 300) };
  for (const [id, item] of Object.entries(old?.people || {})) {
    const name = named(item?.name, item?.ts, 80);
    if (name) result.people[id] = name;
  }
  return result;
}

export function loadPrivateMeta(userId: string): void {
  owner = userId;
  cache = { rooms: {}, people: {} };
  try {
    const saved = JSON.parse(localStorage.getItem(cacheKey(userId)) || "null") as Cache | null;
    if (saved?.rooms && saved.people) cache = saved;
    else {
      cache = readOldCache(localStorage.getItem(oldCacheKey(userId)));
      if (save()) localStorage.removeItem(oldCacheKey(userId));
    }
  } catch { /* An unreadable cache is rebuilt from the rooms. */ }
}

export function clearPrivateMeta(): void {
  owner = null;
  cache = { rooms: {}, people: {} };
}

function trim(entries: Record<string, unknown>, time: (id: string) => number): void {
  const ids = Object.keys(entries);
  if (ids.length <= maxEntries) return;
  for (const id of ids.sort((a, b) => time(a) - time(b)).slice(0, ids.length - maxEntries)) delete entries[id];
}

function save(): boolean {
  if (!owner) return false;
  trim(cache.people, (id) => cache.people[id].ts);
  trim(cache.rooms, (id) => Math.max(cache.rooms[id].name?.ts ?? 0, cache.rooms[id].topic?.ts ?? 0));
  try { localStorage.setItem(cacheKey(owner), JSON.stringify(cache)); return true; }
  catch { return false; /* Storage is full: the names still work until the app closes. */ }
}

/** Takes the details out of a decrypted room_meta event. Returns true when something changed. */
export function absorbPrivateMeta(event: MatrixEvent, room: Room | null | undefined): boolean {
  if (localName(event.getType()) !== roomMetaName || !event.isEncrypted() || event.isDecryptionFailure() || event.isRedacted()) return false;
  const roomId = event.getRoomId();
  const sender = event.getSender();
  const ts = event.getTs();
  // A date far in the future would win over every later change.
  if (!roomId || !sender || room?.roomId !== roomId || ts > Date.now() + maxClockSkewMs) return false;
  const content = event.getOriginalContent() as { name?: unknown; topic?: unknown; members?: Record<string, unknown> };
  let changed = false;
  let located = false;
  const eventId = event.getId() ?? "";
  const ref: Ref | undefined = eventId.startsWith("$") ? [roomId, eventId] : undefined;
  // Entries saved by older versions, or before sending, do not know their message yet.
  const locate = (entry: Named | undefined, value: string | undefined) => { if (ref && entry && !entry.ref && entry.value === value) { entry.ref = ref; located = true; } };
  for (const [field, stateType, max] of [["name", "m.room.name", 120], ["topic", "m.room.topic", 300]] as const) {
    // An empty description means it was removed.
    const value = field === "topic" && content.topic === "" ? "" : text(content[field], max);
    if (value === undefined || !room.currentState.maySendStateEvent(stateType, sender)) continue;
    locate(cache.rooms[roomId]?.[field], value);
    if ((cache.rooms[roomId]?.[field]?.ts ?? -1) >= ts) continue;
    cache.rooms[roomId] = { ...cache.rooms[roomId], [field]: { value, ts, ref } };
    changed = true;
  }
  // People can only name themselves.
  const members = content.members;
  const ownName = members && typeof members === "object" && Object.hasOwn(members, sender) ? text(members[sender], 80) : undefined;
  locate(cache.people[sender], ownName);
  if (ownName && (cache.people[sender]?.ts ?? -1) < ts) {
    cache.people[sender] = { value: ownName, ts, ref };
    changed = true;
  }
  if (changed || located) save();
  return changed;
}

export function metaRefs(): Ref[] {
  return [...Object.values(cache.rooms).flatMap((room) => [room.name, room.topic]), ...Object.values(cache.people)].flatMap((entry) => entry?.ref ? [entry.ref] : []);
}

export function ownNameSaved(): "none" | "unsent" | "sent" {
  const entry = owner ? cache.people[owner] : undefined;
  return !entry ? "none" : entry.ref ? "sent" : "unsent";
}

const newer = (theirs: Named, mine: Named | undefined) => !mine || theirs.ts > mine.ts || theirs.ts === mine.ts && theirs.value > mine.value;
function shared(entry: unknown, max: number, mayBeEmpty = false): Named | undefined {
  const item = entry as Partial<Named> | null | undefined;
  const value = mayBeEmpty && item?.value === "" ? "" : text(item?.value, max);
  const ts = Number(item?.ts);
  if (value === undefined || !(ts >= 0) || ts > Date.now() + maxClockSkewMs) return undefined;
  const ref = item?.ref;
  return { value, ts, ...(Array.isArray(ref) && typeof ref[0] === "string" && typeof ref[1] === "string" ? { ref: [ref[0], ref[1]] as Ref } : {}) };
}

/** What this device knows, for the account's other devices: newest entries first, in a fixed order. */
export function exportMeta(maxRooms = 300, maxPeople = 500): Cache {
  const newest = <T>(entries: Record<string, T>, time: (item: T) => number, max: number) =>
    Object.entries(entries).sort(([a, x], [b, y]) => time(y) - time(x) || (a < b ? -1 : 1)).slice(0, max);
  const rooms = newest(cache.rooms, (room) => Math.max(room.name?.ts ?? -1, room.topic?.ts ?? -1), maxRooms).filter(([, room]) => room.name || room.topic)
    .map(([id, room]) => [id, { ...(room.name ? { name: room.name } : {}), ...(room.topic ? { topic: room.topic } : {}) }]);
  return { rooms: Object.fromEntries(rooms), people: Object.fromEntries(newest(cache.people, (person) => person.ts, maxPeople)) };
}

/** Takes names another device of this account already read. Returns true when something changed. */
export function mergeMeta(data: unknown): boolean {
  const other = data as Partial<Cache> | null | undefined;
  let changed = false;
  for (const [id, room] of Object.entries(other?.rooms && typeof other.rooms === "object" ? other.rooms : {})) {
    if (!id.startsWith("!")) continue;
    for (const [field, max] of [["name", 120], ["topic", 300]] as const) {
      const entry = shared(room?.[field], max, field === "topic");
      if (!entry || !newer(entry, cache.rooms[id]?.[field])) continue;
      cache.rooms[id] = { ...cache.rooms[id], [field]: entry };
      changed = true;
    }
  }
  for (const [id, person] of Object.entries(other?.people && typeof other.people === "object" ? other.people : {})) {
    const entry = id.startsWith("@") ? shared(person, 80) : undefined;
    if (!entry || !newer(entry, cache.people[id])) continue;
    cache.people[id] = entry;
    changed = true;
  }
  if (changed) save();
  return changed;
}

export function privateRoomName(roomId: string): string | undefined {
  return cache.rooms[roomId]?.name?.value;
}

export function privateTopic(roomId: string): string | undefined {
  return cache.rooms[roomId]?.topic?.value || undefined;
}

export function privatePersonName(userId: string): string | undefined {
  return cache.people[userId]?.value;
}

/** Readable room state that says what kind of room this is, such as "group". It never holds the name. */
export const roomKindType = key("room");
export function roomKind(room: Room): string | undefined {
  for (const type of bothKeys("room")) {
    const kind = room.currentState.getStateEvents(type, "")?.getContent()?.kind;
    if (typeof kind === "string" && kind) return kind;
  }
  return undefined;
}

function plainName(room: Room): string | undefined {
  const plain = room.currentState.getStateEvents("m.room.name", "")?.getContent()?.name;
  return typeof plain === "string" && plain.trim() ? plain : undefined;
}

const others = (room: Room, ownId: string | undefined) => room.getMembers().filter((member) => ["join", "invite"].includes(member.membership ?? "") && member.userId !== ownId);

/** A group has a name or a group mark, or more than two people. Anything else is a chat with one person. */
export function isGroup(room: Room, ownId: string | undefined): boolean {
  return Boolean(roomKind(room) || privateRoomName(room.roomId) || plainName(room)) || others(room, ownId).length > 1;
}

/** True for a group whose name exists but has not reached this device. */
export function nameMissing(room: Room): boolean {
  return Boolean(roomKind(room)) && !privateRoomName(room.roomId) && !plainName(room);
}

/** Encrypted name, else plaintext name, else "Group" for a group, else the other person in a 1:1 chat. */
export function roomTitle(room: Room, ownId: string | undefined): string {
  const name = privateRoomName(room.roomId) || plainName(room);
  if (name) return name;
  // A group is never shown as one of its members, also while its name cannot be read.
  if (roomKind(room)) return "Group";
  const people = others(room, ownId);
  if (people.length === 1) return privatePersonName(people[0].userId) || people[0].name || people[0].userId;
  return room.name;
}

/** Waits until this client knows a new room is encrypted, so nothing is sent readable. */
export async function waitForEncryptedRoom(client: MatrixClient, roomId: string, timeoutMs = 15_000): Promise<Room> {
  for (const end = Date.now() + timeoutMs; Date.now() < end;) {
    const room = client.getRoom(roomId);
    if (room?.hasEncryptionStateEvent()) return room;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("The new room is not ready yet.");
}

/** Sends the room's details and this account's own name, encrypted. */
export async function sendRoomMeta(client: MatrixClient, room: Room, update: { name?: string; topic?: string } = {}): Promise<void> {
  if (!room.hasEncryptionStateEvent()) throw new Error("This room is not encrypted.");
  const ownId = client.getUserId();
  if (!ownId) return;
  const may = (type: string) => room.currentState.maySendStateEvent(type, ownId);
  const name = may("m.room.name") ? update.name ?? privateRoomName(room.roomId) : undefined;
  const topic = may("m.room.topic") ? update.topic ?? cache.rooms[room.roomId]?.topic?.value : undefined;
  const ownName = privatePersonName(ownId);
  if (!name && topic === undefined && !ownName) return;
  // Says which detail is new, so the chat can show "changed the group name" once and not for every repeat.
  const before = cache.rooms[room.roomId];
  const changed = [...(name && update.name && before?.name && before.name.value !== name ? ["name"] : []), ...(topic !== undefined && update.topic !== undefined && (before?.topic?.value ?? "") !== topic ? ["topic"] : [])];
  await requireKnownIdentities(client, room);
  const { event_id } = await client.sendEvent(room.roomId, roomMetaType as never, { ...(name ? { name } : {}), ...(topic !== undefined ? { topic } : {}), ...(changed.length ? { changed } : {}), members: ownName ? { [ownId]: ownName } : {} } as never);
  // This device does not have to read its own message back to show the name.
  if (update.name) keepRoomName(room.roomId, update.name);
  const newTopic = update.topic === "" ? "" : text(update.topic, 300);
  if (newTopic !== undefined && topic === newTopic) { cache.rooms[room.roomId] = { ...cache.rooms[room.roomId], topic: { value: newTopic, ts: Date.now(), ref: [room.roomId, event_id] } }; save(); }
  const kept = cache.rooms[room.roomId]?.name;
  if (kept && !kept.ref && kept.value === name) { kept.ref = [room.roomId, event_id]; save(); }
}

/** Shows a room name here at once, before it is sent. */
export function keepRoomName(roomId: string, name: string): void {
  const value = text(name, 120);
  if (!value || cache.rooms[roomId]?.name?.value === value) return;
  cache.rooms[roomId] = { ...cache.rooms[roomId], name: { value, ts: Date.now() } };
  save();
}

/** Rooms whose name could not be sent yet. */
export function unsentRoomNames(): string[] {
  return Object.keys(cache.rooms).filter((id) => cache.rooms[id].name && !cache.rooms[id].name!.ref);
}

/** Announces this account's display name, encrypted, in every joined encrypted room. */
export async function sendOwnName(client: MatrixClient, name: string): Promise<boolean> {
  const ownId = client.getUserId();
  const value = text(name, 80);
  if (!ownId || !value) return false;
  cache.people[ownId] = { value, ts: Date.now() };
  save();
  let sent = false;
  for (const room of client.getRooms()) {
    if (room.getMyMembership() !== "join" || !room.hasEncryptionStateEvent() || !room.maySendMessage()) continue;
    await sendRoomMeta(client, room).then(() => { sent = true; }, () => {});
  }
  return sent;
}

/** New sign-ins never migrate: by then a readable name could be the server's own. */
export function skipMetaMigration(userId: string): void {
  localStorage.setItem(migratedKey(userId), "1");
}

async function migrateRoom(client: MatrixClient, room: Room, ownId: string): Promise<void> {
  for (const [field, stateType] of [["name", "m.room.name"], ["topic", "m.room.topic"]] as const) {
    const plain = text(room.currentState.getStateEvents(stateType, "")?.getContent()?.[field], 300);
    if (!plain || !room.currentState.maySendStateEvent(stateType, ownId)) continue;
    // An encrypted name always wins over the readable one.
    if (!cache.rooms[room.roomId]?.[field]) {
      await sendRoomMeta(client, room, { [field]: plain });
      cache.rooms[room.roomId] = { ...cache.rooms[room.roomId], [field]: { value: plain, ts: Date.now() } };
      save();
    }
    await client.sendStateEvent(room.roomId, stateType as never, { [field]: "" } as never, "");
  }
}

/** One-time move of readable room names, topics and own display name to encrypted ones. */
export async function migratePlaintextMeta(client: MatrixClient): Promise<void> {
  const ownId = client.getUserId();
  if (!ownId || localStorage.getItem(migratedKey(ownId))) return;
  try {
    let failed = false;
    for (const room of client.getRooms()) {
      if (room.getMyMembership() !== "join" || !room.hasEncryptionStateEvent()) continue;
      // One blocked room must not hold up the others.
      try { await migrateRoom(client, room, ownId); } catch { failed = true; }
    }
    // "Not found" means there is no public name left to move.
    const profile = await client.getProfileInfo(ownId).catch((error) => { if (error?.errcode === "M_NOT_FOUND") return { displayname: "" }; throw error; });
    const plainOwn = text(profile.displayname, 80);
    if (plainOwn && plainOwn !== ownId && plainOwn.replace(/^@/, "") !== ownId.slice(1).split(":")[0]) {
      // The public name goes only once a room has the encrypted one.
      if (await sendOwnName(client, privatePersonName(ownId) || plainOwn)) await client.setDisplayName("");
      else failed = true;
    }
    if (!failed) skipMetaMigration(ownId);
  } catch { /* Tried again on the next start. */ }
}

/** Whether the sender's role at that time allows this change, so a later promotion or demotion does not matter. */
function mayHave(event: MatrixEvent, room: Room, stateType: string): boolean {
  if (!event.sender) return room.currentState.maySendStateEvent(stateType, event.getSender() ?? "");
  const levels = room.currentState.getStateEvents("m.room.power_levels", "")?.getContent<{ events?: Record<string, number>; state_default?: number }>();
  return event.sender.powerLevel >= (levels?.events?.[stateType] ?? levels?.state_default ?? 50);
}

/** What a room_meta message changed, for a line in the chat. Only from people allowed to change it. */
export function metaChange(event: MatrixEvent, room: Room): { name?: string; topic?: string } | null {
  if (localName(event.getType()) !== roomMetaName || !event.isEncrypted() || event.isDecryptionFailure() || event.isRedacted()) return null;
  const content = event.getOriginalContent() as { name?: unknown; topic?: unknown; changed?: unknown };
  const result: { name?: string; topic?: string } = {};
  for (const [field, stateType, max] of [["name", "m.room.name", 120], ["topic", "m.room.topic", 300]] as const) {
    const value = field === "topic" && content.topic === "" ? "" : text(content[field], max);
    if (value !== undefined && Array.isArray(content.changed) && content.changed.includes(field) && mayHave(event, room, stateType)) result[field] = value;
  }
  return result.name || result.topic !== undefined ? result : null;
}

const asking = new Set<string>();
/** Asks the admins, in an encrypted note nobody sees, to send the group's name again. Once a week at most. */
export async function askForName(client: MatrixClient, room: Room): Promise<boolean> {
  const week = 7 * 24 * 60 * 60 * 1000;
  if (!nameMissing(room) || !room.hasEncryptionStateEvent() || !room.maySendMessage() || Date.now() - (cache.rooms[room.roomId]?.asked ?? 0) < week) return false;
  if (asking.has(room.roomId)) return false;
  asking.add(room.roomId);
  try { await client.sendEvent(room.roomId, roomMetaType as never, { ask: true } as never); }
  finally { asking.delete(room.roomId); }
  cache.rooms[room.roomId] = { ...cache.rooms[room.roomId], asked: Date.now() };
  save();
  return true;
}

const answered = new Map<string, number>();
/** A member's new device asked for the name: someone allowed to set it sends it again, encrypted as always. */
export function answerNameRequest(client: MatrixClient, event: MatrixEvent, room: Room | null | undefined, blocked: (userId: string) => boolean): boolean {
  if (localName(event.getType()) !== roomMetaName || !event.isEncrypted() || event.isDecryptionFailure() || event.isRedacted()) return false;
  const sender = event.getSender() ?? "";
  const ownId = client.getUserId();
  const known = room && cache.rooms[room.roomId]?.name;
  if ((event.getOriginalContent() as { ask?: unknown }).ask !== true || !room || !known || !ownId || event.getRoomId() !== room.roomId) return false;
  if (blocked(sender) || room.getMember(sender)?.membership !== "join" || !room.currentState.maySendStateEvent("m.room.name", ownId)) return false;
  // Already sent since they asked, by this device or another admin; and never more than once in ten minutes.
  if (known.ts >= event.getTs() || Date.now() - (answered.get(room.roomId) ?? 0) < 10 * 60_000 || welcomes.has(room.roomId)) return false;
  answered.set(room.roomId, Date.now());
  welcomes.add(room.roomId);
  setTimeout(() => {
    welcomes.delete(room.roomId);
    const now = cache.rooms[room.roomId]?.name;
    if (!now || now.ts >= event.getTs()) return;
    void sendRoomMeta(client, room).then(() => { now.ts = Date.now(); save(); }, () => {});
  }, 4000 + Math.random() * 10_000);
  return true;
}

const welcomes = new Set<string>();
/** Newcomers can't read old messages, so members send their own name again; those allowed to also send the room's. */
export function welcomeNewMember(client: MatrixClient, room: Room, joinedUserId: string): void {
  const ownId = client.getUserId();
  if (!ownId || joinedUserId === ownId || welcomes.has(room.roomId) || !room.hasEncryptionStateEvent() || !room.maySendMessage()) return;
  welcomes.add(room.roomId);
  // Waits for the newcomer's device keys, spread out so members don't all send at once.
  setTimeout(() => {
    welcomes.delete(room.roomId);
    void sendRoomMeta(client, room).catch(() => {});
  }, 4000 + Math.random() * 10_000);
}
