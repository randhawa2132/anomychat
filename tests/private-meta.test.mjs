import test from "node:test";
import assert from "node:assert/strict";

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const { absorbPrivateMeta, loadPrivateMeta, privatePersonName, privateRoomName, privateTopic, roomMetaType } = await import("../src/private-meta.ts");

const event = (sender, ts, content, type = roomMetaType) => ({
  getType: () => type, getRoomId: () => "!room:example.com", getTs: () => ts, getSender: () => sender,
  getContent: () => content, isDecryptionFailure: () => false, isRedacted: () => false,
});

test("newest encrypted room details win and are cached per account", () => {
  loadPrivateMeta("@me:example.com");
  assert.equal(absorbPrivateMeta(event("@a:example.com", 10, { name: "Old", topic: "T1" })), true);
  absorbPrivateMeta(event("@a:example.com", 5, { name: "Stale" }));
  assert.equal(privateRoomName("!room:example.com"), "Old");
  absorbPrivateMeta(event("@a:example.com", 20, { name: "New", topic: "T2" }));
  assert.equal(privateRoomName("!room:example.com"), "New");
  assert.equal(privateTopic("!room:example.com"), "T2");
  loadPrivateMeta("@me:example.com");
  assert.equal(privateRoomName("!room:example.com"), "New");
});

test("only the person themselves can change a known name", () => {
  loadPrivateMeta("@me2:example.com");
  absorbPrivateMeta(event("@bob:example.com", 10, { members: { "@bob:example.com": "Bob" } }));
  absorbPrivateMeta(event("@mallory:example.com", 20, { members: { "@bob:example.com": "Not Bob" } }));
  assert.equal(privatePersonName("@bob:example.com"), "Bob");
  absorbPrivateMeta(event("@bob:example.com", 30, { members: { "@bob:example.com": "Robert" } }));
  assert.equal(privatePersonName("@bob:example.com"), "Robert");
});

test("ignores other event types, failures and multi-line names", () => {
  loadPrivateMeta("@me3:example.com");
  assert.equal(absorbPrivateMeta(event("@a:example.com", 1, { name: "x" }, "m.room.message")), false);
  absorbPrivateMeta(event("@a:example.com", 2, { name: "line\nbreak" }));
  assert.equal(privateRoomName("!room:example.com"), undefined);
});
