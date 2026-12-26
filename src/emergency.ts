// Messages for when there is no internet. Other phones pass them on without being able to read them.
// Packet: version (1 byte), hops left (1), nonce (12), then the encrypted message.
const version = 1;
const maxHops = 7;
const headerBytes = 14;
const signatureBytes = 64;
const maxAgeMs = 24 * 60 * 60_000;
const maxClockSkewMs = 10 * 60_000;
export const maxEmergencyText = 500;
export const maxPacketBytes = 4096;

import { sha256 } from "@noble/hashes/sha2.js";

const aes = "AES-GCM";
const ecdsa = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };

/** `people` holds each member's public signing key, received as an encrypted message while online. */
export type EmergencyRoom = { roomId: string; key: CryptoKey; people: Map<string, CryptoKey> };
/** `retry` marks a text whose first try got no answer from the server, so the chat may have it too. */
export type EmergencyMessage = { id: string; roomId: string; sender: string; at: number; text: string; ttl?: number; retry?: boolean };

export const newSigner = (): Promise<CryptoKeyPair> => crypto.subtle.generateKey(ecdsa, false, ["sign", "verify"]);
export const readSigner = (raw: BufferSource): Promise<CryptoKey> => crypto.subtle.importKey("raw", raw, ecdsa, true, ["verify"]);
export const readRoomKey = (raw: BufferSource): Promise<CryptoKey> => crypto.subtle.importKey("raw", raw, aes, false, ["encrypt", "decrypt"]);

/** Ties a message to its room, so it cannot be moved to another one. */
const roomLabel = (roomId: string) => new TextEncoder().encode(`${version} ${roomId}`);

function signedPart(roomId: string, nonce: Uint8Array, body: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array([...nonce, ...roomLabel(roomId), 0, ...body]);
}

export const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
export const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

/** The same message keeps its id on every phone it passes. A changed copy gets another id, so it cannot block the real one. */
export function packetId(packet: Uint8Array): string {
  return [...sha256(packet.subarray(2)).subarray(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function seal(room: EmergencyRoom, sender: string, signer: CryptoKey, text: string, at = Date.now(), ttl = 0, retry = false): Promise<Uint8Array> {
  if (!text || text.length > maxEmergencyText) throw new Error(`Emergency messages can have up to ${maxEmergencyText} characters.`);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const body = new TextEncoder().encode(JSON.stringify([sender, at, text, ...(ttl || retry ? [ttl] : []), ...(retry ? [1] : [])]));
  const signature = new Uint8Array(await crypto.subtle.sign(ecdsa, signer, signedPart(room.roomId, nonce, body)));
  const secret = await crypto.subtle.encrypt({ name: aes, iv: nonce, additionalData: roomLabel(room.roomId) }, room.key, new Uint8Array([...signature, ...body]));
  return new Uint8Array([version, maxHops, ...nonce, ...new Uint8Array(secret)]);
}

/** Reads a message for one of your rooms. Null when it is for others, forged or too old. */
export async function open(packet: Uint8Array, rooms: EmergencyRoom[], now = Date.now()): Promise<EmergencyMessage | null> {
  if (!wellFormed(packet)) return null;
  const nonce = packet.slice(2, headerBytes);
  // Packets do not say which room they are for, so nearby phones cannot tell either.
  for (const room of rooms) {
    const plain = await crypto.subtle.decrypt({ name: aes, iv: nonce, additionalData: roomLabel(room.roomId) }, room.key, packet.slice(headerBytes)).catch(() => null);
    if (!plain) continue;
    const signature = new Uint8Array(plain, 0, Math.min(signatureBytes, plain.byteLength));
    const body = new Uint8Array(plain).slice(signatureBytes);
    let content: unknown;
    try { content = JSON.parse(new TextDecoder().decode(body)); } catch { return null; }
    if (!Array.isArray(content)) return null;
    const [sender, at, text, ttl = 0, retry] = content as unknown[];
    if (typeof sender !== "string" || typeof at !== "number" || typeof text !== "string" || !text || text.length > maxEmergencyText) return null;
    if (!(at > now - maxAgeMs && at < now + maxClockSkewMs)) return null;
    if (typeof ttl !== "number" || ttl < 0 || ttl && at + ttl <= now) return null;
    const person = room.people.get(sender);
    if (!person || !await crypto.subtle.verify(ecdsa, person, signature, signedPart(room.roomId, nonce, body))) return null;
    return { id: packetId(packet), roomId: room.roomId, sender, at, text, ...(ttl ? { ttl } : {}), ...(retry === 1 ? { retry: true } : {}) };
  }
  return null;
}

export function wellFormed(packet: Uint8Array): boolean {
  return packet[0] === version && packet[1] <= maxHops && packet.length > headerBytes + signatureBytes && packet.length <= maxPacketBytes;
}

/** The copy to pass on, or null when it has travelled far enough. */
export function passOn(packet: Uint8Array): Uint8Array | null {
  if (!wellFormed(packet) || packet[1] < 1) return null;
  const copy = packet.slice();
  copy[1]--;
  return copy;
}

/** Remembers packets. `first` is true the first time one arrives, so it is shown and passed on once. */
export function packetMemory(): { add: (id: string) => void; first: (packet: Uint8Array) => boolean } {
  const seen = new Set<string>();
  return {
    add: (id) => void seen.add(id),
    first(packet) {
      const id = packetId(packet);
      if (seen.has(id)) return false;
      seen.add(id);
      if (seen.size > 5000) seen.delete(seen.values().next().value!);
      return true;
    },
  };
}
