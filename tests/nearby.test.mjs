import test from "node:test";
import assert from "node:assert/strict";

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const { open, packetId, seal, toBase64 } = await import("../src/emergency.ts");
const keys = await import("../src/nearby-keys.ts");
const log = await import("../src/nearby-log.ts");
const { limiter, mesh } = await import("../src/nearby-mesh.ts");

const roomId = "!room:example.com";
const [ann, bob, mallory] = ["@ann:example.com", "@bob:example.com", "@mallory:example.com"];
let everyone = [ann, bob, mallory];
const joined = () => everyone;

/** Signs in on a new phone and returns what it would announce to the room. */
async function phone(userId) {
  keys.loadNearbyKeys(userId);
  const content = await keys.keyToAnnounce(roomId, everyone);
  keys.keyAnnounced(roomId, content.key, everyone);
  return { userId, content, saved: store.get(`anomychat-nearby-keys-v1:${userId}`), ...(await keys.ownRoom(roomId)) };
}
const write = (from, text, at) => seal(from.room, from.userId, from.signer, text, at);
const annPhone = await phone(ann);
const malloryPhone = await phone(mallory);
// From here on the tests run as Bob, who has received both keys while online.
const bobPhone = await phone(bob);
const learn = (from, ts = 10, content = from.content) => keys.absorbNearbyKey(roomId, from.userId, ts, content);
learn(annPhone);
learn(malloryPhone);
const read = async (packet) => open(packet, await keys.readableRooms(joined));

test("a chat is prepared once, again for a newcomer, and with a new key when someone leaves", async () => {
  assert.equal(await keys.keyToAnnounce(roomId, everyone), null);
  const forNewcomer = await keys.keyToAnnounce(roomId, [...everyone, "@new:example.com"]);
  assert.equal(forNewcomer.key, bobPhone.content.key);
  const afterLeaving = await keys.keyToAnnounce(roomId, [ann, bob]);
  assert.notEqual(afterLeaving.key, bobPhone.content.key);
  assert.equal(afterLeaving.signer, bobPhone.content.signer);
  assert.equal(await keys.keyToAnnounce("!unprepared:example.com", [ann, bob]) !== null, true);
  assert.equal(await keys.ownRoom("!unprepared:example.com"), null);
});

test("members read each other, and nobody can write as someone else", async () => {
  assert.equal((await read(await write(annPhone, "At the school"))).sender, ann);
  // Mallory is a member and knows Ann's key, but cannot sign as Ann.
  const forged = await seal(annPhone.room, ann, malloryPhone.signer, "I am Ann");
  assert.equal(await read(forged), null);
  // Signing as herself with Ann's key does not work either: each key belongs to one person.
  assert.equal(await read(await seal(annPhone.room, mallory, malloryPhone.signer, "hi")), null);
});

test("keys are only taken from their owner's newest message, in the right shape", () => {
  assert.equal(learn(annPhone, 5, malloryPhone.content), false);
  assert.equal(learn(annPhone, 20, { signer: "short", key: annPhone.content.key }), false);
  assert.equal(learn(annPhone, 20, { signer: annPhone.content.signer, key: 7 }), false);
  assert.equal(learn(annPhone, Date.now() + 2 * 3600_000), false);
});

test("a removed member is no longer read, and cannot read the new key", async () => {
  const packet = await write(malloryPhone, "still here");
  assert.equal((await read(packet)).text, "still here");
  everyone = [ann, bob];
  assert.equal(await read(packet), null);
  const fresh = await keys.keyToAnnounce(roomId, everyone);
  keys.keyAnnounced(roomId, fresh.key, everyone);
  const sent = await write({ userId: bob, ...(await keys.ownRoom(roomId)) }, "after she left");
  keys.loadNearbyKeys(mallory);
  store.set(`anomychat-nearby-keys-v1:${mallory}`, malloryPhone.saved);
  keys.loadNearbyKeys(mallory);
  keys.absorbNearbyKey(roomId, bob, 10, bobPhone.content);
  assert.equal(await open(sent, await keys.readableRooms(() => [ann, bob, mallory])), null);
  keys.loadNearbyKeys(bob);
});

