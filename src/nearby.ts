// Emergency mode: text messages through nearby phones when the server cannot be reached. Android only.
import { Capacitor, registerPlugin } from "@capacitor/core";
import { EventStatus, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk";
import { fromBase64, packetId, seal, toBase64, type EmergencyMessage } from "./emergency";
import { flag, key, storageKey } from "./events";
import { requireKnownIdentities } from "./identity";
import { absorbNearbyKey, forgetNearbyKeys, keepNearbyRooms, keyAnnounced, keyToAnnounce, loadNearbyKeys, nearbyKeyType, ownRoom, preparedRooms, readableRooms, takeBack } from "./nearby-keys";
import { addNearby, finishNearby, forgetNearbyLog, isTwin, loadNearbyLog, nearbyTwin, nearbyWaiting } from "./nearby-log";
import { mesh } from "./nearby-mesh";

const Nearby = registerPlugin<{
  start(): Promise<void>;
  stop(): Promise<void>;
  send(options: { data: string }): Promise<void>;
  status(): Promise<{ running: boolean; peers: number; advertising: boolean }>;
  alert(): Promise<void>;
  addListener(event: "packet", listener: (event: { data: string }) => void): Promise<unknown>;
  addListener(event: "peers", listener: (event: { count: number; working: boolean }) => void): Promise<unknown>;
}>("Nearby");

export const nearbyAvailable = Capacitor.getPlatform() === "android";
const onKey = storageKey("nearby-v1");
// Trying every key on a packet has to stay quick, so very large groups are left out.
const maxMembers = 40;
const prepareEveryMs = 30_000;

type Session = { client: MatrixClient; userId: string; changed: () => void; say: (message: string) => void; silent: (userId: string, roomId: string) => boolean };
let session: Session | null = null;
let peers = 0;
let working = true;
let peersChanged: () => void = () => {};
let listening = false;
let preparedAt = 0;
let preparing = false;
let offering: ReturnType<typeof setTimeout> | undefined;
const delivering = new Set<string>();

export const nearbyOn = (): boolean => nearbyAvailable && localStorage.getItem(onKey) === "on";
/** How many phones are close by, or null while Bluetooth is off. */
export const nearbyPeers = (): number | null => working ? peers : null;
/** Called with every change in how many phones are close by. */
export function onNearbyPeers(run: () => void): void { peersChanged = run; }

const joined = (room: Room | null | undefined): string[] => room?.getMyMembership() === "join" ? room.getJoinedMembers().map((member) => member.userId) : [];

const net = mesh({
  rooms: () => readableRooms((roomId) => { const members = joined(session?.client.getRoom(roomId)); return members.length > maxMembers ? [] : members; }),
  send: (packet) => void Nearby.send({ data: toBase64(packet) }).catch(() => { /* Nobody is close by: it is offered again later. */ }),
  show,
});

function show(message: EmergencyMessage): void {
  if (!session || !addNearby(message)) return;
  // The chat may already have it, when only the server's answer to the sender was lost.
  if (message.retry && session.client.getRoom(message.roomId)?.getLiveTimeline().getEvents().some((event) => event.getSender() === message.sender && event.getType() === "m.room.message" && event.getOriginalContent().body === message.text && typeof flag(event.getOriginalContent(), "nearby") !== "string" && isTwin(message.at, event.getTs()))) { finishNearby(message.id, message.roomId, message.sender); return; }
  session.changed();
  if (session.silent(message.sender, message.roomId)) return;
  if (document.hidden) void Nearby.alert().catch(() => {});
  else session.say("A message came through nearby phones");
}

function repost(userId: string): void {
  for (const item of nearbyWaiting(userId)) if (item.packet) net.post(fromBase64(item.packet));
}

/** Called after signing in or opening the app. */
export function startNearby(client: MatrixClient, userId: string, changed: () => void, say: (message: string) => void, silent: (userId: string, roomId: string) => boolean): void {
  if (!nearbyAvailable) return;
  session = { client, userId, changed, say, silent };
  loadNearbyKeys(userId);
  loadNearbyLog(userId).forEach(net.known);
  if (!listening) {
    listening = true;
    void Nearby.addListener("packet", ({ data }) => { try { void net.receive(fromBase64(data)); } catch { /* Not a packet. */ } });
    void Nearby.addListener("peers", (state) => {
      // A moment later, so phones that arrive together get one round.
      if (state.count > peers) { clearTimeout(offering); offering = setTimeout(() => net.offer(), 1500); }
      seen(state);
    });
  }
  if (nearbyOn()) void begin().then(() => repost(userId), () => { /* The permission was taken away: Settings says so when the switch is used. */ });
}

function seen(state: { count: number; working: boolean }): void {
  peers = state.count;
  working = state.working;
  peersChanged();
}

async function begin(): Promise<void> {
  await Nearby.start();
  const state = await Nearby.status();
  seen({ count: state.peers, working: state.running });
}

/** Called when signing out: the keys and messages leave this device. */
export function stopNearby(): void {
  if (!session) return;
  session = null;
  peers = 0;
  clearTimeout(offering);
  net.reset();
  localStorage.removeItem(onKey);
  forgetNearbyKeys();
  forgetNearbyLog();
  void Nearby.stop().catch(() => {});
}

export async function setNearby(on: boolean): Promise<void> {
  if (!on) {
    localStorage.removeItem(onKey);
    peers = 0;
    await Nearby.stop();
    return;
  }
  await begin();
  localStorage.setItem(onKey, "on");
  takeBack();
  if (session) { repost(session.userId); void prepare(session.client); }
}

/** Gives every chat this phone's key, and a new one where someone has left. Needs the server. */
async function prepare(client: MatrixClient): Promise<void> {
  if (preparing) return;
  preparing = true;
  try {
    const rooms = client.getRooms().filter((room) => room.getMyMembership() === "join");
    for (const room of rooms) {
      const members = joined(room);
      if (!room.hasEncryptionStateEvent() || !room.maySendMessage() || members.length < 2 || members.length > maxMembers) continue;
      const content = await keyToAnnounce(room.roomId, members);
      if (!content) continue;
      try {
        await requireKnownIdentities(client, room);
        await client.sendEvent(room.roomId, nearbyKeyType as never, content as never);
        if (session?.client !== client) return;
        keyAnnounced(room.roomId, content.key, members);
      } catch { /* Tried again with the next check. */ }
    }
    if (client.isInitialSyncComplete()) keepNearbyRooms(new Set(rooms.map((room) => room.roomId)));
  } finally { preparing = false; }
}

/** Sends this account's nearby messages to their chats, once each. */
async function deliver(client: MatrixClient, userId: string): Promise<void> {
  for (const item of nearbyWaiting(userId)) {
    if (delivering.has(item.id)) continue;
    delivering.add(item.id);
    const room = client.getRoom(item.roomId);
    try {
      if (room?.getMyMembership() === "join") {
        await requireKnownIdentities(client, room);
        // The server keeps one message per transaction id, even when the answer to the first try was lost.
        await client.sendMessage(item.roomId, { msgtype: "m.text", body: item.text, [key("nearby")]: item.id, [key("nearby_at")]: item.at, ...(item.ttl ? { [key("expires_in_ms")]: item.ttl } : {}) } as never, item.txn || `nearby-${item.id}`);
      }
      finishNearby(item.id, item.roomId, userId);
      session?.changed();
    } catch {
      // The failed copy would show beside the nearby one. It is sent again on the next sync.
      for (const event of room?.getLiveTimeline().getEvents() ?? []) if (event.status === EventStatus.NOT_SENT && flag(event.getOriginalContent(), "nearby") === item.id) client.cancelPendingEvent(event);
    } finally { delivering.delete(item.id); }
  }
}

/** Called on every sync, so only while the server answers. */
export function nearbyOnline(client: MatrixClient): void {
  if (client !== session?.client) return;
  void deliver(client, session.userId);
  if (!nearbyOn() || Date.now() - preparedAt < prepareEveryMs) return;
  preparedAt = Date.now();
  void prepare(client);
}

/** Reads keys other people sent, and notices when a nearby message has reached its chat. */
export function absorbNearby(event: MatrixEvent): void {
  const roomId = event.getRoomId();
  const sender = event.getSender();
  if (!session || !roomId || !sender || !event.isEncrypted() || event.isDecryptionFailure() || event.isRedacted()) return;
  const content = event.getOriginalContent();
  if (event.getType() === nearbyKeyType) { if (absorbNearbyKey(roomId, sender, event.getTs(), content as { signer?: unknown; key?: unknown })) void net.reread(); }
  else if (event.getType() === "m.room.message" && typeof flag(content, "nearby") === "string") { if (finishNearby(flag(content, "nearby") as string, roomId, sender)) session.changed(); }
  else if (event.getType() === "m.room.message" && sender !== session.userId) {
    const twin = nearbyTwin(roomId, sender, content.body, event.getTs());
    if (twin && finishNearby(twin, roomId, sender)) session.changed();
  }
}

const reachable = (client: MatrixClient): boolean => navigator.onLine && ["PREPARED", "SYNCING", "CATCHUP"].includes(client.getSyncState() ?? "");

/** True when the text went to nearby phones instead of the server. `failed` is the try that got no answer: the same number is used again, so the server keeps one copy. */
export async function sendNearby(client: MatrixClient, roomId: string, text: string, ttl: number, failed?: string): Promise<boolean> {
  if (!nearbyOn() || client !== session?.client || (failed === undefined && reachable(client))) return false;
  const own = joined(client.getRoom(roomId)).length > maxMembers ? null : await ownRoom(roomId);
  if (!own || client !== session?.client) return false;
  const { userId, changed } = session;
  const at = Date.now();
  const packet = await seal(own.room, userId, own.signer, text, at, ttl, failed !== undefined);
  addNearby({ id: packetId(packet), roomId, sender: userId, at, text, ...(ttl ? { ttl } : {}) }, toBase64(packet), failed);
  net.post(packet);
  changed();
  return true;
}

/** What "Test it" tells the user. */
export async function testNearby(): Promise<string> {
  if (!nearbyOn()) return "Turn on Nearby phones first.";
  const state = await Nearby.status();
  if (!state.running) return "Bluetooth is off. Turn it on, then test again.";
  const ready = preparedRooms();
  const chats = `${ready} ${ready === 1 ? "chat is" : "chats are"} ready`;
  if (!ready) return "Bluetooth works, but no chat is ready yet. Connect to the internet once so your chats can be prepared.";
  const found = state.advertising ? "" : " This phone can send, but other phones may not find it.";
  if (!state.peers) return `Bluetooth works and ${chats}. No phone is close by yet: put another phone with Nearby phones on beside this one.${found}`;
  return `Working: ${state.peers} ${state.peers === 1 ? "phone" : "phones"} close by, and ${chats}.${found}`;
}
