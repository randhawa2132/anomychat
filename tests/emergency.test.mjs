import test from "node:test";
import assert from "node:assert/strict";
import { maxEmergencyText, packetMemory, newSigner, open, passOn, readRoomKey, readSigner, seal } from "../src/emergency.ts";

const key = () => readRoomKey(crypto.getRandomValues(new Uint8Array(32)));
const ann = await newSigner();
const bob = await newSigner();
const shared = await readSigner(await crypto.subtle.exportKey("raw", ann.publicKey));
const room = { roomId: "!a:example.com", key: await key(), people: new Map([["@ann:example.com", shared], ["@bob:example.com", bob.publicKey]]) };
const send = (text, at, signer = ann, to = room) => seal(to, "@ann:example.com", signer.privateKey, text, at);

test("a member reads the message, whichever room it is for", async () => {
  const other = { ...room, roomId: "!b:example.com", key: await key() };
  const message = await open(await send("Safe at school 👍"), [other, room]);
  assert.equal(message.text, "Safe at school 👍");
  assert.equal(message.sender, "@ann:example.com");
  assert.equal(message.roomId, room.roomId);
});

test("others cannot read, change, move or fake it", async () => {
  const packet = await send("secret");
  assert.equal(await open(packet, [{ ...room, key: await key() }]), null);
  assert.equal(await open(packet, [{ ...room, roomId: "!b:example.com" }]), null);
  const changed = packet.slice(); changed[40] ^= 1;
  assert.equal(await open(changed, [room]), null);
  assert.equal(await open(await send("I am Ann", undefined, bob), [room]), null);
  assert.equal(await open(await send("hi"), [{ ...room, people: new Map() }]), null);
  assert.ok(!Buffer.from(packet).includes("secret") && !Buffer.from(packet).includes("ann"));
});

test("old, future, broken and oversized packets are ignored", async () => {
  const now = Date.now();
  assert.equal(await open(await send("old", now - 25 * 3600_000), [room]), null);
  assert.equal(await open(await send("future", now + 3600_000), [room]), null);
  for (const size of [0, 1, 14, 60, 90, 5000]) assert.equal(await open(new Uint8Array(size).fill(1), [room]), null);
  await assert.rejects(send("x".repeat(maxEmergencyText + 1)));
  await assert.rejects(send(""));
});

test("a packet stops after seven hops, stays readable, and counts once", async () => {
  const firstTime = packetMemory().first;
  let packet = await send("pass it on");
  assert.ok(firstTime(packet));
  for (let hop = 0; hop < 7; hop++) { packet = passOn(packet); assert.ok(!firstTime(packet)); }
  assert.equal((await open(packet, [room])).text, "pass it on");
  assert.equal(passOn(packet), null);
});

test("a timer and a repeated try travel with the message", async () => {
  const at = Date.now();
  const packet = await seal(room, "@ann:example.com", ann.privateKey, "short", at, 60_000, true);
  const message = await open(packet, [room], at + 1000);
  assert.deepEqual([message.ttl, message.retry], [60_000, true]);
  assert.equal(await open(packet, [room], at + 61_000), null);
  const again = await open(await seal(room, "@ann:example.com", ann.privateKey, "stays", at, 0, true), [room], at);
  assert.deepEqual([again.ttl, again.retry], [undefined, true]);
});
