// Spare keys for emergency messages. Each person makes one per chat and sends it as a normal encrypted message while online.
import { fromBase64, readRoomKey, readSigner, toBase64, type EmergencyRoom } from "./emergency.ts";
import { key, storageKey } from "./events.ts";

export const nearbyKeyType = key("nearby_key");
const maxClockSkewMs = 60 * 60_000;
const ecdsa = { name: "ECDSA", namedCurve: "P-256" };

type Announced = { signer: string; key: string; ts: number };
/** `members` are the people this key was sent to. `seen` is set once the server has put it in the chat, so only its order counts and not this phone's clock. */
type Own = { key: string; members: string[]; seen?: boolean };
type Saved = { signer?: { secret: JsonWebKey; shown: string }; own: Record<string, Own>; rooms: Record<string, Record<string, Announced>> };

let owner = "";
let saved: Saved = { own: {}, rooms: {} };
let signing: Promise<{ secret: CryptoKey; shown: string }> | null = null;
const imported = new Map<string, Promise<CryptoKey>>();
const savedKey = (userId: string) => `${storageKey("nearby-keys-v1")}:${userId}`;

export function loadNearbyKeys(userId: string): void {
  owner = userId;
  saved = { own: {}, rooms: {} };
  signing = null;
  imported.clear();
  try {
    const stored = JSON.parse(localStorage.getItem(savedKey(userId)) || "null") as Saved | null;
    if (stored?.own && stored.rooms) saved = stored;
  } catch { /* Unreadable keys are made and collected again. */ }
}

/** Signing out removes the keys from this device. */
export function forgetNearbyKeys(): void {
  if (owner) localStorage.removeItem(savedKey(owner));
  loadNearbyKeys("");
}

function save(): void {
  try { if (owner) localStorage.setItem(savedKey(owner), JSON.stringify(saved)); }
  catch { /* Storage is full: the keys still work until the app closes. */ }
}

function sized(value: unknown, bytes: number): string | undefined {
  try { return typeof value === "string" && value.length < 200 && fromBase64(value).length === bytes ? value : undefined; }
  catch { return undefined; }
}

/** Takes a person's key from their own decrypted message. Returns true when it is new. */
export function absorbNearbyKey(roomId: string, sender: string, ts: number, content: { signer?: unknown; key?: unknown }, now = Date.now()): boolean {
  const signer = sized(content.signer, 65);
  const secret = sized(content.key, 32);
  const own = saved.own[roomId];
  if (sender === owner && own && own.key === secret && !own.seen) { own.seen = true; save(); }
  // A date far in the future would win over every later key.
  if (!owner || !signer || !secret || ts > now + maxClockSkewMs || (saved.rooms[roomId]?.[sender]?.ts ?? -1) >= ts) return false;
  (saved.rooms[roomId] ??= {})[sender] = { signer, key: secret, ts };
  save();
  return true;
}

function signer(): Promise<{ secret: CryptoKey; shown: string }> {
  return signing ??= (async () => {
    if (!saved.signer) {
      const pair = await crypto.subtle.generateKey(ecdsa, true, ["sign", "verify"]);
      saved.signer = { secret: await crypto.subtle.exportKey("jwk", pair.privateKey), shown: toBase64(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))) };
      save();
    }
    return { secret: await crypto.subtle.importKey("jwk", saved.signer.secret, ecdsa, false, ["sign"]), shown: saved.signer.shown };
  })();
}

/** Another phone of this account announced after this one. The two would replace each other's key forever, so this one waits. */
function takenOver(roomId: string, shown: string): boolean {
  const own = saved.own[roomId];
  const other = saved.rooms[roomId]?.[owner];
  return Boolean(own?.seen && other && other.signer !== shown);
}

/** What to send to a chat now, or null when its members already have this phone's key. Someone leaving means a new key. */
export async function keyToAnnounce(roomId: string, joined: string[]): Promise<{ signer: string; key: string } | null> {
  const { shown } = await signer();
  const own = saved.own[roomId];
  if (takenOver(roomId, shown)) return null;
  const someoneLeft = own?.members.some((id) => !joined.includes(id));
  if (own && !someoneLeft && joined.every((id) => own.members.includes(id))) return null;
  return { signer: shown, key: own && !someoneLeft ? own.key : toBase64(crypto.getRandomValues(new Uint8Array(32))) };
}

export function keyAnnounced(roomId: string, secret: string, joined: string[]): void {
  // The chat may have shown it already, before the answer to sending it.
  const seen = saved.own[roomId]?.key === secret && saved.own[roomId].seen || saved.rooms[roomId]?.[owner]?.key === secret;
  saved.own[roomId] = { key: secret, members: joined, seen };
  save();
}

/** Turning the switch on makes this phone the one that takes part again. */
export function takeBack(): void {
  const shown = saved.signer?.shown;
  for (const roomId of Object.keys(saved.own)) if (shown && takenOver(roomId, shown)) delete saved.own[roomId];
  save();
}

export function keepNearbyRooms(roomIds: Set<string>): void {
  for (const list of [saved.own, saved.rooms]) for (const roomId of Object.keys(list)) if (!roomIds.has(roomId)) delete list[roomId];
  save();
}

const once = (name: string, read: () => Promise<CryptoKey>): Promise<CryptoKey> => imported.get(name) ?? imported.set(name, read()).get(name)!;

/** The key this phone writes with in a chat, or null when the chat is not prepared. */
export async function ownRoom(roomId: string): Promise<{ room: EmergencyRoom; signer: CryptoKey } | null> {
  const own = saved.own[roomId];
  if (!own) return null;
  const mine = await signer();
  if (takenOver(roomId, mine.shown)) return null;
  return { room: { roomId, key: await once(own.key, () => readRoomKey(fromBase64(own.key))), people: new Map() }, signer: mine.secret };
}

export const preparedRooms = (): number => Object.keys(saved.own).length;

/** One entry per person and chat, each with that person's own key. People who are no longer in a chat are left out. */
export async function readableRooms(joined: (roomId: string) => string[]): Promise<EmergencyRoom[]> {
  const result: EmergencyRoom[] = [];
  for (const [roomId, people] of Object.entries(saved.rooms)) {
    const members = joined(roomId);
    for (const [userId, entry] of Object.entries(people)) {
      if (!members.includes(userId)) continue;
      try {
        result.push({ roomId, key: await once(entry.key, () => readRoomKey(fromBase64(entry.key))), people: new Map([[userId, await once(entry.signer, () => readSigner(fromBase64(entry.signer)))]]) });
      } catch { /* A key that cannot be read is skipped. */ }
    }
  }
  return result;
}
