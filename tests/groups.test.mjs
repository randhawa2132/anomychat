import test from "node:test";
import assert from "node:assert/strict";

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const { absorbPrivateMeta, answerNameRequest, askForName, exportMeta, isGroup, keepRoomName, loadPrivateMeta, mergeMeta, metaChange, nameMissing, privatePersonName, privateRoomName, privateTopic, roomMetaType, roomTitle, sendRoomMeta } = await import("../src/private-meta.ts");
const { forgetOwnDetails, knowsMore, seal, shareOwnDetails, unseal } = await import("../src/own-details.ts");
const { dropPicture, exportPictures, forgetKept, holdsRemoved, importPictures, keepPicture, keptPicture, loadKept } = await import("../src/kept-details.ts");
const { memberLine } = await import("../src/activity.ts");
const { MatrixEvent } = await import("matrix-js-sdk");

const me = "@sukh:example.com";
const admin = "@test1:example.com";
const id = "!group:example.com";
const member = (userId, membership = "join", powerLevel = 0) => ({ userId, name: userId.slice(1).split(":")[0], membership, powerLevel });
/** A room as the server shows it: members and readable state, never the name. */
const makeRoom = ({ roomId = id, kind, plain, members = [member(admin, "join", 100), member(me)] } = {}) => ({
  roomId, name: "server fallback",
  currentState: {
    getStateEvents: (type) => type === "org.anomychat.room" && kind ? { getContent: () => ({ kind }) } : type === "m.room.name" && plain ? { getContent: () => ({ name: plain }) } : null,
    maySendStateEvent: (_type, sender) => members.some((item) => item.userId === sender && item.powerLevel >= 50),
  },
  getMembers: () => members,
  getMember: (userId) => members.find((item) => item.userId === userId) ?? null,
  getJoinedMembers: () => members.filter((item) => item.membership === "join"),
  getMembersWithMembership: (membership) => members.filter((item) => item.membership === membership),
  hasEncryptionStateEvent: () => true,
  maySendMessage: () => true,
});
const metaEvent = (sender, ts, content, roomId = id) => ({
  getId: () => `$${sender}-${ts}`, getType: () => roomMetaType, getRoomId: () => roomId, getTs: () => ts, getSender: () => sender, isEncrypted: () => true,
  getOriginalContent: () => content, isDecryptionFailure: () => false, isRedacted: () => false,
});
const backupKey = new Uint8Array(32).fill(7);

test("a group with two members is never titled as the other person", () => {
  loadPrivateMeta("@title:example.com");
  // No mark and no readable name: all this device can tell is a chat with one person.
  assert.equal(roomTitle(makeRoom(), me), "test1");
  assert.equal(isGroup(makeRoom(), me), false);
  const marked = makeRoom({ kind: "group" });
  assert.equal(roomTitle(marked, me), "Group");
  assert.equal(isGroup(marked, me), true);
  assert.equal(nameMissing(marked), true);
  absorbPrivateMeta(metaEvent(admin, 10, { name: "room" }), marked);
  assert.equal(roomTitle(marked, me), "room");
  assert.equal(nameMissing(marked), false);
  // A name alone also makes it a group, for rooms made before the mark existed.
  assert.equal(isGroup(makeRoom(), me), true);
  assert.equal(roomTitle(makeRoom(), me), "room");
});

test("three people are a group, and an invited person still counts as the other person in a chat", () => {
  loadPrivateMeta("@count:example.com");
  assert.equal(isGroup(makeRoom({ members: [member(admin), member(me), member("@c:example.com", "invite")] }), me), true);
  const waiting = makeRoom({ members: [member(me, "join", 100), member(admin, "invite")] });
  assert.equal(isGroup(waiting, me), false);
  assert.equal(roomTitle(waiting, me), "test1");
  assert.equal(roomTitle(makeRoom({ plain: "Old plain name" }), me), "Old plain name");
});

test("a second sign-in that cannot read the name message gets the name from the first device", async () => {
  // The phone app read the name when it was sent.
  loadPrivateMeta(me);
  const room = makeRoom();
  absorbPrivateMeta(metaEvent(admin, 100, { name: "room", members: { [admin]: "Test One" } }), room);
  const saved = await seal(backupKey, JSON.stringify({ meta: exportMeta(), pictures: {} }));
  assert.deepEqual(Object.keys(saved).sort(), ["data", "iv", "v"], "the server copy holds nothing readable");
  // Chrome signs in later. The message key is not in the backup, so nothing is absorbed.
  store.clear();
  loadPrivateMeta(me);
  assert.equal(roomTitle(room, me), "test1");
  const text = await unseal(backupKey, saved);
  assert.equal(mergeMeta(JSON.parse(text).meta), true);
  assert.equal(roomTitle(room, me), "room");
  assert.equal(isGroup(room, me), true);
  assert.equal(privatePersonName(admin), "Test One");
  // Nothing new to say back, so the two devices do not keep overwriting each other.
  assert.equal(knowsMore({ meta: exportMeta(), pictures: {} }, JSON.parse(text)), false);
  assert.equal(mergeMeta(JSON.parse(text).meta), false);
});

