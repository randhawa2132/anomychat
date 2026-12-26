// Names and pictures are ordinary encrypted messages, so in a busy chat they soon fall out of the part that is loaded.
// This remembers where they are. The server gets only room and message IDs, never what is in them.
import { ConnectionError, MatrixEvent, type MatrixClient } from "matrix-js-sdk";
import { key, storageKey } from "./events.ts";
import { absorbPrivateMeta, metaRefs, ownNameSaved, sendRoomMeta, unsentRoomNames } from "./private-meta.ts";
import { cleanRefs, sameRefs, type Ref } from "./refs.ts";

const accountData = key("kept_details");
const pictures = new Map<string, MatrixEvent>();
// Deleted pictures, so the copy shared between devices cannot bring them back.
let removed = new Set<string>();
let removedKey = "";
let readable: ((event: MatrixEvent) => string | null) | null = null;
let unread: Ref[] = [];
let stored: Ref[] | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let run = 0;

export function forgetKept(): void {
  run++;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  pictures.clear();
  removed = new Set();
  removedKey = "";
  unread = [];
  stored = null;
}

export function keptPicture(slot: string): MatrixEvent | undefined {
  const event = pictures.get(slot);
  return event?.isRedacted() ? undefined : event;
}

/** Every device must pick the same one of two pictures sent in the same millisecond. */
const newer = (ts: number, id: string, old: MatrixEvent): boolean => ts > old.getTs() || ts === old.getTs() && id > old.getId()!;

/** Keeps the newest picture for a person or room. */
export function keepPicture(client: MatrixClient, slot: string, event: MatrixEvent): void {
  const old = pictures.get(slot);
  const id = event.getId();
  if (!id?.startsWith("$") || old && (old.getId() === id || !old.isRedacted() && !newer(event.getTs(), id, old))) return;
  pictures.set(slot, event);
  saveKeptSoon(client);
}

export type SharedPicture = { room: string; id: string; sender: string; ts: number; content: Record<string, unknown> };

/** The newest pictures this device can show, for the account's other devices. */
export function exportPictures(max = 200): Record<string, SharedPicture> {
  return Object.fromEntries([...pictures].filter(([, event]) => !event.isRedacted() && event.getId()?.startsWith("$"))
    .sort(([a, x], [b, y]) => y.getTs() - x.getTs() || (a < b ? -1 : 1)).slice(0, max)
    .map(([slot, event]) => [slot, { room: event.getRoomId()!, id: event.getId()!, sender: event.getSender()!, ts: event.getTs(), content: event.getOriginalContent() }]));
}

/** Takes pictures another device of this account already read. They pass the same checks as a message from the room. */
export function importPictures(data: unknown): boolean {
  let found = false;
  for (const [slot, item] of Object.entries(data && typeof data === "object" ? data as Record<string, Partial<SharedPicture> | null> : {})) {
    const old = pictures.get(slot);
    if (!readable || !item || typeof item.room !== "string" || typeof item.id !== "string" || !item.id.startsWith("$") || typeof item.sender !== "string" || typeof item.ts !== "number" || !item.content || typeof item.content !== "object") continue;
    if (removed.has(item.id) || old && !old.isRedacted() && !newer(item.ts, item.id, old)) continue;
    const event = new MatrixEvent({ type: "m.room.message", content: item.content, sender: item.sender, room_id: item.room, event_id: item.id, origin_server_ts: item.ts });
    // It was read from an encrypted message on the other device, and is treated as one here.
    event.makeEncrypted("m.room.encrypted", {}, "", "");
    if (readable(event) !== slot || slot.startsWith("!") && slot !== item.room) continue;
    pictures.set(slot, event);
    found = true;
  }
  return found;
}

/** True when the shared copy still holds a picture that was deleted. */
export const holdsRemoved = (shared: Record<string, unknown> | undefined): boolean => Object.values(shared ?? {}).some((item) => removed.has((item as SharedPicture | null)?.id ?? ""));

function removedPictures(): string[] {
  try { const saved: unknown = JSON.parse(localStorage.getItem(removedKey) || "[]"); return Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : []; }
  catch { return []; }
}

/** Kept over a restart, which may come before the shared copy is written again. */
function rememberRemoved(eventId: string): void {
  removed.add(eventId);
  const saved = removedPictures();
  if (!removedKey || saved.includes(eventId)) return;
  try { localStorage.setItem(removedKey, JSON.stringify([...saved, eventId].slice(-200))); } catch { /* Storage is full. */ }
}

