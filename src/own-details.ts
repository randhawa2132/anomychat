// Names and pictures one device has read, shared with the same account's other devices.
// A message key that missed the backup would otherwise leave a later sign-in without them for good.
// Saved as account data, encrypted with a key made from the backup key: only devices that entered
// the recovery key can read or write it, and the server sees neither names nor picture keys.
import type { MatrixClient } from "matrix-js-sdk";
import { key } from "./events.ts";
import { exportPictures, holdsRemoved, importPictures } from "./kept-details.ts";
import { exportMeta, mergeMeta } from "./private-meta.ts";

export const ownDetailsType = key("own_details");
type Sealed = { v: 1; iv: string; data: string };

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));

async function sealKey(backupKey: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", backupKey as BufferSource, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: new TextEncoder().encode(ownDetailsType) }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function seal(backupKey: Uint8Array, text: string): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await sealKey(backupKey), new TextEncoder().encode(text)));
  let binary = "";
  for (let at = 0; at < data.length; at += 8192) binary += String.fromCharCode(...data.subarray(at, at + 8192));
  return { v: 1, iv: toBase64(iv), data: btoa(binary) };
}

/** The saved text, or null when it is missing, changed by someone else, or sealed with an older key. */
export async function unseal(backupKey: Uint8Array, content: unknown): Promise<string | null> {
  const sealed = content as Partial<Sealed> | null | undefined;
  if (sealed?.v !== 1 || typeof sealed.iv !== "string" || typeof sealed.data !== "string") return null;
  try { return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(sealed.iv) }, await sealKey(backupKey), fromBase64(sealed.data))); }
  catch { return null; }
}

type Entry = { value?: unknown; ts?: unknown } | null | undefined;
const adds = (mine: Entry, theirs: Entry) => Boolean(mine) && (!(Number(theirs?.ts) >= 0) || Number(mine!.ts) > Number(theirs!.ts) || mine!.ts === theirs!.ts && String(mine!.value) > String(theirs!.value));
type Details = { meta?: { rooms?: Record<string, { name?: Entry; topic?: Entry }>; people?: Record<string, Entry> }; pictures?: Record<string, { id?: unknown; ts?: unknown } | null | undefined> };

/** True when this device knows something the saved copy lacks. Being merely different is not enough, or two devices could overwrite each other forever. */
export function knowsMore(mine: Details, saved: Details | null): boolean {
  return Object.entries(mine.meta?.rooms ?? {}).some(([id, room]) => adds(room.name, saved?.meta?.rooms?.[id]?.name) || adds(room.topic, saved?.meta?.rooms?.[id]?.topic))
    || Object.entries(mine.meta?.people ?? {}).some(([id, person]) => adds(person, saved?.meta?.people?.[id]))
    || Object.entries(mine.pictures ?? {}).some(([slot, picture]) => adds(picture && { ts: picture.ts, value: picture.id }, saved?.pictures?.[slot] && { ts: saved.pictures[slot]!.ts, value: saved.pictures[slot]!.id }));
}

let running = false;
let again = false;
let account = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let lastRead: { data: string; text: string | null } | null = null;

export function forgetOwnDetails(): void {
  account++;
  // A write of the last account may never finish once its app part has stopped.
  running = again = false;
  clearTimeout(timer);
  timer = undefined;
  lastRead = null;
}

/** Reads what the other devices saved, then saves what this one knows on top. */
export async function shareOwnDetails(client: MatrixClient, changed: () => void): Promise<void> {
  if (running) { again = true; return; }
  running = true;
  const mine = account;
  try {
    const backupKey = await client.getCrypto()?.getSessionBackupPrivateKey();
    if (mine !== account || !backupKey || !client.clientRunning) return;
    const content = client.getAccountData(ownDetailsType as never)?.getContent<{ data?: unknown }>();
    const data = typeof content?.data === "string" ? content.data : "";
    const read = lastRead?.data === data ? lastRead : { data, text: await unseal(backupKey, content) };
    // Another account may have signed in meanwhile.
    if (mine !== account) return;
    // Not kept when unreadable: the right key may still come.
    lastRead = read.text === null ? null : read;
    // Details this device cannot read belong to another recovery key. Only a device with the current key may replace them.
    if (data && read.text === null) {
      const cryptoApi = client.getCrypto()!;
      const backup = await cryptoApi.getKeyBackupInfo();
      if (!backup || !(await cryptoApi.isKeyBackupTrusted(backup)).matchesDecryptionKey || mine !== account) return;
    }
    let saved: Details | null = null;
    try { saved = JSON.parse(read.text ?? "null") as Details | null; } catch { /* Written again below. */ }
    // Both run: `||` would skip the pictures when a name changed.
    const names = mergeMeta(saved?.meta);
    if (importPictures(saved?.pictures) || names) changed();
    const known = { meta: exportMeta(), pictures: exportPictures() };
    if (!knowsMore(known, saved) && !holdsRemoved(saved?.pictures)) return;
    const sealed = await seal(backupKey, JSON.stringify(known));
    if (mine === account) await client.setAccountData(ownDetailsType as never, sealed as never);
  } catch { /* Tried again when something changes or the app next starts. */ }
  finally {
    if (mine === account) running = false;
    if (mine === account && again) { again = false; shareSoon(client, changed); }
  }
}

export function shareSoon(client: MatrixClient, changed: () => void, delay = 10_000): void {
  if (timer) return;
  timer = setTimeout(() => { timer = undefined; void shareOwnDetails(client, changed); }, delay);
}
