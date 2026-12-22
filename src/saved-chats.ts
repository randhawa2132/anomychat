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
  store.save = async (force) => {
    if (!force && !store.wantsSave()) return;
    emptyGone((store as unknown as { backend: { syncAccumulator?: Saved } }).backend.syncAccumulator, gone);
    await save(true);
  };
  return store;
}