test("a second phone of the same account takes over without a fight", async () => {
  const other = { signer: toBase64(new Uint8Array(65).fill(4)), key: toBase64(new Uint8Array(32)) };
  keys.absorbNearbyKey(roomId, bob, Date.now() + 50_000, other);
  // Until the chat shows this phone's own key, its place in the order is not known.
  assert.notEqual(await keys.ownRoom(roomId), null);
  const mine = JSON.parse(store.get(`anomychat-nearby-keys-v1:${bob}`));
  keys.absorbNearbyKey(roomId, bob, Date.now() + 55_000, { signer: mine.signer.shown, key: mine.own[roomId].key });
  assert.notEqual(await keys.ownRoom(roomId), null);
  keys.absorbNearbyKey(roomId, bob, Date.now() + 60_000, other);
  assert.equal(await keys.ownRoom(roomId), null);
  assert.equal(await keys.keyToAnnounce(roomId, [ann]), null);
  keys.takeBack();
  assert.notEqual(await keys.keyToAnnounce(roomId, [ann, bob]), null);
  keys.forgetNearbyKeys();
  assert.equal(store.has(`anomychat-nearby-keys-v1:${bob}`), false);
});

test("a nearby message disappears on time, and is not sent later", () => {
  log.loadNearbyLog("@timer:example.com");
  const at = Date.now();
  log.addNearby({ id: "12".repeat(16), roomId, sender: "@timer:example.com", at, text: "gone soon", ttl: 60_000 }, "cGFja2V0");
  assert.equal(log.nearbyWaiting("@timer:example.com", at + 59_000).length, 1);
  assert.equal(log.sweepNearby(at + 59_000), false);
  assert.equal(log.nearbyIn(roomId, at + 61_000).length, 0);
  assert.equal(log.nearbyWaiting("@timer:example.com", at + 61_000).length, 0);
  assert.equal(log.sweepNearby(at + 61_000), true);
  assert.doesNotMatch(store.get("anomychat-nearby-log-v1:@timer:example.com"), /gone soon/);
});

test("the same message arriving by itself replaces the nearby copy", () => {
  log.loadNearbyLog("@twin:example.com");
  const at = Date.now();
  log.addNearby({ id: "34".repeat(16), roomId, sender: ann, at, text: "hi", retry: true });
  log.addNearby({ id: "56".repeat(16), roomId, sender: ann, at, text: "OK" });
  assert.equal(log.nearbyTwin(roomId, ann, "OK", at), undefined, "written twice on purpose");
  assert.equal(log.nearbyTwin(roomId, ann, "hi", at - 20_000), "34".repeat(16));
  assert.equal(log.nearbyTwin(roomId, ann, "hi", at - 10 * 60_000), undefined);
  assert.equal(log.nearbyTwin(roomId, bob, "hi", at), undefined);
  assert.equal(log.nearbyTwin(roomId, ann, "other", at), undefined);
});

test("a message is shown once, and its chat copy replaces it only when its sender sends it", () => {
  const id = "ab".repeat(16);
  const message = { id, roomId, sender: ann, at: Date.now(), text: "hello" };
  log.loadNearbyLog(bob);
  assert.equal(log.addNearby(message), true);
  assert.equal(log.addNearby(message), false);
  assert.equal(log.nearbyIn(roomId).length, 1);
  assert.equal(log.finishNearby(id, roomId, mallory), false);
  assert.equal(log.finishNearby("not-an-id", roomId, ann), false);
  assert.equal(log.nearbyIn(roomId).length, 1);
  assert.equal(log.finishNearby(id, roomId, ann), true);
  assert.equal(log.nearbyIn(roomId).length, 0);
  // A replay after the app restarts stays hidden.
  assert.deepEqual(log.loadNearbyLog(bob), [id]);
  assert.equal(log.addNearby(message), false);
  // So does a message that reached the chat before it came through nearby phones.
  log.finishNearby("cd".repeat(16), roomId, ann);
  assert.equal(log.addNearby({ ...message, id: "cd".repeat(16) }), false);
});

test("own messages wait for the internet, and many messages do not grow the list forever", () => {
  log.loadNearbyLog(bob);
  log.addNearby({ id: "ef".repeat(16), roomId, sender: bob, at: 1, text: "mine" }, "cGFja2V0");
  assert.deepEqual(log.nearbyWaiting(bob).map((item) => item.packet), ["cGFja2V0"]);
  for (let index = 0; index < 600; index++) log.addNearby({ id: `${index}`, roomId, sender: ann, at: 1000 + index, text: "x" });
  assert.equal(log.nearbyIn(roomId).length <= 500, true);
  assert.equal(log.nearbyWaiting(bob).length, 1, "a message that still has to be sent is never dropped");
  assert.equal(log.nearbyIn(roomId).at(-1).id, "599");
});