export function dropPicture(eventId: string): void {
  removed.add(eventId);
  for (const [slot, event] of pictures) if (event.getId() === eventId) { pictures.delete(slot); rememberRemoved(eventId); }
  unread = unread.filter(([, id]) => id !== eventId);
}

export function saveKeptSoon(client: MatrixClient): void {
  // Not before the list from the server is read, or it would be replaced by a shorter one.
  if (!stored || saveTimer) return;
  const mine = run;
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    const refs = cleanRefs([...metaRefs(), ...[...pictures.values()].map((event): Ref => [event.getRoomId()!, event.getId()!]), ...unread]);
    if (mine !== run || !stored || sameRefs(refs, stored)) return;
    const before = stored;
    stored = refs;
    void client.setAccountData(accountData as never, { refs } as never).catch(() => {
      if (mine !== run) return;
      stored = before;
      setTimeout(() => { if (mine === run) saveKeptSoon(client); }, 60_000);
    });
  }, 3000);
}

/** Loads what the newest messages no longer show. `slotOf` names a picture's place, or returns null for anything else. */
export async function loadKept(client: MatrixClient, slotOf: (event: MatrixEvent) => string | null, older: Ref[], changed: () => void): Promise<void> {
  readable = slotOf;
  removedKey = `${storageKey("removed-pictures-v1")}:${client.getUserId()}`;
  for (const id of removedPictures()) removed.add(id);
  const mine = ++run;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  for (let wait = 5000; mine === run && client.clientRunning; wait = Math.min(wait * 2, 5 * 60_000)) {
    if (await loadOnce(client, mine, older, changed)) return;
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

async function loadOnce(client: MatrixClient, mine: number, older: Ref[], changed: () => void): Promise<boolean> {
  let offline = false;
  let found = false;
  const list = client.getAccountData(accountData as never)?.getContent<{ refs?: unknown }>().refs;
  const refs = cleanRefs([...(Array.isArray(list) ? list : []), ...older]);
  const known = new Set([...metaRefs().map(([, id]) => id), ...[...pictures.values()].map((event) => event.getId())]);
  const missing: Ref[] = [];
  const waiting = refs.filter(([, id]) => !known.has(id));
  const next = async (): Promise<void> => {
    for (let ref = waiting.shift(); ref && mine === run && !offline; ref = waiting.shift()) {
      const [roomId, eventId] = ref;
      const room = client.getRoom(roomId);
      if (room?.getMyMembership() !== "join") continue;
      try {
        const event = room.findEventById(eventId) ?? new MatrixEvent({ ...await client.fetchRoomEvent(roomId, eventId), room_id: roomId, event_id: eventId });
        await client.decryptEventIfNeeded(event);
        if (mine !== run) return;
        if (event.isRedacted()) { rememberRemoved(eventId); continue; }
        // Readable once the recovery key is entered.
        if (!event.isEncrypted() || event.isDecryptionFailure()) { missing.push(ref); continue; }
        const slot = readable!(event);
        if (slot) { const old = pictures.get(slot); if (!old || old.getTs() < event.getTs()) { pictures.set(slot, event); found = true; } }
        else if (absorbPrivateMeta(event, room)) found = true;
      } catch (error) {
        if (error instanceof ConnectionError) offline = true;
        else if ((error as { httpStatus?: number }).httpStatus !== 404) missing.push(ref);
      }
    }
  };
  await Promise.all([next(), next(), next(), next()]);
  if (mine !== run) return true;
  if (found) changed();
  if (offline) return false;
  unread = missing;
  stored = cleanRefs(list);
  const room = client.getRooms().find((item) => item.getMyMembership() === "join" && item.hasEncryptionStateEvent() && item.maySendMessage());
  // A name saved while nothing could be sent goes out now.
  if (room && ownNameSaved() === "unsent") await sendRoomMeta(client, room).catch((error) => { offline = error instanceof ConnectionError; });
  for (const id of unsentRoomNames()) {
    const named = client.getRoom(id);
    if (named?.getMyMembership() === "join" && named.hasEncryptionStateEvent()) await sendRoomMeta(client, named).catch((error) => { offline ||= error instanceof ConnectionError; });
  }
  saveKeptSoon(client);
  return !offline;
}
