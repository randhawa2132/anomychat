import test from "node:test";
import assert from "node:assert/strict";

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const { absorbPrivateMeta, loadPrivateMeta, metaRefs, ownNameSaved, privatePersonName, privateRoomName, privateTopic, roomMetaType, sendRoomMeta } = await import("../src/private-meta.ts");

const id = "!room:example.com";
const room = { roomId: id, currentState: { maySendStateEvent: (_type, sender) => sender !== "@mallory:example.com" } };
const event = (sender, ts, content, { type = roomMetaType, encrypted = true } = {}) => ({
  getId: () => `$${sender}-${ts}`, getType: () => type, getRoomId: () => id, getTs: () => ts, getSender: () => sender, isEncrypted: () => encrypted,
  getOriginalContent: () => content, isDecryptionFailure: () => false, isRedacted: () => false,
});
const absorb = (...args) => absorbPrivateMeta(event(...args), room);

test("newest encrypted room details win and are cached per account", () => {
  loadPrivateMeta("@me:example.com");
  assert.equal(absorb("@a:example.com", 10, { name: "Old", topic: "T1" }), true);
  absorb("@a:example.com", 5, { name: "Stale" });
  assert.equal(privateRoomName(id), "Old");
  absorb("@a:example.com", 20, { name: "New" });
  assert.equal(privateRoomName(id), "New");
  assert.equal(privateTopic(id), "T1");
  loadPrivateMeta("@me:example.com");
  assert.equal(privateRoomName(id), "New");
});

test("people can only name themselves, even when the name is unknown", () => {
  loadPrivateMeta("@me2:example.com");
  absorb("@mallory:example.com", 20, { members: { "@bob:example.com": "Not Bob", "@me2:example.com": "Fake" } });
  assert.equal(privatePersonName("@bob:example.com"), undefined);
  assert.equal(privatePersonName("@me2:example.com"), undefined);
  absorb("@bob:example.com", 10, { members: { "@bob:example.com": "Bob" } });
  assert.equal(privatePersonName("@bob:example.com"), "Bob");
});

test("renaming needs the room's permission", () => {
  loadPrivateMeta("@me3:example.com");
  absorb("@mallory:example.com", 10, { name: "Hijacked", topic: "x" });
  assert.equal(privateRoomName(id), undefined);
});

test("ignores readable events, other types, far-future dates and hidden characters", () => {
  loadPrivateMeta("@me4:example.com");
  assert.equal(absorb("@a:example.com", 1, { name: "x" }, { type: "m.room.message" }), false);
  assert.equal(absorb("@a:example.com", 1, { name: "x" }, { encrypted: false }), false);
  assert.equal(absorb("@a:example.com", Date.now() + 86_400_000, { name: "x" }), false);
  absorb("@a:example.com", 2, { name: "line\nbreak" });
  absorb("@a:example.com", 3, { name: "abc\u202Edef" });
  assert.equal(privateRoomName(id), undefined);
});

test("keeps names saved in the first cache format", () => {
  store.set("anomychat-private-meta-v1:@old:example.com", JSON.stringify({ rooms: { [id]: { name: "Kept", ts: 5 } }, people: { "@b:example.com": { name: "Bea", ts: 5 } } }));
  loadPrivateMeta("@old:example.com");
  assert.equal(privateRoomName(id), "Kept");
  assert.equal(privatePersonName("@b:example.com"), "Bea");
  assert.equal(store.has("anomychat-private-meta-v1:@old:example.com"), false);
});

test("never sends names to an unencrypted room", async () => {
  await assert.rejects(sendRoomMeta({ getUserId: () => "@me:example.com" }, { ...room, hasEncryptionStateEvent: () => false }, { name: "Secret" }));
});

test("remembers which message each name came from, for names saved before too", () => {
  store.set("anomychat-private-meta-v2:@me9:example.com", JSON.stringify({ rooms: { [id]: { name: { value: "Den", ts: 50 } } }, people: { "@me9:example.com": { value: "Me", ts: 60 } } }));
  loadPrivateMeta("@me9:example.com");
  assert.equal(ownNameSaved(), "unsent");
  assert.deepEqual(metaRefs(), []);
  absorb("@mallory:example.com", 50, { name: "Den" });
  assert.deepEqual(metaRefs(), []);
  absorb("@a:example.com", 50, { name: "Den" });
  absorb("@me9:example.com", 55, { members: { "@me9:example.com": "Me" } });
  assert.equal(ownNameSaved(), "sent");
  assert.deepEqual(metaRefs().map(([, event]) => event), ["$@a:example.com-50", "$@me9:example.com-55"]);
});