test("the shared copy opens only with this account's backup key and unchanged", async () => {
  const saved = await seal(backupKey, "secret");
  assert.equal(await unseal(backupKey, saved), "secret");
  assert.equal(await unseal(new Uint8Array(32).fill(8), saved), null);
  assert.equal(await unseal(backupKey, { ...saved, data: saved.data.slice(0, -4) + "AAA=" }), null);
  assert.equal(await unseal(backupKey, { name: "plain" }), null);
  assert.equal(await unseal(backupKey, null), null);
});

test("names from another device are checked, and the newer one wins on both sides", () => {
  loadPrivateMeta("@merge:example.com");
  keepRoomName(id, "Mine");
  const mine = exportMeta().rooms[id].name.ts;
  assert.equal(mergeMeta({ rooms: { [id]: { name: { value: "Older", ts: mine - 5 } }, "not-a-room": { name: { value: "x", ts: 1 } } }, people: { [admin]: { value: "line\nbreak", ts: 5 }, "@b:example.com": { value: "Bea", ts: Date.now() + 86_400_000 } } }), false);
  assert.equal(privateRoomName(id), "Mine");
  assert.equal(mergeMeta({ rooms: { [id]: { name: { value: "Newer", ts: mine + 5 } } } }), true);
  assert.equal(privateRoomName(id), "Newer");
  // Same time, different text: both devices settle on the same one.
  assert.equal(mergeMeta({ rooms: { [id]: { name: { value: "Zed", ts: mine + 5 } } } }), true);
  assert.equal(mergeMeta({ rooms: { [id]: { name: { value: "Newer", ts: mine + 5 } } } }), false);
  assert.equal(mergeMeta("nonsense"), false);
  assert.equal(knowsMore({ meta: exportMeta() }, null), true);
  assert.equal(knowsMore({ meta: exportMeta() }, { meta: exportMeta() }), false);
  assert.equal(knowsMore({ meta: { rooms: {}, people: {} }, pictures: { [id]: { ts: 5 } } }, { pictures: { [id]: { ts: 5 } } }), false);
  assert.equal(knowsMore({ meta: { rooms: {}, people: {} }, pictures: { [id]: { ts: 6 } } }, { pictures: { [id]: { ts: 5 } } }), true);
});

test("a group picture read on one device shows on another, with the same checks as a message", async () => {
  const content = { msgtype: "m.image", body: "Room picture", file: { url: "mxc://example.com/a", key: {}, iv: "x" }, info: { mimetype: "image/png" }, "org.anomychat.picture": { kind: "room", owner: admin } };
  const slotOf = (event) => event.isEncrypted() && event.getType() === "m.room.message" && event.getOriginalContent().msgtype === "m.image" ? event.getRoomId() : null;
  const client = { clientRunning: false, getUserId: () => me, getAccountData: () => undefined, getRooms: () => [], setAccountData: async () => ({}) };
  forgetKept();
  await loadKept(client, slotOf, [], () => {});
  const original = new MatrixEvent({ type: "m.room.message", content, sender: admin, room_id: id, event_id: "$pic", origin_server_ts: 50 });
  original.makeEncrypted("m.room.encrypted", {}, "", "");
  keepPicture(client, id, original);
  const shared = JSON.parse(JSON.stringify(exportPictures()));
  assert.deepEqual(Object.keys(shared), [id]);
  forgetKept();
  await loadKept(client, slotOf, [], () => {});
  assert.equal(importPictures({ ...shared, "!other:example.com": shared[id], "!bad:example.com": { ...shared[id], room: "!bad:example.com", content: { msgtype: "m.text" } }, "!junk:example.com": "x" }), true);
  const kept = keptPicture(id);
  assert.equal(kept.getId(), "$pic");
  assert.equal(kept.getSender(), admin);
  assert.equal(kept.isEncrypted(), true);
  assert.deepEqual(kept.getOriginalContent().file, content.file);
  assert.equal(keptPicture("!other:example.com"), undefined, "a picture is not moved to another room");
  assert.equal(keptPicture("!bad:example.com"), undefined);
  assert.equal(importPictures(shared), false, "nothing newer the second time");
  const same = (event_id) => ({ [id]: { ...shared[id], id: event_id } });
  assert.equal(importPictures(same("$aaa")), false, "of two pictures at the same moment every device keeps the same one");
  assert.equal(importPictures(same("$zzz")), true);
  assert.equal(knowsMore({ pictures: same("$zzz") }, { pictures: same("$pic") }), true);
  assert.equal(knowsMore({ pictures: same("$pic") }, { pictures: same("$zzz") }), false);
  dropPicture("$zzz");
  assert.equal(importPictures(shared), true);
  assert.equal(holdsRemoved(shared), false);
  dropPicture("$pic");
  assert.equal(importPictures(shared), false, "a deleted picture stays deleted");
  assert.equal(keptPicture(id), undefined);
  assert.equal(holdsRemoved(shared), true, "and the shared copy is written again without it");
  forgetKept();
  await loadKept(client, slotOf, [], () => {});
  assert.equal(importPictures(shared), false, "also after a restart");
  forgetKept();
});