test("the limiter allows a number per window", () => {
  const allow = limiter(2, 1000);
  assert.deepEqual([allow(0), allow(1), allow(2), allow(1000), allow(1001), allow(1002)], [true, true, false, true, true, false]);
});

/** A phone that knows `rooms`, with everything it sends and shows collected. */
function node(rooms) {
  const sent = [];
  const shown = [];
  return { sent, shown, ...mesh({ rooms: async () => rooms, send: (packet) => sent.push(packet), show: (message) => shown.push(message) }) };
}
const junk = () => { const packet = crypto.getRandomValues(new Uint8Array(120)); packet[0] = 1; packet[1] = 7; return packet; };

test("a packet is shown once, passed on with one hop less, and repeats are dropped", async () => {
  keys.loadNearbyKeys(bob);
  learn(annPhone);
  const rooms = await keys.readableRooms(() => [ann, bob]);
  const mine = node(rooms);
  const stranger = node([]);
  const packet = await write(annPhone, "meet at the bridge");
  await stranger.receive(packet);
  assert.equal(stranger.shown.length, 0);
  assert.equal(stranger.sent[0][1], 6);
  await mine.receive(stranger.sent[0]);
  await mine.receive(packet);
  await mine.receive(stranger.sent[0]);
  assert.deepEqual(mine.shown.map((message) => message.text), ["meet at the bridge"]);
  assert.equal(mine.sent.length, 1);
  assert.equal(mine.sent[0][1], 5);
  // A phone that comes close later is offered what is being carried.
  mine.offer();
  assert.equal(mine.sent.length, 2);
});

test("a packet that came before its key is read once the key is there, and nothing outlives a sign-out", async () => {
  const rooms = [];
  const mine = node(rooms);
  await mine.receive(await write(annPhone, "early"));
  assert.equal(mine.shown.length, 0);
  rooms.push(...await keys.readableRooms(() => [ann, bob]));
  await mine.reread();
  await mine.reread();
  assert.deepEqual(mine.shown.map((message) => message.text), ["early"]);
  const late = mine.receive(await write(annPhone, "for the last account"));
  mine.reset();
  await late;
  assert.equal(mine.shown.length, 1);
  mine.sent.length = 0;
  mine.offer();
  assert.equal(mine.sent.length, 0);
});

test("a changed copy is refused and does not block the real packet", async () => {
  const mine = node(await keys.readableRooms(() => [ann, bob]));
  const packet = await write(annPhone, "real");
  const changed = packet.slice();
  changed[60] ^= 1;
  assert.notEqual(packetId(changed), packetId(packet));
  await mine.receive(changed);
  assert.equal(mine.shown.length, 0);
  await mine.receive(packet);
  assert.equal(mine.shown.length, 1);
});

test("old, oversized and worn-out packets go nowhere", async () => {
  const mine = node(await keys.readableRooms(() => [ann, bob]));
  await mine.receive(await write(annPhone, "yesterday", Date.now() - 25 * 3600_000));
  assert.equal(mine.shown.length, 0);
  const big = new Uint8Array(5000).fill(1);
  const noHops = junk();
  noHops[1] = 0;
  const tooManyHops = junk();
  tooManyHops[1] = 200;
  for (const packet of [big, noHops, tooManyHops, new Uint8Array(0)]) await mine.receive(packet);
  // Only the old one is passed on: this phone cannot tell it from a packet for other people.
  assert.equal(mine.sent.length, 1);
});

test("a flood is cut off, and real messages still get through and are still carried", async () => {
  const mine = node(await keys.readableRooms(() => [ann, bob]));
  const t = Date.now();
  mine.post(await write(annPhone, "carried"), t);
  for (let index = 0; index < 250; index++) await mine.receive(junk(), t + 1);
  // Only a few unreadable packets are passed on in each window.
  assert.equal(mine.sent.length, 1 + 40);
  await mine.receive(await write(annPhone, "real"), t + 2);
  assert.equal(mine.shown.length, 1);
  for (let index = 0; index < 200; index++) await mine.receive(junk(), t + 3);
  // Past the hard limit nothing is even tried until the next window.
  const late = await write(annPhone, "later");
  await mine.receive(late, t + 4);
  assert.equal(mine.shown.length, 1);
  mine.sent.length = 0;
  mine.offer(t + 5);
  assert.equal(mine.sent.filter((packet) => packetId(packet) === packetId(late)).length, 0);
  assert.equal(mine.sent.length, 2 + 40);
});
