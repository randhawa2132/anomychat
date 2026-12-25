// Keeps recent chats on this device so they open without a connection.
// Messages are stored as the server sent them: encrypted, and readable only with this device's keys.
import { IndexedDBStore } from "matrix-js-sdk";

type SavedEvent = { event_id?: string; type?: string; content?: object; unsigned?: object };
type Saved = { joinRooms?: Record<string, { _timeline?: { event: SavedEvent }[] }> };
/** True for a message that must not stay on this device. */
type Gone = (roomId: string, eventId: string) => boolean;

export function savedChatsName(prefix: string): string {
  return `matrix-js-sdk:${prefix}-chats`;
}

/** Empties deleted, expired and cleared messages in the saved copy. */
export function emptyGone(saved: Saved | undefined, gone: Gone): void {
  for (const [roomId, room] of Object.entries(saved?.joinRooms ?? {})) {
    for (const { event } of room._timeline ?? []) {
      if (!event.event_id || !event.content || !Object.keys(event.content).length || !gone(roomId, event.event_id)) continue;
      event.content = {};
      event.unsigned = { redacted_because: { type: "m.room.redaction", content: {} } };
    }
  }
}

/** Removes a room that was deleted on the server from the saved copy. */
export function dropSavedRoom(store: IndexedDBStore, roomId: string): void {
  delete (store as unknown as { backend: { syncAccumulator?: Saved } }).backend.syncAccumulator?.joinRooms?.[roomId];
  store.removeRoom(roomId);
}

/** The library needs the client first, so call `startup` on the result after creating it. */
export function savedChats(prefix: string, gone: Gone): IndexedDBStore {
  const store = new IndexedDBStore({ indexedDB: window.indexedDB, dbName: `${prefix}-chats` });
  const save = store.save.bind(store);
  const saved = () => (store as unknown as { backend: { syncAccumulator?: Saved & { nextBatch?: string } } }).backend.syncAccumulator;
  let savedAt = 0;
  let savedUpTo: string | undefined;
  let later: ReturnType<typeof setTimeout> | undefined;
  // Asked after every sync. The library itself would wait five minutes, and a phone may close the app sooner.
  store.wantsSave = () => {
    if (saved()?.nextBatch === savedUpTo) return false;
    const wait = savedAt + 10_000 - Date.now();
    if (wait <= 0) return true;
    later ??= setTimeout(() => { later = undefined; void store.save(); }, wait);
    return false;
  };
  store.save = async (force) => {
    if (!force && !store.wantsSave()) return;
    clearTimeout(later);
    later = undefined;
    savedAt = Date.now();
    const upTo = saved()?.nextBatch;
    emptyGone(saved(), gone);
    await save(true);
    savedUpTo = upTo;
  };
  return store;
}

let patched = false;
/** For rooms joined in the last day, the library checks the inviter's keys before it starts, and fails without a connection. This lets it start at once. */
export async function startWithoutWaiting(): Promise<void> {
  if (patched) return;
  const { RustCrypto } = await import("matrix-js-sdk/lib/rust-crypto/rust-crypto");
  const check = RustCrypto.prototype.maybeAcceptKeyBundle;
  RustCrypto.prototype.maybeAcceptKeyBundle = function (roomId, inviter) {
    const done = check.call(this, roomId, inviter).catch(() => false);
    return Promise.race([done, new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 3000))]);
  };
  patched = true;
}