test("only a real change by someone allowed makes a line in the chat", async () => {
  loadPrivateMeta(admin);
  const room = makeRoom();
  const sent = [];
  const client = { getUserId: () => admin, sendEvent: async (_room, _type, content) => { sent.push(content); return { event_id: `$sent${sent.length}` }; }, getCrypto: () => null };
  keepRoomName(id, "First");
  await sendRoomMeta(client, room, { name: "First" });
  assert.equal(sent[0].changed, undefined, "naming a new group is not a change");
  await sendRoomMeta(client, room);
  assert.equal(sent[1].changed, undefined, "sending the name again is not a change");
  await sendRoomMeta(client, room, { name: "Second" });
  assert.deepEqual(sent[2].changed, ["name"]);
  await sendRoomMeta(client, room, { topic: "About us" });
  assert.deepEqual(sent[3].changed, ["topic"]);
  assert.equal(sent[3].name, "Second");
  assert.deepEqual(metaChange(metaEvent(admin, 5, sent[2]), room), { name: "Second" });
  assert.deepEqual(metaChange(metaEvent(admin, 5, sent[3]), room), { topic: "About us" });
  assert.equal(metaChange(metaEvent(admin, 5, sent[1]), room), null);
  assert.equal(metaChange(metaEvent(me, 5, { name: "Hijack", changed: ["name"] }), room), null, "a normal member cannot rename");
  assert.equal(metaChange({ ...metaEvent(admin, 5, sent[2]), isEncrypted: () => false }, room), null);
  assert.equal(metaChange({ ...metaEvent(admin, 5, sent[2]), sender: { powerLevel: 0 } }, room), null, "a later promotion does not make an old change count");
  assert.deepEqual(metaChange({ ...metaEvent(me, 5, sent[2]), sender: { powerLevel: 50 } }, room), { name: "Second" }, "nor does a later demotion remove it");
});

test("a normal member cannot rename the group or name someone else", () => {
  loadPrivateMeta("@rules:example.com");
  const room = makeRoom({ kind: "group", members: [member(admin, "join", 100), member(me), member("@mod:example.com", "join", 50)] });
  absorbPrivateMeta(metaEvent(me, 10, { name: "Hijack", members: { [admin]: "Fake admin" } }), room);
  assert.equal(roomTitle(room, me), "Group");
  assert.equal(privatePersonName(admin), undefined);
  absorbPrivateMeta(metaEvent("@mod:example.com", 11, { name: "By an admin" }), room);
  assert.equal(roomTitle(room, me), "By an admin");
});

test("a device missing the name asks once, and only an admin's device answers, once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000_000_000 });
  const marked = makeRoom({ kind: "group" });
  // The asking device.
  loadPrivateMeta("@asker:example.com");
  const asks = [];
  const asker = { getUserId: () => me, sendEvent: async (_room, type, content) => { asks.push([type, content]); return { event_id: "$ask" }; } };
  assert.equal(await askForName(asker, makeRoom()), false, "a chat with one person has no name to ask for");
  assert.equal(await askForName(asker, marked), true);
  assert.equal(await askForName(asker, marked), false);
  assert.deepEqual(asks, [[roomMetaType, { ask: true }]]);
  // A member who is not an admin knows the name but may not send it.
  loadPrivateMeta(me);
  absorbPrivateMeta(metaEvent(admin, 100, { name: "room" }), marked);
  const sent = [];
  const client = (userId) => ({ getUserId: () => userId, sendEvent: async (_room, _type, content) => { sent.push(content); return { event_id: "$again" }; }, getCrypto: () => null });
  const ask = (sender, ts = Date.now()) => metaEvent(sender, ts, { ask: true });
  const nobody = () => false;
  assert.equal(answerNameRequest(client(me), ask("@c:example.com"), marked, nobody), false);
  // The admin's device, with its own saved names.
  loadPrivateMeta("@admin-device:example.com");
  absorbPrivateMeta(metaEvent(admin, 100, { name: "room" }), marked);
  assert.equal(answerNameRequest(client(admin), ask("@stranger:example.com"), marked, nobody), false, "not for people outside the group");
  assert.equal(answerNameRequest(client(admin), ask(me), marked, (userId) => userId === me), false, "not for someone blocked");
  assert.equal(answerNameRequest(client(admin), ask(me, 50), marked, nobody), false, "the name was sent after they asked");
  assert.equal(answerNameRequest(client(admin), { ...ask(me), isDecryptionFailure: () => true }, marked, nobody), false);
  assert.equal(answerNameRequest(client(admin), ask(me), marked, nobody), true);
  assert.equal(answerNameRequest(client(admin), ask(me), marked, nobody), false, "one answer covers repeated asking");
  t.mock.timers.tick(15_000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].name, "room");
  assert.equal(sent[0].changed, undefined);
  t.mock.timers.tick(60_000);
  assert.equal(answerNameRequest(client(admin), ask(me, Date.now() - 30_000), marked, nobody), false, "an old request is not answered again");
});

test("membership lines say who did what", () => {
  assert.equal(memberLine("Ann", "Bob", false, "invite", undefined), "Ann invited Bob");
  assert.equal(memberLine("Bob", "Bob", true, "join", "invite"), "Bob joined");
  assert.equal(memberLine("Bob", "Bob", true, "join", "join"), null);
  assert.equal(memberLine("Bob", "Bob", true, "leave", "join"), "Bob left");
  assert.equal(memberLine("Bob", "Bob", true, "leave", "invite"), "Bob declined the invitation");
  assert.equal(memberLine("Ann", "Bob", false, "leave", "join"), "Ann removed Bob");
  assert.equal(memberLine("Ann", "you", false, "ban", "join"), "Ann removed you");
  assert.equal(memberLine("Ann", "Bob", false, "leave", "invite"), "Ann cancelled the invitation for Bob");
  assert.equal(memberLine("Ann", "Bob", false, "leave", "ban"), null);
  assert.equal(memberLine("Bob", "Bob", true, "knock", undefined), null);
});

test("a removed description stays removed on every device", () => {
  loadPrivateMeta("@topic:example.com");
  const room = makeRoom({ kind: "group" });
  absorbPrivateMeta(metaEvent(admin, 10, { name: "room", topic: "Old" }), room);
  const before = JSON.parse(JSON.stringify(exportMeta()));
  absorbPrivateMeta(metaEvent(admin, 20, { name: "room", topic: "" }), room);
  assert.equal(privateTopic(id), undefined);
  assert.equal(mergeMeta(before), false);
  const after = JSON.parse(JSON.stringify(exportMeta()));
  loadPrivateMeta("@topic2:example.com");
  mergeMeta(before);
  assert.equal(privateTopic(id), "Old");
  mergeMeta(after);
  assert.equal(privateTopic(id), undefined);
});

test("details of one account never reach the next one", async () => {
  loadPrivateMeta("@first:example.com");
  keepRoomName(id, "First account's group");
  const saved = await seal(backupKey, JSON.stringify({ meta: exportMeta() }));
  let answer;
  let written = 0;
  const first = { clientRunning: true, getCrypto: () => ({ getSessionBackupPrivateKey: () => new Promise((resolve) => { answer = resolve; }) }), getAccountData: () => ({ getContent: () => saved }), setAccountData: async () => { written++; } };
  const sharing = shareOwnDetails(first, () => {});
  answer(backupKey);
  await Promise.resolve();
  forgetOwnDetails();
  loadPrivateMeta("@second:example.com");
  await sharing;
  assert.equal(privateRoomName(id), undefined);
  assert.equal(written, 0);
});

test("details saved with another recovery key are only replaced by a device that has the current key", async () => {
  const saved = await seal(new Uint8Array(32).fill(9), JSON.stringify({ meta: exportMeta() }));
  for (const [current, writes] of [[false, 0], [true, 1]]) {
    forgetOwnDetails();
    loadPrivateMeta("@replaced:example.com");
    keepRoomName(id, "Known here");
    let written = 0;
    const crypto = { getSessionBackupPrivateKey: async () => backupKey, getKeyBackupInfo: async () => ({ version: "2" }), isKeyBackupTrusted: async () => ({ trusted: true, matchesDecryptionKey: current }) };
    await shareOwnDetails({ clientRunning: true, getCrypto: () => crypto, getAccountData: () => ({ getContent: () => saved }), setAccountData: async () => { written++; } }, () => {});
    assert.equal(written, writes);
  }
  forgetOwnDetails();
});
